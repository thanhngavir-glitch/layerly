import { randomBytes, scrypt as nodeScrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(
  nodeScrypt as unknown as (
    password: string,
    salt: Buffer,
    keylen: number,
    options: object,
    callback: (error: Error | null, derivedKey: Buffer) => void,
  ) => void,
);
const N = 2 ** 17;
const R = 8;
const P = 1;
const MAXMEM = 256 * 1024 * 1024;
const MAX_CONCURRENT = 4;
let inFlight = 0;
const waiters: Array<() => void> = [];
async function acquire(): Promise<void> {
  if (inFlight < MAX_CONCURRENT) {
    inFlight += 1;
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
  inFlight += 1;
}
function release(): void {
  inFlight -= 1;
  waiters.shift()?.();
}
export async function hashPassword(password: string): Promise<string> {
  await acquire();
  try {
    const salt = randomBytes(16);
    const key = (await scrypt(password, salt, 64, { N, r: R, p: P, maxmem: MAXMEM })) as Buffer;
    return `scrypt$${N}$${R}$${P}$${salt.toString('base64url')}$${key.toString('base64url')}`;
  } finally {
    release();
  }
}
export async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  if (!encoded) return false;
  const [, n, r, p, saltText, keyText] = encoded.split('$');
  if (!n || !r || !p || !saltText || !keyText) return false;
  await acquire();
  try {
    const expected = Buffer.from(keyText, 'base64url');
    const actual = (await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: MAXMEM,
    })) as Buffer;
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } finally {
    release();
  }
}
