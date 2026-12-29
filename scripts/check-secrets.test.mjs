import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { root } from './share-lib.mjs';

/** Runs the check on a repository with these files. The environment of a git hook stays out. */
function check(files) {
  const folder = mkdtempSync(join(tmpdir(), 'secrets-'));
  const options = { cwd: folder, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: folder } };
  spawnSync('git', ['init', '-q'], options);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
  spawnSync('git', ['add', '-A', '-f'], options);
  return spawnSync(process.execPath, [join(root, 'scripts/check-secrets.mjs')], options);
}
// Put together here, so that this file does not look like it has secrets itself.
const letters = (count) => 'Ab1'.repeat(count).slice(0, count);
const SECRETS = {
  'a private key': ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' '),
  'an AWS key': `key: ${'AKI'}A${'Q7'.repeat(8)}`,
  'a GitHub token': `${'gh'}p_${letters(36)}`,
  'a password in the address': `postgres:${'//'}someone:${letters(20)}@db.example.com/app`,
};

test('stops a commit with a key, a token or a password, and does not repeat it', () => {
  for (const [name, secret] of Object.entries(SECRETS)) {
    const { status, stderr } = check({ 'a.txt': 'fine', 'src/some file.ts': `one\n${secret}\n` });
    assert.equal(status, 1, name);
    assert.ok(stderr.includes(`src/some file.ts:2 looks like ${name}`), stderr);
    assert.ok(!stderr.includes(secret));
  }
});

test('stops a commit with a file that is private', () => {
  for (const name of ['.env', 'infra/.env', '.env.local', 'certs/app.key', 'id_ed25519']) {
    const { status, stderr } = check({ [name]: 'A=1' });
    assert.equal(status, 1, name);
    assert.ok(stderr.includes(`${name} is a private file`));
  }
});

test('lets examples name settings, but not fill in the private ones', () => {
  const names = 'S3_BUCKET=\nS3_SECRET_ACCESS_KEY=\nS3_REGION=us-east-1\n# DATABASE_URL=postgres://...\n';
  assert.equal(check({ '.env.example': `${names}VTC_SSO_PRIVATE_KEY=\n` }).status, 0);
  const filledIn = ['S3_BUCKET=real', 'POSTGRES_PASSWORD=change-me', 'SIGNUP_CODE=abc'];
  for (const line of [...filledIn, 'VTC_SSO_PRIVATE_KEY=abc'])
    assert.equal(check({ 'infra/.env.example': `${names}${line}\n` }).status, 1, line);
});

test('finds nothing in this repository', () => {
  const { status, stderr } = spawnSync(process.execPath, ['scripts/check-secrets.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(status, 0, stderr);
});
