import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, request as ask, type Server } from 'node:https';
import { join } from 'node:path';
import { connect } from 'node:tls';
import { expect, test } from './app.js';
import {
  box,
  card,
  dragStartOf,
  expectReady,
  GREEN,
  goTo,
  hasDragOut,
  layersAreDrawn,
  near,
  openFolder,
  pngAt,
  psd,
  RED,
  sha256,
  upload,
  type Folder,
} from './psd.js';
import { Share, signUp } from './share.js';

const PART = 32 * 1024 * 1024;

/** What stands in front of the app when people from other networks use it. */
class Proxy {
  /** The sizes of the parts of files that went through. */
  readonly parts: number[] = [];
  private readonly server: Server;

  constructor(certificate: { cert: Buffer; key: Buffer }, target: number) {
    const to = { host: '127.0.0.1', port: target, rejectUnauthorized: false };
    this.server = createServer(certificate, (incoming, outgoing) => {
      const { method, url, headers } = incoming;
      if (method === 'PUT') this.parts.push(Number(headers['content-length']));
      const forwarded = { ...headers, 'x-forwarded-for': '203.0.113.7' };
      const onward = ask({ ...to, method, path: url, headers: forwarded }, (answer) => {
        outgoing.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(outgoing);
      });
      onward.on('error', () => outgoing.destroy());
      outgoing.on('close', () => onward.destroy());
      incoming.pipe(onward);
    });
    this.server.on('upgrade', ({ method, url, rawHeaders }, socket, head) => {
      const lines = rawHeaders.map((value, at) => value + (at % 2 === 0 ? ': ' : '\r\n'));
      const onward = connect(to, () => {
        onward.write(`${method} ${url} HTTP/1.1\r\n${lines.join('')}\r\n`);
        onward.write(head);
        socket.pipe(onward).pipe(socket);
      });
      onward.on('error', () => socket.destroy()).on('close', () => socket.destroy());
      socket.on('error', () => onward.destroy()).on('close', () => onward.destroy());
    });
  }

  listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject).listen(port, '127.0.0.1', resolve);
    });
  }

  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}

/** Colors without a pattern, so that the file stays as large as its pixels. */
function noise() {
  let state = 1;
  const next = () => (state = (state * 48271) % 2147483647) % 256;
  return () => [next(), next(), next(), 255] as const;
}

test('a team uses large Photoshop files, also through a proxy', async ({ visit }, testInfo) => {
  test.setTimeout(150_000);
  const offset = ['chromium', 'firefox', 'webkit'].indexOf(testInfo.project.name);
  const outside = `https://localhost:${4481 + offset}`;
  const share = new Share(4471 + offset, 5571 + offset, {
    PUBLIC_ORIGIN: outside,
    TRUST_PROXY: '1',
  });
  let proxy: Proxy | undefined;
  try {
    const { code, invite } = await share.start();
    expect(invite).toBe(`${outside}/signup?code=${code}`);
    const read = (name: string) => readFileSync(join(share.home, 'tls', name));
    proxy = new Proxy({ cert: read('app.crt'), key: read('app.key') }, share.port);
    await proxy.listen(4481 + offset);

    const admin = await visit({ path: invite });
    await signUp(admin.page, 'Anna');
    await expect(admin.page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
    const { request } = admin.page.context();
    const made = await request.post(`${outside}/api/projects`, { data: { name: 'Sự kiện' } });
    const folder = (await made.json()) as Folder;
    // The other one is in the office and needs no proxy.
    const office = `https://localhost:${share.port}`;
    const guest = await visit({ path: `${office}/signup?code=${code}` });
    await signUp(guest.page, 'Binh');
    await expect(guest.page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
    await openFolder(guest, folder);

    const [width, height] = [3800, 3100];
    const layers = [
      box('Nền', 0, 0, width, height, noise()),
      { name: 'Popup', children: [box('Nút Nhận', 1700, 1400, 400, 300, RED)] },
      box('Huy hiệu', 1880, 1300, 40, 40, GREEN),
    ];
    const file = psd('Popup thưởng.psd', layers, width, height);
    expect(file.buffer.length).toBeGreaterThan(PART);
    await openFolder(admin, folder);
    await upload(admin, [file]);
    await expect(card(guest, file.name)).toHaveAttribute('data-status', 'ready', {
      timeout: 60_000,
    });
    await expectReady(admin, file.name);
    expect(proxy.parts).toHaveLength(Math.ceil(file.buffer.length / PART));
    expect(Math.max(...proxy.parts)).toBeLessThanOrEqual(PART);

    await card(admin, file.name).dblclick();
    await layersAreDrawn(admin);
    const id = new URL(admin.page.url()).pathname.split('/').at(-1)!;
    await goTo(guest, `${office}/psd/${id}`);
    await layersAreDrawn(guest);
    for (const [person, origin] of [
      [admin, outside],
      [guest, office],
    ] as const) {
      const row = person.layer('Popup');
      const dragged = await dragStartOf(person, () => row.dragTo(person.canvas));
      if (!hasDragOut(person)) continue;
      const [, address] = /^image\/png:Popup\.png:(https:.+)$/.exec(dragged!.DownloadURL!)!;
      expect(new URL(address!).origin).toBe(origin);
      const reply = await person.page.context().request.get(address!);
      expect(pngAt(await reply.body()).size).toEqual([400, 300]);
    }

    await admin.page.getByRole('button', { name: 'Open as design file' }).click();
    await admin.isReady();
    const link = new URL(admin.page.url()).pathname;
    await guest.open(office + link);
    for (const person of [admin, guest]) {
      await expect(person.layer('Popup thưởng')).toBeVisible();
      await person.canvas.focus();
      await person.press('Shift+1');
      const view = (await person.canvas.boundingBox())!;
      const middle: [number, number] = [Math.round(view.width / 2), Math.round(view.height / 2)];
      await expect.poll(async () => near(await person.colorAt(middle), RED)).toBe(true);
    }

    const list = spawnSync('tar', ['-tf', join(share.backUp(), 'files.tar')], { encoding: 'utf8' });
    const saved = list.stdout.split('\n');
    const manifest = await (await request.get(`${outside}/api/psds/${id}/manifest`)).text();
    const pictures = new Set(
      [...manifest.matchAll(/"hash":"([0-9a-f]{64})"/g)].map(([, hash]) => hash),
    );
    expect(pictures.size).toBeGreaterThanOrEqual(3);
    for (const hash of [sha256(file.buffer), ...pictures])
      expect(saved.some((path) => path.endsWith(`blobs/${hash}`))).toBe(true);
    for (const person of [admin, guest]) await person.page.goto('about:blank');
  } finally {
    proxy?.close();
    share.remove();
  }
});
