import { after, NextResponse } from 'next/server';
import { timingSafeEqualStr } from '@/lib/security/crypto';
import { safeErrorMessage } from '@/lib/security/redact';
import { handleTelegramUpdate, type TelegramUpdate } from '@/lib/telegram/bot-handler';
import {
  DEFAULT_GHEXPLORE_WORKSPACE_ID,
  getResolvedGhexploreBotConfig
} from '@/lib/telegram/ghexplore-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET() {
  const cfg = await getResolvedGhexploreBotConfig();
  return NextResponse.json({
    ok: true,
    service: 'amina-agent-hub-ghexplore-telegram-webhook',
    scope: 'ghexplore_only',
    configured: Boolean(cfg.botToken),
    workspaceId: cfg.workspaceId || DEFAULT_GHEXPLORE_WORKSPACE_ID,
    workspaceLabel: cfg.workspaceLabel || 'GHEXPLORE',
    websiteUrl: process.env.TOURISM_SITE_URL?.trim() || 'https://ghaexplore.vercel.app',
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

  const cfg = await getResolvedGhexploreBotConfig();
  const botToken = cfg.botToken;
  if (!botToken) {
    return NextResponse.json(
      { ok: false, error: 'GHEXPLORE_TELEGRAM_BOT_TOKEN missing' },
      { status: 500 }
    );
  }

  let update: TelegramUpdate;
  try {
    update = (await req.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const workspaceId = cfg.workspaceId || DEFAULT_GHEXPLORE_WORKSPACE_ID;

  after(async () => {
    try {
      await handleTelegramUpdate(update, {
        botKey: 'ghexplore',
        botToken,
        agentMode: 'full',
        defaultWorkspaceId: workspaceId,
        workspaceLabel: cfg.workspaceLabel || 'GHEXPLORE',
        strictWorkspace: true,
        cloudinaryFolder: 'ghaexplore/telegram',
        welcomeText: [
          '🌴 <b>وكيل GHEXPLORE المخصص</b>',
          '━━━━━━━━━━━━━━',
          'أهلاً البوس أمين، وش راك؟',
          'أنا وكيلة <b>GHEXPLORE</b> المخصصة، مربوطة مباشرة بـ:',
          '▫️ <b>موقع السياحة:</b> <code>ghaexplore.vercel.app</code> (العروض، الإقامات، الحجوزات، الشركاء)',
          '▫️ <b>مساحة النشر:</b> <code>GHEXPLORE</code> (مجموعات فيسبوك، تيك توك، إنستغرام، لينكدإن)',
          '',
          '<blockquote>أرسل صورك أو فيديوهاتك أو أوامرك بالصوت أو النص وسأنفذها فوراً · الأوامر: <code>/usage</code> · <code>/voice</code> · <code>/reset</code></blockquote>'
        ].join('\n')
      });
    } catch (err) {
      console.error(
        '[agent-hub/telegram/ghexplore-webhook] background error:',
        safeErrorMessage(err)
      );
    }
  });

  return NextResponse.json({ ok: true, queued: true });
}
