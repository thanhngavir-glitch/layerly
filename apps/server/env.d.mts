export function envFile(env?: NodeJS.ProcessEnv): string;
export function loadEnv(file?: string, env?: NodeJS.ProcessEnv): void;
export function requireEnv(name: string, env?: NodeJS.ProcessEnv): string;
export function keepInEnv(
  settings: Record<string, () => string>,
  file?: string,
  env?: NodeJS.ProcessEnv,
): string[];
