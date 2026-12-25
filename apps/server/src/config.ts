import { readFileSync } from 'node:fs';
import { z } from 'zod';

const MIN_CODE_LENGTH = 8;
const isOn = (value: string | undefined) => value === '1' || value === 'true';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4322),
  DATABASE_URL: z
    .string()
    .default('postgres://design_studio:design_studio@localhost:5433/design_studio'),
  DATA_DIR: z.string().default('./data'),
  TLS_CERT_FILE: z.string().optional(),
  TLS_KEY_FILE: z.string().optional(),
  ALLOWED_EMAIL_DOMAINS: z.string().default(''),
  ALLOW_SIGNUP: z.string().default('true'),
  SESSION_TTL_DAYS: z.coerce.number().positive().default(30),
  LOGIN_EMAIL_MAX: z.coerce.number().int().positive().default(5),
  LOGIN_IP_MAX: z.coerce.number().int().positive().default(20),
  LOGIN_WINDOW_MINUTES: z.coerce.number().positive().default(15),
  FEATURE_FLAGS: z.string().default(''),
  STATIC_DIR: z.string().optional(),
  /** The largest picture that can be placed on the canvas. */
  MAX_IMAGE_MB: z.coerce.number().positive().default(100),
  /** The largest PSD or PSB that can be uploaded. */
  MAX_PSD_MB: z.coerce.number().positive().default(1024),
  /** What reading one PSD may take. The container needs this on top of the server itself. */
  PSD_MEMORY_MB: z.coerce.number().positive().default(2048),
  SNAPSHOT_RETENTION_HOURS: z.coerce.number().positive().default(24),
  /** Where people open the app. The first address is the one in links. */
  APP_ORIGIN: z.string().optional(),
  /** More addresses people use, separated by commas, for example the one of a reverse proxy. */
  PUBLIC_ORIGIN: z.string().default(''),
  /** Everyone who signs up has to enter this code. Empty means that it is not needed. */
  SIGNUP_CODE: z
    .string()
    .trim()
    .default('')
    .refine((code) => !code || code.length >= MIN_CODE_LENGTH, {
      message: `SIGNUP_CODE needs at least ${MIN_CODE_LENGTH} characters`,
    }),
  /** Take the address of visitors from a proxy on this computer. Never set it without a proxy. */
  TRUST_PROXY: z.string().default('false'),
  DEMO_AUTO_LOGIN: z.string().optional(),
  /** Set on the demo people at every start. Ignored without DEMO_AUTO_LOGIN. */
  DEMO_PASSWORD: z.string().min(8).optional(),
});
export type ServerConfig = z.infer<typeof envSchema> & {
  allowedDomains: string[];
  featureFlags: string[];
  /** Every address the app may be opened at. Empty means any. */
  origins: string[];
  /** The address in links for other people: the public one if there is one. */
  shareOrigin?: string;
  trustProxy: boolean;
};

function originList(text: string): string[] {
  return text
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const url = URL.canParse(value) ? new URL(value) : undefined;
      if (!url || !/^https?:$/.test(url.protocol) || url.pathname !== '/' || url.search)
        throw new Error(`"${value}" is not an address like https://design.example.com`);
      return url.origin;
    });
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = envSchema.parse(env);
  const allowedDomains = parsed.ALLOWED_EMAIL_DOMAINS.split(',')
    .map((value: string) => value.trim().toLowerCase())
    .filter(Boolean);
  const featureFlags = parsed.FEATURE_FLAGS.split(',')
    .map((value: string) => value.trim())
    .filter(Boolean);
  const demoAutoLogin = isOn(parsed.DEMO_AUTO_LOGIN);
  const ownOrigins = originList(parsed.APP_ORIGIN ?? '');
  const publicOrigins = originList(parsed.PUBLIC_ORIGIN);
  if (demoAutoLogin && parsed.NODE_ENV !== 'development')
    throw new Error('DEMO_AUTO_LOGIN=1 is only allowed when NODE_ENV=development');
  if (parsed.NODE_ENV !== 'development' && (!parsed.TLS_CERT_FILE || !parsed.TLS_KEY_FILE))
    throw new Error('TLS_CERT_FILE and TLS_KEY_FILE are required outside development');
  return {
    ...parsed,
    ALLOW_SIGNUP: parsed.ALLOW_SIGNUP === 'false' || parsed.ALLOW_SIGNUP === '0' ? 'false' : 'true',
    DEMO_AUTO_LOGIN: demoAutoLogin ? '1' : undefined,
    allowedDomains,
    featureFlags,
    origins: [...new Set([...ownOrigins, ...publicOrigins])],
    // The demo can only be opened on this computer, where each browser keeps to its own address.
    shareOrigin: demoAutoLogin ? undefined : (publicOrigins[0] ?? ownOrigins[0]),
    trustProxy: isOn(parsed.TRUST_PROXY),
  };
}
export function tlsOptions(config: ServerConfig): { cert: Buffer; key: Buffer } | undefined {
  if (!config.TLS_CERT_FILE || !config.TLS_KEY_FILE) return undefined;
  return { cert: readFileSync(config.TLS_CERT_FILE), key: readFileSync(config.TLS_KEY_FILE) };
}
