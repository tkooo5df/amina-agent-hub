import { NextResponse } from 'next/server';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { timingSafeEqualStr } from '@/lib/security/crypto';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/admin-voice';
import { createContidigitalOnlyAgent } from '@/lib/ai/contidigital-agent';
import { runWithSelfHealingRecovery, type AgentResultLike } from '@/lib/ai/resilient-runner';
import { runAgentTaskById } from '@/lib/ai/agent-automation';

export const maxDuration = 120;

async function isAuthorizedRequest(req: Request): Promise<boolean> {
  const auth = (req.headers.get('authorization') || '').trim();
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const validKeys = [
    process.env.CONTIDIGITAL_AGENT_API_KEY,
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

export async function POST(req: Request) {
  if (!(await isAuthorizedRequest(req))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized agent invocation' }, { status: 401 });
  }

  let body: {
    mode?: 'task' | 'custom';
    trigger?: 'manual' | 'cron' | 'api';
    family?: string;
    dryRun?: boolean;
    forceDescriptions?: boolean;
    forceImages?: boolean;
    customInstruction?: string;
  } = {};

  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const custom = (body.customInstruction || '').trim();
  const trigger = body.trigger || 'api';

  // If no custom override and no single-family filter, execute the tracked 5h AMINE task directly
  if (!custom && !body.family && !body.dryRun && !body.forceDescriptions && !body.forceImages) {
    const taskRes = await runAgentTaskById('task_amina_contidigital_products_5h', {
      trigger
    });
    return NextResponse.json({
      ok: taskRes.ok,
      agent: 'amina',
      taskId: 'task_amina_contidigital_products_5h',
      modelUsed: taskRes.log?.modelUsed || null,
      summary: taskRes.log?.summary || taskRes.error || 'Done',
      toolsUsed: taskRes.log?.toolsUsed || [],
      error: taskRes.error
    });
  }

  const instruction = custom
    ? custom
    : [
        `نفّذ الآن مهمة مسير المنتجات بالذكاء الاصطناعي على متجر CONTIDIGITAL عبر أداة contiAiProductManager:`,
        body.family ? `- العائلة المستهدفة: "${body.family}"` : '- كل العائلات المستهدفة',
        body.dryRun ? '- وضع المعاينة فقط (dryRun: true) بدون حفظ.' : '- وضع التطبيق الفعلي والحفظ (dryRun: false).',
        body.forceDescriptions ? '- أعد كتابة الأوصاف بكل اللغات (AR / FR / EN).' : '',
        body.forceImages ? '- أعد تخمين/توليد الصور بالبرومبت المعتمد.' : '',
        `بعد التنفيذ، أعطني ملخصاً دقيقاً بالعربية لأرخص الموردين المختارين والأسعار الجديدة (+40% ربح) والمخزون والأوصاف والصور.`
      ]
        .filter(Boolean)
        .join('\n');

  const runOut = await runWithSelfHealingRecovery<AgentResultLike>({
    models: ADMIN_VOICE_LLM_FALLBACKS,
    maxRecoveryAttempts: 2,
    runModelAttempt: async ({ modelId, recoveryInstruction }) => {
      const agent = createContidigitalOnlyAgent({
        defaultActor: `bridge:${trigger}:amina`,
        modelId
      });
      const prompt = recoveryInstruction ? `${instruction}\n\n${recoveryInstruction}` : instruction;
      return (await agent.generate({
        messages: [{ role: 'user', content: prompt }],
        options: {
          locale: 'ar',
          actor: `bridge:${trigger}:amina`,
          sessionNote: `CONTIDIGITAL AI Manager Delegation (${trigger})`
        }
      })) as unknown as AgentResultLike;
    }
  });

  const toolsUsed = new Set<string>();
  let aiManagerRun: any = null;
  let previewData: any = null;

  for (const step of runOut.result.steps || []) {
    for (const tc of step.toolCalls || []) toolsUsed.add(tc.toolName);
    for (const tr of step.toolResults || []) {
      toolsUsed.add(tr.toolName);
      if (tr.toolName === 'contiAiProductManager') {
        const out = tr.output as Record<string, any> | undefined;
        if (out?.run) aiManagerRun = out.run;
        if (out?.comparisons) previewData = out;
      }
    }
  }

  return NextResponse.json({
    ok: true,
    agent: 'amina',
    modelUsed: runOut.modelUsed,
    summary: String(runOut.result.text || '').trim(),
    toolsUsed: Array.from(toolsUsed),
    run: aiManagerRun,
    preview: previewData
  });
}
