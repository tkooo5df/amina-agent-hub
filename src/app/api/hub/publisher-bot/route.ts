import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import {
  getStoredPublisherBotConfig,
  saveStoredPublisherBotConfig,
  toPublisherConnection
} from '@/lib/ai/publisher-agent';
import { getPublisherStatus } from '@/lib/ai/publisher-client';
import { callTelegramApi, getPublisherTelegramBotToken } from '@/lib/telegram/bot-handler';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    defaultWorkspaceId?: string;
    workspaceLabel?: string;
    projectBrief?: string;
    publisherBaseUrl?: string;
    publisherApiKey?: string;
    allowAllWorkspaces?: boolean;
    syncWebhook?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  if (body.publisherBaseUrl && body.publisherBaseUrl.trim() && !/^https?:\/\/.+/i.test(body.publisherBaseUrl.trim())) {
    return NextResponse.json(
      { ok: false, error: 'Publisher URL must start with https:// or http://' },
      { status: 400 }
    );
  }

  const saveRes = await saveStoredPublisherBotConfig({
    defaultWorkspaceId: body.defaultWorkspaceId,
    workspaceLabel: body.workspaceLabel,
    projectBrief: body.projectBrief,
    publisherBaseUrl: body.publisherBaseUrl,
    publisherApiKey: body.publisherApiKey,
    allowAllWorkspaces: body.allowAllWorkspaces
  });
  if (!saveRes.ok) {
    return NextResponse.json({ ok: false, error: saveRes.error }, { status: 500 });
  }

  let webhookUrl: string | null = null;
  if (body.syncWebhook) {
    const token = getPublisherTelegramBotToken();
    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'PUBLISHER_TELEGRAM_BOT_TOKEN is missing' },
        { status: 500 }
      );
    }
    const reqUrl = new URL(req.url);
    const publicBase = (
      process.env.NEXT_PUBLIC_SITE_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : `${reqUrl.protocol}//${reqUrl.host}`)
    ).replace(/\/+$/, '');
    webhookUrl = `${publicBase}/api/telegram/publisher-webhook`;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!secret) {
      return NextResponse.json(
        { ok: false, error: 'TELEGRAM_WEBHOOK_SECRET is required before syncing webhook' },
        { status: 500 }
      );
    }

    await callTelegramApi(
      'setWebhook',
      {
        url: webhookUrl,
        allowed_updates: ['message', 'callback_query'],
        secret_token: secret
      },
      token
    );
  }

  const fullCfg = await getStoredPublisherBotConfig();
  const conn = toPublisherConnection(fullCfg);
  const liveStatus = await getPublisherStatus(fullCfg.defaultWorkspaceId, conn).catch((e) => ({
    ok: false as const,
    status: 0,
    error: e instanceof Error ? e.message : String(e)
  }));

  return NextResponse.json({
    ok: true,
    config: saveRes.config,
    ...(webhookUrl ? { webhookUrl } : {}),
    live: liveStatus.ok
      ? {
          reachable: true,
          workspaceId: liveStatus.data.workspaceId,
          groupsCount: liveStatus.data.counts.groups,
          selectedGroups: liveStatus.data.counts.selectedGroups,
          commentTemplates: liveStatus.data.counts.commentTemplates,
          socialAuth: liveStatus.data.runtime.socialAuth || {},
          recentSocialHistory: liveStatus.data.recentSocialHistory || []
        }
      : {
          reachable: false,
          error: liveStatus.error
        }
  });
}
