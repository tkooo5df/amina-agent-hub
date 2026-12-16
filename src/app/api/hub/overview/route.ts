import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { getHubOverviewSnapshot } from '@/lib/hub/dashboard-data';
import { safeErrorMessage } from '@/lib/security/redact';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const data = await getHubOverviewSnapshot();
    return NextResponse.json({ ok: true, data });
  } catch (err) {
    console.error('[hub/overview] error:', safeErrorMessage(err));
    return NextResponse.json(
      { ok: false, error: safeErrorMessage(err) || 'Failed to load hub telemetry' },
      { status: 500 }
    );
  }
}
