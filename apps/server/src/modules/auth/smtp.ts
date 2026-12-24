import net from 'node:net';
import tls from 'node:tls';
import type { Logger } from 'pino';

export type SmtpProbeResult = { ok: true } | { ok: false; reason: 'invalid-password' | 'tls-untrusted' | 'tls-hostname' | 'tls-error' | 'smtp-error' | 'timeout'; fingerprint?: string; detail?: string };
type ReadableSocket = net.Socket | tls.TLSSocket;
const DEFAULT_TIMEOUT_MS = 10_000;

function normalizeFingerprint(value: string | undefined): string { return (value ?? '').replaceAll(':', '').replaceAll(/\s/g, '').toUpperCase(); }
function responseCode(response: string): number { return Number(response.slice(0, 3)); }

const socketBuffers = new WeakMap<object, string>();
function readLine(socket: ReadableSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const buffered = socketBuffers.get(socket) ?? '';
    const bufferedEnd = buffered.indexOf('\n');
    if (bufferedEnd >= 0) { socketBuffers.set(socket, buffered.slice(bufferedEnd + 1)); resolve(buffered.slice(0, bufferedEnd).replace(/\r$/, '')); return; }
    let buffer = buffered;
    const onData = (chunk: Buffer | string) => {
      buffer += chunk.toString();
      const end = buffer.indexOf('\n');
      if (end >= 0) { cleanup(); socketBuffers.set(socket, buffer.slice(end + 1)); resolve(buffer.slice(0, end).replace(/\r$/, '')); }
    };
    const onError = (error: Error) => { cleanup(); reject(error); };
    const onClose = () => { cleanup(); reject(new Error('SMTP socket closed')); };
    const cleanup = () => { socket.off('data', onData); socket.off('error', onError); socket.off('close', onClose); };
    socket.on('data', onData); socket.once('error', onError); socket.once('close', onClose);
  });
}

async function readResponse(socket: ReadableSocket): Promise<string> {
  const lines: string[] = [];
  let line = await readLine(socket);
  lines.push(line);
  while (/^\d{3}-/.test(line)) { line = await readLine(socket); lines.push(line); }
  return lines.join('\n');
}

function writeCommand(socket: ReadableSocket, command: string): void { socket.write(`${command}\r\n`); }
function waitForSecureConnect(socket: tls.TLSSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSecure = () => { cleanup(); resolve(); };
    const onError = (error: Error) => { cleanup(); reject(error); };
    const cleanup = () => { socket.off('secureConnect', onSecure); socket.off('error', onError); };
    socket.once('secureConnect', onSecure); socket.once('error', onError);
  });
}
function closeSocket(socket: ReadableSocket): void { socket.setTimeout(0); socket.end(); socket.destroy(); }

export async function probeSmtpPassword(options: { host: string; port: number; email: string; password: string; fingerprint: string; timeoutMs?: number; logger?: Pick<Logger, 'error'> }): Promise<SmtpProbeResult> {
  const pin = normalizeFingerprint(options.fingerprint);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let plain: net.Socket | undefined;
  let active: ReadableSocket | undefined;
  let secure: tls.TLSSocket | undefined;
  let greeted = false;
  let quitSent = false;
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    plain?.destroy();
    secure?.destroy();
  }, timeoutMs);
  try {
    plain = net.createConnection({ host: options.host, port: options.port });
    plain.setTimeout(timeoutMs, () => {
      timedOut = true;
      plain?.destroy();
      secure?.destroy();
    });
    active = plain;
    const greeting = await readResponse(plain);
    if (responseCode(greeting) !== 220) return { ok: false, reason: 'smtp-error', detail: greeting };
    writeCommand(plain, `EHLO design-studio`);
    const ehlo = await readResponse(plain);
    if (responseCode(ehlo) !== 250) return { ok: false, reason: 'smtp-error', detail: ehlo };
    greeted = true;
    writeCommand(plain, 'STARTTLS');
    const startTls = await readResponse(plain);
    if (responseCode(startTls) !== 220) return { ok: false, reason: 'smtp-error', detail: startTls };

    secure = tls.connect({ socket: plain, servername: options.host, rejectUnauthorized: !pin, checkServerIdentity: pin ? () => undefined : tls.checkServerIdentity });
    secure.setTimeout(timeoutMs, () => {
      timedOut = true;
      plain?.destroy();
      secure?.destroy();
    });
    active = secure;
    try { await waitForSecureConnect(secure); } catch (error) {
      return { ok: false, reason: 'tls-error', detail: error instanceof Error ? error.message : String(error) };
    }
    const certificate = secure.getPeerCertificate(true);
    const serverFingerprint = normalizeFingerprint(certificate.fingerprint256);
    if (pin) {
      const hostnameError = tls.checkServerIdentity(options.host, certificate);
      if (hostnameError) {
        options.logger?.error({ event: 'smtp_tls_hostname_mismatch', fingerprint: certificate.fingerprint256, error: hostnameError.message }, 'SMTP TLS hostname mismatch');
        return { ok: false, reason: 'tls-hostname', fingerprint: certificate.fingerprint256, detail: hostnameError.message };
      }
      if (!serverFingerprint || serverFingerprint !== pin) {
        options.logger?.error({ event: 'smtp_tls_fingerprint_mismatch', fingerprint: certificate.fingerprint256 }, 'SMTP server certificate fingerprint mismatch');
        return { ok: false, reason: 'tls-untrusted', fingerprint: certificate.fingerprint256 };
      }
    }
    writeCommand(secure, `EHLO design-studio`);
    const secureEhlo = await readResponse(secure);
    if (responseCode(secureEhlo) !== 250) return { ok: false, reason: 'smtp-error', detail: secureEhlo };
    const auth = Buffer.from(`\0${options.email}\0${options.password}`, 'utf8').toString('base64');
    writeCommand(secure, `AUTH PLAIN ${auth}`);
    const authResponse = await readResponse(secure);
    if (responseCode(authResponse) === 235) return { ok: true };
    if (responseCode(authResponse) === 535) return { ok: false, reason: 'invalid-password' };
    return { ok: false, reason: 'smtp-error', detail: authResponse };
  } catch (error) {
    return { ok: false, reason: timedOut ? 'timeout' : 'smtp-error', detail: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(deadline);
    if (active && !active.destroyed && greeted) {
      try { writeCommand(active, 'QUIT'); quitSent = true; } catch { /* socket is already closing */ }
      if (quitSent) await new Promise(resolve => setTimeout(resolve, 5));
    }
    if (secure && !secure.destroyed) closeSocket(secure);
    else if (plain && !plain.destroyed) closeSocket(plain);
  }
}
