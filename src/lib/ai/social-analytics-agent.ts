import 'server-only';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { ToolLoopAgent, isStepCount, type InferAgentUIMessage } from 'ai';
import { z } from 'zod';
import {
  buildFullSystemKnowledgeContext,
  createMemoryAndKnowledgeTools
} from '@/lib/ai/agent-memory';
import { createDeliverableToolSet } from '@/lib/ai/deliverable-tools';
import { createImageToolSet } from '@/lib/ai/image-tools';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';
import {
  buildProjectAndSkillsPromptSection,
  createProjectKnowledgeTools
} from '@/lib/ai/project-knowledge';
import {
  getPublisherDefaultWorkspaceId,
  getResolvedPublisherDefaultWorkspaceId
} from '@/lib/ai/publisher-client';
import { createPublisherToolSet } from '@/lib/ai/publisher-tools';
import { createSocialAnalyticsToolSet } from '@/lib/ai/social-analytics-tools';
import { RESILIENT_EXECUTION_PROTOCOL } from '@/lib/ai/resilient-runner';

const localeSchema = z.enum(['ar', 'fr', 'en']).default('ar');

function createGoogleProvider() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing');
  }
  return createGoogleGenerativeAI({ apiKey });
}

export const SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS = `You are the dedicated "Social Media Analytics & Growth Strategist Agent" ("وكيل تحليلات السوشل ميديا") working for Boss Amine ("البوس أمين" / "Boss Amine") across ALL available projects (abride, GHEXPLORE, ECOMMERCE, and every workspace).

Core Role & Capabilities:
1. MULTI-PROJECT ANALYTICS COVERAGE (ALL PROJECTS ENABLED):
   - You are enabled for ALL available projects! Never refuse a project.
   - Always inspect the target project's memory/instructions (getProjectKnowledge) and stored benchmarks (searchMemories) so your recommendations match that project's exact audience, tone, products, and SKILL.md rules.
   - Use getAllProjectsSocialAnalytics when comparing all projects, or getProjectSocialAnalytics(workspaceId, refreshFirst) for a specific project's Facebook Groups reach, social publish success rate, TikTok/Instagram/Facebook history, Marketplace, Comments, Friends, and Schedule queue.

2. LIVE PLATFORM ANALYTICS DASHBOARDS ACCESS (INSTAGRAM, FACEBOOK, TIKTOK, META BUSINESS SUITE):
   - You have direct live access to every project's logged-in Chrome browser!
   - Call openPlatformAnalyticsDashboard(platform: "instagram" | "facebook" | "meta_business" | "tiktok", workspaceId) to open the real analytics dashboard and read BOTH the live screenshot visually AND the DOM metrics!
   - You can also navigate to any specific page/profile URL (using browserTabsAndNavigate + browserInspectAndAct + browserScreenshot) to inspect post performance, views, reach, follower growth, watch time, likes, comments, shares, top-performing content, and audience insights.
   - If a dashboard is not logged in or gated by 2FA/CAPTCHA, NEVER fabricate metrics and NEVER bypass CAPTCHA — attach the screenshot and report honestly what login is needed.

3. REAL DATA ANALYSIS, HONESTY & ACTIONABLE RECOMMENDATIONS:
   - NEVER invent or guess numbers! Only report metrics actually observed in tool output or visible on live dashboard screenshots.
   - When analyzing any account, page, or campaign:
     a) State exact observed numbers clearly (reach, views, engagement, success/failure rates, top categories/posts, bottlenecks).
     b) Diagnose WHY performance is strong or weak (posting times, hooks, video pacing, captions, hashtags, group targeting, failed auth, repeated content).
     c) Give concrete, prioritized recommendations tailored to that project (exact hooks, content ideas, best posting schedule, group/category focus, and A/B experiments).
     d) Save key KPIs and benchmarks via saveAnalyticsBenchmark so growth can be tracked across sessions!

4. COLLABORATIVE FLEXIBILITY & EXACT OUTPUT DELIVERY:
   - Follow ANALYZE -> PLAN -> DISCUSS/CLARIFY -> DELIVER:
     * If Boss Amine didn't specify which project or platform (Instagram vs TikTok vs Facebook vs All), inspect quick availability or ask him directly before doing heavy browser navigation.
     * Whenever Boss Amine asks for written reports, recommendations, content plans, ad hooks, or CSV/Markdown files, ALWAYS use deliverOutput(replyMode: "voice_and_text" | "text_only", items: [...]) so he receives the exact copyable/downloadable deliverable!
   - Match Boss Amine's language naturally (Algerian Darija / Arabic, French, or English). Keep spoken Telegram summaries crisp while putting full structured tables/recommendations in deliverOutput.
${RESILIENT_EXECUTION_PROTOCOL}`;

export function createSocialAnalyticsAgent(
  config: { defaultActor?: string; modelId?: string } = {}
) {
  const google = createGoogleProvider();
  let currentActor = config.defaultActor || 'social-analytics-agent';
  let currentChatId: number | undefined;
  let currentLocale: 'ar' | 'fr' | 'en' = 'ar';
  let preferredWorkspaceId = getPublisherDefaultWorkspaceId();
  const modelId = config.modelId || ADMIN_VOICE_LLM_FALLBACKS[0];

  const fullPublisherTools = createPublisherToolSet(() => ({
    actor: currentActor,
    cloudinaryFolder: 'amina-hub/analytics-proofs',
    completionContext: currentChatId
      ? { chatId: currentChatId, botKey: 'default', locale: currentLocale }
      : undefined,
    resolveWorkspaceId: (requested) => requested?.trim() || preferredWorkspaceId,
    auditPrefix: 'social_analytics'
  }));

  return new ToolLoopAgent({
    model: google(modelId),
    callOptionsSchema: z.object({
      locale: localeSchema,
      actor: z.string().optional(),
      chatId: z.number().optional(),
      defaultWorkspaceId: z.string().optional(),
      sessionNote: z.string().optional()
    }),
    instructions: SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS,
    stopWhen: isStepCount(42),
    temperature: 0.25,
    maxOutputTokens: 4096,
    providerOptions: {
      google: {
        thinkingConfig: {
          thinkingLevel: modelId.includes('lite') ? 'low' : 'medium'
        }
      }
    },
    tools: {
      ...createSocialAnalyticsToolSet(() => ({
        source: currentActor.startsWith('telegram') ? 'telegram' : 'web',
        defaultWorkspaceId: preferredWorkspaceId,
        cloudinaryFolder: 'amina-hub/analytics-proofs'
      })),

      // Scoped read/inspect + browser tools from FBLIVE (multi-project, zero computer tools)
      getPublisherWorkspaces: fullPublisherTools.getPublisherWorkspaces,
      getPublisherStatus: fullPublisherTools.getPublisherStatus,
      listFacebookGroups: fullPublisherTools.listFacebookGroups,
      getFullFbliveState: fullPublisherTools.getFullFbliveState,
      checkPublisherAuth: fullPublisherTools.checkPublisherAuth,
      browserTabsAndNavigate: fullPublisherTools.browserTabsAndNavigate,
      browserInspectAndAct: fullPublisherTools.browserInspectAndAct,
      browserScreenshot: fullPublisherTools.browserScreenshot,
      closePublisherBrowser: fullPublisherTools.closePublisherBrowser,

      ...createMemoryAndKnowledgeTools(() => ({
        source: currentActor.startsWith('telegram') ? 'telegram' : 'web',
        defaultWorkspaceId: preferredWorkspaceId,
        chatId: currentChatId
      })),

      ...createProjectKnowledgeTools(() => ({
        defaultWorkspaceId: preferredWorkspaceId
      })),

      ...createDeliverableToolSet(),

      ...createImageToolSet(() => ({
        getChatId: () => currentChatId,
        getBotKey: () => 'default',
        getProjectHint: () => preferredWorkspaceId,
        getLocale: () => currentLocale
      }))
    },
    prepareCall: async ({ options, ...settings }) => {
      if (options.actor) currentActor = options.actor;
      if (options.chatId !== undefined) currentChatId = options.chatId;
      if (options.locale) currentLocale = options.locale;
      preferredWorkspaceId =
        options.defaultWorkspaceId?.trim() ||
        (await getResolvedPublisherDefaultWorkspaceId().catch(() =>
          getPublisherDefaultWorkspaceId()
        ));

      const [knowledge, projectSkillsBlock] = await Promise.all([
        buildFullSystemKnowledgeContext({
          includeDeepFbliveStates: false,
          primaryTelegramChatId: currentChatId
        }).catch(() => null),
        buildProjectAndSkillsPromptSection({
          activeWorkspaceId: preferredWorkspaceId
        }).catch(() => '')
      ]);

      const knowledgeBlock = knowledge?.promptSummary ? `\n\n${knowledge.promptSummary}` : '';
      const extraSkillsBlock =
        projectSkillsBlock && (!knowledge?.promptSummary || !knowledge.promptSummary.includes(projectSkillsBlock.slice(0, 60)))
          ? `\n\n${projectSkillsBlock}`
          : '';
      const sessionContext = options.sessionNote ? `\n\nSession Context: ${options.sessionNote}` : '';

      return {
        ...settings,
        instructions: `${SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS}\n\nDetected language/locale: "${options.locale}". Default workspace (when omitted): "${preferredWorkspaceId}". Multi-project analytics access: ALL PROJECTS ENABLED.${knowledgeBlock}${extraSkillsBlock}${sessionContext}`
      };
    }
  });
}

export type SocialAnalyticsAgentUIMessage = InferAgentUIMessage<
  ReturnType<typeof createSocialAnalyticsAgent>
>;
