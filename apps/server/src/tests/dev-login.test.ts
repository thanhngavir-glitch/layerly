import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
describe('account configuration', () => {
  it('rejects demo auto login outside development', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://nobody@localhost/none',
        DEMO_AUTO_LOGIN: '1',
        TLS_CERT_FILE: '/tmp/cert',
        TLS_KEY_FILE: '/tmp/key',
      }),
    ).toThrow(/DEMO_AUTO_LOGIN/);
  });
  it('allows signup by default and permits any valid email when domains are empty', () => {
    const config = loadConfig({ NODE_ENV: 'development', DATABASE_URL: 'postgres://nobody@localhost/none' });
    expect(config.ALLOW_SIGNUP).toBe('true');
    expect(config.allowedDomains).toEqual([]);
  });
});
