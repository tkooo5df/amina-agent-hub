import { parseAlgerianDzdPrice } from '@/lib/tourism/price-parser';
import type { AdminCreatableKind } from '@/types/shared';

export interface StagedImageExpansionResult {
  urls: string[];
  expandedFromStaged: boolean;
}

function cleanHttpUrls(urls: unknown): string[] {
  if (!Array.isArray(urls)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const val = String(raw || '').trim();
    if (!/^https?:\/\//i.test(val) || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

/**
 * Ensures multi-photo batches staged during the current turn are not accidentally
 * truncated to a single photo by an LLM tool call, while still preserving pure
 * external web/AI-generated image replacements that do not reference staged photos.
 */
export function expandStagedImageUrls(
  explicitUrls: string[] | undefined,
  stagedMediaUrls: string[]
): StagedImageExpansionResult {
  const explicit = cleanHttpUrls(explicitUrls);
  const staged = cleanHttpUrls(stagedMediaUrls);

  if (staged.length === 0) {
    return { urls: explicit, expandedFromStaged: false };
  }

  if (explicit.length === 0) {
    return { urls: staged, expandedFromStaged: true };
  }

  if (
    staged.length > 1 &&
    explicit.length < staged.length &&
    explicit.some((url) => staged.includes(url))
  ) {
    return {
      urls: Array.from(new Set([...staged, ...explicit])),
      expandedFromStaged: true
    };
  }

  return { urls: explicit, expandedFromStaged: false };
}

/**
 * Resolves a price using Boss Amine's raw Darija/French/Arabic priceText first when available,
 * preventing LLM centime-conversion mistakes (e.g. turning "800 ألف" into 800,000 instead of 8,000 DZD).
 */
export function resolveListingPriceDzd(
  priceDzd?: number,
  priceText?: string
): { dzd: number | undefined; note?: string } {
  const rawText = typeof priceText === 'string' ? priceText.trim() : '';
  if (rawText) {
    const parsedFromText = parseAlgerianDzdPrice(rawText);
    if (parsedFromText.dzd && parsedFromText.dzd > 0) {
      return { dzd: parsedFromText.dzd, note: parsedFromText.note };
    }
  }

  if (priceDzd !== undefined && priceDzd !== null) {
    const parsedFromNumber = parseAlgerianDzdPrice(priceDzd);
    if (parsedFromNumber.dzd && parsedFromNumber.dzd > 0) {
      return { dzd: parsedFromNumber.dzd, note: parsedFromNumber.note };
    }
  }

  return { dzd: undefined };
}

export interface PreflightClarificationResult {
  ok: false;
  needsClarification: true;
  missingFields: string[];
  questionsAr: string[];
  stagedImagesCount: number;
  stagedImageUrls: string[];
  resolvedPriceDzd?: number;
  resolvedCommissionDzd?: number;
  error: string;
}

export interface PreflightReadyResult {
  ok: true;
  payload: Record<string, unknown>;
  expandedFromStaged: boolean;
  resolvedPriceDzd?: number;
  resolvedCommissionDzd?: number;
}

export function prepareCreateListingExecution(
  params: Record<string, unknown>,
  stagedMediaUrls: string[]
): PreflightClarificationResult | PreflightReadyResult {
  const kind = (String(params.kind || 'accommodation') as AdminCreatableKind);
  const autoFillDefaults = params.autoFillDefaults === true;
  const skipCommission = params.skipCommission === true;
  const allowNoImages = params.allowNoImages === true;

  const priceResolved = resolveListingPriceDzd(
    typeof params.priceDzd === 'number' ? params.priceDzd : undefined,
    typeof params.priceText === 'string' ? params.priceText : undefined
  );
  const supplierPriceResolved = resolveListingPriceDzd(
    typeof params.supplierPriceDzd === 'number' ? params.supplierPriceDzd : undefined,
    typeof params.supplierPriceText === 'string' ? params.supplierPriceText : undefined
  );
  const effectiveAnyPrice = priceResolved.dzd ?? supplierPriceResolved.dzd;
  const commissionResolved = resolveListingPriceDzd(
    typeof params.commissionValue === 'number' ? params.commissionValue : undefined,
    typeof params.commissionText === 'string' ? params.commissionText : undefined
  );
  const resolvedCommissionValue =
    params.commissionValue !== undefined &&
    params.commissionValue !== null &&
    params.commissionMode === 'percent'
      ? Number(params.commissionValue)
      : commissionResolved.dzd ??
        (typeof params.commissionValue === 'number' ? params.commissionValue : undefined);

  const imageExpansion = expandStagedImageUrls(
    Array.isArray(params.imageUrls) ? (params.imageUrls as string[]) : undefined,
    stagedMediaUrls
  );

  const missingFields: string[] = [];
  const questionsAr: string[] = [];

  if (kind === 'accommodation' || kind === 'activity' || kind === 'dish' || kind === 'route') {
    if (!effectiveAnyPrice || effectiveAnyPrice <= 0) {
      missingFields.push('priceDzd');
      questionsAr.push(
        kind === 'route'
          ? 'شحال سعر المسار بالدينار الجزائري (مثلاً 450 دج للشخص ولا 3000 دج للمجموعة)؟'
          : 'شحال السعر بالدينار الجزائري (مثلاً: 800 ألف / 8000 دج، ولا مليون / 10000 دج)؟'
      );
    }
  }

  if (!autoFillDefaults) {
    if (kind === 'accommodation') {
      if (!params.locationName && !params.ksarName) {
        missingFields.push('locationOrKsar');
        questionsAr.push('وين جاية الإقامة بالضبط (القصر ولا المدينة، مثلاً: قصر بني يزقن، غرداية، العطف)؟');
      }
      if (!params.stayType) {
        missingFields.push('stayType');
        questionsAr.push('واش نوع الإقامة (دار تقليدية، دار ضيافة، غرفة فالقصر، شقة، مخيم صحراوي، إقامة مزرعة، أوتيل)؟');
      }
      if (!params.bedrooms || !params.maxGuests) {
        missingFields.push('bedroomsAndMaxGuests');
        questionsAr.push('شحال فيها من غرفة وشحال أقصى عدد للضيوف اللي تقدر تستقبلهم؟');
      }
      if (!skipCommission && resolvedCommissionValue === undefined) {
        missingFields.push('commissionValue');
        questionsAr.push('شحال الفايدة / العمولة تاعك (بالدينار أو نسبة %)، ولا نديروها صفر حالياً؟');
      }
      if (imageExpansion.urls.length === 0 && !allowNoImages) {
        missingFields.push('imageUrls');
        questionsAr.push('تقدر تبعثلي التصاور تاع الإقامة (ألبوم ولا صور) باش نرفقهم كامل؟');
      }
    } else if (kind === 'activity') {
      if (!params.locationName && !params.ksarName) {
        missingFields.push('locationName');
        questionsAr.push('وين تدار هاد النشاط / الجولة؟');
      }
      if (!params.durationMinutes) {
        missingFields.push('durationMinutes');
        questionsAr.push('شحال المدة الزمنية تاع النشاط (بالدقائق ولا الساعات)؟');
      }
      if (imageExpansion.urls.length === 0 && !allowNoImages) {
        missingFields.push('imageUrls');
        questionsAr.push('ابعثلي التصاور تاع النشاط ولا نكمل بلا صور مؤقتاً؟');
      }
    } else if (kind === 'dish') {
      if (!params.servingUnit) {
        missingFields.push('servingUnit');
        questionsAr.push('هذا الطبق يتحسب بالصحن، بالكيلو، ولا لشحال من شخص؟');
      }
      if (imageExpansion.urls.length === 0 && !allowNoImages) {
        missingFields.push('imageUrls');
        questionsAr.push('ابعثلي تصويرة الطبق باش تبان مليح فالموقع.');
      }
    } else if (kind === 'route') {
      if (!params.locationName && !params.ksarName) {
        missingFields.push('locationName');
        questionsAr.push('وين جاي هاد المسار (القصر أو المنطقة)؟');
      }
      if (!params.durationMinutes) {
        missingFields.push('durationMinutes');
        questionsAr.push('شحال مدة المسار التقريبية؟');
      }
    } else if (kind === 'article') {
      const notes = String(params.notes || '').trim();
      if (notes.length < 8) {
        missingFields.push('notes');
        questionsAr.push('شنو أهم النقاط ولا الموضوع اللي تحب نكتبوه فالمقال؟');
      }
    }
  }

  if (missingFields.length > 0) {
    return {
      ok: false,
      needsClarification: true,
      missingFields,
      questionsAr,
      stagedImagesCount: imageExpansion.urls.length,
      stagedImageUrls: imageExpansion.urls,
      ...(priceResolved.dzd ? { resolvedPriceDzd: priceResolved.dzd } : {}),
      ...(resolvedCommissionValue !== undefined ? { resolvedCommissionDzd: resolvedCommissionValue } : {}),
      error: `Missing fields (${missingFields.join(', ')}). Ask Boss Amine concisely in Darija using questionsAr before saving, and tell him ${imageExpansion.urls.length} staged photo(s) and ${priceResolved.dzd ? `${priceResolved.dzd} DZD` : 'no price yet'} are noted.`
    };
  }

  const nextPayload: Record<string, unknown> = {
    ...params,
    ...(priceResolved.dzd ? { priceDzd: priceResolved.dzd } : {}),
    ...(supplierPriceResolved.dzd ? { supplierPriceDzd: supplierPriceResolved.dzd } : {}),
    ...(resolvedCommissionValue !== undefined ? { commissionValue: resolvedCommissionValue } : {}),
    ...(imageExpansion.urls.length > 0 ? { imageUrls: imageExpansion.urls } : {})
  };

  return {
    ok: true,
    payload: nextPayload,
    expandedFromStaged: imageExpansion.expandedFromStaged,
    resolvedPriceDzd: priceResolved.dzd,
    resolvedCommissionDzd: resolvedCommissionValue
  };
}
