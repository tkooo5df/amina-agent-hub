import { NextResponse } from 'next/server';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText } from 'ai';
import { z } from 'zod';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { timingSafeEqualStr } from '@/lib/security/crypto';
import { generateGeminiProductThumbnailOnly } from '@/lib/ai/image-tools';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';

export const maxDuration = 60;

const MODELS = [
  'gemini-3.1-flash-lite-preview',
  'gemini-flash-lite-latest',
  'gemini-3.7-flash',
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-4-helium',
  ...ADMIN_VOICE_LLM_FALLBACKS,
  'gemini-flash-latest',
].filter((m, idx, arr) => arr.indexOf(m) === idx);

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

function extractJsonObject(raw: string): unknown {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const slice = firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned;
  return JSON.parse(slice);
}

async function runGeminiJson<T>(
  prompt: string,
  schema: z.ZodType<T>,
  timeoutMs = 15000
): Promise<{ data: T; model: string }> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY missing on AMINA Agent Hub');
  }
  const google = createGoogleGenerativeAI({ apiKey });
  let lastErr: unknown = null;

  for (const model of MODELS) {
    try {
      const result = await generateText({
        model: google(model),
        temperature: 0.15,
        maxOutputTokens: 4096,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(timeoutMs),
        prompt: `${prompt}\n\nIMPORTANT: Return ONLY valid raw JSON with no markdown fences and no extra commentary.`
      });
      const parsed = extractJsonObject(result.text);
      const validated = schema.parse(parsed);
      return { data: validated, model };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('All Gemini models failed');
}

const AnalyzeOffersResponseSchema = z.object({
  decisions: z.array(
    z.object({
      idx: z.coerce.number().int(),
      relevant: z.boolean(),
      accessFormat: z.enum(['account', 'invite', 'link', 'key', 'upgrade', 'cookies']).catch('account'),
      accountType: z.enum(['Private', 'Shared', 'Family']).catch('Private'),
      qualityTier: z.string().min(1).catch('Premium'),
      durationDays: z.coerce.number().int().positive().catch(30),
      durationAr: z.string().min(1).catch('شهر واحد'),
      durationFr: z.string().min(1).catch('1 mois'),
      durationEn: z.string().min(1).catch('1 month'),
      warrantyAr: z.string().min(1).catch('ضمان كامل المدة'),
      warrantyFr: z.string().min(1).catch('Garantie complète'),
      warrantyEn: z.string().min(1).catch('Full duration warranty'),
      keepForCustomer: z.boolean().catch(true)
    })
  )
});

const DescriptionsResponseSchema = z.object({
  ar: z.string().min(10),
  fr: z.string().min(10),
  en: z.string().min(10),
  shortDescriptionAr: z.string().min(5),
  seoTitle: z.string().min(5),
  seoDescription: z.string().min(10),
  tags: z.array(z.string()).min(1)
});

const DiscoverFamiliesResponseSchema = z.object({
  families: z.array(
    z.object({
      family: z.string().min(2),
      categorySlug: z.enum(['streaming', 'ai-software', 'education-utilities', 'iptv']),
      keyword: z.string().min(2)
    })
  )
});

const OrganizeCatalogResponseSchema = z.object({
  merges: z
    .array(
      z.object({
        canonicalName: z.string().min(1),
        canonicalFamily: z.string().min(1),
        canonicalSlug: z.string().min(1),
        categorySlug: z
          .enum(['streaming', 'ai-software', 'education-utilities', 'iptv'])
          .optional()
          .catch(undefined),
        productIds: z.array(z.string().min(6)).min(2)
      })
    )
    .default([]),
  renames: z
    .array(
      z.object({
        productId: z.string().min(6),
        cleanName: z.string().min(1),
        cleanFamily: z.string().min(1),
        cleanSlug: z.string().min(1),
        categorySlug: z
          .enum(['streaming', 'ai-software', 'education-utilities', 'iptv'])
          .optional()
          .catch(undefined)
      })
    )
    .default([])
});

export async function POST(req: Request) {
  if (!(await isAuthorizedRequest(req))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  const mode = String(body.mode || '');

  try {
    if (mode === 'analyze_offers') {
      const family = String(body.family || '').trim();
      const items = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
      if (!family || items.length === 0) {
        return NextResponse.json({ ok: false, error: 'family and non-empty items required' }, { status: 400 });
      }

      const prompt = `You are a senior digital-products e-commerce analyst for CONTIDIGITAL (an Algerian & global digital subscriptions store).
Analyze EVERY supplier item below for product family "${family}" by CAREFULLY READING BOTH "title" AND "description"!

Items:
${JSON.stringify(items)}

Return JSON: {"decisions": [...]} containing one object per item "idx":
1. "relevant":
   - Set false if this item is a DIFFERENT product/brand from "${family}" (CRITICAL: "Autodesk 3ds Max" != "HBO Max"; "Tài khoản Figma" != "VidIQ"; "CapCut Credits" != "Credit Codex"; "Autodesk Admin" != "Microsoft Office").
   - CRITICAL: Set false (AND keepForCustomer: false) if "description" or "title" indicates an EMPTY / UNSUBSCRIBED / NO-PLAN account (e.g., "No Plan", "Kling No Plan 65credit", "with no membership or plan", "asks for payment on login", "no active plan", "empty account", "free plan") when selling an active "${family}" subscription!
2. "accessFormat": MUST accurately classify HOW the buyer receives it based on BOTH title AND description:
   - "link" = activation/login/access link (e.g. description says "Receive an automatic/automated login link", "[LINK]", promo link, sheerid link)
   - "invite" = email invitation / workspace team seat on buyer's email (ONLY for products that genuinely have team/family email invites like ChatGPT Team, Canva, Figma, Notion, Autodesk, Adobe Team, Cursor Team! CRITICAL: Streaming/VPN/AI-video/individual tools like Netflix, Disney+, Crunchyroll, Prime Video, HBO, IPTV, CapCut, Veo, Kling, Suno, Runway, ElevenLabs, NordVPN, Surfshark NEVER have team email invites! Also NEVER mark a "share", "shared", "slot", or "Individual" listing as "invite"! If a listing says "Own Email" or "Your Email" without "invite"/"team"/"family", classify as "upgrade", NOT "invite").
   - "key" = license key / product key / code / voucher / serial ([KEY], cdk, code, voucher)
   - "upgrade" = activation/renewal/upgrade directly on buyer's existing active account / own email
   - "cookies" = browser cookies JSON/session file (when it's raw cookies without link/account access)
   - "account" = ready-made login account or shared profile credentials
3. "accountType":
   - CRITICAL DESCRIPTION CHECK: If title OR description says "slot", "share", "shared", "1 profile", "private slot", "single profile", "pin code", "use 1 device", "use only one device", or "do not change password" (even if the word "Private" appears before "slot"!) -> set "Shared" (it is 1 shared profile slot on an account, NOT a full dedicated account!).
   - Set "Family" ONLY when description says "Family plan" / "5 profiles" / "5 users".
   - Set "Private" ONLY for full dedicated single-buyer accounts/admin access/links/keys/upgrades/invites.
4. "qualityTier": CRITICAL DEDUPLICATION RULE! Never split identical plans into duplicate offers!
   - For Netflix: "Premium", "4K", "4K UHD", "Ultra HD" are ALL the SAME plan -> ALWAYS output "4K UHD" (unless title explicitly says "Standard", "Basic", or "Ads").
   - For other streaming, music & VPNs (Disney+, Crunchyroll, Prime Video, HBO, Spotify, YouTube, Apple Music, Tidal, Deezer, Surfshark, NordVPN, ExpressVPN, ProtonVPN, PureVPN): ALWAYS output "Premium" (unless title EXPLICITLY says "Lite" or "With Ads" — NEVER output "Standard" just because description mentions standard warranty/delivery!).
   - For SaaS/AI tools whose flagship plan is "Pro" (Wispr Flow, Framer, Figma, CapCut, Canva, Cursor, Perplexity, Kling, Suno, Runway, HeyGen, ElevenLabs, Gamma, Lovable, Replit, Bolt): unify bare "Premium" and "Pro" as "Pro" (unless title explicitly says "Ultra", "Max", "Plus", "Business", "Admin Panel", "Essential", or "Standard"). Never emit both "Pro" and "Premium" for the exact same plan!
   - For API / Credit / Token bundles (including "$1000 Credit", "100M Token"): ALWAYS output "API ($X)" or "API (XM Token)", NEVER "Premium"! For "Autodesk 3ds Max", "Max" is the software name, NOT a tier — output "Premium". For "OpenArt", "4K Credits" means 4,000 credits, NOT "4K UHD" — output "Essential" or "Pro".
   - Keep qualityTier short (1-2 words max): "4K UHD", "Premium", "Plus", "Pro", "Business", "Standard", "Ultra", "Trial", "Edu", "Go".
5. "durationDays": Canonical integer (28-31d / 1m -> 30, 90d / 3m -> 90, 180d / 6m -> 180, 350-366d / 12m / 1y / 1Y -> 365, 2 Años / 2y -> 730, 3y / 3 years -> 1095, 7d / 1w -> 7, lifetime -> 3650). Watch carefully for "1Y", "3y", "2 Años"!
6. "durationAr", "durationFr", "durationEn": e.g. "شهر واحد" / "1 mois" / "1 month", "سنة كاملة" / "1 an" / "1 year", "3 سنوات" / "3 ans" / "3 years".
7. "warrantyAr", "warrantyFr", "warrantyEn": Parse exact warranty from title + description ("29 Day Warranty" -> "ضمان 29 يوم", "28-Day" -> "ضمان 28 يوم", "[NW]" / "Non warranty" -> "بدون ضمان (فحص عند التسليم)", "[FW]" / "full warranty" -> "ضمان كامل المدة (<durationAr>)").
8. "keepForCustomer": Strict deduplication & clean organization without hiding distinct durations or plans!
   - Keep ALL genuinely distinct offers across durations (7D, 1M, 3M, 6M, 1Y, 2Y, 3Y, Lifetime), quality/plan tiers (Trial, Edu, Go, Standard, Plus, Pro, Ultra, Business, API quotas), and access formats (Private, Shared, Family, Link, Invite, Upgrade, Key) — up to 20 offers!
   - Organize & classify consistently so the storefront can sort cleanly by Duration ascending (1D -> 7D -> 1M -> 3M -> 6M -> 1Y -> 2Y -> 3Y -> Lifetime) AND Account Privacy (Private -> Family -> Shared): NEVER confuse "Shared" vs "Private" or mix duration days!
   - NEVER hide a valid 6M, 1Y, Pro, Ultra, or Business tier just because cheaper 1M offers exist; mark ONLY true overpriced duplicates sharing the exact same accessFormat + accountType + qualityTier + durationDays as keepForCustomer: false, and keep Trial / Edu separated from paid Plus / Pro / Premium.
   - Exclude raw cookies when real links or accounts exist for the same duration.`;

      const { data, model } = await runGeminiJson(prompt, AnalyzeOffersResponseSchema);
      return NextResponse.json({ ok: true, usedAi: true, model, ...data });
    }

    if (mode === 'generate_descriptions') {
      const family = String(body.family || '').trim();
      const productName = String(body.productName || family).trim();
      const variants = Array.isArray(body.variants) ? body.variants.slice(0, 8) : [];
      const supplierDescriptions = Array.isArray(body.supplierDescriptions) ? body.supplierDescriptions.slice(0, 6) : [];
      const supplierTitles = Array.isArray(body.supplierTitles) ? body.supplierTitles.slice(0, 10) : [];

      const prompt = `You are a senior e-commerce copywriter for CONTIDIGITAL (Algeria + worldwide).
First, STUDY the supplier descriptions and supplier titles below for "${productName}" (family: "${family}") to understand what this exact service/subscription/API provides, any usage rules, device limits, API credits/quotas, and delivery steps.
Then REWRITE a UNIQUE, fresh, natural product description in THREE languages (Arabic, French, English) tailored specifically to "${productName}".

Curated customer offers: ${JSON.stringify(variants)}
Supplier descriptions to study & rewrite: ${JSON.stringify(supplierDescriptions)}
Supplier titles: ${JSON.stringify(supplierTitles)}

Strict Rules:
- FORBIDDEN: Do NOT reuse any generic boilerplate intro across products (NEVER write "احصل على اشتراك ... الرسمي بتسليم سريع وضمان موثوق", NEVER write "تفاصيل من عرض المورد" or "Détails fournisseur" or "Supplier specs", and NEVER copy raw supplier admin notes like "contact admin", "whoever wants", or "mail | pass | 2fa").
- Every product MUST open with a bespoke, customer-friendly sentence explaining what "${productName}" actually does and who it is for, incorporating concrete features & usage rules rewritten naturally from the supplier info!
- Explain the exact delivery/activation format (ready account, link, email invite, license key, upgrade on account, API credits/key, or cookies) and account type (Private / Shared / Family).
- Include any important supplier rules or specs (e.g., API credit quota, device limits, no password change for shared profiles, instant vs manual activation).
- Explicitly state the EXACT WARRANTY duration in ALL THREE languages (AR / FR / EN) and mention available payments (BaridiMob, Edahabia/CIB, CCP, Binance Pay / USDT).
- Keep each language concise (4-6 crisp bullet lines, NO markdown tables, NO hashtags).
Return JSON: {"ar": "...", "fr": "...", "en": "...", "shortDescriptionAr": "...", "seoTitle": "...", "seoDescription": "...", "tags": ["..."]}`;

      const { data, model } = await runGeminiJson(prompt, DescriptionsResponseSchema);
      return NextResponse.json({ ok: true, usedAi: true, model, ...data });
    }

    if (mode === 'discover_families') {
      const sampleTitles = Array.isArray(body.sampleTitles) ? body.sampleTitles.slice(0, 100) : [];
      if (sampleTitles.length === 0) {
        return NextResponse.json({ ok: true, usedAi: true, families: [] });
      }
      const prompt = `You are categorizing supplier digital product titles for CONTIDIGITAL (a serious, curated digital subscriptions, AI software, VPNs, productivity tools, and streaming storefront).
Extract ONLY rational, legitimate consumer/pro digital subscriptions & software products (such as Netflix, ChatGPT, Claude, Gemini, Canva, CapCut, Cursor, Figma, Notion, Adobe, Microsoft Office, NordVPN, Surfshark, ExpressVPN, Duolingo, TradingView, Steam, Xbox, IPTV, Qwen, Muse AI, etc.).
STRICTLY FORBIDDEN — NEVER extract or invent these spam/irrational categories:
- NEVER extract SMM boosts / social spam ("Facebook Post", "Facebook Stars", "Facebook Followers", "Facebook Reels", "Facebook Group", "Facebook Business Manager", "Clone Facebook", "Instagram Services/Shares/Reacts", "TikTok Likes", "Telegram Channel/Group/Post/Shares", "10K Views", "100K Likes", "Auto Spam"). (Keep ONLY "Telegram" if it is Telegram Premium or Telegram Stars).
- NEVER extract OTP/SMS/phone rentals or bulk email/account spam ("OTP Rental", "Rent Number", "Rent OTP", "SMS Panel", "Indian Num", "Indian T/G", "Hotmail", "Gmail", "Outlook", "Proxy", "Stock US").
- NEVER extract physical/food/bank vouchers or scripts ("Discount Coffee", "Swiggy", "MB Bank", "PayPal", "Ads Bot", "Source Of", "F!rebase", "Admin Cavan", "Akash Bundle", "Amazon Free", "Test API").
- CRITICAL API RULE: NEVER create a separate "API", "API TEST", "API Token", "API <Brand>", or "<Brand> API" family! ALWAYS map every API / token / credit pack directly into its parent brand family:
  • GPT API / OpenAI API / API Codex / Codex Verify -> "ChatGPT"
  • Claude API -> "Claude"
  • Gemini API / Google AI API -> "Gemini"
  • Grok API / xAI API -> "SuperGrok"
  • Qwen API / API Qwen -> "Qwen"
  • Muse API -> "Muse AI"
  • ElevenLabs API -> "ElevenLabs"
  • Any "<Brand> API" -> "<Brand>"!
- "family" MUST be ONLY the clean canonical brand/product name WITHOUT extra duration, API, or warranty codes.
- "keyword" MUST be an exact short lowercase substring present inside the supplier titles.
Return up to 35 clean canonical product families.
Titles: ${JSON.stringify(sampleTitles)}
Return JSON: {"families": [{"family": "Clean Brand Name", "categorySlug": "streaming|ai-software|education-utilities|iptv", "keyword": "exact lowercase match substring"}]}`;

      const { data, model } = await runGeminiJson(prompt, DiscoverFamiliesResponseSchema);
      return NextResponse.json({ ok: true, usedAi: true, model, ...data });
    }

    if (mode === 'organize_catalog') {
      const productsList = Array.isArray(body.products) ? body.products.slice(0, 250) : [];
      if (productsList.length === 0) {
        return NextResponse.json({ ok: true, usedAi: true, merges: [], renames: [] });
      }
      const prompt = `You are the Senior Store Catalog Architect for CONTIDIGITAL (digital subscriptions & software store).
Analyze the entire store product catalog below and fix TWO problems:
1. "merges": Find groups of 2+ product rows that represent the SAME brand/family despite messy or slightly different names, AND strictly merge every API product into its parent brand (for example: "API GPT" + "API CODEX" + "Codex Api" + "ChatGPT" -> "ChatGPT"; "Muse API" + "Muse AI" -> "Muse AI"; "API Qwen" + "Qwen API" -> "Qwen"; "Claude API" + "Claude" -> "Claude"; "Love Pdf" + "iLovePDF" -> "iLovePDF"; "Adobe CC" + "Adobe Creative Cloud"; "Canva" + "Canva Pro"; "Grok" + "SuperGrok"). Include EVERY exact product id in "productIds". NEVER merge genuinely distinct brands!
2. "renames": For any remaining single product whose name/family/slug has ugly noise (all-caps spam, trailing/leading "API", durations like "PureVPN 7-Day", suffixes like "SNAPCHAT PLUS GIFT PRIVATE", "FW", "-2" duplicate slugs, or wrong category), return clean canonical naming ("Qwen", "PureVPN", "Snapchat+", "Scribd", "Zoom") and clean categorySlug.
Note: The store catalog will also automatically organize all offers inside each product by Duration ascending (1D -> 1M -> 1Y -> Lifetime) and Account Type (Private -> Family -> Shared).
Catalog: ${JSON.stringify(productsList)}
Return JSON: {"merges": [...], "renames": [...]}`;

      const { data, model } = await runGeminiJson(prompt, OrganizeCatalogResponseSchema, 25000);
      return NextResponse.json({ ok: true, usedAi: true, model, ...data });
    }

    if (mode === 'generate_thumbnail') {
      const productName = String(body.productName || body.family || '').trim();
      const brand = String(body.brand || productName).trim();
      const customPrompt = String(body.prompt || '').trim();
      const apiKeyOverride = typeof body.apiKeyOverride === 'string' ? body.apiKeyOverride.trim() : undefined;
      if (!productName && !customPrompt) {
        return NextResponse.json({ ok: false, error: 'productName or prompt required' }, { status: 400 });
      }
      const prompt =
        customPrompt ||
        `Create a premium horizontal 16:9 ecommerce thumbnail for a digital subscription product "${productName}" (brand: "${brand}"). Luxurious physical rounded-square collectible object on dark obsidian studio backdrop with the authentic official pictorial brand icon centered inside translucent tinted glass and brushed stone/resin depth. NO typography or brand text inside the square.`;

      const imgRes = await generateGeminiProductThumbnailOnly({
        productName: productName || brand,
        brand: brand || productName,
        prompt,
        apiKeyOverride,
        folder: 'contidigital/ai-images'
      });

      if (!imgRes.ok || !imgRes.url) {
        const status = imgRes.reason === 'quota_exceeded' || imgRes.reason === 'billing_required' ? 402 : 500;
        return NextResponse.json(
          {
            ok: false,
            source: 'gemini_ai',
            reason: imgRes.reason || 'generation_failed',
            error: imgRes.error || 'Gemini image generation failed'
          },
          { status }
        );
      }

      return NextResponse.json({
        ok: true,
        url: imgRes.url,
        source: 'gemini_ai',
        modelUsed: imgRes.modelUsed || 'gemini-image'
      });
    }

    return NextResponse.json({ ok: false, error: 'Unsupported mode' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || 'AI analysis failed' },
      { status: 500 }
    );
  }
}
