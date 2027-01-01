import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { timingSafeEqualStr } from '@/lib/security/crypto';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';
import { createAbridePublicWhatsAppAgent, createPublisherOnlyAgent } from '@/lib/ai/publisher-agent';
import { runWithSelfHealingRecovery, type AgentResultLike } from '@/lib/ai/resilient-runner';
import { fetchAbrideOverview, getAbrideConfig, isAbrideConfigured } from '@/lib/abride/abride-client';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

async function isAuthorizedRequest(req: Request): Promise<boolean> {
  const auth = (req.headers.get('authorization') || '').trim();
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const validKeys = [
    process.env.ABRIDE_AGENT_API_KEY,
    process.env.AMINA_AGENT_API_KEY,
    process.env.CRON_SECRET
  ]
    .map((k) => (k || '').trim())
    .filter(Boolean);

  if (token && validKeys.some((k) => timingSafeEqualStr(token, k))) {
    return true;
  }

  try {
    await requireHubAuth();
    return true;
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  const cfg = getAbrideConfig();
  const authorized = await isAuthorizedRequest(req);
  if (!authorized) {
    return NextResponse.json({
      ok: true,
      service: 'amina-agent-hub-abride-endpoint',
      configured: isAbrideConfigured(),
      siteUrl: cfg.siteUrl
    });
  }

  const overview = await fetchAbrideOverview();
  return NextResponse.json({
    ...overview,
    service: 'amina-agent-hub-abride-endpoint'
  });
}

export async function POST(req: Request) {
  if (!(await isAuthorizedRequest(req))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized agent invocation' }, { status: 401 });
  }

  let body: {
    action?: 'overview' | 'run';
    audience?: 'admin' | 'public_whatsapp';
    trigger?: 'manual' | 'cron' | 'api';
    locale?: 'ar' | 'fr' | 'en';
    instruction?: string;
    customInstruction?: string;
  } = {};

  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  if (body.action === 'overview') {
    const overview = await fetchAbrideOverview();
    return NextResponse.json(overview, { status: overview.ok ? 200 : 500 });
  }

  const instruction = (body.customInstruction || body.instruction || '').trim();
  if (!instruction) {
    return NextResponse.json(
      { ok: false, error: 'instruction (or action: "overview") is required' },
      { status: 400 }
    );
  }

  const trigger = body.trigger || 'api';
  const audience = body.audience === 'public_whatsapp' ? 'public_whatsapp' : 'admin';
  const locale = body.locale === 'fr' || body.locale === 'en' ? body.locale : 'ar';

  const runOut = await runWithSelfHealingRecovery<AgentResultLike>({
    models: ADMIN_VOICE_LLM_FALLBACKS,
    maxRecoveryAttempts: 2,
    runModelAttempt: async ({ modelId, recoveryInstruction }) => {
      const prompt = recoveryInstruction ? `${instruction}\n\n${recoveryInstruction}` : instruction;
      if (audience === 'public_whatsapp') {
        const publicAgent = createAbridePublicWhatsAppAgent({ modelId });
        return (await publicAgent.generate({
          messages: [{ role: 'user', content: prompt }],
          options: { locale }
        })) as unknown as AgentResultLike;
      }

      const agent = createPublisherOnlyAgent({
        defaultActor: `bridge:${trigger}:abride`,
        modelId,
        defaultWorkspaceId: 'default',
        workspaceLabel: 'abride',
        botKey: 'abride_publisher',
        cloudinaryFolder: 'abride/api'
      });
      return (await agent.generate({
        messages: [{ role: 'user', content: prompt }],
        options: {
          locale,
          actor: `bridge:${trigger}:abride`,
          defaultWorkspaceId: 'default',
          workspaceLabel: 'abride',
          sessionNote: `abride API invocation (${trigger})`
        }
      })) as unknown as AgentResultLike;
    }
  });

  const toolsUsed = new Set<string>();
  for (const step of runOut.result.steps || []) {
    for (const tc of step.toolCalls || []) toolsUsed.add(tc.toolName);
    for (const tr of step.toolResults || []) toolsUsed.add(tr.toolName);
  }

  return NextResponse.json({
    ok: true,
    agent: 'abride',
    modelUsed: runOut.modelUsed,
    summary: String(runOut.result.text || '').trim(),
    toolsUsed: Array.from(toolsUsed)
  });
}
