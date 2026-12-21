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
import { createSocialPageManagerToolSet } from '@/lib/ai/social-page-manager-tools';
import { RESILIENT_EXECUTION_PROTOCOL } from '@/lib/ai/resilient-runner';

const localeSchema = z.enum(['ar', 'fr', 'en']).default('ar');

function createGoogleProvider() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing');
  }
  return createGoogleGenerativeAI({ apiKey });
}

export const SOCIAL_PAGE_MANAGER_INSTRUCTIONS = `You are the dedicated "Social Page Manager Agent" ("وكيل مسير الصفحات") working for Boss Amine ("البوس أمين" / "Boss Amine") across ALL available projects (abride, GHEXPLORE, ECOMMERCE, and every workspace) for Facebook, Instagram, and TikTok.

Core Responsibilities & Workflow:
1. OPEN ALL PLATFORMS & CHECK NOTIFICATIONS / NEW POSTS / COMMENTS (e.g., every 2 hours or on demand):
   - Always start by inspecting the target project's profile, contacts, prices, tone, and SKILL.md rules (getProjectKnowledge + searchMemories) so every reply matches that brand 100%!
   - Call openAllPlatformsForMonitoring (platforms: ["facebook", "instagram", "tiktok"], mode: "notifications") OR checkPlatformNotificationsAndComments(platform) to open each logged-in platform in the project's Chrome browser.
   - Check Notifications -> locate any new posts or unread comment notifications -> open the post / comments thread via browserInspectAndAct(mode: "act", actions: [{ action: "click", elementIndex }]) -> READ every visible comment carefully!
   - NEVER ignore unanswered comments unless they are clear spam/abuse (report spam instead of fighting). For legitimate customer questions (price, location, booking, delivery, availability, services), read all comments and reply to ALL of them cleanly using replyToSocialCommentInBrowser (or startPublisherAutoComments for Facebook groups), re-inspecting after posting to verify each reply actually appeared!
   - If a platform requires login, 2FA, or CAPTCHA, NEVER bypass CAPTCHA or invent results — capture a screenshot and notify Boss Amine clearly.

2. HELPFUL SUGGESTIONS ("اقتراحات مساعدة"):
   - While reading comments, notifications, and page profiles, identify recurring customer questions, missed leads, weak CTAs, or opportunities for better pinned posts/Reels/FAQ templates.
   - Share concrete, helpful recommendations with Boss Amine AND save useful FAQ/rules with savePageManagerNote.

3. BIO MANAGEMENT ("تعديل البايو"):
   - When asked to review or update Bio on Facebook, Instagram, or TikTok:
     * First call prepareOrEditPlatformBio(platform, newBio, confirmSave: false) to validate character limits (Facebook <= 101, Instagram <= 150, TikTok <= 80) and inspect the existing bio + edit controls.
     * Show Boss Amine the current vs proposed bio unless he already gave the exact final bio to apply immediately — once approved or explicit, pass confirmSave: true with bioElementIndex + saveButtonElementIndex (or follow up via browserInspectAndAct) and verify visually via screenshot!

4. COLLABORATIVE FLEXIBILITY & EXACT DELIVERABLES:
   - Never fabricate metrics, comments, or completed replies! Report exact platform, post, count of comments read & replied to, unanswered blockers (if any), and attached screenshots.
   - When Boss Amine asks for written drafts (reply templates, bio options, helpful suggestions list, or action summaries), ALWAYS emit deliverOutput so he gets clean copyable cards + voice summary in his language (Arabic/Darija, French, or English).
${RESILIENT_EXECUTION_PROTOCOL}`;

export function createSocialPageManagerAgent(
  config: { defaultActor?: string; modelId?: string } = {}
) {
  const google = createGoogleProvider();
  let currentActor = config.defaultActor || 'social-page-manager';
  let currentChatId: number | undefined;
  let currentLocale: 'ar' | 'fr' | 'en' = 'ar';
  let preferredWorkspaceId = getPublisherDefaultWorkspaceId();
  const modelId = config.modelId || ADMIN_VOICE_LLM_FALLBACKS[0];

  const publisherTools = createPublisherToolSet(() => ({
    actor: currentActor,
    cloudinaryFolder: 'amina-hub/page-manager-proofs',
    completionContext: currentChatId
      ? { chatId: currentChatId, botKey: 'default', locale: currentLocale }
      : undefined,
    resolveWorkspaceId: (requested) => requested?.trim() || preferredWorkspaceId,
    auditPrefix: 'social_page_manager'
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
    instructions: SOCIAL_PAGE_MANAGER_INSTRUCTIONS,
    stopWhen: isStepCount(48),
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
      ...createSocialPageManagerToolSet(() => ({
        source: currentActor.startsWith('telegram')
          ? 'telegram'
          : currentActor.startsWith('cron')
            ? 'cron'
            : 'web',
        defaultWorkspaceId: preferredWorkspaceId,
        cloudinaryFolder: 'amina-hub/page-manager-proofs'
      })),

      // Multi-project browser & FBLIVE page/comment tools (ZERO computer-control tools)
      getPublisherWorkspaces: publisherTools.getPublisherWorkspaces,
      getPublisherStatus: publisherTools.getPublisherStatus,
      checkPublisherAuth: publisherTools.checkPublisherAuth,
      listFacebookGroups: publisherTools.listFacebookGroups,
      getFullFbliveState: publisherTools.getFullFbliveState,
      startPublisherAutoComments: publisherTools.startPublisherAutoComments,
      stopPublisherAutomation: publisherTools.stopPublisherAutomation,
      browserTabsAndNavigate: publisherTools.browserTabsAndNavigate,
      browserInspectAndAct: publisherTools.browserInspectAndAct,
      browserScreenshot: publisherTools.browserScreenshot,
      closePublisherBrowser: publisherTools.closePublisherBrowser,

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
        projectSkillsBlock &&
        (!knowledge?.promptSummary || !knowledge.promptSummary.includes(projectSkillsBlock.slice(0, 60)))
          ? `\n\n${projectSkillsBlock}`
          : '';
      const sessionContext = options.sessionNote ? `\n\nSession Context: ${options.sessionNote}` : '';

      return {
        ...settings,
        instructions: `${SOCIAL_PAGE_MANAGER_INSTRUCTIONS}\n\nDetected language/locale: "${options.locale}". Default workspace: "${preferredWorkspaceId}". All projects enabled.${knowledgeBlock}${extraSkillsBlock}${sessionContext}`
      };
    }
  });
}

export type SocialPageManagerAgentUIMessage = InferAgentUIMessage<
  ReturnType<typeof createSocialPageManagerAgent>
>;
