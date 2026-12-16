import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { flushAiUsageToDb, hydrateAiUsageFromDb, recordAiUsage } from '@/lib/ai/usage-tracker';
import { transcribeAudioWithGemini } from '@/lib/ai/voice-services';

export const maxDuration = 30;

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const audioFile = formData.get('audio');
    const localeRaw = String(formData.get('locale') || 'ar');
    const locale = localeRaw === 'fr' || localeRaw === 'en' ? localeRaw : 'ar';

    if (!(audioFile instanceof File)) {
      return NextResponse.json({ error: 'Audio file required' }, { status: 400 });
    }

    await hydrateAiUsageFromDb();
    const buffer = Buffer.from(await audioFile.arrayBuffer());
    const mimeType = (audioFile.type || 'audio/webm').split(';')[0].trim().toLowerCase();

    const text = await transcribeAudioWithGemini({
      audioBuffer: buffer,
      mimeType,
      locale
    });

    await flushAiUsageToDb();
    return NextResponse.json({ ok: true, text });
  } catch (err) {
    recordAiUsage({ service: 'stt', provider: 'gemini', model: 'web', status: 'error' });
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Transcription error' },
      { status: 500 }
    );
  }
}
