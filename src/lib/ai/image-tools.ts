import 'server-only';
import { uploadBufferToCloudinary } from '@/lib/cloudinary/server';
import { recordAiUsage } from '@/lib/ai/usage-tracker';

export interface ResolvedImageAsset {
  url: string;
  sourceUrl?: string;
  title?: string;
  source: 'openverse' | 'wikimedia' | 'gemini_ai';
}

const GEMINI_IMAGE_MODELS = [
  'gemini-3.1-flash-image-preview',
  'gemini-3-pro-image-preview',
  'gemini-2.5-flash-image',
  'gemini-3.1-flash-lite-image'
] as const;

function getGeminiApiKey(): string | null {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || null;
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
}): Promise<{ ok: boolean; images: ResolvedImageAsset[]; error?: string }> {
  const targetCount = Math.min(5, Math.max(1, Math.round(params.count ?? 3)));
  const primaryQuery = params.query.trim();
  const secondaryQuery = params.englishQuery?.trim();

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
      const cloud = await uploadBufferToCloudinary(buffer, 'ghaexplore/telegram-web');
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

/**
 * Generate bespoke hospitality/cultural images via Gemini Image models and upload them to Cloudinary.
 */
export async function generateAndUploadAiImages(params: {
  prompt: string;
  count?: number;
}): Promise<{
  ok: boolean;
  images: ResolvedImageAsset[];
  reason?: 'quota_exceeded' | 'missing_key' | 'generation_failed';
  error?: string;
}> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return { ok: false, images: [], reason: 'missing_key', error: 'GEMINI_API_KEY is missing.' };
  }

  const targetCount = Math.min(3, Math.max(1, Math.round(params.count ?? 1)));
  const uploaded: ResolvedImageAsset[] = [];
  let sawQuota = false;
  let lastError = 'Image generation unavailable';

  for (let idx = 0; idx < targetCount; idx++) {
    const variationHint =
      targetCount > 1 ? ` (angle ${idx + 1} of ${targetCount}, distinct composition)` : '';

    let generatedBuffer: Buffer | null = null;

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
              contents: [
                {
                  parts: [
                    {
                      text: `${params.prompt}${variationHint}. Photorealistic editorial hospitality photography in M'zab Valley / Ghardaia, Algeria, warm natural daylight, crisp composition, no text overlays or watermarks.`
                    }
                  ]
                }
              ],
              generationConfig: {
                responseModalities: ['IMAGE']
              }
            })
          }
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          if (res.status === 429) sawQuota = true;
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

    if (generatedBuffer && generatedBuffer.length > 1000) {
      try {
        const cloud = await uploadBufferToCloudinary(generatedBuffer, 'ghaexplore/telegram-ai');
        recordAiUsage({
          service: 'cloudinary',
          provider: 'cloudinary',
          model: 'image',
          status: 'ok',
          bytes: generatedBuffer.length
        });
        uploaded.push({
          url: cloud.url,
          title: params.prompt.slice(0, 80),
          source: 'gemini_ai'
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
      reason: sawQuota ? 'quota_exceeded' : 'generation_failed',
      error: lastError
    };
  }

  return { ok: true, images: uploaded };
}
