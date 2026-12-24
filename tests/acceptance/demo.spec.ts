import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from './app.js';

const root = join(__dirname, '../..');

const isOpen = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => resolve(true)).once('error', () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

test('the demo starts on a computer without any data and cleans up after a failure', async ({
  visit,
}, testInfo) => {
  test.setTimeout(120_000);
  const offset = ['chromium', 'firefox', 'webkit'].indexOf(testInfo.project.name);
  const port = 4441 + offset * 2;
  const postgresPort = 5551 + offset;
  const home = mkdtempSync(join(tmpdir(), 'design-studio-demo-'));
  const start = (settings: NodeJS.ProcessEnv = {}) => {
    const demo = spawn(process.execPath, ['scripts/demo.mjs'], {
      cwd: root,
      env: {
        ...process.env,
        DEMO_DIR: home,
        DEMO_PORT: String(port),
        DEMO_POSTGRES_PORT: String(postgresPort),
        ...settings,
      },
    });
    const output = { text: '' };
    for (const stream of [demo.stdout, demo.stderr])
      stream.on('data', (data) => (output.text += String(data)));
    return { demo, output };
  };
  const running: ReturnType<typeof start>[] = [];
  try {
    const broken = start({ SESSION_TTL_DAYS: 'not a number' });
    running.push(broken);
    const [status] = await once(broken.demo, 'exit');
    expect(status).toBe(1);
    expect(existsSync(join(home, 'postgres/PG_VERSION'))).toBe(true);
    expect(await isOpen(postgresPort)).toBe(false);

    rmSync(home, { recursive: true });
    const { demo, output } = start();
    running.push({ demo, output });
    await expect.poll(() => output.text, { timeout: 60_000 }).toContain('demo is ready');
    const isSafari = testInfo.project.name === 'webkit';
    const address = isSafari ? `https://localhost:${port + 1}` : `http://localhost:${port}`;
    expect(output.text).toContain(address);
    const person = await visit({ path: address });
    await person.page.getByRole('button', { name: 'Create' }).click();
    await person.isReady();
    await expect(person.status).toHaveText('Saved');
    await person.page.goto('about:blank');

    demo.kill('SIGTERM');
    await once(demo, 'exit');
    for (const each of [port, port + 1, postgresPort]) expect(await isOpen(each)).toBe(false);
  } finally {
    for (const { demo } of running)
      if (demo.exitCode === null) {
        demo.kill('SIGTERM');
        await once(demo, 'exit');
      }
    rmSync(home, { recursive: true, force: true });
  }
});
