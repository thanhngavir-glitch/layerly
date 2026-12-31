import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from './share-lib.mjs';

const REPOSITORY = 'registry.example.com:5000/team/layerly';
const DATABASE = 'postgres://app:pass@postgres:5432/app';

/** Answers like Docker for one app. scripts/ci-auto-update.sh runs the same with the real one. */
const FAKE_DOCKER = `#!${process.execPath}
const fs = require('node:fs');
const file = process.env.FAKE_DOCKER;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const line = args.join(' ');
fs.appendFileSync(file + '.calls', line + '\\n');
// Two of them run at once in a pipe, and neither may find half a file.
const save = () => {
  fs.writeFileSync(file + process.pid, JSON.stringify(state));
  fs.renameSync(file + process.pid, file);
};
const answer = (text) => { save(); console.log(text); process.exit(0); };
const fail = (text) => { save(); console.error(text); process.exit(1); };
const find = (ref) => (ref in state.images ? ref : state.names[ref]);
const { container } = state;
if (line.startsWith('compose ps')) answer(container ? 'app-1' : '');
if (line.startsWith('compose logs')) answer('what the app said');
if (line.startsWith('compose up')) {
  const id = find(/^APP_IMAGE=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))[1]);
  if (!id) fail('no such image');
  container.image = id;
  if (state.diesOnStart) { save(); process.kill(process.ppid, 'SIGKILL'); process.exit(1); }
  answer('');
}
if (line.startsWith('compose exec -T postgres')) {
  if (state.isDumpBroken) fail('no dump');
  answer('dump of ' + fs.readFileSync(0, 'utf8').trim());
}
if (args[0] === 'pull') {
  if (!state.published) fail('manifest unknown');
  state.names[args.at(-1)] = state.published;
  state.names['${REPOSITORY}@sha256:' + state.published] = state.published;
  answer('');
}
if (args[0] === 'tag') { state.names[args[2]] = find(args[1]); answer(''); }
if (line.startsWith('image rm')) { state.removed.push(find(args[2])); answer(''); }
if (line.startsWith('image inspect')) {
  const id = find(args.at(-1));
  if (!id) fail('no such image');
  answer(line.includes('RepoDigests') ? 'other/name@sha256:1\\n${REPOSITORY}@sha256:' + id : id);
}
if (args[0] === 'inspect') {
  if (line.includes('Health')) answer(state.images[container.image] ? 'healthy 0' : 'starting 3');
  if (line.includes('State.Status')) answer(container.status);
  if (line.includes('Labels')) answer(container.files);
  if (line.includes('Config.Env')) answer('DATABASE_URL=${DATABASE}\\nSTORAGE_DRIVER=local');
  if (line.includes('.Image')) answer(container.image);
}
fail('not expected: ' + line);
`;

/** A server that runs version `one`. `images` tells which versions become healthy. */
function server({ env = `UPDATE_IMAGE=${REPOSITORY}:main\nSECRET=a b$c\n`, ...changes } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'auto-update-')));
  const infra = join(home, 'infra');
  const bin = join(home, 'bin');
  const updates = join(home, 'updates');
  for (const folder of [infra, bin]) mkdirSync(folder);
  for (const name of ['auto-update.sh', 'backup.sh', 'docker-compose.yml'])
    copyFileSync(join(root, 'infra', name), join(infra, name));
  const settings = join(infra, '.env');
  writeFileSync(settings, env, { mode: 0o600 });
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER);
  chmodSync(join(bin, 'docker'), 0o755);
  const file = join(home, 'docker.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  const change = (values) => writeFileSync(file, JSON.stringify({ ...read(), ...values }));
  writeFileSync(file, '{}');
  change({
    images: { one: true, two: true, three: true, broken: false },
    names: {},
    published: 'two',
    container: { image: 'one', status: 'running', files: join(infra, 'docker-compose.yml') },
    removed: [],
    ...changes,
  });
  const run = () => {
    writeFileSync(`${file}.calls`, '');
    const { status, stdout, stderr } = spawnSync('bash', [join(infra, 'auto-update.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_DOCKER: file,
        UPDATE_DIR: updates,
        UPDATE_POLL: '0',
        UPDATE_TIMEOUT: '5',
        // Must not win over the version that the script chooses.
        APP_IMAGE: 'from-the-shell',
      },
    });
    const calls = readFileSync(`${file}.calls`, 'utf8').split('\n');
    return { status, output: stdout + stderr, calls, ...read() };
  };
  const backups = () =>
    existsSync(join(updates, 'backups')) ? readdirSync(join(updates, 'backups')) : [];
  return { run, change, backups, updates, settings, infra };
}

test('backs up, starts the new version and keeps the other settings', () => {
  const { run, backups, updates, settings } = server();
  const { status, output, container, calls, names } = run();
  assert.equal(status, 0, output);
  assert.equal(container.image, 'two');
  assert.equal(names['layerly:previous'], 'one');
  const dump = join(updates, 'backups', backups()[0], 'database.dump');
  assert.equal(readFileSync(dump, 'utf8'), `dump of ${DATABASE}\n`);
  assert.equal(statSync(dump).mode & 0o777, 0o600);
  const firstCall = (start) => calls.findIndex((call) => call.startsWith(start));
  assert.ok(firstCall('compose exec -T postgres') >= 0);
  assert.ok(firstCall('compose exec -T postgres') < firstCall('compose up'));
  assert.equal(
    readFileSync(settings, 'utf8'),
    `UPDATE_IMAGE=${REPOSITORY}:main\nSECRET=a b$c\nAPP_IMAGE=${REPOSITORY}@sha256:two\n`,
  );
  assert.equal(statSync(settings).mode & 0o777, 0o600);
  assert.doesNotMatch(output, /app:pass/);
});

test('does nothing when there is nothing new, or when it cannot be fetched', () => {
  const { run, change, backups } = server({ published: 'one' });
  const same = run();
  assert.equal(same.status, 0, same.output);
  assert.match(same.output, /Up to date/);
  change({ published: undefined });
  const missing = run();
  assert.equal(missing.status, 1);
  assert.equal(missing.container.image, 'one');
  assert.deepEqual(backups(), []);
});

test('goes back from a version that does not work, and waits for the next one', () => {
  const { run, change, backups } = server({ published: 'broken' });
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(failed.output, /what the app said/);
  assert.equal(failed.container.image, 'one');
  const waiting = run();
  assert.equal(waiting.status, 0, waiting.output);
  assert.ok(!waiting.calls.some((call) => call.startsWith('compose up')));
  assert.equal(backups().length, 1);
  change({ published: 'three' });
  const next = run();
  assert.equal(next.status, 0, next.output);
  assert.equal(next.container.image, 'three');
  assert.deepEqual(next.removed, ['broken']);
});

test('keeps one version to go back to and removes the ones before', () => {
  const { run, change } = server();
  run();
  change({ published: 'three' });
  const { output, removed, names } = run();
  assert.equal(names['layerly:previous'], 'two', output);
  assert.deepEqual(removed, ['one']);
});

test('changes nothing when the backup fails', () => {
  const { run, backups } = server({ isDumpBroken: true });
  const { status, output, container } = run();
  assert.equal(status, 1);
  assert.match(output, /backup did not work/);
  assert.equal(container.image, 'one');
  assert.deepEqual(backups(), []);
});

test('checks a version again after an interruption', () => {
  for (const [published, status, image] of [
    ['two', 0, 'two'],
    ['broken', 1, 'one'],
  ]) {
    const { run, change } = server({ published, diesOnStart: true });
    assert.equal(run().container.image, published);
    change({ diesOnStart: false });
    const after = run();
    assert.equal(after.status, status, after.output);
    assert.equal(after.container.image, image);
  }
});

test('leaves alone what is not the running app of this folder', () => {
  const app = (values) => ({ image: 'one', status: 'running', files: '', ...values });
  for (const [container, reason] of [
    [undefined, /No app was started/],
    [app({ files: '/srv/other/docker-compose.yml' }), /COMPOSE_FILE=\/srv\/other/],
  ]) {
    const { status, output, calls } = server({ container }).run();
    assert.equal(status, 1);
    assert.match(output, reason);
    assert.ok(!calls.some((call) => /^(pull|compose up)/.test(call)));
  }
  const stopped = server();
  const files = join(stopped.infra, 'docker-compose.yml');
  stopped.change({ container: app({ status: 'exited', files }) });
  assert.match(stopped.run().output, /is stopped/);
  assert.match(server({ env: 'A=1\n' }).run().output, /UPDATE_IMAGE is empty/);
});
