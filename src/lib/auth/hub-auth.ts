import 'server-only';
import crypto from 'node:crypto';
import { cookies } from 'next/headers';

export const HUB_SESSION_COOKIE = 'amina_hub_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getHubPasscode(): string {
  return (process.env.AGENT_HUB_PASSCODE || '').trim();
}

function getSigningSecret(): string {
  return (
    process.env.AGENT_HUB_COOKIE_SECRET ||
    process.env.TELEGRAM_WEBHOOK_SECRET ||
    process.env.AGENT_HUB_PASSCODE ||
    'amina-agent-hub-fallback-secret'
  ).trim();
}

export function isPasscodeConfigured(): boolean {
  return getHubPasscode().length >= 4;
}

export function verifyHubPasscode(candidate: string): boolean {
  const expected = getHubPasscode();
  if (!expected) return false;
  const hashA = crypto.createHash('sha256').update(candidate.trim()).digest();
  const hashB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function createHubSessionToken(): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `admin:${exp}`;
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyHubSessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload.startsWith('admin:')) return false;
  const exp = Number(payload.slice('admin:'.length));
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  if (sig.length !== expectedSig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig));
}

export async function isHubAuthenticated(): Promise<boolean> {
  const store = await cookies();
  return verifyHubSessionToken(store.get(HUB_SESSION_COOKIE)?.value);
}

export async function requireHubAuth(): Promise<void> {
  const ok = await isHubAuthenticated();
  if (!ok) {
    throw new Error('UNAUTHORIZED_HUB');
  }
}

export function getHubCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS
  };
}
