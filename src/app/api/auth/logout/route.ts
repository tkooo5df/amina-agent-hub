import { NextResponse } from 'next/server';
import { getHubCookieOptions, HUB_SESSION_COOKIE } from '@/lib/auth/hub-auth';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(HUB_SESSION_COOKIE, '', {
    ...getHubCookieOptions(),
    maxAge: 0
  });
  return res;
}
