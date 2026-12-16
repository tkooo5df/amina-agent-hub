import { after, NextResponse } from 'next/server';
import { handleTelegramUpdate, type TelegramUpdate } from '@/lib/telegram/bot-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'amina-agent-hub-telegram-webhook',
    configured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    secretEnabled: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim())
  });
}

export async function POST(req: Request) {
  const configuredSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (configuredSecret) {
    const incomingSecret = req.headers.get('x-telegram-bot-api-secret-token');
    if (incomingSecret !== configuredSecret) {
      return NextResponse.json({ error: 'Unauthorized webhook' }, { status: 401 });
    }
  }

  let update: TelegramUpdate;
  try {
    update = (await req.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  after(async () => {
    try {
      await handleTelegramUpdate(update);
    } catch (err) {
      console.error('[agent-hub/telegram/webhook] background error:', err);
    }
  });

  return NextResponse.json({ ok: true, queued: true });
}
