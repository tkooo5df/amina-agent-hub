import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import {
  getPublisherDisplayConfig,
  getPublisherStatus,
  saveStoredPublisherOverride
} from '@/lib/ai/publisher-client';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: { baseUrl?: string; workspaceId?: string };
  try {
    body = (await req.json()) as { baseUrl?: string; workspaceId?: string };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  if (body.baseUrl && !/^https?:\/\/.+/i.test(body.baseUrl.trim())) {
    return NextResponse.json(
      { ok: false, error: 'Publisher URL must start with https:// or http://' },
      { status: 400 }
    );
  }

  const saveRes = await saveStoredPublisherOverride({
    baseUrl: body.baseUrl,
    workspaceId: body.workspaceId
  });
  if (!saveRes.ok) {
    return NextResponse.json({ ok: false, error: saveRes.error }, { status: 500 });
  }

  const [config, statusRes] = await Promise.all([
    getPublisherDisplayConfig(),
    getPublisherStatus().catch((e) => ({
      ok: false as const,
      status: 0,
      error: e instanceof Error ? e.message : String(e)
    }))
  ]);

  return NextResponse.json({
    ok: true,
    config,
    live: statusRes.ok ? statusRes.data : { ok: false, error: statusRes.error }
  });
}
