import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Keeps the key of a plugin unreadable in the database: AES-256-GCM with the secret of the server.
 * The text holds the IV, the tag and the content, one after the other.
 */
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function sealKey(secret: string, key: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, Buffer.from(secret, 'hex'), iv);
  const content = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64');
}

/** Throws when the text was changed, or was made with another secret. */
export function openKey(secret: string, sealed: string): string {
  const bytes = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv(
    ALGORITHM,
    Buffer.from(secret, 'hex'),
    bytes.subarray(0, IV_BYTES),
    // Without it a shortened tag would be taken too.
    { authTagLength: TAG_BYTES },
  );
  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  const content = bytes.subarray(IV_BYTES + TAG_BYTES);
  return Buffer.concat([decipher.update(content), decipher.final()]).toString('utf8');
}
