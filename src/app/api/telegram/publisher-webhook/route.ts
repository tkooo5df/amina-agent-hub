import { after, NextResponse } from 'next/server';
import { getStoredPublisherBotConfig } from '@/lib/ai/publisher-agent';
import {
  getPublisherTelegramBotToken,
  handleTelegramUpdate,
  type TelegramUpdate
} from '@/lib/telegram/bot-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'amina-agent-hub-publisher-telegram-webhook',
    configured: Boolean(getPublisherTelegramBotToken()),
    secretEnabled: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim())
  });
}

export async function POST(req: Request) {
  const botToken = getPublisherTelegramBotToken();
  if (!botToken) {
    return NextResponse.json(
      { ok: false, error: 'PUBLISHER_TELEGRAM_BOT_TOKEN missing' },
      { status: 500 }
    );
  }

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
      const cfg = await getStoredPublisherBotConfig();
      await handleTelegramUpdate(update, {
        botKey: 'abride_publisher',
        botToken,
        agentMode: 'publisher_only',
        defaultWorkspaceId: cfg.defaultWorkspaceId,
        workspaceLabel: cfg.workspaceLabel,
        cloudinaryFolder: 'abride/telegram'
      });
    } catch (err) {
      console.error('[agent-hub/telegram/publisher-webhook] background error:', err);
    }
  });

  return NextResponse.json({ ok: true, queued: true });
}
