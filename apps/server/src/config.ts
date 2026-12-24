import { readFileSync } from 'node:fs';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4322),
  DATABASE_URL: z.string().default('postgres://design_studio:design_studio@localhost:5433/design_studio'),
  DATA_DIR: z.string().default('./data'),
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  ALLOWED_EMAIL_DOMAINS: z.string().default('company.invalid'),
  MAIL_SMTP_HOST: z.string().default('smtp.company.invalid'),
  MAIL_SMTP_PORT: z.coerce.number().int().positive().default(587),
  MAIL_TLS_FINGERPRINT: z.string().default(''),
  SESSION_TTL_DAYS: z.coerce.number().positive().default(30),
  LOGIN_EMAIL_MAX: z.coerce.number().int().positive().default(5),
  LOGIN_IP_MAX: z.coerce.number().int().positive().default(20),
  LOGIN_WINDOW_MINUTES: z.coerce.number().positive().default(15),
  FEATURE_FLAGS: z.string().default(''),
  STATIC_DIR: z.string().optional(),
  MAIL_PROBE_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  SNAPSHOT_RETENTION_HOURS: z.coerce.number().positive().default(24),
  APP_ORIGIN: z.string().optional(),
});
export type ServerConfig = z.infer<typeof envSchema> & { allowedDomains: string[]; featureFlags: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = envSchema.parse(env);
  const allowedDomains = parsed.ALLOWED_EMAIL_DOMAINS.split(',').map((value: string) => value.trim().toLowerCase()).filter(Boolean);
  const featureFlags = parsed.FEATURE_FLAGS.split(',').map((value: string) => value.trim()).filter(Boolean);
  if (parsed.NODE_ENV !== 'development' && (!parsed.TLS_CERT_FILE || !parsed.TLS_KEY_FILE)) throw new Error('TLS_CERT_FILE and TLS_KEY_FILE are required outside development');
  return { ...parsed, allowedDomains, featureFlags };
}

export function tlsOptions(config: ServerConfig): { cert: Buffer; key: Buffer } | undefined {
  if (!config.TLS_CERT_FILE || !config.TLS_KEY_FILE) return undefined;
  return { cert: readFileSync(config.TLS_CERT_FILE), key: readFileSync(config.TLS_KEY_FILE) };
}
