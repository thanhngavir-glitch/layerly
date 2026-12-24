type Bucket = { failures: number; inFlight: number; expiresAt: number };
export class LoginRateLimiter {
  private readonly byEmail = new Map<string, Bucket>();
  private readonly byIp = new Map<string, Bucket>();
  constructor(private readonly maxEmail: number, private readonly maxIp: number, private readonly windowMs: number) {}
  isBlocked(email: string, ip: string, now = Date.now()): boolean { return this.used(this.byEmail, email, now) >= this.maxEmail || this.used(this.byIp, ip, now) >= this.maxIp; }
  tryStart(email: string, ip: string, now = Date.now()): boolean {
    if (this.isBlocked(email, ip, now)) return false;
    this.incrementInFlight(this.byEmail, email, now);
    this.incrementInFlight(this.byIp, ip, now);
    return true;
  }
  recordFailure(email: string, ip: string, now = Date.now()): void { this.increment(this.byEmail, email, now); this.increment(this.byIp, ip, now); }
  release(email: string, ip: string, now = Date.now()): void { this.decrementInFlight(this.byEmail, email, now); this.decrementInFlight(this.byIp, ip, now); }
  /** A successful login forgives the email, but the address keeps its failure count. */
  succeed(email: string, ip: string, now = Date.now()): void { this.byEmail.delete(email); this.decrementInFlight(this.byIp, ip, now); }
  private used(map: Map<string, Bucket>, key: string, now: number): number { const bucket = map.get(key); if (!bucket || bucket.expiresAt <= now) { map.delete(key); return 0; } return bucket.failures + bucket.inFlight; }
  private incrementInFlight(map: Map<string, Bucket>, key: string, now: number): void { const current = map.get(key); if (!current || current.expiresAt <= now) map.set(key, { failures: 0, inFlight: 1, expiresAt: now + this.windowMs }); else current.inFlight += 1; }
  private increment(map: Map<string, Bucket>, key: string, now: number): void { const current = map.get(key); if (!current || current.expiresAt <= now) map.set(key, { failures: 1, inFlight: 0, expiresAt: now + this.windowMs }); else { current.inFlight = Math.max(0, current.inFlight - 1); current.failures += 1; } }
  private decrementInFlight(map: Map<string, Bucket>, key: string, now: number): void { const current = map.get(key); if (!current || current.expiresAt <= now) { map.delete(key); return; } current.inFlight = Math.max(0, current.inFlight - 1); if (current.failures === 0 && current.inFlight === 0) map.delete(key); }
}
