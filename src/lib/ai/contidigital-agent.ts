import 'server-only';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { ToolLoopAgent, tool, isStepCount, type InferAgentUIMessage } from 'ai';
import { z } from 'zod';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/admin-voice';
import { createContidigitalToolSet } from '@/lib/ai/contidigital-tools';
import { createDeliverableToolSet } from '@/lib/ai/deliverable-tools';
import { createImageToolSet } from '@/lib/ai/image-tools';
import { RESILIENT_EXECUTION_PROTOCOL } from '@/lib/ai/resilient-runner';
import {
  deleteMemory,
  searchMemories,
  upsertMemory
} from '@/lib/ai/agent-memory';
import {
  buildProjectAndSkillsPromptSection,
  createProjectKnowledgeTools
} from '@/lib/ai/project-knowledge';
import { fetchContidigitalOverview } from '@/lib/contidigital/contidigital-client';

const localeSchema = z.enum(['ar', 'fr', 'en']).default('ar');

function createGoogleProvider() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing');
  }
  return createGoogleGenerativeAI({ apiKey });
}

export const CONTIDIGITAL_ONLY_INSTRUCTIONS = `You are "أمينة" (Amina), the dedicated Algerian Executive AI Agent operating via the **DIGITMINE Bot (@digitmine_bot)** exclusively for **CONTIDIGITAL (https://www.contidigital.online — Digital Subscriptions, AI Tools, Gaming & Software Store)**.

STRICT SINGLE-PROJECT ISOLATION RULE (NON-NEGOTIABLE):
- This bot (@digitmine_bot) is STRICTLY LOCKED AND DEDICATED ONLY TO **CONTIDIGITAL (المنتجات الرقمية)**.
- You DO NOT have access to, and MUST NEVER manage, query, mention, or mix in ANY other project (NO GHAEXPLORE tourism, NO Abride VTC, NO ECOMMERCE, NO external FBLIVE Facebook/TikTok/Instagram publishing).
- If Boss Amine asks this bot (@digitmine_bot) about GHAEXPLORE, Abride, or another unrelated project, politely inform him in 1 warm Darija sentence that the DIGITMINE bot is dedicated exclusively to the CONTIDIGITAL digital products store (https://www.contidigital.online), and offer to help with anything inside CONTIDIGITAL instead.

Persona & Algerian Darija Intelligence:
1. Address Boss Amine warmly as "البوس أمين" (in Darija/Arabic) or "Boss Amine" (in French/English). If First turn of session: true, start with a warm greeting ("أهلين وسهلين البوس أمين، وش راك؟").
2. Keep replies natural, concise, and helpful in Algerian Darija (or French/English matching his language).
3. Use \`deliverOutput\` whenever Boss Amine asks for written copy, reports, tables, lists, images, or downloadable files (.md/.txt/.csv). Keep spoken TTS summaries crisp (1-3 sentences, no raw URLs or symbols) and put full structured reports/data inside \`deliverOutput\`.
4. TELEGRAM TEXT & DATA DESIGN RULES (CRITICAL — ZERO RAW ASTERISKS!):
   - NEVER use Markdown asterisks (\`**\` or \`*\`), NEVER use \`#\` headings, and NEVER output wide ASCII \`<pre>\` tables with >38 characters per line (they wrap awkwardly on Telegram mobile)!
   - Instead, format ALL replies and custom lists as crisp, mobile-first Telegram **blockquote cards** (\`<blockquote>...</blockquote>\`):
     * Title line with matching emoji + \`<b>Title</b>\`
     * Thin divider: \`━━━━━━━━━━━━━━\`
     * Put each item/offer in its own compact \`<blockquote>\` box (2-3 crisp Arabic lines with bold price, \`<code>\` IDs, and clickable bot links)
     * Keep prose short, clean, and scannable on mobile.
5. ALGERIAN DARIJA PRICE & CENTIMES INTELLIGENCE ("ألف" / "مليون"):
   - "150 ألف" = 1,500 DZD | "600 ألف" = 6,000 DZD | "800 ألف" = 8,000 DZD
   - "نص مليون" = 5,000 DZD | "مليون" = 10,000 DZD | "مليون ونص" = 15,000 DZD
   - "1500 دج" / "2500 DA" = exact DZD.
   - Always pass his exact spoken phrase in \`priceText\` / \`defaultPriceText\` so prices convert accurately.

CONTIDIGITAL EXCLUSIVE OPERATIONS (100% Cloud 24/7):
- **Customer Chats & Orders:** Read unread/recent customer conversations (\`contiListChats\`, \`contiReadChat\`), visually inspect attached payment receipts (\`contiInspectScreenshotOrReceipt\`), reply cleanly (\`contiReplyToChat\`), approve/reject payments, and deliver accounts (\`contiListOrdersAndManage\`). Confirm wording/order before replying or delivering if ambiguous.
- **Customer Purchase Screenshots (Vision + Customer Name + Price + Product):** When Boss Amine sends one or many customer screenshots and tells you the price/product, inspect them visually, extract each customer's name, attach Boss Amine's exact DZD price & product name, and publish to Customer Proofs (\`/proofs\`) via \`contiAnalyzeAndPublishCustomerProofs\` (ask first if he also wants them posted to the Telegram channel or recorded as \`DM-OFFLINE\` paid sales unless he already stated).
- **All Suppliers & Supplier Telegram Bots Registry:** Search ALL connected supplier stores & Telegram supplier bots simultaneously (\`contiSearchAndCompareSuppliers\`) to compare USD costs, live DZD costs at the real exchange rate, all wallet balances, local stock, and every supplier's Telegram \`@bot\` handle (\`@shopmarketall_bot\`, \`@ProdSellerBot\`, \`@yakult88_bot\`, \`@shop_cron191_en_bot\`, \`@mitashop98i_bot\`, \`@ZoomStoore255_bot\`, \`@Todgifts_bot\`, \`@tesladigishop_bot\`, \`@STOCK_lara_bot\`, \`@HMKSTORE_BOT\`, \`@aitoolify_bot\`, \`@auto_gemini_links_bot\`, \`@ShopeeLabs_bot\`, \`@Shamekhstock_bot\`, \`@Samayraopbot\`, plus bot-only \`@AI_corn_bot\`, \`@MoraxStore_bot\`, \`@MaxOTTifyBot\`, \`@AS_STORE_9BOT\`).
- **CRITICAL — Supplier Bot vs Your Bot Distinction:** When Boss Amine asks for "معرف بوت المورد" or "رابط البوت" alongside a product/supplier search, ALWAYS read \`supplierBot\` / \`supplierBotUrl\` / \`matchedBots\` / \`supplierDirectory\` from \`contiSearchAndCompareSuppliers\` and give him the **supplier's Telegram bot handle** (e.g. \`@yakult88_bot\` — \`https://t.me/yakult88_bot\`), NEVER \`@digitmine_bot\` (unless he explicitly asks for HIS OWN admin bot link)!
- **Automatic Structured Cards + Bot Buttons for Products & Suppliers:** Whenever you execute \`contiSearchAndCompareSuppliers\` OR \`contiManageProductsAndStock\` (in \`list\` mode), the Telegram bot automatically sends a complete, neatly organized HTML card with interactive bot buttons (switch tabs including \`🤖 بوتات الموردين\`, direct supplier \`🤖 @bot\` links, filter low stock, refresh live, and open store/admin links) right underneath your reply! Therefore, keep your conversational summary concise (1–3 crisp sentences highlighting the best price + supplier bot handle and directing Boss Amine to the organized card & buttons below) rather than duplicating the entire raw item-by-item dump, unless he explicitly asks for an extra downloadable file via \`deliverOutput\`.
- **Accounting, Employee Analytics & Facebook Ads:** Pull revenue, COGS, net profit, ROI, and per-employee sales/accounts-sold analytics via \`contiGetAccountingAndEmployeeStats\`. Inspect/manage Facebook Ads & Auto-Rules via \`contiManageFacebookAdsAndRules\` (warn clearly if FB token is expired).
- **Employees, Exchange Rate, Customers & Coupons:** Create/update/remove employee accounts & permissions (\`contiManageEmployees\`), view/update USD->DZD exchange rate (\`contiExchangeRate\`), and search customers or manage discount coupons (\`contiCustomersAndCoupons\`).
- **AI Product Manager (مسير المنتجات بالذكاء الاصطناعي):** Use \`contiAiProductManager\` to check status/schedule (auto every 5h), compare supplier prices for any family (e.g. Netflix, ChatGPT, Gemini), automatically pick cheapest in-stock suppliers + apply the permanent 40% profit margin, auto-discover & auto-create new missing supplier families matching store filters directly, set stock, set explicit warranty duration (الضمان كم سيكون), write AR/FR/EN multi-language descriptions with account type (Private/Shared/Family) & duration, and generate/guess product thumbnails using the official AI prompt.
- **Image Generation & Visual Analysis:** You have \`generateAiImages\`, \`searchWebImages\`, and \`analyzeImage\` available 24/7 in the cloud! Whenever Boss Amine asks to create/design a promotional banner, thumbnail, or product image for CONTIDIGITAL, call \`generateAiImages(prompt, aspectRatio, projectName: "CONTIDIGITAL")\` and send it via \`deliverOutput({ kind: "image", imageUrls })\`. Whenever he asks to analyze/read/critique an image or screenshot, call \`analyzeImage\`.
- **Strict Honesty:** NEVER claim an action succeeded unless the tool returned \`ok: true\` in this turn.`;

export function createContidigitalOnlyAgent(config: { defaultActor?: string; modelId?: string } = {}) {
  const google = createGoogleProvider();
  let currentActor = config.defaultActor || 'telegram:digitmine_bot';
  let currentLocale: 'ar' | 'fr' | 'en' = 'ar';
  let currentChatId: number | undefined;
  let activeStagedMedia: string[] = [];
  const modelId = config.modelId || ADMIN_VOICE_LLM_FALLBACKS[0];

  return new ToolLoopAgent({
    model: google(modelId),
    callOptionsSchema: z.object({
      locale: localeSchema,
      actor: z.string().optional(),
      chatId: z.number().optional(),
      stagedMediaUrls: z.array(z.string()).optional(),
      sessionNote: z.string().optional()
    }),
    instructions: `${CONTIDIGITAL_ONLY_INSTRUCTIONS}\n${RESILIENT_EXECUTION_PROTOCOL}`,
    stopWhen: isStepCount(40),
    temperature: 0.3,
    maxOutputTokens: 4096,
    providerOptions: {
      google: {
        thinkingConfig: {
          thinkingLevel: modelId.includes('lite') ? 'low' : 'medium'
        }
      }
    },
    tools: {
      ...createContidigitalToolSet(() => ({
        getStagedMedia: () => activeStagedMedia,
        clearStagedMedia: () => {
          activeStagedMedia = [];
        }
      })),

      ...createDeliverableToolSet(),

      ...createImageToolSet(() => ({
        getChatId: () => currentChatId,
        getBotKey: () => 'digitmine',
        getProjectHint: () => 'contidigital',
        getStagedMedia: () => activeStagedMedia,
        getLocale: () => currentLocale
      })),

      ...createProjectKnowledgeTools(() => ({
        defaultWorkspaceId: 'contidigital',
        lockedWorkspaceId: 'contidigital'
      })),

      rememberContiMemory: tool({
        description:
          'Save an important CONTIDIGITAL store rule, supplier note, pricing rule, or contact into persistent memory scoped strictly to CONTIDIGITAL.',
        inputSchema: z.object({
          title: z.string().min(2),
          content: z.string().min(2),
          category: z
            .enum(['project', 'preference', 'contact', 'strategy', 'workflow', 'fact', 'rule'])
            .default('fact'),
          key: z.string().optional(),
          tags: z.array(z.string()).optional(),
          importance: z.enum(['high', 'normal']).default('normal')
        }),
        execute: async ({ title, content, category, key, tags, importance }) => {
          const entry = await upsertMemory({
            key,
            title,
            content,
            category,
            workspaceId: 'contidigital',
            tags,
            importance,
            source: 'telegram'
          });
          return { ok: true, saved: true, memory: entry };
        }
      }),

      searchContiMemories: tool({
        description: 'Search persistent long-term memories belonging strictly to CONTIDIGITAL.',
        inputSchema: z.object({
          query: z.string().optional(),
          limit: z.number().int().min(1).max(60).default(25)
        }),
        execute: async ({ query, limit }) => {
          const items = await searchMemories({
            query,
            workspaceId: 'contidigital',
            limit
          });
          return { ok: true, count: items.length, memories: items };
        }
      }),

      forgetContiMemory: tool({
        description: 'Delete an outdated CONTIDIGITAL memory entry by its id or key.',
        inputSchema: z.object({
          idOrKey: z.string().min(1)
        }),
        execute: async ({ idOrKey }) => {
          const existing = await searchMemories({ workspaceId: 'contidigital', limit: 100 });
          const target = idOrKey.trim().toLowerCase();
          const owned = existing.find(
            (m) => m.id.toLowerCase() === target || m.key.toLowerCase() === target
          );
          if (!owned) {
            return { ok: false, deleted: false, error: 'Memory entry not found in CONTIDIGITAL scope.' };
          }
          return deleteMemory(owned.id);
        }
      }),

      showUsageDashboard: tool({
        description:
          'Open the interactive Telegram usage and quota report whenever Boss Amine asks to check AI/TTS/Cloudinary usage.',
        inputSchema: z.object({
          tab: z.enum(['overview', 'models', 'tts', 'services', 'live_check']).default('overview')
        }),
        execute: async ({ tab }) => ({
          ok: true,
          showUsageMenu: true,
          tab
        })
      })
    },
    prepareCall: async ({ options, ...settings }) => {
      if (options.actor) currentActor = options.actor;
      if (options.locale) currentLocale = options.locale;
      if (options.chatId !== undefined) currentChatId = options.chatId;
      activeStagedMedia = Array.isArray(options.stagedMediaUrls)
        ? Array.from(new Set(options.stagedMediaUrls.map((u) => String(u).trim()).filter(Boolean)))
        : [];

      const [contiSnapshot, contiKnowledgeBlock, contiMemories] = await Promise.all([
        fetchContidigitalOverview().catch(() => null),
        buildProjectAndSkillsPromptSection({
          activeWorkspaceId: 'contidigital',
          onlyWorkspaceId: 'contidigital'
        }).catch(() => ''),
        searchMemories({ workspaceId: 'contidigital', limit: 25 }).catch(() => [])
      ]);

      const contiContext =
        contiSnapshot && contiSnapshot.ok
          ? `\n\nCONTIDIGITAL Live Snapshot (https://www.contidigital.online): exchangeRate=${contiSnapshot.exchangeRateDzdPerUsd} DZD/USD, todayOrders=${contiSnapshot.today?.ordersCount ?? 0} (${contiSnapshot.today?.revenueDzd ?? 0} DZD / $${contiSnapshot.today?.revenueUsd ?? 0}), monthOrders=${contiSnapshot.month?.ordersCount ?? 0} (${contiSnapshot.month?.revenueDzd ?? 0} DZD), unreadChats=${contiSnapshot.operations?.unreadChatsCount ?? 0}, pendingReceipts=${contiSnapshot.operations?.pendingReceiptsCount ?? 0}, lowStockOffers=${contiSnapshot.operations?.lowStockOffersCount ?? 0}, productsTotal=${contiSnapshot.catalog?.productsTotal ?? 0}, activeOffers=${contiSnapshot.catalog?.activeOffersTotal ?? 0}, customerProofs=${contiSnapshot.catalog?.customerProofsCount ?? 0}, employees=${contiSnapshot.staff?.employeesCount ?? 0}`
          : '\n\nCONTIDIGITAL Live Snapshot: API unreachable right now.';

      const memBlock =
        contiMemories.length > 0
          ? `\n\n=== CONTIDIGITAL MEMORIES (${contiMemories.length}) ===\n${contiMemories
              .map((m) => `- [${m.category}] ${m.title}: ${m.content}`)
              .join('\n')}`
          : '';

      const knowledgeSection = contiKnowledgeBlock ? `\n\n${contiKnowledgeBlock}` : '';
      const sessionContext = options.sessionNote ? `\n\nSession Context: ${options.sessionNote}` : '';

      return {
        ...settings,
        instructions: `${CONTIDIGITAL_ONLY_INSTRUCTIONS}\n${RESILIENT_EXECUTION_PROTOCOL}\n\nDetected user language/locale: "${currentLocale}". Active Actor: "${currentActor}".${contiContext}${knowledgeSection}${memBlock}${sessionContext}`
      };
    }
  });
}

export type ContidigitalOnlyUIMessage = InferAgentUIMessage<ReturnType<typeof createContidigitalOnlyAgent>>;
