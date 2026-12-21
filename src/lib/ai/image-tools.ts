import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import { uploadBufferToCloudinary } from '@/lib/cloudinary/server';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';
import { recordAiUsage } from '@/lib/ai/usage-tracker';
import { recordUploadedMediaHistory } from '@/lib/telegram/session-store';

export interface ResolvedImageAsset {
  url: string;
  sourceUrl?: string;
  title?: string;
  source: 'openverse' | 'wikimedia' | 'gemini_ai' | 'pollinations_ai';
  providerModel?: string;
}

export type ImageAspectRatio = '1:1' | '4:5' | '16:9' | '9:16';

const ASPECT_RATIO_DIMENSIONS: Record<ImageAspectRatio, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '4:5': { width: 1024, height: 1280 },
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 }
};

const GEMINI_IMAGE_MODELS = [
  'gemini-3-pro-image-preview',
  'gemini-3-pro-image',
  'gemini-3.1-flash-image-preview',
  'gemini-3.1-flash-image',
  'gemini-2.5-flash-image',
  'nano-banana-pro-preview',
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-lite-image'
] as const;

const CONTIDIGITAL_BRAND_DOMAIN_MAP: Array<[string, string]> = [
  ['netflix', 'netflix.com'],
  ['chatgpt', 'openai.com'],
  ['openai', 'openai.com'],
  ['gemini', 'gemini.google.com'],
  ['claude', 'claude.ai'],
  ['perplexity', 'perplexity.ai'],
  ['spotify', 'spotify.com'],
  ['youtube', 'youtube.com'],
  ['disney', 'disneyplus.com'],
  ['hbo', 'max.com'],
  ['prime', 'primevideo.com'],
  ['canva', 'canva.com'],
  ['capcut', 'capcut.com'],
  ['adobe', 'adobe.com'],
  ['microsoft', 'microsoft.com'],
  ['office', 'office.com'],
  ['cursor', 'cursor.com'],
  ['replit', 'replit.com'],
  ['lovable', 'lovable.dev'],
  ['elevenlabs', 'elevenlabs.io'],
  ['nordvpn', 'nordvpn.com'],
  ['surfshark', 'surfshark.com'],
  ['expressvpn', 'expressvpn.com'],
  ['proton', 'protonvpn.com'],
  ['norton', 'norton.com'],
  ['avira', 'avira.com'],
  ['hma', 'hidemyass.com'],
  ['pia', 'privateinternetaccess.com'],
  ['ipvanish', 'ipvanish.com'],
  ['purevpn', 'purevpn.com'],
  ['hotspot', 'hotspotshield.com'],
  ['adguard', 'adguard.com'],
  ['ilovepdf', 'ilovepdf.com'],
  ['love pdf', 'ilovepdf.com'],
  ['miro', 'miro.com'],
  ['runway', 'runwayml.com'],
  ['framer', 'framer.com'],
  ['jetbrains', 'jetbrains.com'],
  ['autodesk', 'autodesk.com'],
  ['peacock', 'peacocktv.com'],
  ['paramount', 'paramountplus.com'],
  ['apple music', 'music.apple.com'],
  ['headspace', 'headspace.com'],
  ['coursera', 'coursera.org'],
  ['udemy', 'udemy.com'],
  ['edx', 'edx.org'],
  ['scribd', 'scribd.com'],
  ['picsart', 'picsart.com'],
  ['higgsfield', 'higgsfield.ai'],
  ['fish audio', 'fish.audio'],
  ['deepgram', 'deepgram.com'],
  ['muse', 'muse.ai'],
  ['heygen', 'heygen.com'],
  ['chess', 'chess.com'],
  ['zoom', 'zoom.us'],
  ['telegram', 'telegram.org'],
  ['tiktok', 'tiktok.com'],
  ['outlook', 'outlook.com'],
  ['gmail', 'gmail.com'],
  ['windows', 'microsoft.com'],
  ['xbox', 'xbox.com'],
  ['snapchat', 'snapchat.com'],
  ['tradingview', 'tradingview.com'],
  ['quillbot', 'quillbot.com'],
  ['duolingo', 'duolingo.com'],
  ['crunchyroll', 'crunchyroll.com'],
  ['linkedin', 'linkedin.com'],
  ['notion', 'notion.so'],
  ['grammarly', 'grammarly.com'],
  ['figma', 'figma.com'],
  ['github', 'github.com'],
  ['discord', 'discord.com'],
  ['steam', 'steampowered.com'],
  ['suno', 'suno.com'],
  ['kling', 'klingai.com'],
  ['gamma', 'gamma.app'],
  ['deepseek', 'deepseek.com'],
  ['grok', 'x.ai'],
  ['envato', 'envato.com'],
  ['midjourney', 'midjourney.com']
];

async function fetchBrandFaviconInlineData(
  brand: string
): Promise<{ mimeType: string; data: string } | null> {
  const lower = brand.toLowerCase();
  const match = CONTIDIGITAL_BRAND_DOMAIN_MAP.find(([k]) => lower.includes(k));
  const candidateDomain = match?.[1] || `${lower.replace(/[^a-z0-9]/g, '')}.com`;
  if (!candidateDomain || candidateDomain === '.com') return null;
  try {
    const res = await fetch(
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(candidateDomain)}&sz=256`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || 'image/png').split(';')[0].trim();
    if (!ct.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 200) return null;
    return { mimeType: ct, data: buf.toString('base64') };
  } catch {
    return null;
  }
}

function getGeminiApiKey(): string | null {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || null;
}

export function resolveProjectImageFolder(
  projectHint?: string | null,
  subfolder: 'ai' | 'web' = 'ai'
): string {
  const clean = String(projectHint || '')
    .trim()
    .toLowerCase();
  if (!clean) return `amina-hub/${subfolder}-images`;
  if (clean.includes('gh') || clean.includes('explore') || clean.includes('tourism') || clean.includes('ws_1795215650945')) {
    return `ghaexplore/telegram-${subfolder}`;
  }
  if (clean.includes('conti') || clean.includes('digit') || clean.includes('vault')) {
    return `contidigital/${subfolder}-images`;
  }
  if (clean.includes('abride') || clean === 'default') {
    return `abride/${subfolder}-images`;
  }
  if (clean.includes('ecom') || clean.includes('ws_1795293458024')) {
    return `ecommerce/${subfolder}-images`;
  }
  const safeSlug = clean.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'shared';
  return `amina-hub/${safeSlug}-${subfolder}`;
}

async function fetchOpenverseImageCandidates(query: string, limit: number): Promise<
  Array<{ url: string; title?: string; source: 'openverse' }>
> {
  try {
    const endpoint = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${Math.max(limit * 2, 8)}`;
    const res = await fetch(endpoint, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json', 'User-Agent': 'GHAEXPLORE-Bot/1.0' }
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{ url?: string; title?: string; filetype?: string }>;
    };
    return (data.results || [])
      .filter((r) => typeof r.url === 'string' && /^https:\/\//i.test(r.url))
      .map((r) => ({
        url: r.url!,
        title: r.title || query,
        source: 'openverse' as const
      }));
  } catch {
    return [];
  }
}

async function fetchWikipediaImageCandidates(query: string, limit: number): Promise<
  Array<{ url: string; title?: string; source: 'wikimedia' }>
> {
  const hosts = ['fr.wikipedia.org', 'en.wikipedia.org', 'ar.wikipedia.org'];
  const collected: Array<{ url: string; title?: string; source: 'wikimedia' }> = [];

  await Promise.all(
    hosts.map(async (host) => {
      try {
        const endpoint =
          `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
          `&gsrlimit=${Math.max(limit, 5)}&prop=pageimages&pithumbsize=1200&format=json`;
        const res = await fetch(endpoint, {
          signal: AbortSignal.timeout(7000),
          headers: { 'User-Agent': 'GHAEXPLORE-Bot/1.0' }
        });
        if (!res.ok) return;
        const json = (await res.json()) as {
          query?: {
            pages?: Record<
              string,
              { title?: string; thumbnail?: { source?: string; width?: number } }
            >;
          };
        };
        const pages = Object.values(json?.query?.pages || {});
        for (const p of pages) {
          const thumb = p.thumbnail?.source;
          if (thumb && /^https:\/\//i.test(thumb) && !/\.svg(\?|$)/i.test(thumb)) {
            collected.push({
              url: thumb,
              title: p.title || query,
              source: 'wikimedia'
            });
          }
        }
      } catch {
        // Ignore single Wikipedia host failure
      }
    })
  );

  return collected;
}

async function downloadAndValidateImage(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(10000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GHAEXPLORE-Bot/1.0)',
        Accept: 'image/webp,image/jpeg,image/png,image/*'
      }
    });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/') || contentType.includes('svg')) {
      return null;
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength < 5000 || arrayBuf.byteLength > 10 * 1024 * 1024) {
      return null;
    }
    return Buffer.from(arrayBuf);
  } catch {
    return null;
  }
}

/**
 * Search public web/editorial image catalogs (Openverse + Wikimedia/Wikipedia) and upload verified images to Cloudinary.
 */
export async function searchAndUploadWebImages(params: {
  query: string;
  englishQuery?: string;
  count?: number;
  folder?: string;
}): Promise<{ ok: boolean; images: ResolvedImageAsset[]; error?: string }> {
  const targetCount = Math.min(5, Math.max(1, Math.round(params.count ?? 3)));
  const primaryQuery = params.query.trim();
  const secondaryQuery = params.englishQuery?.trim();
  const uploadFolder = params.folder?.trim() || 'ghaexplore/telegram-web';

  const queries = secondaryQuery && secondaryQuery !== primaryQuery
    ? [secondaryQuery, primaryQuery]
    : [primaryQuery];

  const candidateBatches = await Promise.all(
    queries.flatMap((q) => [
      fetchWikipediaImageCandidates(q, targetCount + 2),
      fetchOpenverseImageCandidates(q, targetCount + 2)
    ])
  );

  const seenUrls = new Set<string>();
  const candidates = candidateBatches.flat().filter((item) => {
    if (seenUrls.has(item.url)) return false;
    seenUrls.add(item.url);
    return true;
  });

  if (candidates.length === 0) {
    return {
      ok: false,
      images: [],
      error: `No public web photos found matching "${primaryQuery}".`
    };
  }

  const uploaded: ResolvedImageAsset[] = [];
  for (const candidate of candidates) {
    if (uploaded.length >= targetCount) break;
    const buffer = await downloadAndValidateImage(candidate.url);
    if (!buffer) continue;

    try {
      const cloud = await uploadBufferToCloudinary(buffer, uploadFolder);
      recordAiUsage({
        service: 'cloudinary',
        provider: 'cloudinary',
        model: 'image',
        status: 'ok',
        bytes: buffer.length
      });
      uploaded.push({
        url: cloud.url,
        sourceUrl: candidate.url,
        title: candidate.title,
        source: candidate.source
      });
    } catch {
      // Skip single failed upload and try next candidate
    }
  }

  if (uploaded.length === 0) {
    return {
      ok: false,
      images: [],
      error: `Found candidates for "${primaryQuery}" but none could be downloaded/uploaded cleanly.`
    };
  }

  return {
    ok: true,
    images: uploaded
  };
}

async function generateWithPollinationsFallback(params: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
  variationIndex: number;
}): Promise<{ buffer: Buffer | null; modelUsed: string; error?: string }> {
  const dims = ASPECT_RATIO_DIMENSIONS[params.aspectRatio] || ASPECT_RATIO_DIMENSIONS['1:1'];
  const seed = Math.floor(Math.random() * 999_999) + params.variationIndex * 7919;
  const cleanPrompt = params.prompt.trim().slice(0, 480);
  const url =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}` +
    `?width=${dims.width}&height=${dims.height}&nologo=true&seed=${seed}`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(35000),
      headers: {
        Accept: 'image/jpeg,image/png,image/webp,image/*',
        'User-Agent': 'AminaAgentHub/1.0'
      }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      recordAiUsage({
        service: 'vision',
        provider: 'other',
        model: 'pollinations',
        status: res.status === 429 ? 'rate_limited' : 'error',
        latencyMs: Date.now() - t0
      });
      return {
        buffer: null,
        modelUsed: 'pollinations',
        error: `Pollinations HTTP ${res.status}: ${errText.slice(0, 120)}`
      };
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/') || contentType.includes('svg')) {
      return {
        buffer: null,
        modelUsed: 'pollinations',
        error: `Unexpected content-type: ${contentType}`
      };
    }
    const modelUsed = res.headers.get('x-model-used')?.trim() || 'pollinations';
    const ab = await res.arrayBuffer();
    if (ab.byteLength < 4000) {
      return {
        buffer: null,
        modelUsed,
        error: `Generated image too small (${ab.byteLength} bytes)`
      };
    }
    const buffer = Buffer.from(ab);
    recordAiUsage({
      service: 'vision',
      provider: 'other',
      model: modelUsed,
      status: 'ok',
      bytes: buffer.length,
      latencyMs: Date.now() - t0
    });
    return { buffer, modelUsed };
  } catch (err) {
    return {
      buffer: null,
      modelUsed: 'pollinations',
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

/**
 * Generate bespoke images across all projects via Gemini Image models,
 * automatically falling back to Pollinations AI if Gemini quota/billing returns 429.
 * Uploads all generated images cleanly to Cloudinary in the project's folder.
 */
export async function generateAndUploadAiImages(params: {
  prompt: string;
  count?: number;
  aspectRatio?: ImageAspectRatio;
  folder?: string;
}): Promise<{
  ok: boolean;
  images: ResolvedImageAsset[];
  providerUsed?: 'gemini_ai' | 'pollinations_ai' | 'mixed';
  reason?: 'quota_exceeded' | 'missing_key' | 'generation_failed';
  error?: string;
}> {
  const apiKey = getGeminiApiKey();
  const targetCount = Math.min(3, Math.max(1, Math.round(params.count ?? 1)));
  const aspectRatio: ImageAspectRatio = params.aspectRatio || '1:1';
  const uploadFolder = params.folder?.trim() || 'amina-hub/ai-images';
  const uploaded: ResolvedImageAsset[] = [];
  let sawQuota = false;
  let geminiExhaustedForCall = !apiKey;
  let lastError = 'Image generation unavailable';
  const usedSources = new Set<'gemini_ai' | 'pollinations_ai'>();

  for (let idx = 0; idx < targetCount; idx++) {
    const variationHint =
      targetCount > 1 ? ` (angle ${idx + 1} of ${targetCount}, distinct composition)` : '';
    const fullPrompt = `${params.prompt}${variationHint}. High-resolution photorealistic editorial photography, crisp composition, natural lighting, no watermarks unless explicitly requested.`;

    let generatedBuffer: Buffer | null = null;
    let source: 'gemini_ai' | 'pollinations_ai' = 'gemini_ai';
    let providerModel = '';

    // 1. Try Gemini Image models first when API key is available and not already quota-blocked
    if (!geminiExhaustedForCall && apiKey) {
      let quotaHits = 0;
      for (const model of GEMINI_IMAGE_MODELS) {
        const t0 = Date.now();
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
            {
              method: 'POST',
              signal: AbortSignal.timeout(25000),
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: fullPrompt }] }],
                generationConfig: { responseModalities: ['IMAGE'] }
              })
            }
          );

          if (!res.ok) {
            const errText = await res.text().catch(() => '');
            if (res.status === 429) {
              sawQuota = true;
              quotaHits++;
            }
            lastError = `${model} HTTP ${res.status}: ${errText.slice(0, 120)}`;
            recordAiUsage({
              service: 'vision',
              provider: 'gemini',
              model,
              status: res.status === 429 ? 'rate_limited' : 'error',
              latencyMs: Date.now() - t0
            });
            continue;
          }

          const payload = (await res.json()) as {
            candidates?: Array<{
              content?: {
                parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
              };
            }>;
          };
          const imagePart = payload.candidates?.[0]?.content?.parts?.find(
            (p) => p.inlineData?.data
          );

          if (!imagePart?.inlineData?.data) {
            lastError = `${model} returned empty image payload`;
            recordAiUsage({
              service: 'vision',
              provider: 'gemini',
              model,
              status: 'error',
              latencyMs: Date.now() - t0
            });
            continue;
          }

          generatedBuffer = Buffer.from(imagePart.inlineData.data, 'base64');
          source = 'gemini_ai';
          providerModel = model;
          recordAiUsage({
            service: 'vision',
            provider: 'gemini',
            model,
            status: 'ok',
            bytes: generatedBuffer.length,
            latencyMs: Date.now() - t0
          });
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
      if (!generatedBuffer && quotaHits === GEMINI_IMAGE_MODELS.length) {
        geminiExhaustedForCall = true;
      }
    }

    // 2. Seamless automatic fallback to Pollinations AI so image generation ALWAYS works
    if (!generatedBuffer) {
      const fb = await generateWithPollinationsFallback({
        prompt: fullPrompt,
        aspectRatio,
        variationIndex: idx
      });
      if (fb.buffer) {
        generatedBuffer = fb.buffer;
        source = 'pollinations_ai';
        providerModel = fb.modelUsed;
      } else if (fb.error) {
        lastError = fb.error;
      }
    }

    if (generatedBuffer && generatedBuffer.length > 1000) {
      try {
        const cloud = await uploadBufferToCloudinary(generatedBuffer, uploadFolder);
        recordAiUsage({
          service: 'cloudinary',
          provider: 'cloudinary',
          model: 'image',
          status: 'ok',
          bytes: generatedBuffer.length
        });
        usedSources.add(source);
        uploaded.push({
          url: cloud.url,
          title: params.prompt.slice(0, 80),
          source,
          providerModel
        });
      } catch (cloudErr) {
        lastError = cloudErr instanceof Error ? cloudErr.message : String(cloudErr);
      }
    }
  }

  if (uploaded.length === 0) {
    return {
      ok: false,
      images: [],
      reason: sawQuota ? 'quota_exceeded' : !apiKey ? 'missing_key' : 'generation_failed',
      error: lastError
    };
  }

  const providerUsed: 'gemini_ai' | 'pollinations_ai' | 'mixed' =
    usedSources.size > 1
      ? 'mixed'
      : usedSources.has('gemini_ai')
        ? 'gemini_ai'
        : 'pollinations_ai';

  return { ok: true, images: uploaded, providerUsed };
}

/**
 * Dedicated CONTIDIGITAL product thumbnail generator using Gemini Image models ONLY.
 * Attaches the brand's official logo reference and NEVER falls back to Pollinations AI,
 * ensuring product thumbnails never show off-brand or unrelated imagery.
 */
export async function generateGeminiProductThumbnailOnly(params: {
  productName: string;
  brand: string;
  prompt: string;
  apiKeyOverride?: string;
  folder?: string;
}): Promise<{
  ok: boolean;
  url?: string;
  source: 'gemini_ai';
  modelUsed?: string;
  reason?: 'quota_exceeded' | 'billing_required' | 'missing_key' | 'generation_failed';
  error?: string;
}> {
  const apiKey = (params.apiKeyOverride || getGeminiApiKey() || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      source: 'gemini_ai',
      reason: 'missing_key',
      error: 'GEMINI_API_KEY missing on AMINA Agent Hub.'
    };
  }

  const refLogo = await fetchBrandFaviconInlineData(params.brand || params.productName);
  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
  if (refLogo) {
    parts.push({ inlineData: { mimeType: refLogo.mimeType, data: refLogo.data } });
  }

  let sawQuota = false;
  let sawBilling = false;
  let lastError = 'All Gemini image models failed.';

  for (const model of GEMINI_IMAGE_MODELS) {
    const t0 = Date.now();
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(30000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseModalities: ['IMAGE', 'TEXT'],
              imageConfig: { aspectRatio: '16:9' }
            }
          })
        }
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        if (res.status === 429) sawQuota = true;
        if (res.status === 402 || /prepayment|billing|credits/i.test(errText)) sawBilling = true;
        lastError = `${model} HTTP ${res.status}: ${errText.slice(0, 160)}`;
        recordAiUsage({
          service: 'vision',
          provider: 'gemini',
          model,
          status: res.status === 429 ? 'rate_limited' : 'error',
          latencyMs: Date.now() - t0
        });
        continue;
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
          };
        }>;
      };
      const imagePart = payload.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!imagePart?.inlineData?.data) {
        lastError = `${model} returned no image data`;
        continue;
      }

      const buffer = Buffer.from(imagePart.inlineData.data, 'base64');
      if (buffer.length < 1500) {
        lastError = `${model} returned invalid tiny image`;
        continue;
      }

      const cloud = await uploadBufferToCloudinary(
        buffer,
        params.folder?.trim() || 'contidigital/ai-images'
      );
      recordAiUsage({
        service: 'vision',
        provider: 'gemini',
        model,
        status: 'ok',
        bytes: buffer.length,
        latencyMs: Date.now() - t0
      });
      return {
        ok: true,
        url: cloud.url,
        source: 'gemini_ai',
        modelUsed: model
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    source: 'gemini_ai',
    reason: sawBilling ? 'billing_required' : sawQuota ? 'quota_exceeded' : 'generation_failed',
    error: `Gemini image generation failed (Pollinations disabled): ${lastError}`
  };
}

/**
 * Analyze one or more images using Gemini multimodal vision (description, OCR, quality critique,
 * receipts/screenshots inspection, product details, and project-specific recommendations).
 */
export async function analyzeImagesWithGemini(params: {
  imageUrls: string[];
  question?: string;
  locale?: 'ar' | 'fr' | 'en';
  projectContext?: string;
}): Promise<{
  ok: boolean;
  analysis?: string;
  modelUsed?: string;
  analyzedCount: number;
  error?: string;
}> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return { ok: false, analyzedCount: 0, error: 'GEMINI_API_KEY is missing.' };
  }

  const uniqueUrls = Array.from(
    new Set(
      (params.imageUrls || [])
        .map((u) => String(u || '').trim())
        .filter((u) => /^https?:\/\//i.test(u))
    )
  ).slice(0, 5);

  if (uniqueUrls.length === 0) {
    return { ok: false, analyzedCount: 0, error: 'No valid image URLs provided to analyze.' };
  }

  const parts: Array<Record<string, unknown>> = [];
  let loadedCount = 0;

  for (const url of uniqueUrls) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(12000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AminaAgentHub/1.0)',
          Accept: 'image/*'
        }
      });
      if (!res.ok) continue;
      const mime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      if (!mime.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 100 || buf.byteLength > 10 * 1024 * 1024) continue;
      parts.push({
        inlineData: {
          mimeType: mime,
          data: buf.toString('base64')
        }
      });
      loadedCount++;
    } catch {
      // Skip unreadable URL
    }
  }

  if (loadedCount === 0) {
    return {
      ok: false,
      analyzedCount: 0,
      error: 'Could not download any of the provided image URLs.'
    };
  }

  const langHint =
    params.locale === 'fr'
      ? 'Answer clearly in natural French.'
      : params.locale === 'en'
        ? 'Answer clearly in concise English.'
        : 'Answer clearly in Arabic/Algerian Darija (keep any exact OCR text, numbers, emails, URLs, and prices verbatim).';

  const promptText = [
    params.question?.trim() ||
      'Analyze the image(s) thoroughly: describe what is shown, extract ALL readable text/numbers/prices/dates (OCR), evaluate image quality/composition/lighting, and suggest improvements or how to use it effectively.',
    params.projectContext ? `Project context: ${params.projectContext}` : '',
    langHint
  ]
    .filter(Boolean)
    .join('\n\n');

  parts.push({ text: promptText });

  let lastError = 'Vision analysis unavailable';
  for (const model of ADMIN_VOICE_LLM_FALLBACKS) {
    const t0 = Date.now();
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(30000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { temperature: 0.2 }
          })
        }
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `${model} HTTP ${res.status}: ${errText.slice(0, 120)}`;
        recordAiUsage({
          service: 'vision',
          provider: 'gemini',
          model,
          status: res.status === 429 ? 'rate_limited' : 'error',
          latencyMs: Date.now() - t0
        });
        continue;
      }

      const json = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();

      if (!text) {
        lastError = `${model} returned empty analysis`;
        continue;
      }

      recordAiUsage({
        service: 'vision',
        provider: 'gemini',
        model,
        status: 'ok',
        latencyMs: Date.now() - t0
      });

      return {
        ok: true,
        analysis: text,
        modelUsed: model,
        analyzedCount: loadedCount
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    analyzedCount: loadedCount,
    error: lastError
  };
}

export interface ImageToolSetContext {
  getChatId?: () => number | undefined;
  getBotKey?: () => string;
  getProjectHint?: () => string | undefined;
  getStagedMedia?: () => string[];
  getLocale?: () => 'ar' | 'fr' | 'en';
}

export function createImageToolSet(getCtx: () => ImageToolSetContext) {
  return {
    searchWebImages: tool({
      description:
        'Search real public web/Wikimedia/Openverse images by query (and English/French keywords), download verified images, and upload them cleanly to Cloudinary for the active project.',
      inputSchema: z.object({
        query: z.string().min(2).describe('Search query in Arabic, French, or English'),
        englishQuery: z
          .string()
          .optional()
          .describe('Optional English keywords for better web photo results'),
        count: z.number().int().min(1).max(5).default(3),
        projectName: z
          .string()
          .optional()
          .describe('Optional project name (e.g. GHEXPLORE, abride, CONTIDIGITAL, ECOMMERCE) for folder organization')
      }),
      execute: async ({ query, englishQuery, count, projectName }) => {
        const ctx = getCtx();
        const folder = resolveProjectImageFolder(projectName || ctx.getProjectHint?.(), 'web');
        const res = await searchAndUploadWebImages({ query, englishQuery, count, folder });
        const chatId = ctx.getChatId?.();
        const botKey = ctx.getBotKey?.() || 'default';
        if (res.ok && chatId !== undefined) {
          recordUploadedMediaHistory(
            chatId,
            res.images.map((img) => ({
              url: img.url,
              kind: 'image' as const,
              caption: img.title || query
            })),
            botKey
          );
        }
        return {
          ok: res.ok && res.images.length > 0,
          count: res.images.length,
          folder,
          imageUrls: res.images.map((img) => img.url),
          assets: res.images,
          error: res.error
        };
      }
    }),

    generateAiImages: tool({
      description:
        'Generate bespoke high-resolution AI images (automatically tries Gemini Image models first and falls back to Pollinations AI so generation succeeds even if Gemini image quota is 429) and upload them cleanly to Cloudinary in the active project folder. ALWAYS returns real Cloudinary URLs ready to preview, attach to listings, or publish on social media.',
      inputSchema: z.object({
        prompt: z.string().min(4).describe('Detailed visual description of the image to generate (English yields the best results)'),
        count: z.number().int().min(1).max(3).default(1),
        aspectRatio: z
          .enum(['1:1', '4:5', '16:9', '9:16'])
          .default('1:1')
          .describe('1:1 for square/general, 4:5 for Instagram/Facebook feed, 16:9 for website/banner, 9:16 for Reels/TikTok/Stories'),
        projectName: z
          .string()
          .optional()
          .describe('Optional target project (GHEXPLORE, abride, CONTIDIGITAL, ECOMMERCE) to organize the uploaded image')
      }),
      execute: async ({ prompt, count, aspectRatio, projectName }) => {
        const ctx = getCtx();
        const folder = resolveProjectImageFolder(projectName || ctx.getProjectHint?.(), 'ai');
        const res = await generateAndUploadAiImages({ prompt, count, aspectRatio, folder });
        const chatId = ctx.getChatId?.();
        const botKey = ctx.getBotKey?.() || 'default';
        if (res.ok && chatId !== undefined) {
          recordUploadedMediaHistory(
            chatId,
            res.images.map((img) => ({
              url: img.url,
              kind: 'image' as const,
              caption: `ai:${prompt.slice(0, 60)}`
            })),
            botKey
          );
        }
        return {
          ok: res.ok && res.images.length > 0,
          count: res.images.length,
          folder,
          providerUsed: res.providerUsed,
          imageUrls: res.images.map((img) => img.url),
          assets: res.images,
          reason: res.reason,
          error: res.error
        };
      }
    }),

    analyzeImage: tool({
      description:
        'Analyze one or more images visually using Gemini multimodal AI: full description, OCR text extraction (Arabic/French/English), numbers/prices/dates/receipts reading, quality/design critique, and project-specific marketing/publishing recommendations. Automatically analyzes the latest staged photo(s) from the conversation if imageUrls is omitted.',
      inputSchema: z.object({
        imageUrls: z
          .array(z.string().url())
          .optional()
          .describe('Direct HTTP/Cloudinary image URLs to analyze; omit to automatically inspect staged photos from this conversation'),
        question: z
          .string()
          .optional()
          .describe('Specific question or focus (e.g. extract receipt amount, critique ad design, identify listing features, check quality)'),
        projectName: z
          .string()
          .optional()
          .describe('Optional project context (GHEXPLORE, abride, CONTIDIGITAL, ECOMMERCE)')
      }),
      execute: async ({ imageUrls, question, projectName }) => {
        const ctx = getCtx();
        const staged = ctx.getStagedMedia?.() || [];
        const targetUrls =
          imageUrls && imageUrls.length > 0 ? imageUrls : staged.slice(-5);
        if (targetUrls.length === 0) {
          return {
            ok: false,
            needsClarification: true,
            error: 'No image URLs provided or staged in this conversation. Ask Boss Amine to send the photo(s) first.'
          };
        }
        return analyzeImagesWithGemini({
          imageUrls: targetUrls,
          question,
          locale: ctx.getLocale?.() || 'ar',
          projectContext: projectName || ctx.getProjectHint?.()
        });
      }
    })
  };
}
