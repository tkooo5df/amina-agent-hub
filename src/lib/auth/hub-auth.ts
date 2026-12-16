import 'server-only';
import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { timingSafeEqualStr } from '@/lib/security/crypto';

export const HUB_SESSION_COOKIE = 'amina_hub_session';
export const MIN_HUB_PASSCODE_LENGTH = 12;
export const MIN_COOKIE_SECRET_LENGTH = 16;
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getHubPasscode(): string {
  return (process.env.AGENT_HUB_PASSCODE || '').trim();
}

function getSigningSecret(): string {
  const secret = (process.env.AGENT_HUB_COOKIE_SECRET || '').trim();
  if (!secret) {
    throw new Error('AGENT_HUB_COOKIE_SECRET is required and must be configured.');
  }
  if (secret.length < MIN_COOKIE_SECRET_LENGTH) {
    throw new Error(
      `AGENT_HUB_COOKIE_SECRET must be at least ${MIN_COOKIE_SECRET_LENGTH} characters.`
    );
  }
  const passcode = getHubPasscode();
  const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if ((passcode && secret === passcode) || (webhookSecret && secret === webhookSecret)) {
    throw new Error(
      'AGENT_HUB_COOKIE_SECRET must be independent from AGENT_HUB_PASSCODE and TELEGRAM_WEBHOOK_SECRET.'
    );
  }
  return secret;
}

export function assertHubAuthStartup(): void {
  getSigningSecret();
}

export function isPasscodeConfigured(): boolean {
  return getHubPasscode().length >= MIN_HUB_PASSCODE_LENGTH;
}

export function verifyHubPasscode(candidate: string): boolean {
  if (!isPasscodeConfigured()) return false;
  const expected = getHubPasscode();
  return timingSafeEqualStr(candidate.trim(), expected);
}

export function createHubSessionToken(): string {
  const secret = getSigningSecret();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `admin:${exp}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifyHubSessionToken(token: string | undefined | null): boolean {
  if (!token) return false;
  let secret: string;
  try {
    secret = getSigningSecret();
  } catch {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload.startsWith('admin:')) return false;
  const exp = Number(payload.slice('admin:'.length));
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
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
