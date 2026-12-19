import { after, NextResponse } from 'next/server';
import { timingSafeEqualStr } from '@/lib/security/crypto';
import { safeErrorMessage } from '@/lib/security/redact';
import {
  getDefaultBotProfile,
  handleTelegramUpdate,
  type TelegramUpdate
} from '@/lib/telegram/bot-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'amina-agent-hub-contidigital-telegram-webhook',
    scope: 'contidigital_only',
    siteUrl: 'https://www.contidigital.online',
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    secretEnabled: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim())
  });
}

export async function POST(req: Request) {
  const configuredSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  if (!configuredSecret) {
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 401 });
  }
  const incomingSecret = req.headers.get('x-telegram-bot-api-secret-token')?.trim() || '';
  if (!incomingSecret || !timingSafeEqualStr(incomingSecret, configuredSecret)) {
    return NextResponse.json({ error: 'Unauthorized webhook' }, { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await req.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  after(async () => {
    try {
      await handleTelegramUpdate(update, getDefaultBotProfile());
    } catch (err) {
      console.error('[agent-hub/telegram/webhook] background error:', safeErrorMessage(err));
    }
  });

  return NextResponse.json({ ok: true, queued: true });
}
