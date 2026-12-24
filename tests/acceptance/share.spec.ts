import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { expect, test, type Person } from './app.js';

const root = join(__dirname, '../..');
const PASSWORD = 'a long password';

/** A shared app of its own, next to the demo and to one that somebody really uses. */
class Share {
  readonly home = mkdtempSync(join(tmpdir(), 'design-studio-share-'));
  private readonly env: NodeJS.ProcessEnv;
  private process?: ChildProcess;
  private output = '';

  constructor(
    readonly port: number,
    readonly postgresPort: number,
  ) {
    const { ...env } = process.env;
    this.env = {
      ...env,
      SHARE_DIR: this.home,
      SHARE_PORT: String(port),
      SHARE_POSTGRES_PORT: String(postgresPort),
    };
  }

  /** Starts it and returns what it tells the person who shares. */
  async start(): Promise<{ team: string; code: string; invite: string }> {
    this.output = '';
    this.process = spawn(process.execPath, ['scripts/share.mjs'], { cwd: root, env: this.env });
    this.process.stdout!.on('data', (data) => (this.output += String(data)));
    this.process.stderr!.on('data', (data) => (this.output += String(data)));
    return this.announced();
  }

  private async announced() {
    await expect.poll(() => this.output, { timeout: 60_000 }).toContain('Stop: Ctrl+C');
    const find = (label: string) => new RegExp(`${label}:\\s+(\\S+)`).exec(this.output)![1]!;
    return { team: find('For your team'), code: find('Invite code'), invite: find('Invite link') };
  }

  async changeCode() {
    this.output = '';
    this.run('share-code');
    return this.announced();
  }

  /** What the system does to a program when its terminal window goes away. */
  closeTerminal(): void {
    this.process!.stdout!.destroy();
    this.process!.stderr!.destroy();
    this.process!.kill('SIGHUP');
  }

  run(script: string): string {
    const options = { cwd: root, env: this.env, encoding: 'utf8' as const };
    return spawnSync(process.execPath, [`scripts/${script}.mjs`], options).stdout;
  }

  get log(): string {
    return readFileSync(join(this.home, 'server.log'), 'utf8');
  }

  remove(): void {
    this.run('share-stop');
    rmSync(this.home, { recursive: true, force: true });
  }
}

const answers = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });
    socket.once('connect', () => resolve(true));
    for (const event of ['error', 'timeout']) socket.once(event, () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

async function signUp(page: Page, name: string, code?: string): Promise<void> {
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(`${name.toLowerCase()}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  if (code !== undefined) await page.getByLabel('Invite code').fill(code);
  await page.getByRole('button', { name: 'Create account' }).click();
}

/** What the share button hands out. */
async function shareLink(person: Person): Promise<string> {
  await person.page.getByRole('button', { name: 'Share', exact: true }).click();
  const link = await person.page.getByRole('textbox', { name: 'Link' }).inputValue();
  await person.page.getByRole('button', { name: 'Close', exact: true }).click();
  return link;
}

test('a team signs up with an invite and opens a shared file in the local network', async ({
  visit,
}, testInfo) => {
  test.setTimeout(180_000);
  const offset = ['chromium', 'firefox', 'webkit'].indexOf(testInfo.project.name);
  const share = new Share(4431 + offset, 5541 + offset);
  try {
    const { team, code, invite } = await share.start();
    test.skip(!/https:\/\/\d/.test(team), 'This computer is in no network.');
    expect(invite).toBe(`${team}/signup?code=${code}`);
    const host = new URL(team).hostname;
    expect(await answers(host, share.port)).toBe(true);
    expect(await answers(host, share.postgresPort)).toBe(false);

    // The one who shares opens it on their own computer, where the address is another one.
    const admin = await visit({ path: `https://localhost:${share.port}/signup?code=${code}` });
    await expect(admin.page.getByLabel('Invite code')).toHaveValue(code);
    await signUp(admin.page, 'Anna');
    await admin.page.getByRole('button', { name: 'Create' }).click();
    await admin.isReady();
    await expect(admin.layers).toHaveCount(0);
    await admin.draw('r', [100, 100], [200, 160]);
    const link = await shareLink(admin);
    expect(link).toBe(team + new URL(admin.page.url()).pathname);

    const guest = await visit({ path: link });
    guest.expectedProblems.push(/status of 403/);
    await expect(guest.page.getByRole('heading', { name: 'Log in' })).toBeVisible();
    await guest.page.getByRole('link', { name: 'Sign up' }).click();
    await signUp(guest.page, 'Binh', 'not-the-code');
    await expect(guest.page.getByText('This invite code is not right.')).toBeVisible();
    await guest.page.getByLabel('Invite code').fill(code);
    await guest.page.getByRole('button', { name: 'Create account' }).click();
    await expect(guest.page).toHaveURL(link);
    await guest.isReady();
    await expect(guest.layer('Rectangle')).toBeVisible();
    await guest.draw('o', [300, 100], [360, 160]);
    await expect(admin.layer('Ellipse')).toBeVisible();
    await expect(admin.peers).toHaveCount(1);

    // Only the first person is an admin.
    const isAdmin = async (person: Person) =>
      (await person.page.context().request.get(`https://localhost:${share.port}/api/auth/me`)).json();
    expect(await isAdmin(admin)).toMatchObject({ isAdmin: true });
    const guestSelf = await guest.page.context().request.get(`${team}/api/auth/me`);
    expect(await guestSelf.json()).toMatchObject({ isAdmin: false });

    const picture = await admin.page.context().request.post(`https://localhost:${share.port}/api/blobs`, {
      headers: { 'content-type': 'application/octet-stream' },
      data: PNG.sync.write(new PNG({ width: 4, height: 4 })),
    });
    const { hash } = await picture.json();
    const backup = /Backup: (.+)/.exec(share.run('share-backup'))![1]!;
    expect(readdirSync(backup).sort()).toEqual(['database.dump', 'files.tar']);
    const files = spawnSync('tar', ['-tf', join(backup, 'files.tar')], { encoding: 'utf8' }).stdout;
    expect(files).toContain(`blobs/${hash}`);

    // Starting again with another code keeps the accounts, the file and the people who are in it.
    // Browsers write down every attempt to connect while the server is away.
    const isAway = /WebSocket|can.t establish a connection|connection .* was interrupted/i;
    for (const person of [admin, guest]) person.expectedProblems.push(isAway, /\/thumbnail/);
    const changed = await share.changeCode();
    expect(changed.code).not.toBe(code);
    await expect(guest.status).toHaveText('Saved', { timeout: 15_000 });
    await guest.draw('r', [400, 100], [440, 140]);
    await expect(admin.layers).toHaveCount(3);
    await expect(guest.status).toHaveText('Saved');
    for (const secret of [code, changed.code, PASSWORD]) expect(share.log).not.toContain(secret);

    for (const person of [admin, guest]) await person.page.goto('about:blank');
    expect(share.run('share-stop')).toContain('Stopped');
    expect(await answers(host, share.port)).toBe(false);
    expect(existsSync(join(share.home, 'share.pid'))).toBe(false);

    const again = await share.start();
    expect(again).toMatchObject({ team, code: changed.code });
    const late = await visit({ path: link });
    await late.page.getByLabel('Email').fill('anna@example.com');
    await late.page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await late.page.getByRole('button', { name: 'Log in' }).click();
    await expect(late.page).toHaveURL(link);
    await expect(late.layers).toHaveCount(3);
    await late.page.goto('about:blank');

    share.closeTerminal();
    await expect.poll(() => existsSync(join(share.home, 'share.pid')), { timeout: 20_000 }).toBe(false);
    expect(await answers(host, share.port)).toBe(false);
    expect(await answers('127.0.0.1', share.postgresPort)).toBe(false);
  } finally {
    share.remove();
  }
});
