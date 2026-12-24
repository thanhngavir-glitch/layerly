import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { Database } from '../../db/index.js';
import { sessions, users } from '../../db/schema.js';
import { LoginRateLimiter } from './rate-limit.js';
import { probeSmtpPassword } from './smtp.js';
import type { ServerConfig } from '../../config.js';
import type { Logger } from 'pino';

export type AuthFailure = 'invalid-email' | 'rate-limited' | 'invalid-password' | 'mail-untrusted' | 'mail-hostname' | 'mail-unavailable' | 'disabled';
export class AuthService {
  readonly limiter: LoginRateLimiter;
  constructor(private readonly db: Database, private readonly config: ServerConfig, private readonly logger: Pick<Logger, 'error'>) { this.limiter = new LoginRateLimiter(config.LOGIN_EMAIL_MAX, config.LOGIN_IP_MAX, config.LOGIN_WINDOW_MINUTES * 60_000); }
  async login(emailInput: string, password: string, ip: string): Promise<{ user: typeof users.$inferSelect; token: string } | { error: AuthFailure }> {
    const email = emailInput.trim().toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (!email.includes('@') || !this.config.allowedDomains.includes(domain)) return { error: 'invalid-email' };
    if (!this.limiter.tryStart(email, ip)) return { error: 'rate-limited' };
    const result = await probeSmtpPassword({ host: this.config.MAIL_SMTP_HOST, port: this.config.MAIL_SMTP_PORT, email, password, fingerprint: this.config.MAIL_TLS_FINGERPRINT, timeoutMs: this.config.MAIL_PROBE_TIMEOUT_MS, logger: this.logger });
    if (!result.ok) {
      if (result.reason === 'tls-untrusted') { this.limiter.release(email, ip); return { error: 'mail-untrusted' }; }
      if (result.reason === 'tls-hostname') { this.limiter.release(email, ip); return { error: 'mail-hostname' }; }
      if (result.reason === 'invalid-password') { this.limiter.recordFailure(email, ip); return { error: 'invalid-password' }; }
      this.limiter.release(email, ip);
      return { error: 'mail-unavailable' };
    }
    this.limiter.clear(email, ip);
    const existing = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    let user = existing[0];
    if (user?.disabled) return { error: 'disabled' };
    if (!user) { const inserted = await this.db.insert(users).values({ email, name: email.split('@')[0] ?? email }).returning(); user = inserted[0]; }
    if (!user) throw new Error('User creation failed');
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + this.config.SESSION_TTL_DAYS * 86_400_000);
    await this.db.insert(sessions).values({ tokenHash, userId: user.id, expiresAt });
    return { user, token };
  }
  async getSession(token: string | undefined): Promise<typeof users.$inferSelect | undefined> {
    if (!token) return undefined;
    const hash = createHash('sha256').update(token).digest('hex');
    const rows = await this.db.select({ user: users }).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, new Date()))).limit(1);
    const user = rows[0]?.user;
    return user && !user.disabled ? user : undefined;
  }
  async logout(token: string | undefined): Promise<void> { if (!token) return; const hash = createHash('sha256').update(token).digest('hex'); await this.db.delete(sessions).where(eq(sessions.tokenHash, hash)); }
}

export function authFailureStatus(error: AuthFailure): { status: number; message: string } {
  if (error === 'rate-limited') return { status: 429, message: 'Quá nhiều lần đăng nhập, hãy thử lại sau' };
  if (error === 'invalid-password') return { status: 401, message: 'Email hoặc mật khẩu không đúng' };
  if (error === 'mail-untrusted' || error === 'mail-hostname') return { status: 503, message: 'Máy chủ mail chưa được xác thực, hãy báo admin' };
  if (error === 'disabled') return { status: 403, message: 'Tài khoản đã bị khóa' };
  if (error === 'invalid-email') return { status: 403, message: 'Email không thuộc miền công ty' };
  return { status: 503, message: 'Không thể xác thực với máy chủ mail' };
}
