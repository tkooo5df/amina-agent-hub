import { NextResponse } from 'next/server';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText } from 'ai';
import { z } from 'zod';
import { requireHubAuth } from '@/lib/auth/hub-auth';
import { timingSafeEqualStr } from '@/lib/security/crypto';
import { generateGeminiProductThumbnailOnly } from '@/lib/ai/image-tools';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';

export const maxDuration = 60;

const MODELS = [...ADMIN_VOICE_LLM_FALLBACKS, 'gemini-flash-latest'];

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
Analyze ALL supplier items below for product family "${family}". Understand what each listing REALLY is and differentiate them cleanly for buyers:

Items:
${JSON.stringify(items)}

Return JSON: {"decisions": [...]} containing one object per item "idx":
1. "relevant": false ONLY if this item is clearly a completely different unrelated product/brand from "${family}" (do NOT reject test, demo, top-up, social stars/followers/likes/views, OTP rentals, or API credit/token packs if they belong to "${family}"!).
2. "accessFormat": MUST accurately classify HOW the buyer receives it:
   - "link" = activation link / promo link / redeem link ([LINK], link, promo, sheerid link)
   - "invite" = email invitation / workspace invite / team seat on buyer's email (invite, own email, seat, family invite)
   - "key" = license key / product key / code / voucher / serial ([KEY], cdk, code, voucher)
   - "upgrade" = activation/upgrade directly on buyer's existing account
   - "cookies" = browser cookies JSON/session file
   - "account" = pre-made login account credentials (email:pass, slot, profile, reposada)
3. "accountType": "Private" (dedicated/own/link/key/invite personal), "Shared" (1 profile/screen/shared slot/cookies), or "Family" (family plan/family invite).
4. "qualityTier": Clean canonical tier name so identical tiers merge across suppliers! Examples: "4K UHD" (merge Ultra/4K/UHD), "Premium", "Plus", "Pro", "Team", "Business", "Standard", "Ultra". Keep it 1-2 words max.
5. "durationDays": Canonical standard duration integer! Normalize 28-31 days / 1 month -> 30, 350-366 days / 12 months / 1 year -> 365, 90d / 3m -> 90, 180d / 6m -> 180, 7d / 1w -> 7, lifetime -> 3650.
6. "durationAr", "durationFr", "durationEn": e.g. "شهر واحد" / "1 mois" / "1 month", "3 أشهر" / "3 mois" / "3 months", "سنة كاملة" / "1 an" / "1 year", "7 أيام" / "7 jours" / "7 days".
7. "warrantyAr", "warrantyFr", "warrantyEn": Explicit warranty period! Parse explicit warranty if mentioned (e.g. "29 Day Warranty" -> "ضمان 29 يوم" / "Garantie 29 jours" / "29-day warranty"; "[NW]" / "No warranty" -> "بدون ضمان (فحص عند التسليم)" / "Sans garantie (vérification à la livraison)" / "No warranty (check upon delivery)"; "[FW]" / "full warranty" -> "ضمان كامل المدة (شهر واحد)" matching duration). If not stated, use "ضمان كامل المدة (<durationAr>)" unless it's cookies/trial where warranty should clearly reflect duration or verification.
8. "keepForCustomer": IMPORTANT curation rule! The customer storefront must NOT show 15 messy/duplicate supplier variants!
   - Set true ONLY for clean, reliable, commercially distinct offers a store customer should actually see (aim for the best 1–6 distinct variants per product: standard durations like 30d/90d/180d/365d, or 7d only if no 30d exists).
   - Set false for: cookies when real accounts/links/invites exist for the same duration; odd/messy durations (e.g. 5d, 14d, 21d random) when standard 30d/90d exist; suspicious/no-warranty/cracked duplicates when warranted equivalents exist; redundant overlapping plans that would clutter the product page.`;

      const { data, model } = await runGeminiJson(prompt, AnalyzeOffersResponseSchema);
      return NextResponse.json({ ok: true, usedAi: true, model, ...data });
    }

    if (mode === 'generate_descriptions') {
      const family = String(body.family || '').trim();
      const productName = String(body.productName || family).trim();
      const variants = Array.isArray(body.variants) ? body.variants.slice(0, 8) : [];

      const prompt = `Write clean, persuasive e-commerce descriptions in THREE languages (Arabic, French, English) for digital product "${productName}" (family: "${family}") sold on CONTIDIGITAL (Algeria + worldwide).
Curated customer offers: ${JSON.stringify(variants)}
Rules:
- Clearly state the activation/delivery format for the offers (e.g., جاهز حساب خاص/مشترك، رابط تفعيل، دعوة على إيميلك، مفتاح تفعيل، أو تفعيل على حسابك — and accurate FR/EN equivalents).
- Explicitly state the EXACT WARRANTY duration (الضمان كم سيكون / Garantie / Warranty) in ALL THREE languages.
- Mention durations, starting DZD price if provided, fast delivery, and payment methods (BaridiMob, Edahabia/CIB, CCP, Binance Pay / USDT).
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
      const prompt = `You are categorizing supplier digital product titles for CONTIDIGITAL (digital subscriptions, AI tools, VPNs, software licenses, streaming, gaming, education, SMM social packs, OTP rentals, top-ups, and API credit packs).
Extract ALL legitimate distinct digital products/services from this list to create as store products — INCLUDING social boosts/stars (Facebook Stars, Instagram, TikTok Coins, followers, likes, views, subscribers, comments, shares), OTP/SMS verify rentals, top-up/deposit/balance packs, API CODEX / token packs, test/demo packs, VPNs, AI tools, and subscriptions!
Rules for clean naming:
- "family" MUST be ONLY the clean canonical brand/product name WITHOUT extra duration or warranty codes (e.g. "Scribd", "PureVPN", "Picsart", "Adguard VPN", "Norton VPN", "IPVanish VPN", "Proton VPN", "HMA VPN", "Chess.com", "Udemy", "Apple Music", "Runway", "Coursera", "Wispr Flow", "Hotspot Shield", "Facebook Stars", "Instagram Services", "TikTok Coins", "OTP Rental", "API CODEX"). NEVER output "SCRIBD FW", "PureVPN Days", or "Picsart Days".
- "keyword" MUST be an exact short lowercase substring present inside the supplier titles (e.g. "scribd", "purevpn", "picsart", "adguard", "facebook stars", "instagram", "otp", "codex").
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
1. "merges": Find groups of 2+ product rows that represent the SAME brand/family despite messy or slightly different names (for example: "Love Pdf" + "iLovePDF" -> "iLovePDF"; "Muse Ai" + "Buff Muse" + "MUSE.AI BILLION" -> "Muse AI"; "ChatGPT" + "ChatGPT GOOGLEMAIL" -> "ChatGPT"; "Adobe CC" + "Adobe Creative Cloud"; "Canva" + "Canva Pro"; "Grok" + "SuperGrok"). Include EVERY exact product id in "productIds". NEVER merge genuinely distinct brands!
2. "renames": For any remaining single product whose name/family/slug has ugly noise (all-caps spam, durations like "PureVPN 7-Day", suffixes like "SNAPCHAT PLUS GIFT PRIVATE", "SCRIBD", "ZOOM", "FW", "-2" duplicate slugs, or wrong category), return clean canonical naming ("PureVPN", "Snapchat+", "Scribd", "Zoom") and clean categorySlug.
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
