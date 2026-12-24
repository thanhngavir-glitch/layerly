import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import { X509Certificate } from 'node:crypto';

export type TestSmtpServer = { port: number; commands: string[]; fingerprint: string; close: () => Promise<void> };
export async function createTestSmtpServer(options: { authCode?: 235 | 535; silentAfterGreeting?: boolean } = {}): Promise<TestSmtpServer> {
  const dir = mkdtempSync(join(tmpdir(), 'design-studio-smtp-fixture-')); const key = join(dir, 'key.pem'); const cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-days', '1'], { stdio: 'ignore' });
  const commands: string[] = []; const authCode = options.authCode ?? 235;
  return await new Promise((resolve, reject) => {
    const server = net.createServer(socket => {
      let buffer = ''; const reply = (value: string) => socket.write(`${value}\r\n`); reply('220 fixture ESMTP');
      const handle = (line: string) => { commands.push(line); if (options.silentAfterGreeting) return; if (line.startsWith('EHLO')) reply('250-fixture\r\n250-STARTTLS\r\n250 AUTH PLAIN'); else if (line === 'STARTTLS') { reply('220 ready'); socket.removeAllListeners('data'); const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext({ key: readFileSync(key), cert: readFileSync(cert) }) }); secure.on('secure', () => { let secureBuffer = ''; secure.on('data', chunk => { secureBuffer += chunk.toString(); let end = secureBuffer.indexOf('\n'); while (end >= 0) { const secureLine = secureBuffer.slice(0, end).replace(/\r$/, ''); secureBuffer = secureBuffer.slice(end + 1); commands.push(secureLine); if (secureLine.startsWith('EHLO')) secure.write('250 fixture\r\n'); else if (secureLine.startsWith('AUTH')) secure.write(`${authCode} auth\r\n`); else if (secureLine === 'QUIT') { secure.write('221 bye\r\n'); secure.end(); } end = secureBuffer.indexOf('\n'); } }); }); } else if (line === 'QUIT') { reply('221 bye'); socket.end(); } };
      socket.on('data', chunk => { buffer += chunk.toString(); let end = buffer.indexOf('\n'); while (end >= 0) { const line = buffer.slice(0, end).replace(/\r$/, ''); buffer = buffer.slice(end + 1); handle(line); end = buffer.indexOf('\n'); } });
    });
    server.on('error', reject).listen(0, '127.0.0.1', () => { const address = server.address(); if (!address || typeof address === 'string') return reject(new Error('fixture has no address')); resolve({ port: address.port, commands, fingerprint: new X509Certificate(readFileSync(cert)).fingerprint256, close: () => new Promise<void>(done => server.close(() => done())) }); });
  });
}
