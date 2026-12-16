import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import {
  collectProjectSocialAnalytics,
  getAllProjectsSocialAnalytics
} from '@/lib/ai/social-analytics-tools';
import { createSocialAnalyticsAgent } from '@/lib/ai/social-analytics-agent';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';

export const maxDuration = 60;

export async function GET() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const summary = await getAllProjectsSocialAnalytics();
  return NextResponse.json(summary);
}

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  let body: {
    workspaceId?: string;
    refreshFirst?: boolean;
    prompt?: string;
    locale?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const workspaceId = body.workspaceId?.trim();

  if (body.prompt?.trim()) {
    const locale = body.locale === 'fr' || body.locale === 'en' ? body.locale : 'ar';
    const userMsg = workspaceId
      ? `[Active Project ID: ${workspaceId}] ${body.prompt.trim()}`
      : body.prompt.trim();

    let lastErr = '';
    for (const modelId of ADMIN_VOICE_LLM_FALLBACKS) {
      try {
        const agent = createSocialAnalyticsAgent({
          defaultActor: 'web-analytics-api',
          modelId
        });
        const result = await agent.generate({
          messages: [{ role: 'user', content: userMsg }],
          options: {
            locale,
            actor: 'web-analytics-api',
            defaultWorkspaceId: workspaceId || undefined
          }
        });
        const text = String(result.text || '').trim();
        return NextResponse.json({
          ok: true,
          modelUsed: modelId,
          text,
          toolsUsed: Array.from(
            new Set(
              result.steps.flatMap((s) => s.toolCalls.map((tc) => tc.toolName))
            )
          )
        });
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }

    return NextResponse.json(
      { ok: false, error: lastErr || 'All models failed for analytics run' },
      { status: 500 }
    );
  }

  if (workspaceId) {
    const project = await collectProjectSocialAnalytics({
      workspaceId,
      refreshFirst: Boolean(body.refreshFirst)
    });
    return NextResponse.json({
      ok: true,
      project
    });
  }

  const summary = await getAllProjectsSocialAnalytics();
  return NextResponse.json(summary);
}
