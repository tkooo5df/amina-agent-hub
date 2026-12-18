import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { convertToModelMessages, type ModelMessage, type UIMessage } from 'ai';
import { ADMIN_VOICE_LLM_FALLBACKS, createAdminVoiceAgent } from '@/lib/ai/admin-voice';
import { createSocialAnalyticsAgent } from '@/lib/ai/social-analytics-agent';
import { createSocialPageManagerAgent } from '@/lib/ai/social-page-manager-agent';
import { isAgentEnabledForProject } from '@/lib/ai/project-knowledge';
import { runWithSelfHealingRecovery, type AgentResultLike } from '@/lib/ai/resilient-runner';
import {
  hydrateMemoriesFromDb,
  hydrateWebCopilotSession,
  resetWebCopilotSession,
  saveWebCopilotSession,
  type WebCopilotDeliverable,
  type WebCopilotTurn
} from '@/lib/ai/agent-memory';
import { flushAiUsageToDb, hydrateAiUsageFromDb, recordAiUsage } from '@/lib/ai/usage-tracker';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { safeErrorMessage } from '@/lib/security/redact';
import type { AdminCreatableKind } from '@/types/shared';

export const maxDuration = 120;

export async function GET() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const session = await hydrateWebCopilotSession();
  return NextResponse.json({ ok: true, session });
}

export async function DELETE() {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const session = await resetWebCopilotSession();
  return NextResponse.json({ ok: true, session });
}

export async function POST(req: Request) {
  try {
    await requireHubAuth();
  } catch {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      text?: string;
      messages?: UIMessage[];
      locale?: 'ar' | 'fr' | 'en';
      agentId?: 'amina' | 'social_analytics' | 'social_page_manager';
      activeWorkspaceId?: string;
      mediaUrls?: string[];
      reset?: boolean;
    };

    if (body.reset) {
      const session = await resetWebCopilotSession();
      return NextResponse.json({ ok: true, session });
    }

    const locale = body.locale === 'fr' || body.locale === 'en' ? body.locale : 'ar';
    const agentId =
      body.agentId === 'social_analytics'
        ? 'social_analytics'
        : body.agentId === 'social_page_manager'
          ? 'social_page_manager'
          : 'amina';

    await Promise.all([hydrateAiUsageFromDb(), hydrateMemoriesFromDb()]);
    const session = await hydrateWebCopilotSession();

    const incomingMedia = Array.isArray(body.mediaUrls)
      ? body.mediaUrls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u))
      : [];
    let stagedMedia = Array.from(new Set([...session.stagedMedia, ...incomingMedia]));
    const activeWorkspaceId =
      body.activeWorkspaceId !== undefined
        ? body.activeWorkspaceId.trim()
        : session.activeWorkspaceId;

    if (activeWorkspaceId && !(await isAgentEnabledForProject(agentId, activeWorkspaceId))) {
      return NextResponse.json(
        {
          ok: false,
          blockedByProjectSettings: true,
          error: `الوكيل "${agentId}" غير مفعّل حالياً في إعدادات المشروع "${activeWorkspaceId}". أضِفه من إعدادات المشروع أولاً.`
        },
        { status: 403 }
      );
    }

    let userPromptText = (body.text || '').trim();
    let modelMessages: ModelMessage[] = [];

    if (userPromptText) {
      const promptWithMedia =
        incomingMedia.length > 0
          ? `${userPromptText}\n[Uploaded media URLs (${incomingMedia.length}): ${incomingMedia.join(', ')}]`
          : userPromptText;
      modelMessages = [
        ...session.modelHistory,
        { role: 'user', content: promptWithMedia }
      ];
    } else if (Array.isArray(body.messages) && body.messages.length > 0) {
      modelMessages = await convertToModelMessages(body.messages);
      const lastMsg = body.messages[body.messages.length - 1];
      const textParts = (lastMsg?.parts || [])
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text);
      userPromptText = textParts.join('\n').trim();
    } else if (incomingMedia.length > 0) {
      userPromptText = `تم رفع ${incomingMedia.length} ملف(ات) وسائط جديدة.`;
      modelMessages = [
        ...session.modelHistory,
        {
          role: 'user',
          content: `تم إرفاق وسائط جديدة بدون وصف بعد (DO NOT publish yet unless Boss Amine says so — confirm receipt and ask for caption/destination!).\n[Uploaded media URLs (${stagedMedia.length}): ${stagedMedia.join(', ')}]`
        }
      ];
    } else {
      return NextResponse.json({ error: 'Text or messages required' }, { status: 400 });
    }

    const incomingImageUrls = incomingMedia.filter(
      (u) => !/\/video\/upload\/|\.(mp4|mov|webm|mkv)(\?|$)/i.test(u)
    );
    const liveModelMessages: ModelMessage[] =
      incomingImageUrls.length > 0 && modelMessages.length > 0
        ? [
            ...modelMessages.slice(0, -1),
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text:
                    typeof modelMessages[modelMessages.length - 1].content === 'string'
                      ? (modelMessages[modelMessages.length - 1].content as string)
                      : userPromptText
                },
                ...incomingImageUrls.slice(0, 6).map((u) => ({
                  type: 'image' as const,
                  image: new URL(u)
                }))
              ]
            }
          ]
        : modelMessages;

    const noteParts: string[] = [];
    if (session.modelHistory.length === 0) {
      noteParts.push('First turn of session: true');
    }
    if (stagedMedia.length > 0) {
      noteParts.push(`Staged media URLs (${stagedMedia.length}): ${stagedMedia.join(', ')}`);
    }
    if (session.lastItem) {
      noteParts.push(
        `Last focused item: ${session.lastItem.kind} "${session.lastItem.title}" (id=${session.lastItem.id})`
      );
    }

    type AgentGenerateResult =
      | Awaited<ReturnType<ReturnType<typeof createAdminVoiceAgent>['generate']>>
      | Awaited<ReturnType<ReturnType<typeof createSocialAnalyticsAgent>['generate']>>
      | Awaited<ReturnType<ReturnType<typeof createSocialPageManagerAgent>['generate']>>;

    const resilientOut = await runWithSelfHealingRecovery<AgentResultLike>({
      models: ADMIN_VOICE_LLM_FALLBACKS,
      maxRecoveryAttempts: 2,
      runModelAttempt: async ({ modelId, recoveryInstruction }) => {
        const effectiveMessages: ModelMessage[] = recoveryInstruction
          ? [...liveModelMessages, { role: 'user', content: recoveryInstruction }]
          : liveModelMessages;

        if (agentId === 'social_analytics') {
          const analyticsAgent = createSocialAnalyticsAgent({
            defaultActor: 'agent-hub:web:analytics',
            modelId
          });
          return (await analyticsAgent.generate({
            messages: effectiveMessages,
            options: {
              locale,
              actor: 'agent-hub:web:analytics',
              defaultWorkspaceId: activeWorkspaceId || undefined,
              sessionNote: noteParts.join(' | ') || undefined
            }
          })) as unknown as AgentResultLike;
        }
        if (agentId === 'social_page_manager') {
          const pageMgrAgent = createSocialPageManagerAgent({
            defaultActor: 'agent-hub:web:page_manager',
            modelId
          });
          return (await pageMgrAgent.generate({
            messages: effectiveMessages,
            options: {
              locale,
              actor: 'agent-hub:web:page_manager',
              defaultWorkspaceId: activeWorkspaceId || undefined,
              sessionNote: noteParts.join(' | ') || undefined
            }
          })) as unknown as AgentResultLike;
        }
        const aminaAgent = createAdminVoiceAgent({ defaultActor: 'agent-hub:web', modelId });
        return (await aminaAgent.generate({
          messages: effectiveMessages,
          options: {
            locale,
            actor: 'agent-hub:web',
            defaultWorkspaceId: activeWorkspaceId || undefined,
            stagedMediaUrls: stagedMedia,
            sessionNote: noteParts.join(' | ') || undefined
          }
        })) as unknown as AgentResultLike;
      },
      onModelUsage: ({ modelId, status, latencyMs, usage }) => {
        recordAiUsage({
          service: 'llm',
          provider: 'gemini',
          model: modelId,
          status,
          inputTokens: usage?.inputTokens,
          outputTokens: usage?.outputTokens,
          latencyMs
        });
      }
    });

    const result = resilientOut.result as unknown as AgentGenerateResult;

    const replyText = (result.text || '').trim() || 'تم تنفيذ الطلب.';
    const screenshots: string[] = [];
    const proofLinks: string[] = [];
    const toolsUsed: string[] = [];
    const deliverables: WebCopilotDeliverable[] = [];
    let memoriesUpdated = false;
    let nextLastItem = session.lastItem;
    let nextWorkspaceId = activeWorkspaceId;

    for (const step of result.steps || []) {
      for (const tr of step.toolResults || []) {
        toolsUsed.push(tr.toolName);
        const output = tr.output as Record<string, unknown> | undefined;
        if (!output) continue;

        if (
          tr.toolName === 'rememberMemory' ||
          tr.toolName === 'forgetMemory' ||
          tr.toolName === 'updateProjectKnowledge' ||
          tr.toolName === 'manageSkillMd'
        ) {
          memoriesUpdated = true;
        }

        if (tr.toolName === 'deliverOutput' && output.deliverable === true && Array.isArray(output.items)) {
          for (const rawItem of output.items) {
            if (!rawItem || typeof rawItem !== 'object') continue;
            const item = rawItem as WebCopilotDeliverable;
            if (item.kind === 'image' && Array.isArray(item.imageUrls)) {
              for (const u of item.imageUrls) {
                if (typeof u === 'string' && /^https?:\/\//i.test(u)) screenshots.push(u);
              }
            }
            deliverables.push(item);
          }
        }

        if (
          (tr.toolName === 'delegateToSocialAnalyticsAgent' ||
            tr.toolName === 'delegateToSocialPageManagerAgent' ||
            tr.toolName === 'openAllPlatformsForMonitoring') &&
          output.ok === true
        ) {
          if (Array.isArray(output.screenshots)) {
            for (const u of output.screenshots) {
              if (typeof u === 'string' && /^https?:\/\//i.test(u)) screenshots.push(u);
            }
          }
          if (Array.isArray(output.deliverables)) {
            for (const rawItem of output.deliverables) {
              if (rawItem && typeof rawItem === 'object') {
                deliverables.push(rawItem as WebCopilotDeliverable);
              }
            }
          }
        }

        if (
          tr.toolName === 'manageFbliveWorkspaceAndCampaign' &&
          output.ok === true &&
          typeof output.workspaceId === 'string' &&
          output.workspaceId.trim()
        ) {
          nextWorkspaceId = output.workspaceId.trim();
        }

        if (
          (tr.toolName === 'publishToFacebookGroups' ||
            tr.toolName === 'publishToSocialMedia' ||
            tr.toolName === 'createAdminListing' ||
            tr.toolName === 'addPhotosToListing' ||
            tr.toolName === 'contiAnalyzeAndPublishCustomerProofs' ||
            tr.toolName === 'contiRecordOfflineSale' ||
            (tr.toolName === 'updateAdminListing' &&
              Array.isArray(output.imageUrls) &&
              stagedMedia.some((u) => (output.imageUrls as string[]).includes(u)))) &&
          output.ok === true
        ) {
          stagedMedia = [];
          if (typeof output.proofsPageUrl === 'string') proofLinks.push(output.proofsPageUrl);
        }

        if (
          (tr.toolName === 'searchWebImages' || tr.toolName === 'generateAiImages') &&
          output.ok === true &&
          Array.isArray(output.imageUrls)
        ) {
          for (const u of output.imageUrls) {
            if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
              screenshots.push(u);
              stagedMedia = Array.from(new Set([...stagedMedia, u]));
            }
          }
        }

        if (
          (tr.toolName === 'createAdminListing' || tr.toolName === 'updateAdminListing') &&
          output.ok === true
        ) {
          nextLastItem = {
            kind: output.kind as AdminCreatableKind,
            id: String(output.id || ''),
            slug: String(output.slug || ''),
            title: String(output.title || '')
          };
          if (typeof output.publicPreviewUrl === 'string') proofLinks.push(output.publicPreviewUrl);
          if (typeof output.adminPreviewUrl === 'string') proofLinks.push(output.adminPreviewUrl);
          if (Array.isArray(output.imageUrls)) {
            for (const u of output.imageUrls) {
              if (typeof u === 'string' && /^https?:\/\//i.test(u)) screenshots.push(u);
            }
          }
        }

        const shot = output.proofScreenshotUrl || output.screenshotUrl;
        if (typeof shot === 'string' && /^https?:\/\//i.test(shot)) {
          screenshots.push(shot);
        }
        if (Array.isArray(output.proofUrls)) {
          for (const u of output.proofUrls) {
            if (typeof u === 'string' && /^https?:\/\//i.test(u)) proofLinks.push(u);
          }
        }
        if (
          typeof output.url === 'string' &&
          /^https?:\/\//i.test(output.url) &&
          !/about:blank/i.test(output.url)
        ) {
          proofLinks.push(output.url);
        }
      }
    }

    const uniqueScreenshots = Array.from(new Set(screenshots)).slice(0, 6);
    const uniqueLinks = Array.from(new Set(proofLinks)).slice(0, 8);
    const uniqueTools = Array.from(new Set(toolsUsed));

    const now = new Date().toISOString();
    const userTurn: WebCopilotTurn = {
      id: crypto.randomUUID(),
      role: 'user',
      text: userPromptText,
      ...(incomingMedia.length > 0 ? { mediaUrls: incomingMedia } : {}),
      ...(nextWorkspaceId ? { workspaceId: nextWorkspaceId } : {}),
      createdAt: now
    };
    const assistantTurn: WebCopilotTurn = {
      id: crypto.randomUUID(),
      role: 'assistant',
      text: replyText,
      ...(uniqueScreenshots.length > 0 ? { screenshots: uniqueScreenshots } : {}),
      ...(uniqueLinks.length > 0 ? { proofLinks: uniqueLinks } : {}),
      ...(uniqueTools.length > 0 ? { toolsUsed: uniqueTools } : {}),
      ...(deliverables.length > 0 ? { deliverables } : {}),
      ...(nextWorkspaceId ? { workspaceId: nextWorkspaceId } : {}),
      createdAt: new Date().toISOString()
    };

    const nextSession = await saveWebCopilotSession({
      turns: [...session.turns, userTurn, assistantTurn],
      modelHistory: [...modelMessages, { role: 'assistant', content: replyText }],
      stagedMedia,
      activeWorkspaceId: nextWorkspaceId,
      lastItem: nextLastItem
    });

    await flushAiUsageToDb();
    return NextResponse.json({
      ok: true,
      text: replyText,
      attempts: resilientOut.attempts,
      recovered: resilientOut.recovered,
      recoveryNotes: resilientOut.recoveryNotes,
      screenshots: uniqueScreenshots,
      proofLinks: uniqueLinks,
      toolsUsed: uniqueTools,
      deliverables,
      memoriesUpdated,
      stagedMedia: nextSession.stagedMedia,
      activeWorkspaceId: nextSession.activeWorkspaceId,
      turns: nextSession.turns
    });
  } catch (err) {
    console.error('[hub/voice/chat] error:', safeErrorMessage(err));
    return NextResponse.json(
      { ok: false, error: safeErrorMessage(err) || 'Agent error' },
      { status: 500 }
    );
  }
}
