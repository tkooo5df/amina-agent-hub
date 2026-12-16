import 'server-only';
import crypto from 'node:crypto';

export function timingSafeEqualStr(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashSecretSha256(secret: string): string {
  return crypto.createHash('sha256').update(secret.trim()).digest('hex');
}

function resolveAesKey(rawKeyOverride?: string): Buffer {
  const raw = (rawKeyOverride ?? process.env.APP_ENCRYPTION_KEY ?? '').trim();
  if (!raw) {
    throw new Error('APP_ENCRYPTION_KEY is required for secret encryption.');
  }
  // Accept 64-char hex or base64 encoding of 32 bytes, or derive 32 bytes only if >= 32 chars
  if (/^[0-9a-f]{64}$/i.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32 && b64.toString('base64').replace(/=+$/, '') === raw.replace(/=+$/, '')) {
    return b64;
  }
  if (raw.length < 32) {
    throw new Error('APP_ENCRYPTION_KEY must be at least 32 characters (or 64 hex chars).');
  }
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptSecret(plaintext: string, rawKeyOverride?: string): string {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty secret.');
  }
  const key = resolveAesKey(rawKeyOverride);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string, rawKeyOverride?: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format.');
  }
  const key = resolveAesKey(rawKeyOverride);
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
