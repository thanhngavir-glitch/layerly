import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, asc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { passwordResetTokens, sessions, users, type TeamRole } from '../../db/schema.js';
import { LoginRateLimiter } from './rate-limit.js';
import { hashPassword, verifyPassword } from './password.js';
import type { ServerConfig } from '../../config.js';
import { roleOf, type AccountRole } from '../permissions/index.js';
export type AuthFailure =
  | 'invalid-password'
  | 'rate-limited'
  | 'signup-disabled'
  | 'wrong-code'
  | 'email-used'
  | 'name-used'
  | 'invalid-email'
  | 'password-too-short'
  | 'disabled'
  | 'vtc-conflict'
  | 'admin-last';
export type AccountSummary = Pick<
  typeof users.$inferSelect,
  'id' | 'email' | 'name' | 'disabled' | 'isAdmin' | 'createdAt'
> & { role: AccountRole };
export const MIN_PASSWORD_LENGTH = 8;
/** The form of a name that is stored, so that the same letters are always the same signs. */
export const storedName = (name: string) => name.normalize('NFC').trim().slice(0, 120);
/** Two names are the same when these forms of them are. The database may not know all capitals. */
const comparedName = (name: string) => name.normalize('NFC').trim().toLowerCase();
/** What each of the demo people is, so that every role can be tried. */
const DEMO_ROLES: readonly AccountRole[] = ['admin', 'boss', 'lead', 'dev', 'art'];
const SIGNUPS_PER_ADDRESS = 5;
const SIGNUP_WINDOW_MS = 3_600_000;
const RESET_LINK_TTL_MS = 24 * 3_600_000;
/** Serialises every change that decides who is an administrator. */
const lockAdmins = sql`SELECT pg_advisory_xact_lock(918273645)`;
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Whoever gets an account while there is no administrator becomes one. Ask under `lockAdmins`. */
const lacksAdmin = async (tx: Transaction) =>
  (await tx.select({ id: users.id }).from(users).where(eq(users.isAdmin, true)).limit(1)).length ===
  0;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export type AuthResult =
  | { user: typeof users.$inferSelect; token: string }
  | { error: AuthFailure };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export class AuthService {
  readonly limiter: LoginRateLimiter;
  readonly signupLimiter: LoginRateLimiter;
  readonly codeLimiter: LoginRateLimiter;
  constructor(
    private readonly db: Database,
    private readonly config: ServerConfig,
    _logger?: unknown,
  ) {
    void _logger;
    const window = config.LOGIN_WINDOW_MINUTES * 60_000;
    this.limiter = new LoginRateLimiter(config.LOGIN_EMAIL_MAX, config.LOGIN_IP_MAX, window);
    this.codeLimiter = new LoginRateLimiter(Infinity, config.LOGIN_IP_MAX, window);
    this.signupLimiter = new LoginRateLimiter(Infinity, SIGNUPS_PER_ADDRESS, SIGNUP_WINDOW_MS);
  }
  private validEmail(input: string): string | undefined {
    const email = input.trim().toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (
      !emailPattern.test(email) ||
      (this.config.allowedDomains.length > 0 && !this.config.allowedDomains.includes(domain))
    )
      return undefined;
    return email;
  }
  private async session(user: typeof users.$inferSelect): Promise<AuthResult> {
    const token = randomBytes(32).toString('base64url');
    await this.db
      .insert(sessions)
      .values({
        tokenHash: sha256(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + this.config.SESSION_TTL_DAYS * 86_400_000),
      });
    return { user, token };
  }
  /** Comparing hashes takes the same time however much of the code is right. */
  private checkCode(code: string, ip: string): AuthFailure | undefined {
    const wanted = this.config.SIGNUP_CODE;
    if (!wanted) return undefined;
    if (!this.codeLimiter.tryStart('', ip)) return 'rate-limited';
    const hash = (value: string) => createHash('sha256').update(value).digest();
    if (timingSafeEqual(hash(code.trim()), hash(wanted))) {
      this.codeLimiter.release('', ip);
      return undefined;
    }
    this.codeLimiter.recordFailure('', ip);
    return 'wrong-code';
  }
  async signup(
    emailInput: string,
    nameInput: string,
    password: string,
    ip: string,
    code = '',
  ): Promise<AuthResult | { error: AuthFailure }> {
    if (this.config.ALLOW_SIGNUP !== 'true') return { error: 'signup-disabled' };
    // First, so that nobody without the code learns which emails have an account.
    const refused = this.checkCode(code, ip);
    if (refused) return { error: refused };
    const email = this.validEmail(emailInput);
    if (!email) return { error: 'invalid-email' };
    if (password.length < MIN_PASSWORD_LENGTH) return { error: 'password-too-short' };
    // A whole team can share one address, and only invited people get past the code.
    const isLimited = !this.config.SIGNUP_CODE;
    if (isLimited && !this.signupLimiter.tryStart(email, ip)) return { error: 'rate-limited' };
    try {
      const passwordHash = await hashPassword(password);
      const result: { user?: typeof users.$inferSelect; error?: AuthFailure } =
        await this.db.transaction(async (tx) => {
          await tx.execute(lockAdmins);
          const exists = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, email))
            .limit(1);
          if (exists[0]) return { error: 'email-used' as const };
          const name = storedName(nameInput) || storedName(email.split('@')[0]!);
          const wanted = comparedName(name);
          const taken = await tx.select({ name: users.name }).from(users);
          if (taken.some((other) => comparedName(other.name) === wanted))
            return { error: 'name-used' as const };
          const inserted = await tx
            .insert(users)
            .values({
              email,
              name,
              passwordHash,
              isAdmin: await lacksAdmin(tx),
            })
            .returning();
          return inserted[0] ? { user: inserted[0] } : { error: 'invalid-password' as const };
        });
      if (!result.user) return { error: result.error ?? 'invalid-password' };
      return this.session(result.user);
    } finally {
      // Every attempt counts, or one address could create accounts without limit.
      if (isLimited) this.signupLimiter.recordFailure(email, ip);
    }
  }
  async login(emailInput: string, password: string, ip: string): Promise<AuthResult> {
    const email = emailInput.trim().toLowerCase();
    if (!this.limiter.tryStart(email, ip)) return { error: 'rate-limited' };
    try {
      const user = (await this.db.select().from(users).where(eq(users.email, email)).limit(1))[0];
      // Hash something even without an account, so timing does not reveal which emails exist.
      const valid = await verifyPassword(password, user?.passwordHash ?? (await placeholderHash()));
      if (!valid || !user?.passwordHash || user.disabled) {
        this.limiter.recordFailure(email, ip);
        return { error: 'invalid-password' };
      }
      this.limiter.succeed(email, ip);
      return this.session(user);
    } catch (error) {
      this.limiter.release(email, ip);
      throw error;
    }
  }
  /**
   * Opens the account of somebody whom the SSO of VTC has checked, by their user ID there, else by
   * their email. `joined` says that a password account became this person's.
   */
  async signInWithVtc({
    vtcUserId,
    email,
  }: {
    vtcUserId: string;
    email: string;
  }): Promise<
    | { user: typeof users.$inferSelect; token: string; joined: boolean }
    | { error: AuthFailure }
  > {
    type Found = { error: AuthFailure } | { user: typeof users.$inferSelect; joined: boolean };
    const found = await this.db.transaction(async (tx): Promise<Found> => {
      // The same lock as for a sign-up, so that two first sign-ins make one account.
      await tx.execute(lockAdmins);
      const by = async (column: typeof users.vtcUserId | typeof users.email, value: string) =>
        (await tx.select().from(users).where(eq(column, value)).limit(1))[0];
      const known = await by(users.vtcUserId, vtcUserId);
      const account = known ?? (await by(users.email, email));
      if (account?.disabled) return { error: 'disabled' };
      if (known) return { user: known, joined: false };
      if (!account) {
        const name = storedName(email.split('@')[0]!);
        const isAdmin = await lacksAdmin(tx);
        const inserted = await tx
          .insert(users)
          .values({ email, name, vtcUserId, isAdmin })
          .returning();
        return { user: inserted[0]!, joined: false };
      }
      if (account.vtcUserId) return { error: 'vtc-conflict' };
      // Whoever made the password account may not be the owner of the email, so nothing that they
      // hold keeps working.
      const joined = await tx
        .update(users)
        .set({
          vtcUserId,
          passwordHash: null,
          isAdmin: account.isAdmin || (await lacksAdmin(tx)),
        })
        .where(eq(users.id, account.id))
        .returning();
      await tx.delete(sessions).where(eq(sessions.userId, account.id));
      await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, account.id));
      return { user: joined[0]!, joined: true };
    });
    if ('error' in found) return found;
    const session = await this.session(found.user);
    return 'error' in session ? session : { ...session, joined: found.joined };
  }
  async demoLogin(index: number): Promise<AuthResult> {
    const user = await this.demoUser(Math.min(DEMO_ROLES.length, Math.max(1, Math.floor(index) || 1)));
    return user.disabled ? { error: 'disabled' } : this.session(user);
  }
  /** Creates the demo people with their roles and lets them use the login form with this password. */
  async setDemoPassword(password: string): Promise<void> {
    const passwordHash = await hashPassword(password);
    for (const [index, role] of DEMO_ROLES.entries()) {
      const { id } = await this.demoUser(index + 1);
      const change = { passwordHash, ...columnsOf(role) };
      await this.db.update(users).set(change).where(eq(users.id, id));
    }
  }
  private async demoUser(index: number): Promise<typeof users.$inferSelect> {
    const email = `demo${index}@example.com`;
    const columns = columnsOf(DEMO_ROLES[index - 1]!);
    await this.renameDemoUser(index, email);
    await this.db
      .insert(users)
      .values({ email, name: `Demo ${index}`, ...columns })
      .onConflictDoNothing();
    if (columns.isAdmin) await this.db.update(users).set(columns).where(eq(users.email, email));
    const user = (await this.db.select().from(users).where(eq(users.email, email)).limit(1))[0];
    if (!user) throw new Error('User creation failed');
    return user;
  }
  /** Demos used other addresses before. The same person goes on, with all of their files. */
  private async renameDemoUser(index: number, email: string): Promise<void> {
    const known = sql`EXISTS (SELECT 1 FROM ${users} WHERE ${users.email} = ${email})`;
    const old = sql`(SELECT ${users.id} FROM ${users} WHERE ${users.name} = ${`Demo ${index}`} AND ${users.email} LIKE ${`demo${index}@%`} ORDER BY ${users.createdAt} LIMIT 1)`;
    await this.db
      .update(users)
      .set({ email })
      .where(and(sql`NOT ${known}`, sql`${users.id} = ${old}`));
  }
  async getSession(token: string | undefined): Promise<typeof users.$inferSelect | undefined> {
    if (!token) return undefined;
    const hash = sha256(token);
    const rows = await this.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, new Date())))
      .limit(1);
    const user = rows[0]?.user;
    return user && !user.disabled ? user : undefined;
  }
  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, sha256(token)));
  }
  /** Changes the password and signs out every session except the one that asked. */
  async changePassword(
    userId: string,
    currentPassword: string,
    password: string,
    currentToken: string,
  ): Promise<boolean> {
    const user = (await this.db.select().from(users).where(eq(users.id, userId)).limit(1))[0];
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) return false;
    const passwordHash = await hashPassword(password);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
      await tx
        .delete(sessions)
        .where(and(eq(sessions.userId, userId), ne(sessions.tokenHash, sha256(currentToken))));
    });
    return true;
  }
  /** Issues a link and withdraws the links issued before it. */
  async createResetToken(
    targetId: string,
  ): Promise<{ token: string; expiresAt: Date } | undefined> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + RESET_LINK_TTL_MS);
    return this.db.transaction(async (tx) => {
      const target = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, targetId))
        .for('update');
      if (!target[0]) return undefined;
      await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, targetId));
      await tx
        .insert(passwordResetTokens)
        .values({ userId: targetId, tokenHash: sha256(token), expiresAt });
      return { token, expiresAt };
    });
  }
  /** Returns the id of the user whose password was set, or nothing for an unusable link. */
  async resetPassword(token: string, password: string): Promise<string | undefined> {
    const usable = and(
      eq(passwordResetTokens.tokenHash, sha256(token)),
      gt(passwordResetTokens.expiresAt, new Date()),
      isNull(passwordResetTokens.usedAt),
    );
    const known = await this.db
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(usable)
      .limit(1);
    if (!known[0]) return undefined;
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (tx) => {
      const claimed = await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(usable)
        .returning({ userId: passwordResetTokens.userId });
      const userId = claimed[0]?.userId;
      if (!userId) return undefined;
      await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
      await tx.delete(sessions).where(eq(sessions.userId, userId));
      return userId;
    });
  }
  async listUsers(): Promise<AccountSummary[]> {
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        disabled: users.disabled,
        isAdmin: users.isAdmin,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.createdAt), asc(users.id));
    return rows.map((user) => ({ ...user, role: roleOf(user) }));
  }
  async find(id: string): Promise<typeof users.$inferSelect | undefined> {
    return (await this.db.select().from(users).where(eq(users.id, id)).limit(1))[0];
  }
  async setAdmin(targetId: string, isAdmin: boolean): Promise<boolean> {
    return this.updateAccount(targetId, { isAdmin });
  }
  async setRole(targetId: string, role: AccountRole): Promise<boolean> {
    return this.updateAccount(targetId, columnsOf(role));
  }
  async setDisabled(targetId: string, disabled: boolean): Promise<boolean> {
    return this.updateAccount(targetId, { disabled });
  }
  /** Refuses a change that would leave no active administrator. */
  private async updateAccount(
    targetId: string,
    change: { isAdmin?: boolean; role?: TeamRole; disabled?: boolean },
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(lockAdmins);
      const target = (await tx.select().from(users).where(eq(users.id, targetId)).limit(1))[0];
      if (!target) return false;
      const wasActiveAdmin = target.isAdmin && !target.disabled;
      const next = { ...target, ...change };
      if (wasActiveAdmin && (!next.isAdmin || next.disabled)) {
        const others = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.isAdmin, true), eq(users.disabled, false), ne(users.id, targetId)))
          .limit(1);
        if (!others[0]) return false;
      }
      await tx.update(users).set(change).where(eq(users.id, targetId));
      if (change.disabled) await tx.delete(sessions).where(eq(sessions.userId, targetId));
      return true;
    });
  }
}
/** How a role is stored. Earlier releases only know `isAdmin`, so that stays a column of its own. */
const columnsOf = (role: AccountRole): { isAdmin: boolean; role?: TeamRole } =>
  role === 'admin' ? { isAdmin: true } : { isAdmin: false, role };
let placeholder: Promise<string> | undefined;
function placeholderHash(): Promise<string> {
  placeholder ??= hashPassword(randomBytes(16).toString('hex'));
  return placeholder;
}
export function authFailureStatus(error: AuthFailure): { status: number; message: string } {
  if (error === 'rate-limited')
    return { status: 429, message: 'Too many attempts, try again later' };
  if (error === 'signup-disabled') return { status: 403, message: 'Sign up is disabled' };
  if (error === 'wrong-code')
    return { status: 403, message: 'This invite code is not right. Ask an admin for the current one.' };
  if (error === 'email-used') return { status: 409, message: 'Email is already in use' };
  if (error === 'name-used')
    return { status: 409, message: 'This name is taken. Use the name that your admin gave you.' };
  if (error === 'invalid-email') return { status: 400, message: 'Enter a valid email address' };
  if (error === 'password-too-short')
    return {
      status: 400,
      message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
    };
  if (error === 'admin-last') return { status: 409, message: 'The last admin cannot be removed' };
  return { status: 401, message: 'Email or password is incorrect' };
}
