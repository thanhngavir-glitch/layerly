import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ensureCertificate,
  lanAddresses,
  newCode,
  refuseDemo,
  root,
  serverSettings,
  shareNames,
  sharePaths,
  sharePorts,
} from './share-lib.mjs';

const address = (value, more = {}) => ({ address: value, family: 'IPv4', internal: false, ...more });

test('refuses to share the demo with its automatic sign-in', () => {
  for (const value of ['1', 'true', 'yes']) assert.throws(() => refuseDemo({ DEMO_AUTO_LOGIN: value }));
  for (const value of [undefined, '', '0', 'false']) refuseDemo({ DEMO_AUTO_LOGIN: value });
  const result = spawnSync(process.execPath, [join(root, 'scripts/share.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, DEMO_AUTO_LOGIN: '1', SHARE_DIR: mkdtempSync(join(tmpdir(), 'share-')) },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_AUTO_LOGIN/);
});

test('starts the server like in production, with nothing of the demo', () => {
  const settings = serverSettings({
    env: { DEMO_AUTO_LOGIN: '0', DEMO_PASSWORD: 'secret-secret', TRUST_PROXY: '1' },
    paths: sharePaths({ SHARE_DIR: '/somewhere' }),
    ports: sharePorts({}),
    names: ['192.168.1.20', 'studio.local', 'localhost'],
    database: 'postgres://x',
    code: 'abcd-efgh-jkmn',
  });
  assert.equal(settings.NODE_ENV, 'production');
  assert.equal(settings.SIGNUP_CODE, 'abcd-efgh-jkmn');
  assert.equal(settings.TRUST_PROXY, '1');
  assert.equal(
    settings.APP_ORIGIN,
    'https://192.168.1.20:4422,https://studio.local:4422,https://localhost:4422',
  );
  assert.ok(!('DEMO_AUTO_LOGIN' in settings) && !('DEMO_PASSWORD' in settings));
});

test('keeps its data and ports apart from everything else', () => {
  assert.match(sharePaths({}).home, /\/\.design-studio\/share$/);
  const { app, postgres } = sharePorts({});
  for (const other of [4318, 4322, 5433, 5174]) assert.ok(app !== other && postgres !== other);
});

test('finds the office network and leaves virtual ones out', () => {
  const found = lanAddresses({
    lo0: [address('127.0.0.1', { internal: true })],
    en0: [address('fe80::1', { family: 'IPv6' }), address('192.168.1.20')],
    en5: [address('169.254.3.4')],
    utun3: [address('10.8.0.2')],
    bridge100: [address('192.168.64.1')],
  });
  assert.deepEqual(found, ['192.168.1.20']);
  assert.deepEqual(shareNames(found, 'studio.local'), [
    '192.168.1.20',
    'studio.local',
    'localhost',
    '127.0.0.1',
  ]);
});

test('makes a certificate again only when an address changed', () => {
  const paths = sharePaths({ SHARE_DIR: mkdtempSync(join(tmpdir(), 'share-')) });
  const names = ['192.168.1.20', 'studio.local', 'localhost'];
  assert.equal(ensureCertificate(paths, names), true);
  assert.equal(ensureCertificate(paths, names), false);
  assert.equal(statSync(paths.key).mode & 0o777, 0o600);
  assert.equal(ensureCertificate(paths, ['192.168.1.99', ...names.slice(1)]), true);
  const { stdout } = spawnSync('openssl', ['x509', '-noout', '-text', '-in', paths.certificate], {
    encoding: 'utf8',
  });
  assert.match(stdout, /IP Address:192\.168\.1\.99/);
  assert.match(stdout, /DNS:studio\.local/);
  assert.doesNotMatch(stdout, /192\.168\.1\.20/);
});

test('invite codes are long, easy to read and never the same', () => {
  const codes = Array.from({ length: 200 }, newCode);
  assert.equal(new Set(codes).size, 200);
  for (const code of codes) assert.match(code, /^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){2}$/);
});
