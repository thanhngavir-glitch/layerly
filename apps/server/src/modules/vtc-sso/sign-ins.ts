import { randomBytes } from 'node:crypto';

const LIFE_MS = 600_000;
const MOST = 10_000;

export type SignIn = { next?: string; expiresAt: number };

/**
 * The sign-ins that are on their way to the SSO, each under a nonce that works once. They are kept in
 * memory, so after a restart such a sign-in has to start again.
 */
export class SignIns {
  private readonly waiting = new Map<string, SignIn>();

  /** Returns the nonce, or nothing when too many are on their way. */
  start(next: string | undefined): string | undefined {
    const now = Date.now();
    if (this.waiting.size >= MOST)
      for (const [nonce, { expiresAt }] of this.waiting)
        if (expiresAt <= now) this.waiting.delete(nonce);
    if (this.waiting.size >= MOST) return undefined;
    const nonce = randomBytes(24).toString('base64url');
    this.waiting.set(nonce, { next, expiresAt: now + LIFE_MS });
    return nonce;
  }

  take(nonce: string): SignIn | undefined {
    const signIn = this.waiting.get(nonce);
    this.waiting.delete(nonce);
    return signIn && signIn.expiresAt > Date.now() ? signIn : undefined;
  }
}
