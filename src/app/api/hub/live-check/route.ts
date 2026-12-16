import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { runLiveProviderProbes } from '@/lib/hub/dashboard-data';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const probes = await runLiveProviderProbes();
  return NextResponse.json({ ok: true, probes });
}
