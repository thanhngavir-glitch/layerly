import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { S3Settings } from './storage/s3.js';

const MIN_CODE_LENGTH = 8;
const isOn = (value: string | undefined) => value === '1' || value === 'true';
/** Files with settings often have the name of a variable and nothing after it. */
const orEmpty = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);
const FOLDERS = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*\/?$/;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(4322),
  DATABASE_URL: orEmpty(
    z
      .string('is required, for example in .env')
      .refine((value) => /^postgres(ql)?:/.test(value) && URL.canParse(value), {
        message: 'is not an address like postgres://name@host:5432/database',
      }),
  ),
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
  /** Where files are kept: `local` is the data folder, `s3` is a bucket. */
  STORAGE_DRIVER: orEmpty(z.enum(['local', 's3']).default('local')),
  /** The address of a service that works like S3. Empty for AWS itself. */
  S3_ENDPOINT: orEmpty(z.url({ protocol: /^https?$/, error: 'is not an http address' }).optional()),
  S3_REGION: orEmpty(z.string().default('us-east-1')),
  S3_BUCKET: orEmpty(z.string().optional()),
  /** A folder in the bucket, so that several apps can share one. */
  S3_PREFIX: orEmpty(z.string().regex(FOLDERS, 'is not the name of a folder').optional()),
  S3_ACCESS_KEY_ID: orEmpty(z.string().optional()),
  S3_SECRET_ACCESS_KEY: orEmpty(z.string().optional()),
  /** For MinIO and others that do not give every bucket an address of its own. */
  S3_FORCE_PATH_STYLE: z.string().default('false'),
  /** How much of the disk copies of files from S3 may take. */
  S3_CACHE_MB: orEmpty(z.coerce.number().nonnegative().default(2048)),
  /** The largest picture that can be placed on the canvas. */
  MAX_IMAGE_MB: z.coerce.number().positive().default(100),
  /** The largest PSD or PSB that can be uploaded. */
  MAX_PSD_MB: z.coerce.number().positive().default(1024),
  /** What reading one PSD may take. The container needs this on top of the server itself. */
  PSD_MEMORY_MB: z.coerce.number().positive().default(2048),
  /** How many versions of one PSD stay in the library. */
  PSD_VERSIONS_KEEP: orEmpty(z.coerce.number().int().positive().default(20)),
  /** How long a version of a PSD stays that is not the current one. */
  PSD_VERSIONS_DAYS: orEmpty(z.coerce.number().positive().default(90)),
  /** How long the other versions of a PSD stay after somebody picked one. */
  PSD_PICK_DAYS: orEmpty(z.coerce.number().positive().default(3)),
  /** How long somebody counts as editing a PSD after they started or saved last. */
  PSD_EDIT_MINUTES: orEmpty(z.coerce.number().positive().default(120)),
  /**
   * Folders with the fonts of the PSDs, separated by commas. Without it, those of the system are
   * used on macOS and none elsewhere.
   */
  FONT_DIRS: z.string().default(''),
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
      message: `needs at least ${MIN_CODE_LENGTH} characters`,
    }),
  /** Sign-in with the SSO of VTC. All three or none of them. */
  VTC_SSO_BASE_URL: orEmpty(z.string().optional()),
  VTC_SSO_SERVICE_ID: orEmpty(z.string().optional()),
  VTC_SSO_PRIVATE_KEY: orEmpty(z.string().optional()),
  /** Encrypts the keys of plugins such as Plane. Without it no plugin can be connected. */
  PLUGIN_KEY_SECRET: orEmpty(
    z
      .string()
      .regex(/^[0-9a-f]{64}$/i, 'is not 64 hexadecimal digits')
      .optional(),
  ),
  /** Take the address of visitors from a proxy on this computer. Never set it without a proxy. */
  TRUST_PROXY: z.string().default('false'),
  DEMO_AUTO_LOGIN: z.string().optional(),
  /** Set on the demo people at every start. Ignored without DEMO_AUTO_LOGIN. */
  DEMO_PASSWORD: z.string().min(8).optional(),
});
/** Everything that can be set, for checking that the examples are complete. */
export const SETTING_NAMES = Object.keys(envSchema.shape);
type Settings = z.infer<typeof envSchema>;
export type ServerConfig = Settings & {
  allowedDomains: string[];
  featureFlags: string[];
  /** Every address the app may be opened at. Empty means any. */
  origins: string[];
  /** The address in links for other people: the public one if there is one. */
  shareOrigin?: string;
  trustProxy: boolean;
  /** Folders with fonts. Empty for those of the system. */
  fontFolders: string[];
  /** Only there when files are kept in S3. */
  s3?: S3Settings;
  /** Only there when people can sign in with VTC. */
  vtcSso?: { baseUrl: string; serviceId: string; privateKey: string };
};

/** Settings that do not work. The message names them and never repeats their values. */
export class ConfigError extends Error {}

function originList(name: string, text: string): string[] {
  return text
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      const url = URL.canParse(value) ? new URL(value) : undefined;
      if (!url || !/^https?:$/.test(url.protocol) || url.pathname !== '/' || url.search)
        throw new ConfigError(
          `${name}: has something that is not an address like https://design.example.com`,
        );
      return url.origin;
    });
}

function s3Settings(settings: Settings): S3Settings | undefined {
  if (settings.STORAGE_DRIVER !== 's3') return undefined;
  const { S3_BUCKET: bucket, S3_ACCESS_KEY_ID: accessKeyId, S3_PREFIX: folder } = settings;
  const secretAccessKey = settings.S3_SECRET_ACCESS_KEY;
  if (!bucket) throw new ConfigError('S3_BUCKET: is required when STORAGE_DRIVER is s3');
  if (!accessKeyId !== !secretAccessKey)
    throw new ConfigError('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY: set both or none of them');
  return {
    endpoint: settings.S3_ENDPOINT,
    region: settings.S3_REGION,
    bucket,
    prefix: folder ? `${folder.replace(/\/$/, '')}/` : '',
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
    forcePathStyle: isOn(settings.S3_FORCE_PATH_STYLE),
  };
}

/** Plain http is for this computer only. Elsewhere others on the way could read a ticket. */
const isProtected = ({ protocol, hostname }: URL) =>
  protocol === 'https:' ||
  (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'));

/** `address` is where the SSO sends people back to. */
function vtcSsoSettings(settings: Settings, address: string | undefined): ServerConfig['vtcSso'] {
  const { VTC_SSO_BASE_URL: baseUrl, VTC_SSO_SERVICE_ID: serviceId } = settings;
  const privateKey = settings.VTC_SSO_PRIVATE_KEY;
  if (!baseUrl && !serviceId && !privateKey) return undefined;
  if (!baseUrl || !serviceId || !privateKey)
    throw new ConfigError(
      'VTC_SSO_BASE_URL, VTC_SSO_SERVICE_ID and VTC_SSO_PRIVATE_KEY: set all three or none of them',
    );
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  if (!url || !isProtected(url) || url.username || url.password || url.search || url.hash)
    throw new ConfigError('VTC_SSO_BASE_URL: is not an address like https://sso.example.com');
  if (!address) throw new ConfigError('PUBLIC_ORIGIN or APP_ORIGIN: is required for VTC_SSO_*');
  if (!isProtected(new URL(address)))
    throw new ConfigError('PUBLIC_ORIGIN or APP_ORIGIN: has to start with https for VTC_SSO_*');
  return { baseUrl: baseUrl.replace(/\/+$/, ''), serviceId, privateKey };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const result = envSchema.safeParse(env);
  if (!result.success)
    throw new ConfigError(
      result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n'),
    );
  const parsed = result.data;
  const allowedDomains = parsed.ALLOWED_EMAIL_DOMAINS.split(',')
    .map((value: string) => value.trim().toLowerCase())
    .filter(Boolean);
  const featureFlags = parsed.FEATURE_FLAGS.split(',')
    .map((value: string) => value.trim())
    .filter(Boolean);
  const demoAutoLogin = isOn(parsed.DEMO_AUTO_LOGIN);
  const ownOrigins = originList('APP_ORIGIN', parsed.APP_ORIGIN ?? '');
  const publicOrigins = originList('PUBLIC_ORIGIN', parsed.PUBLIC_ORIGIN);
  if (demoAutoLogin && parsed.NODE_ENV !== 'development')
    throw new ConfigError('DEMO_AUTO_LOGIN=1 is only allowed when NODE_ENV=development');
  if (parsed.NODE_ENV !== 'development' && (!parsed.TLS_CERT_FILE || !parsed.TLS_KEY_FILE))
    throw new ConfigError('TLS_CERT_FILE and TLS_KEY_FILE are required outside development');
  const address = publicOrigins[0] ?? ownOrigins[0];
  const vtcSso = vtcSsoSettings(parsed, address);
  return {
    ...parsed,
    ALLOW_SIGNUP: parsed.ALLOW_SIGNUP === 'false' || parsed.ALLOW_SIGNUP === '0' ? 'false' : 'true',
    DEMO_AUTO_LOGIN: demoAutoLogin ? '1' : undefined,
    allowedDomains,
    featureFlags,
    origins: [...new Set([...ownOrigins, ...publicOrigins])],
    // The demo can only be opened on this computer, where each browser keeps to its own address.
    shareOrigin: demoAutoLogin ? undefined : address,
    trustProxy: isOn(parsed.TRUST_PROXY),
    fontFolders: parsed.FONT_DIRS.split(',')
      .map((folder) => folder.trim())
      .filter(Boolean),
    s3: s3Settings(parsed),
    // Without an address for other people there is nowhere for the SSO to send them back to.
    vtcSso: demoAutoLogin ? undefined : vtcSso,
  };
}
export function tlsOptions(config: ServerConfig): { cert: Buffer; key: Buffer } | undefined {
  if (!config.TLS_CERT_FILE || !config.TLS_KEY_FILE) return undefined;
  return { cert: readFileSync(config.TLS_CERT_FILE), key: readFileSync(config.TLS_KEY_FILE) };
}
