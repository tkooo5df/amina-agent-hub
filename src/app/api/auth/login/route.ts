import { NextResponse } from 'next/server';
import {
  createHubSessionToken,
  getHubCookieOptions,
  HUB_SESSION_COOKIE,
  isPasscodeConfigured,
  verifyHubPasscode
} from '@/lib/auth/hub-auth';

export async function POST(req: Request) {
  if (!isPasscodeConfigured()) {
    return NextResponse.json(
      { ok: false, error: 'AGENT_HUB_PASSCODE is not configured on the server.' },
      { status: 503 }
    );
  }

  let body: { passcode?: string };
  try {
    body = (await req.json()) as { passcode?: string };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request body' }, { status: 400 });
  }

  const candidate = String(body.passcode || '');
  if (!verifyHubPasscode(candidate)) {
    return NextResponse.json({ ok: false, error: 'Invalid passcode' }, { status: 401 });
  }

  const token = createHubSessionToken();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(HUB_SESSION_COOKIE, token, getHubCookieOptions());
  return res;
}
