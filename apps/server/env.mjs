import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

/** Everything that differs between computers, and every secret. It is never part of git. */
export const envFile = (env = process.env) =>
  resolve(env.ENV_FILE || `${import.meta.dirname}/../../.env`);

const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {});

/**
 * The only place that reads settings from a file, for the server, the scripts and the tests. What
 * is set in the real environment stays as it is. `ENV_FILE` names another file.
 */
export function loadEnv(file = envFile(), env = process.env) {
  for (const [name, value] of Object.entries(read(file))) env[name] ??= value;
}

/** A setting without which nothing works. The error names it. */
export function requireEnv(name, env = process.env) {
  if (!env[name]) throw new Error(`${name}: is required, for example in .env`);
  return env[name];
}

/**
 * Makes the settings that are in neither the file nor the environment, and writes them down. Only
 * the person who uses this computer may read the file.
 */
export function keepInEnv(settings, file = envFile(), env = process.env) {
  loadEnv(file, env);
  const missing = Object.entries(settings).filter(([name]) => !env[name]);
  if (missing.length > 0) {
    let text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    for (const [name, make] of missing) {
      env[name] = make();
      const line = `${name}=${env[name]}`;
      const empty = new RegExp(`^${name}=[ \\t]*$`, 'm');
      if (empty.test(text)) text = text.replace(empty, () => line);
      else text += `${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`;
    }
    writeFileSync(file, text, { mode: 0o600 });
  }
  if (existsSync(file)) chmodSync(file, 0o600);
  return missing.map(([name]) => name);
}
