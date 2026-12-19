import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { getTelegramWebhookLiveInfo } from '@/lib/hub/dashboard-data';
import { callTelegramApi } from '@/lib/telegram/bot-handler';
import {
  DEFAULT_GHEXPLORE_WORKSPACE_ID,
  getResolvedGhexploreBotConfig,
  saveStoredGhexploreBotConfig
} from '@/lib/telegram/ghexplore-config';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: { workspaceId?: string; syncWebhook?: boolean } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const current = await getResolvedGhexploreBotConfig();
  const targetWorkspaceId = body.workspaceId?.trim() || current.workspaceId || DEFAULT_GHEXPLORE_WORKSPACE_ID;

  const saveRes = await saveStoredGhexploreBotConfig({
    workspaceId: targetWorkspaceId,
    workspaceLabel: 'GHEXPLORE'
  });
  if (!saveRes.ok) {
    return NextResponse.json({ ok: false, error: saveRes.error }, { status: 500 });
  }

  const token = current.botToken;
  if (!token) {
    return NextResponse.json(
      { ok: false, error: 'GHEXPLORE_TELEGRAM_BOT_TOKEN is missing' },
      { status: 400 }
    );
  }

  const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!secretToken) {
    return NextResponse.json(
      { ok: false, error: 'TELEGRAM_WEBHOOK_SECRET is required before syncing webhook' },
      { status: 500 }
    );
  }

  const origin = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : new URL(req.url).origin)
  ).replace(/\/+$/, '');
  const webhookUrl = `${origin}/api/telegram/ghexplore-webhook`;

  try {
    if (body.syncWebhook !== false) {
      await callTelegramApi(
        'setWebhook',
        {
          url: webhookUrl,
          secret_token: secretToken,
          allowed_updates: ['message', 'callback_query'],
          drop_pending_updates: false
        },
        token
      );
    }
    const info = await getTelegramWebhookLiveInfo(token);
    return NextResponse.json({
      ok: true,
      webhookUrl,
      workspaceId: targetWorkspaceId,
      info
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to sync GHEXPLORE webhook' },
      { status: 500 }
    );
  }
}
