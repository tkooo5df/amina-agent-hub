import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { flushAiUsageToDb, hydrateAiUsageFromDb } from '@/lib/ai/usage-tracker';
import { synthesizeSpeechWithGemini } from '@/lib/ai/voice-services';

export const maxDuration = 35;

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as { text?: string; locale?: 'ar' | 'fr' | 'en' };
    const text = String(body.text || '').trim();
    const locale = body.locale === 'fr' || body.locale === 'en' ? body.locale : 'ar';
    if (!text) {
      return NextResponse.json({ error: 'Text required' }, { status: 400 });
    }

    await hydrateAiUsageFromDb();
    const { buffer, mimeType } = await synthesizeSpeechWithGemini({ text, locale });
    await flushAiUsageToDb();

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Cache-Control': 'no-store'
      }
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'TTS error' },
      { status: 500 }
    );
  }
}
