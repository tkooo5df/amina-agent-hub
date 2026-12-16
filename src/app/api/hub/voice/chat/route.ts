import { NextResponse } from 'next/server';
import { convertToModelMessages, type UIMessage } from 'ai';
import { ADMIN_VOICE_LLM_FALLBACKS, createAdminVoiceAgent } from '@/lib/ai/admin-voice';
import { flushAiUsageToDb, hydrateAiUsageFromDb, recordAiUsage } from '@/lib/ai/usage-tracker';
import { requireHubAuth } from '@/lib/auth/hub-auth';

export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      messages?: UIMessage[];
      locale?: 'ar' | 'fr' | 'en';
    };

    const messages = Array.isArray(body.messages) ? body.messages : [];
    const locale = body.locale === 'fr' || body.locale === 'en' ? body.locale : 'ar';

    if (messages.length === 0) {
      return NextResponse.json({ error: 'Messages required' }, { status: 400 });
    }

    await hydrateAiUsageFromDb();
    const modelMessages = await convertToModelMessages(messages);

    let result: Awaited<ReturnType<ReturnType<typeof createAdminVoiceAgent>['generate']>> | null = null;
    let lastErr: unknown = null;

    for (const modelId of ADMIN_VOICE_LLM_FALLBACKS) {
      const t0 = Date.now();
      try {
        const agent = createAdminVoiceAgent({ defaultActor: 'agent-hub:web', modelId });
        result = await agent.generate({
          messages: modelMessages,
          options: {
            locale,
            actor: 'agent-hub:web'
          }
        });
        const usage = (result as { totalUsage?: { inputTokens?: number; outputTokens?: number } }).totalUsage;
        recordAiUsage({
          service: 'llm',
          provider: 'gemini',
          model: modelId,
          status: 'ok',
          inputTokens: usage?.inputTokens,
          outputTokens: usage?.outputTokens,
          latencyMs: Date.now() - t0
        });
        break;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        recordAiUsage({
          service: 'llm',
          provider: 'gemini',
          model: modelId,
          status: /429|quota/i.test(msg) ? 'rate_limited' : 'error',
          latencyMs: Date.now() - t0
        });
      }
    }

    if (!result) {
      throw lastErr || new Error('All Gemini models failed');
    }

    await flushAiUsageToDb();
    return NextResponse.json({
      ok: true,
      text: result.text || 'تم تنفيذ الطلب.'
    });
  } catch (err) {
    console.error('[hub/voice/chat] error:', err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Agent error' },
      { status: 500 }
    );
  }
}
