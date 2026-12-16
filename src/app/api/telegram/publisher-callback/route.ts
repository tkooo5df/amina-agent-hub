import { after, NextResponse } from 'next/server';
import {
  handleProactivePublisherCallback,
  type ProactivePublisherCallbackPayload
} from '@/lib/telegram/bot-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  const expectedSecret =
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ||
    process.env.PUBLISHER_API_KEY?.trim() ||
    '';
  if (expectedSecret) {
    const incoming = req.headers.get('x-publisher-callback-secret')?.trim() || '';
    if (incoming !== expectedSecret) {
      return NextResponse.json({ ok: false, error: 'Unauthorized callback' }, { status: 401 });
    }
  }

  let payload: ProactivePublisherCallbackPayload;
  try {
    payload = (await req.json()) as ProactivePublisherCallbackPayload;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 });
  }

  after(async () => {
    try {
      await handleProactivePublisherCallback(payload);
    } catch (err) {
      console.error('[agent-hub/telegram/publisher-callback] delivery error:', err);
    }
  });

  return NextResponse.json({ ok: true, queued: true, jobId: payload.jobId || null });
}
