import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect } from './app.js';

const root = join(__dirname, '../..');
export const PASSWORD = 'a long password';

/** A shared app of its own, next to the demo and to one that somebody really uses. */
export class Share {
  readonly home = mkdtempSync(join(tmpdir(), 'design-studio-share-'));
  private readonly env: NodeJS.ProcessEnv;
  private process?: ChildProcess;
  private output = '';

  constructor(
    readonly port: number,
    readonly postgresPort: number,
    settings: NodeJS.ProcessEnv = {},
  ) {
    this.env = {
      ...process.env,
      ...settings,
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

  /** Saves a backup and returns its folder. */
  backUp(): string {
    return /Backup: (.+)/.exec(this.run('share-backup'))![1]!;
  }

  get log(): string {
    return readFileSync(join(this.home, 'server.log'), 'utf8');
  }

  remove(): void {
    this.run('share-stop');
    rmSync(this.home, { recursive: true, force: true });
  }
}

export const answers = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });
    socket.once('connect', () => resolve(true));
    for (const event of ['error', 'timeout']) socket.once(event, () => resolve(false));
    socket.once('connect', () => socket.destroy());
  });

export async function signUp(page: Page, name: string, code?: string): Promise<void> {
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(`${name.toLowerCase()}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  if (code !== undefined) await page.getByLabel('Invite code').fill(code);
  await page.getByRole('button', { name: 'Create account' }).click();
}
