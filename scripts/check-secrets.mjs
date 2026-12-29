import { spawnSync } from 'node:child_process';

/** Looks at everything git would commit, and stops when there is something that must stay private. */
const SECRETS = {
  'a private key': '-----BEGIN [A-Z ]*PRIVATE KEY',
  'an AWS key': '(^|[^A-Z0-9])(AKIA|ASIA)[A-Z0-9]{16}([^A-Z0-9]|$)',
  'a GitHub token': '(gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{50})',
  'a password in the address of a database': 'postgres(ql)?://[^:@/ ]+:[A-Za-z0-9%_-]{8,}@',
};
const PRIVATE_FILE = /(^|\/)(\.env(\..+)?|id_(rsa|ed25519|ecdsa)|[^/]+\.(pem|key|p12|pfx))$/;
const EXAMPLE = /(^|\/)\.env\.example$/;
/** Examples name these, and everybody fills them in at home. */
const FILLED_IN =
  '^(DATABASE_URL|TEST_POSTGRES_URL|SIGNUP_CODE|PUBLIC_ORIGIN|S3_ENDPOINT|S3_BUCKET|[A-Z0-9_]*(PASSWORD|SECRET|PRIVATE_KEY|ACCESS_KEY|ACCESS_KEY_ID|TOKEN|ROOT_USER))=.*[^[:space:]]';

function git(...args) {
  const { status, stdout, stderr } = spawnSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  // Finding nothing is an answer as well.
  if (status !== 0 && !(args[0] === 'grep' && status === 1)) throw new Error(stderr);
  return stdout;
}
/** Places only: showing what was found would put it into a log. */
const places = (pattern, files = []) =>
  git('grep', '--cached', '-I', '-n', '-z', '-E', '-e', pattern, '--', ...files)
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\0').slice(0, 2).join(':'));

const files = git('ls-files', '-z').split('\0').filter(Boolean);
const examples = files.filter((file) => EXAMPLE.test(file));
const problems = [
  ...files
    .filter((file) => PRIVATE_FILE.test(file) && !EXAMPLE.test(file))
    .map((file) => `${file} is a private file`),
  ...Object.entries(SECRETS).flatMap(([name, pattern]) =>
    places(pattern).map((place) => `${place} looks like ${name}`),
  ),
  ...(examples.length > 0 ? places(FILLED_IN, examples) : []).map(
    (place) => `${place} has a value that everybody has to fill in at home`,
  ),
];
if (problems.length > 0) {
  console.error(['This must not be in git:', ...problems.map((each) => `  ${each}`)].join('\n'));
  console.error('Take it out with `git rm --cached`, and replace every key that was pushed before.');
  process.exit(1);
}
console.log(`No secrets in ${files.length} files.`);
