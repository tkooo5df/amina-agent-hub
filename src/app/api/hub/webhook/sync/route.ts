import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { callTelegramApi, getTelegramBotToken } from '@/lib/telegram/bot-handler';
import { getTelegramWebhookLiveInfo } from '@/lib/hub/dashboard-data';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const token = getTelegramBotToken();
  if (!token) {
    return NextResponse.json({ ok: false, error: 'TELEGRAM_BOT_TOKEN is missing' }, { status: 400 });
  }

  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : new URL(req.url).origin);

  const webhookUrl = `${origin}/api/telegram/webhook`;
  const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!secretToken) {
    return NextResponse.json(
      { ok: false, error: 'TELEGRAM_WEBHOOK_SECRET is required before syncing webhook' },
      { status: 500 }
    );
  }

  try {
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

    const info = await getTelegramWebhookLiveInfo();
    return NextResponse.json({ ok: true, webhookUrl, info });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to sync webhook' },
      { status: 500 }
    );
  }
}
