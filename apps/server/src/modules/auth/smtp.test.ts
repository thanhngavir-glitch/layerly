import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { probeSmtpPassword } from './smtp.js';
import { createTestSmtpServer } from '../../tests/smtp-fixture.js';

type FakeServer = { port: number; commands: string[]; close: () => Promise<void> };
const servers: FakeServer[] = [];
function certificatePair(hostname: string, expired = false): { key: string; cert: string; fingerprint: string } {
  const dir = mkdtempSync(join(tmpdir(), 'design-studio-smtp-'));
  const key = join(dir, 'key.pem'); const cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', `/CN=${hostname}`, '-addext', `subjectAltName=DNS:${hostname}`, '-days', '1'], { stdio: 'ignore' });
  if (expired) execFileSync('openssl', ['x509', '-in', cert, '-signkey', key, '-out', `${cert}.expired`, '-not_before', '20190101000000Z', '-not_after', '20200101000000Z']);
  const actualCert = expired ? `${cert}.expired` : cert;
  return { key, cert: actualCert, fingerprint: new X509Certificate(readFileSync(actualCert)).fingerprint256 };
}
function fakeSmtp(pair: { key: string; cert: string }, authCode: 235 | 535 = 235): Promise<FakeServer> {
  return new Promise((resolve, reject) => {
    const commands: string[] = [];
    const server = net.createServer(socket => {
      let buffer = '';
      const reply = (value: string) => socket.write(`${value}\r\n`);
      reply('220 fake.smtp ESMTP');
      const handle = (line: string) => {
        commands.push(line);
        if (line.startsWith('EHLO')) reply('250-fake\r\n250-STARTTLS\r\n250 AUTH PLAIN');
        else if (line === 'STARTTLS') {
          reply('220 ready');
          socket.removeAllListeners('data');
          const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext({ key: readFileSync(pair.key), cert: readFileSync(pair.cert) }) });
          secure.on('secure', () => {
            let secureBuffer = '';
            secure.on('data', chunk => { secureBuffer += chunk.toString(); let end = secureBuffer.indexOf('\n'); while (end >= 0) { const secureLine = secureBuffer.slice(0, end).replace(/\r$/, ''); secureBuffer = secureBuffer.slice(end + 1); commands.push(secureLine); if (secureLine.startsWith('EHLO')) secure.write('250 fake\r\n'); else if (secureLine.startsWith('AUTH')) secure.write(`${authCode} auth\r\n`); else if (secureLine === 'QUIT') { secure.write('221 bye\r\n'); secure.end(); } end = secureBuffer.indexOf('\n'); } });
          });
        } else if (line === 'QUIT') { reply('221 bye'); socket.end(); }
      };
      socket.on('data', chunk => { buffer += chunk.toString(); let end = buffer.indexOf('\n'); while (end >= 0) { const line = buffer.slice(0, end).replace(/\r$/, ''); buffer = buffer.slice(end + 1); handle(line); end = buffer.indexOf('\n'); } });
    });
    server.on('error', reject).listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(new Error('no address')); const item = { port: address.port, commands, close: () => new Promise<void>(resolveClose => server.close(() => resolveClose())) }; servers.push(item); resolve(item); });
  });
}
afterEach(async () => { await Promise.all(servers.splice(0).map(server => server.close())); });

describe('SMTP probe', () => {
  it('times out when the SMTP server stops responding', async () => {
    const server = await createTestSmtpServer({ silentAfterGreeting: true });
    const started = performance.now();
    const result = await Promise.race([probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: server.fingerprint, timeoutMs: 50 } as any), new Promise<'sentinel'>(resolve => setTimeout(() => resolve('sentinel'), 250))]);
    await server.close();
    expect(result).not.toBe('sentinel');
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('authenticates on 235 and always quits without MAIL FROM', async () => { const pair = certificatePair('localhost'); const server = await fakeSmtp(pair, 235); const result = await probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: pair.fingerprint }); expect(result).toEqual({ ok: true }); expect(server.commands.some(command => command.startsWith('AUTH PLAIN'))).toBe(true); expect(server.commands).toContain('QUIT'); expect(server.commands.some(command => command.startsWith('MAIL FROM'))).toBe(false); });
  it('returns invalid-password on 535', async () => { const pair = certificatePair('localhost'); const server = await fakeSmtp(pair, 535); const result = await probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: pair.fingerprint }); expect(result).toEqual({ ok: false, reason: 'invalid-password' }); expect(server.commands).toContain('QUIT'); });
  it('accepts a matching pin for an expired certificate', async () => { const pair = certificatePair('localhost', true); const server = await fakeSmtp(pair, 235); const result = await probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: pair.fingerprint }); expect(result).toEqual({ ok: true }); });
  it('rejects a wrong pin before AUTH and logs the presented fingerprint', async () => { const pair = certificatePair('localhost'); const server = await fakeSmtp(pair, 235); const errors: unknown[] = []; const result = await probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: '00:11:22', logger: { error: (value: unknown) => errors.push(value) } }); expect(result).toMatchObject({ ok: false, reason: 'tls-untrusted', fingerprint: pair.fingerprint }); expect(server.commands.some(command => command.startsWith('AUTH'))).toBe(false); expect(server.commands).toContain('QUIT'); expect(JSON.stringify(errors)).toContain(pair.fingerprint); expect(JSON.stringify(errors)).not.toContain('MARKED-PASSWORD'); });
  it('rejects hostname mismatch even when the pin matches', async () => { const pair = certificatePair('wrong.localhost'); const server = await fakeSmtp(pair, 235); const result = await probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: pair.fingerprint }); expect(result).toMatchObject({ ok: false, reason: 'tls-hostname' }); expect(server.commands.some(command => command.startsWith('AUTH'))).toBe(false); });
  it('rejects an expired certificate when no pin is configured', async () => { const pair = certificatePair('localhost', true); const server = await fakeSmtp(pair, 235); const result = await probeSmtpPassword({ host: 'localhost', port: server.port, email: 'a@company.invalid', password: 'MARKED-PASSWORD', fingerprint: '' }); expect(result.ok).toBe(false); expect(server.commands.some(command => command.startsWith('AUTH'))).toBe(false); });
});
