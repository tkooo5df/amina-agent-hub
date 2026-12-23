import 'server-only';
import crypto from 'node:crypto';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText } from 'ai';
import { createAdminClient } from '@/lib/supabase/admin';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/model-config';
import { parseAlgerianDzdPrice } from '@/lib/tourism/price-parser';
import type { TourismHubOverviewResponse, TourismOperationalSnapshot } from '@/lib/tourism/tourism-client';
import type { AdminCreatableKind, ContentStatus, ServiceType, TourismLocale } from '@/types/shared';

function siteBaseUrl(): string {
  return (
    process.env.TOURISM_SITE_URL ||
    process.env.NEXT_PUBLIC_TOURISM_SITE_URL ||
    'https://ghaexplore.vercel.app'
  )
    .trim()
    .replace(/\/+$/, '');
}

const KIND_TABLE: Record<AdminCreatableKind, string> = {
  accommodation: 'accommodations',
  activity: 'activities',
  dish: 'dishes',
  route: 'routes',
  article: 'articles'
};

const KIND_URL_SEGMENT: Record<AdminCreatableKind, string> = {
  accommodation: 'stays',
  activity: 'activities',
  dish: 'dishes',
  route: 'routes',
  article: 'journal'
};

const KIND_ADMIN_SEGMENT: Record<AdminCreatableKind, string> = {
  accommodation: 'stays',
  activity: 'activities',
  dish: 'dishes',
  route: 'routes',
  article: 'articles'
};

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

function pickLoc(val: unknown, locale: TourismLocale = 'ar'): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') {
    const o = val as Record<string, unknown>;
    return String(o[locale] || o.ar || o.fr || o.en || '');
  }
  return '';
}

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const rand = crypto.randomBytes(3).toString('hex');
  return base ? `${base}-${rand}` : `item-${rand}`;
}

function extractImageUrls(rawImages: unknown, coverPath?: unknown): string[] {
  const urls: string[] = [];
  if (typeof coverPath === 'string' && coverPath.trim()) {
    urls.push(coverPath.trim());
  }
  if (Array.isArray(rawImages)) {
    for (const item of rawImages) {
      if (typeof item === 'string' && item.trim()) {
        urls.push(item.trim());
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const u = String(rec.url || rec.path || '').trim();
        if (u) urls.push(u);
      }
    }
  }
  return Array.from(new Set(urls));
}

function toDbImageObjects(urls: string[], titleAr: string) {
  return urls.map((u, idx) => ({
    url: u,
    path: u,
    alt: {
      ar: `${titleAr} - ${idx + 1}`,
      en: `${titleAr} - ${idx + 1}`,
      fr: `${titleAr} - ${idx + 1}`
    }
  }));
}

async function translateTrilingual(title: string, bodyText: string): Promise<{
  title: { ar: string; fr: string; en: string };
  summary: { ar: string; fr: string; en: string };
  slugHint: string;
}> {
  const fallback = {
    title: { ar: title, fr: title, en: title },
    summary: { ar: bodyText || title, fr: bodyText || title, en: bodyText || title },
    slugHint: title
  };

  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || '').trim();
  if (!apiKey) return fallback;

  try {
    const google = createGoogleGenerativeAI({ apiKey });
    const res = await generateText({
      model: google(ADMIN_VOICE_LLM_FALLBACKS[0]),
      prompt: `Translate/polish this Algerian tourism listing into Arabic, French, and English JSON ONLY:
Title: ${title}
Description: ${bodyText || title}
Return valid JSON only: {"title":{"ar":"...","fr":"...","en":"..."},"summary":{"ar":"...","fr":"...","en":"..."},"slugHint":"short-latin-slug"}`
    });
    const cleaned = res.text.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned) as Partial<typeof fallback>;
    return {
      title: {
        ar: parsed.title?.ar || title,
        fr: parsed.title?.fr || title,
        en: parsed.title?.en || title
      },
      summary: {
        ar: parsed.summary?.ar || bodyText || title,
        fr: parsed.summary?.fr || bodyText || title,
        en: parsed.summary?.en || bodyText || title
      },
      slugHint: parsed.slugHint || parsed.title?.en || title
    };
  } catch {
    return fallback;
  }
}

async function writeAuditLog(actor: string, action: string, entity: string, entityId: string | null, diff?: unknown) {
  try {
    const admin = createAdminClient();
    await admin.from('audit_log').insert({
      actor,
      action,
      entity,
      entity_id: entityId,
      diff: diff ?? null
    });
  } catch {
    // non-fatal
  }
}

function buildListingPreviewUrls(kind: AdminCreatableKind, id: string, slug: string) {
  const base = siteBaseUrl();
  const seg = KIND_URL_SEGMENT[kind];
  const admSeg = KIND_ADMIN_SEGMENT[kind];
  return {
    publicPreviewUrl: `${base}/ar/${seg}/${slug}`,
    adminPreviewUrl: `${base}/ar/admin/${admSeg}?highlight=${id}`
  };
}

function mapSupabaseTableError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function sbFetchTourismHubOverview(
  locale: TourismLocale = 'ar'
): Promise<TourismHubOverviewResponse> {
  try {
    const admin = createAdminClient();
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const today = now.toISOString().split('T')[0];

    const [
      accRes,
      actRes,
      dishRes,
      routeRes,
      artRes,
      partnerRes,
      bookingsRes,
      auditRes
    ] = await Promise.all([
      admin.from('accommodations').select('id,status'),
      admin.from('activities').select('id,status'),
      admin.from('dishes').select('id,status'),
      admin.from('routes').select('id,status'),
      admin.from('articles').select('id,status'),
      admin.from('partners').select('id,is_active'),
      admin.from('bookings').select('id,status,payment_status,start_date,total_price,commission_total,created_at,confirmed_at'),
      admin.from('audit_log').select('id,actor,action,entity,entity_id,created_at').order('created_at', { ascending: false }).limit(12)
    ]);

    const countStatuses = (rows: Array<{ status?: string | null }> | null | undefined) => {
      const list = rows || [];
      return {
        total: list.length,
        published: list.filter((r) => r.status === 'published').length,
        draft: list.filter((r) => r.status === 'draft').length
      };
    };

    const partnersList = partnerRes.data || [];
    const bookings = bookingsRes.data || [];
    const pending = bookings.filter((b) => b.status === 'pending').length;
    const receiptsToVerify = bookings.filter((b) => b.payment_status === 'proof_uploaded').length;
    const arrivingToday = bookings.filter(
      (b) => (b.status === 'confirmed' || b.status === 'completed') && String(b.start_date || '').startsWith(today)
    ).length;
    const activeConfirmed = bookings.filter((b) => b.status === 'confirmed').length;
    const monthConfirmed = bookings.filter(
      (b) =>
        (b.status === 'confirmed' || b.status === 'completed') &&
        String(b.confirmed_at || b.created_at || '') >= monthStart
    );
    const monthRevenueDzd = monthConfirmed.reduce((s, b) => s + Number(b.total_price || 0), 0);
    const monthMarginDzd = monthConfirmed.reduce((s, b) => s + Number(b.commission_total || 0), 0);

    const siteUrl = siteBaseUrl();
    const snapshot: TourismOperationalSnapshot = {
      today,
      pendingCount: pending,
      receiptsToVerify,
      arrivingToday,
      activeConfirmed,
      monthConfirmedCount: monthConfirmed.length,
      monthRevenueDzd,
      monthMarginDzd,
      bookingsUrl: `${siteUrl}/${locale}/admin/bookings`,
      reportsUrl: `${siteUrl}/${locale}/admin/reports`
    };

    return {
      ok: true,
      snapshot,
      catalog: {
        stays: countStatuses(accRes.data),
        activities: countStatuses(actRes.data),
        dishes: countStatuses(dishRes.data),
        routes: countStatuses(routeRes.data),
        articles: countStatuses(artRes.data),
        partnersTotal: partnersList.length,
        partnersActive: partnersList.filter((p) => p.is_active !== false).length
      },
      bookings: {
        pending,
        receiptsToVerify,
        confirmed: activeConfirmed,
        monthRevenueDzd,
        monthMarginDzd
      },
      auditLogs: (auditRes.data || []) as TourismHubOverviewResponse['auditLogs']
    };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbFetchTourismReferenceData(locale: TourismLocale = 'ar') {
  try {
    const admin = createAdminClient();
    const [locRes, ksarRes, partRes, amenRes, faqRes, slotRes] = await Promise.all([
      admin.from('locations').select('id,slug,name,is_active').order('sort_order', { ascending: true }),
      admin.from('ksour').select('id,slug,name,location_id,status').order('sort_order', { ascending: true }),
      admin.from('partners').select('id,kind,display_name,phone,whatsapp,default_commission_mode,default_commission_value,default_commission_basis,is_active'),
      admin.from('amenities').select('id,code,icon,category,name').order('sort_order', { ascending: true }),
      admin.from('faqs').select('*').limit(30),
      admin.from('calendar_slots').select('id,accommodation_id,activity_id,dish_id,route_id,day,half,source,note').gte('day', new Date().toISOString().split('T')[0]).limit(60)
    ]);
    return {
      ok: true,
      source: 'supabase_cloud',
      locations: (locRes.data || []).map((l) => ({ id: l.id, slug: l.slug, name: pickLoc(l.name, locale) })),
      ksour: (ksarRes.data || []).map((k) => ({ id: k.id, slug: k.slug, name: pickLoc(k.name, locale), locationId: k.location_id })),
      partners: partRes.data || [],
      amenities: (amenRes.data || []).map((a) => ({ id: a.id, code: a.code, category: a.category, name: pickLoc(a.name, locale) })),
      faqs: faqRes.data || [],
      upcomingBlockedOrBookedSlots: slotRes.data || []
    };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbFetchTourismCatalogStats(locale: TourismLocale = 'ar') {
  const ov = await sbFetchTourismHubOverview(locale);
  if (!ov.ok) return ov;
  return {
    ok: true,
    source: 'supabase_cloud',
    catalog: ov.catalog,
    bookings: ov.bookings
  };
}

export async function sbFindTourismListings(params: {
  kind: AdminCreatableKind;
  query?: string;
  locale?: TourismLocale;
}) {
  try {
    const admin = createAdminClient();
    const table = KIND_TABLE[params.kind];
    const locale = params.locale || 'ar';
    const { data, error } = await admin
      .from(table)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(80);
    if (error) return { ok: false, error: error.message };

    const q = (params.query || '').trim().toLowerCase();
    const matchedRows = (data || [])
      .filter((row) => {
        if (!q) return true;
        const t = row.title as Record<string, unknown> | string | undefined;
        const hay = `${row.id} ${row.slug || ''} ${pickLoc(t, 'ar')} ${pickLoc(t, 'fr')} ${pickLoc(t, 'en')}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 25);

    const routePriceMap = new Map<string, { fee: number; feeMode: string }>();
    if (params.kind === 'route' && matchedRows.length > 0) {
      const routeIds = matchedRows.map((r) => String(r.id));
      const { data: guides } = await admin
        .from('route_guides')
        .select('route_id, fee, fee_mode, is_default')
        .in('route_id', routeIds);
      for (const g of guides || []) {
        const rid = String(g.route_id);
        if (!routePriceMap.has(rid) || g.is_default) {
          routePriceMap.set(rid, { fee: Number(g.fee || 0), feeMode: String(g.fee_mode || 'per_person') });
        }
      }
    }

    const items = matchedRows.map((row) => {
      const imageUrls = extractImageUrls(row.images, row.cover_path);
      const rg = routePriceMap.get(String(row.id));
      const priceDzd =
        params.kind === 'accommodation'
          ? row.price_full
          : params.kind === 'activity'
            ? row.price_adult || row.group_price
            : params.kind === 'dish'
              ? row.price
              : params.kind === 'route'
                ? rg?.fee ?? null
                : null;
      return {
        id: row.id,
        slug: row.slug,
        kind: params.kind,
        title: pickLoc(row.title, locale),
        status: row.status,
        priceDzd,
        ...(rg ? { pricingMode: rg.feeMode } : {}),
        commissionMode: row.commission_mode ?? null,
        commissionValue: row.commission_value ?? null,
        imagesCount: imageUrls.length,
        imageUrls,
        ...buildListingPreviewUrls(params.kind, String(row.id), String(row.slug || row.id))
      };
    });

    return { ok: true, source: 'supabase_cloud', kind: params.kind, count: items.length, items };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

async function resolveListingRow(kind: AdminCreatableKind, idOrSlugOrTitle: string) {
  const admin = createAdminClient();
  const table = KIND_TABLE[kind];
  const clean = idOrSlugOrTitle.trim();
  if (isUuid(clean)) {
    const { data } = await admin.from(table).select('*').eq('id', clean).maybeSingle();
    if (data) return data as Record<string, unknown>;
  }
  const { data: bySlug } = await admin.from(table).select('*').eq('slug', clean).maybeSingle();
  if (bySlug) return bySlug as Record<string, unknown>;

  const { data: rows } = await admin.from(table).select('*').limit(100);
  const q = clean.toLowerCase();
  return (rows || []).find((r) => {
    const rec = r as Record<string, unknown>;
    const hay = `${String(rec.slug || '')} ${pickLoc(rec.title, 'ar')} ${pickLoc(rec.title, 'fr')} ${pickLoc(rec.title, 'en')}`.toLowerCase();
    return hay.includes(q);
  }) as Record<string, unknown> | undefined;
}

export async function sbGetTourismListingDetails(params: {
  kind: AdminCreatableKind;
  idOrSlugOrTitle: string;
  locale?: TourismLocale;
}) {
  try {
    const locale = params.locale || 'ar';
    const row = await resolveListingRow(params.kind, params.idOrSlugOrTitle);
    if (!row) {
      return { ok: false, error: `No ${params.kind} found matching "${params.idOrSlugOrTitle}".` };
    }
    const imageUrls = extractImageUrls(row.images, row.cover_path);
    let routeGuideFee: number | null = null;
    let routeFeeMode: string | null = null;
    if (params.kind === 'route') {
      const { data: guides } = await createAdminClient()
        .from('route_guides')
        .select('fee, fee_mode, is_default')
        .eq('route_id', String(row.id));
      const chosen = (guides || []).find((g) => g.is_default) || (guides || [])[0];
      if (chosen) {
        routeGuideFee = Number(chosen.fee || 0);
        routeFeeMode = String(chosen.fee_mode || 'per_person');
      }
    }
    let amenityCodes: string[] = [];
    if (params.kind === 'accommodation') {
      const { data: links } = await createAdminClient()
        .from('accommodation_amenities')
        .select('amenity_id, amenities(code)')
        .eq('accommodation_id', String(row.id));
      amenityCodes = (links || [])
        .map((l) => ((l as { amenities?: { code?: string } | null }).amenities?.code || ''))
        .filter(Boolean);
    }
    const rawSupplierPrice = Number(
      row.price_full ?? row.price_adult ?? row.price ?? row.group_price ?? routeGuideFee ?? 0
    );
    const commVal =
      row.commission_mode && row.commission_value != null ? Number(row.commission_value) : 0;
    const customerDisplayPriceDzd =
      rawSupplierPrice > 0
        ? row.commission_mode === 'percent'
          ? Math.ceil((rawSupplierPrice * (1 + commVal / 100)) / 10) * 10
          : Math.ceil((rawSupplierPrice + commVal) / 10) * 10
        : null;
    return {
      ok: true,
      source: 'supabase_cloud',
      kind: params.kind,
      id: row.id,
      slug: row.slug,
      titleLocalized: pickLoc(row.title, locale),
      title: row.title,
      summary: row.summary || row.excerpt,
      description: row.description || row.content,
      status: row.status,
      priceDzd: customerDisplayPriceDzd ?? (rawSupplierPrice || null),
      supplierPriceDzd: rawSupplierPrice || null,
      customerDisplayPriceDzd,
      ...(routeFeeMode ? { pricingMode: routeFeeMode } : {}),
      commissionMode: row.commission_mode ?? null,
      commissionValue: row.commission_value ?? null,
      commissionBasis: row.commission_basis ?? null,
      ...(params.kind === 'accommodation'
        ? {
            specs: {
              bedrooms: row.bedrooms,
              beds: row.beds,
              bathrooms: row.bathrooms,
              baseGuests: row.base_guests,
              maxGuests: row.max_guests,
              amenityCodes
            }
          }
        : {}),
      imageUrls,
      raw: row,
      ...buildListingPreviewUrls(params.kind, String(row.id), String(row.slug || row.id))
    };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

async function resolveLocationAndKsar(locationName?: string, ksarName?: string) {
  const admin = createAdminClient();
  let locationId: string | undefined;
  let ksarId: string | undefined;

  if (locationName?.trim()) {
    const q = locationName.trim().toLowerCase();
    const { data } = await admin.from('locations').select('id,slug,name');
    const found = (data || []).find((l) =>
      `${l.slug} ${pickLoc(l.name, 'ar')} ${pickLoc(l.name, 'fr')} ${pickLoc(l.name, 'en')}`
        .toLowerCase()
        .includes(q)
    );
    if (found) locationId = found.id;
  }

  if (ksarName?.trim() || locationName?.trim()) {
    const q = (ksarName || locationName || '').trim().toLowerCase();
    const { data } = await admin.from('ksour').select('id,slug,name,location_id');
    const found = (data || []).find((k) =>
      `${k.slug} ${pickLoc(k.name, 'ar')} ${pickLoc(k.name, 'fr')} ${pickLoc(k.name, 'en')}`
        .toLowerCase()
        .includes(q)
    );
    if (found) {
      ksarId = found.id;
      if (!locationId && found.location_id) locationId = found.location_id;
    }
  }

  return { locationId, ksarId };
}

async function resolvePartnerId(partnerName?: string): Promise<string | undefined> {
  if (!partnerName?.trim()) return undefined;
  const admin = createAdminClient();
  const q = partnerName.trim().toLowerCase();
  const { data } = await admin.from('partners').select('id,display_name');
  const found = (data || []).find((p) => String(p.display_name || '').toLowerCase().includes(q));
  return found?.id;
}

function normalizeAmenityText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SB_AMENITY_SYNONYMS: Record<string, string[]> = {
  wifi: ['wifi', 'wi fi', 'ويفي', 'الويفي', 'واي فاي', 'وايفاي', 'انترنت', 'النت', 'internet'],
  ac: ['ac', 'air conditioning', 'climatisation', 'clim', 'كليماتيزور', 'مكيف', 'تكييف'],
  kitchen_equipped: ['kitchen', 'kitchen_equipped', 'cuisine', 'كوزينة', 'مطبخ', 'لي تطبخ'],
  fridge: ['fridge', 'refrigerator', 'refrigerateur', 'frigo', 'فريجيدار', 'فريغو', 'ثلاجة'],
  stove: ['stove', 'gaziniere', 'فرن', 'طباخة', 'كويزينيار'],
  washing_machine: ['washing machine', 'machine a laver', 'غسالة', 'ماشينة لافي'],
  tv: ['tv', 'television', 'tele', 'تلفاز', 'تلفزيون', 'تيلي'],
  parking: ['parking', 'stationnement', 'garage', 'باركينغ', 'موقف سيارات', 'موقف'],
  pool: ['pool', 'swimming pool', 'piscine', 'بيسين', 'مسبح'],
  rooftop_terrace: ['rooftop', 'terrace', 'terrasse', 'سطح', 'تيراس', 'تراس'],
  courtyard: ['courtyard', 'patio', 'فناء', 'حوش', 'وسط الدار'],
  garden_palmgrove: ['garden', 'palm', 'palmeraie', 'واحة', 'نخيل', 'حديقة', 'جنان'],
  traditional_seating: ['salon', 'صالون', 'صالون تقليدي', 'جلسة عربية', 'جلسة تقليدية', 'جلسة'],
  traditional_architecture: ['architecture', 'mozabite', 'عمارة تقليدية', 'عمارة ميزابية'],
  private_bathroom: ['private bathroom', 'salle de bain', 'حمام خاص', 'دوش', 'حمام'],
  shared_bathroom: ['shared bathroom', 'حمام مشترك'],
  hot_water: ['hot water', 'eau chaude', 'ماء ساخن', 'ماء سخون'],
  heating: ['heating', 'chauffage', 'تدفئة', 'شوفاج'],
  bed_linen: ['bed linen', 'literie', 'أغطية', 'فراش', 'افرشة'],
  towels: ['towels', 'serviettes', 'مناشف', 'فوط'],
  kettle_tea: ['tea', 'coffee', 'شاي', 'قهوة', 'اتاي'],
  bbq: ['bbq', 'barbecue', 'شواء', 'باربكيو'],
  cleaning: ['cleaning', 'menage', 'تنظيف'],
  host_welcome: ['welcome', 'accueil', 'استقبال'],
  near_ksar: ['near ksar', 'قريب من القصر'],
  near_market: ['near market', 'قريب من السوق'],
  first_aid: ['first aid', 'اسعافات'],
  smoke_detector: ['smoke detector', 'كاشف دخان']
};

async function linkAccommodationAmenities(
  accommodationId: string,
  hints: unknown,
  mode: 'replace' | 'add' | 'remove' = 'replace'
): Promise<number> {
  if (!Array.isArray(hints) || hints.length === 0) return 0;
  const admin = createAdminClient();
  const { data: allAmenities } = await admin.from('amenities').select('id,code,name');
  if (!allAmenities?.length) return 0;

  const matchedIds = new Set<string>();
  const cleanHints = hints.map((h) => normalizeAmenityText(String(h || ''))).filter(Boolean);

  for (const am of allAmenities) {
    const codeNorm = normalizeAmenityText(String(am.code || '').replace(/_/g, ' '));
    const namesNorm = normalizeAmenityText(
      `${pickLoc(am.name, 'ar')} ${pickLoc(am.name, 'fr')} ${pickLoc(am.name, 'en')}`
    );
    const syns = (SB_AMENITY_SYNONYMS[String(am.code)] || []).map((s) =>
      normalizeAmenityText(s.replace(/_/g, ' '))
    );
    for (const h of cleanHints) {
      const codeMatch =
        codeNorm.length <= 2
          ? h === codeNorm || h.split(/\s+/).includes(codeNorm)
          : h === codeNorm || codeNorm.includes(h) || h.includes(codeNorm);
      const nameMatch = Boolean(namesNorm && (namesNorm.includes(h) || (h.length >= 4 && h.includes(namesNorm))));
      const synMatch = syns.some((s) =>
        s.length <= 2 ? h === s || h.split(/\s+/).includes(s) : h === s || h.includes(s) || (h.length >= 3 && s.includes(h))
      );
      if (codeMatch || nameMatch || synMatch) {
        matchedIds.add(String(am.id));
      }
    }
  }

  if (matchedIds.size === 0) return 0;
  const ids = Array.from(matchedIds);
  if (mode === 'remove') {
    await admin.from('accommodation_amenities').delete().eq('accommodation_id', accommodationId).in('amenity_id', ids);
    return ids.length;
  }
  let targetIds = ids;
  if (mode === 'replace') {
    await admin.from('accommodation_amenities').delete().eq('accommodation_id', accommodationId);
  } else {
    const { data: existingLinks } = await admin
      .from('accommodation_amenities')
      .select('amenity_id')
      .eq('accommodation_id', accommodationId);
    const existingSet = new Set((existingLinks || []).map((l) => String(l.amenity_id)));
    targetIds = ids.filter((id) => !existingSet.has(id));
  }
  if (targetIds.length > 0) {
    await admin.from('accommodation_amenities').insert(
      targetIds.map((amenity_id) => ({
        accommodation_id: accommodationId,
        amenity_id
      }))
    );
  }
  return ids.length;
}

export async function sbCreateTourismListing(payload: Record<string, unknown>) {
  try {
    const admin = createAdminClient();
    const kind = (payload.kind as AdminCreatableKind) || 'accommodation';
    const table = KIND_TABLE[kind];
    const titleRaw = String(payload.title || '').trim();
    if (!titleRaw) return { ok: false, error: 'Title is required' };

    const parsedPrice = parseAlgerianDzdPrice(
      (payload.priceText as string | undefined) ??
        (payload.priceDzd as number | string | undefined) ??
        (payload.price as number | string | undefined)
    );
    const parsedSupplierCreate = parseAlgerianDzdPrice(
      (payload.supplierPriceText as string | undefined) ??
        (payload.supplierPriceDzd as number | string | undefined)
    );
    const createCommMode = payload.commissionMode || 'fixed';
    const createCommVal = Number(payload.commissionValue ?? (kind === 'accommodation' ? 1500 : 0));
    let resolvedPriceDzd = parsedSupplierCreate.dzd ?? parsedPrice.dzd;
    if (
      !parsedSupplierCreate.dzd &&
      parsedPrice.dzd &&
      payload.priceIsCustomerFinal === true &&
      kind !== 'article'
    ) {
      if (createCommMode === 'fixed' && createCommVal > 0 && parsedPrice.dzd > createCommVal) {
        resolvedPriceDzd = parsedPrice.dzd - createCommVal;
      } else if (createCommMode === 'percent' && createCommVal > 0) {
        resolvedPriceDzd = Math.max(100, Math.round(parsedPrice.dzd / (1 + createCommVal / 100)));
      }
    }
    if (
      (kind === 'accommodation' || kind === 'activity' || kind === 'dish') &&
      (!resolvedPriceDzd || resolvedPriceDzd <= 0)
    ) {
      return {
        ok: false,
        needsClarification: true,
        missingFields: ['priceDzd'],
        error: `Price in DZD is missing or invalid for ${kind}. Ask Boss Amine for the exact price first.`
      };
    }

    const notesRaw = String(payload.notes || titleRaw).trim();
    const trilingual = await translateTrilingual(titleRaw, notesRaw);
    const slug = slugify(trilingual.slugHint);
    const status: ContentStatus = payload.publishNow === false ? 'draft' : 'published';
    const { locationId, ksarId } = await resolveLocationAndKsar(
      payload.locationName ? String(payload.locationName) : undefined,
      payload.ksarName ? String(payload.ksarName) : undefined
    );
    const partnerId = await resolvePartnerId(
      payload.partnerName ? String(payload.partnerName) : undefined
    );
    const imageUrls = Array.isArray(payload.imageUrls)
      ? Array.from(new Set(payload.imageUrls.map(String).filter((u) => /^https?:\/\//i.test(u))))
      : [];
    const dbImages = toDbImageObjects(imageUrls, trilingual.title.ar);

    let insertObj: Record<string, unknown>;
    if (kind === 'article') {
      insertObj = {
        slug,
        title: trilingual.title,
        excerpt: trilingual.summary,
        content: trilingual.summary,
        cover_path: imageUrls[0] || '/images/ghardaia/ghardaia-ksar.jpg',
        category: String(payload.category || 'heritage'),
        tags: Array.isArray(payload.tags) ? payload.tags : ['غرداية', 'تراث'],
        author_name: String(payload.authorName || 'GHAEXPLORE'),
        status,
        published_at: status === 'published' ? new Date().toISOString() : null
      };
    } else if (kind === 'accommodation') {
      insertObj = {
        slug,
        type: String(payload.stayType || 'traditional_house'),
        title: trilingual.title,
        summary: trilingual.summary,
        description: trilingual.summary,
        ...(payload.houseRulesNote
          ? { house_rules: { ar: String(payload.houseRulesNote), fr: String(payload.houseRulesNote), en: String(payload.houseRulesNote) } }
          : {}),
        ...(locationId ? { location_id: locationId } : {}),
        ...(ksarId ? { ksar_id: ksarId } : {}),
        ...(partnerId ? { partner_id: partnerId } : {}),
        bedrooms: Number(payload.bedrooms || 1),
        beds: Number(payload.beds || 1),
        bathrooms: Number(payload.bathrooms || 1),
        base_guests: Number(payload.baseGuests || 2),
        max_guests: Number(payload.maxGuests || 6),
        children_allowed: payload.childrenAllowed !== false,
        infants_allowed: payload.infantsAllowed !== false,
        allowed_groups: Array.isArray(payload.allowedGroups)
          ? payload.allowedGroups
          : ['family', 'couple'],
        check_in_time: String(payload.checkInTime || '14:00'),
        check_out_time: String(payload.checkOutTime || '11:00'),
        price_full: resolvedPriceDzd,
        ...(payload.priceHalfDzd !== undefined ? { price_half: Number(payload.priceHalfDzd) } : {}),
        extra_guest_fee_full: Number(payload.extraGuestFeeDzd || 0),
        min_days: Number(payload.minDays || 1),
        commission_mode: payload.commissionMode || 'fixed',
        commission_value: Number(payload.commissionValue ?? 1500),
        commission_basis: payload.commissionBasis || 'per_booking',
        images: dbImages,
        status
      };
    } else if (kind === 'activity') {
      insertObj = {
        slug,
        category: String(payload.category || 'cultural'),
        title: trilingual.title,
        summary: trilingual.summary,
        description: trilingual.summary,
        ...(locationId ? { location_id: locationId } : {}),
        ...(partnerId ? { partner_id: partnerId } : {}),
        duration_minutes: Number(payload.durationMinutes || 180),
        difficulty: String(payload.difficulty || 'easy'),
        languages: Array.isArray(payload.languages) ? payload.languages : ['ar', 'fr'],
        start_times: Array.isArray(payload.startTimes) ? payload.startTimes : ['09:00', '15:00'],
        min_participants: Number(payload.minGuests || 1),
        max_participants: Number(payload.maxGuests || 12),
        price_mode: String(payload.pricingMode || 'per_person'),
        price_adult: resolvedPriceDzd,
        ...(payload.priceChildDzd !== undefined ? { price_child: Number(payload.priceChildDzd) } : {}),
        commission_mode: payload.commissionMode || 'fixed',
        commission_value: Number(payload.commissionValue ?? 500),
        commission_basis: payload.commissionBasis || 'per_person',
        images: dbImages,
        status
      };
    } else if (kind === 'dish') {
      const fulfillment: string[] = [];
      if (payload.fulfillmentDineIn) fulfillment.push('dine_in');
      if (payload.fulfillmentPickup !== false) fulfillment.push('pickup');
      if (payload.fulfillmentDelivery) fulfillment.push('delivery');
      insertObj = {
        slug,
        category: String(payload.category || 'traditional'),
        title: trilingual.title,
        summary: trilingual.summary,
        description: trilingual.summary,
        ...(locationId ? { location_id: locationId } : {}),
        ...(partnerId ? { partner_id: partnerId } : {}),
        price: resolvedPriceDzd,
        serves: Number(payload.baseGuests || 2),
        prep_hours: Number(payload.prepHours || 3),
        spice_level: Number(payload.spiceLevel || 1),
        dietary: Array.isArray(payload.dietaryTags) ? payload.dietaryTags : ['halal'],
        fulfillment,
        delivery_fee: Number(payload.deliveryFeeDzd || 0),
        commission_mode: payload.commissionMode || 'fixed',
        commission_value: Number(payload.commissionValue ?? 0),
        commission_basis: payload.commissionBasis || 'per_booking',
        images: dbImages,
        status
      };
    } else {
      insertObj = {
        slug,
        title: trilingual.title,
        summary: trilingual.summary,
        description: trilingual.summary,
        ...(ksarId ? { ksar_id: ksarId } : {}),
        duration_minutes: Number(payload.durationMinutes || 180),
        distance_km: payload.distanceMeters ? Number((Number(payload.distanceMeters) / 1000).toFixed(2)) : 3.5,
        difficulty: String(payload.difficulty || 'easy'),
        languages: Array.isArray(payload.languages) ? payload.languages : ['ar', 'fr'],
        start_times: Array.isArray(payload.startTimes) ? payload.startTimes : ['09:00'],
        min_group: Number(payload.minGuests || 1),
        max_group: Number(payload.maxGuests || 15),
        transport_included: Boolean(payload.transportIncluded),
        commission_mode: payload.commissionMode || 'fixed',
        commission_value: Number(payload.commissionValue ?? 0),
        commission_basis: payload.commissionBasis || (payload.pricingMode === 'per_person' ? 'per_person' : 'per_booking'),
        images: dbImages,
        status
      };
    }

    const { data, error } = await admin.from(table).insert(insertObj).select('*').single();
    if (error || !data) {
      return { ok: false, error: error?.message || 'Insert failed' };
    }

    const id = String((data as Record<string, unknown>).id);
    const createdSlug = String((data as Record<string, unknown>).slug || slug);
    const amenitiesLinked =
      kind === 'accommodation' ? await linkAccommodationAmenities(id, payload.amenityHints) : 0;

    if (kind === 'route' && resolvedPriceDzd && resolvedPriceDzd > 0) {
      const guidePartnerId =
        partnerId ||
        (await admin.from('partners').select('id').eq('is_active', true).limit(1).maybeSingle()).data?.id;
      if (guidePartnerId) {
        await admin.from('route_guides').insert({
          route_id: id,
          partner_id: String(guidePartnerId),
          fee_mode: String(payload.pricingMode || 'per_person'),
          fee: resolvedPriceDzd,
          group_size_included: Number(payload.maxGuests || 6),
          extra_person_fee: Number(payload.extraGuestFeeDzd || 0),
          is_default: true
        });
      }
    }
    await writeAuditLog(String(payload.actor || 'amina-cloud'), 'create', table, id, {
      title: trilingual.title.ar,
      priceDzd: resolvedPriceDzd,
      imagesCount: imageUrls.length,
      amenitiesLinked,
      status
    });

    return {
      ok: true,
      source: 'supabase_cloud',
      kind,
      id,
      slug: createdSlug,
      title: trilingual.title.ar,
      status,
      priceDzd: resolvedPriceDzd ?? null,
      commissionMode: (data as Record<string, unknown>).commission_mode ?? null,
      commissionValue: (data as Record<string, unknown>).commission_value ?? null,
      amenitiesLinked,
      imagesCount: imageUrls.length,
      imageUrls,
      ...buildListingPreviewUrls(kind, id, createdSlug)
    };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbUpdateTourismListing(payload: Record<string, unknown>) {
  try {
    const admin = createAdminClient();
    const kind = (payload.kind as AdminCreatableKind) || 'accommodation';
    const target = String(payload.idOrSlugOrTitle || payload.idOrSlug || '').trim();
    if (!target) return { ok: false, error: 'idOrSlugOrTitle is required' };

    const existing = await resolveListingRow(kind, target);
    if (!existing) {
      return { ok: false, error: `Listing "${target}" not found` };
    }

    const table = KIND_TABLE[kind];
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (payload.title || payload.notes) {
      const nextTitle = payload.title ? String(payload.title) : pickLoc(existing.title, 'ar');
      const nextBody = payload.notes ? String(payload.notes) : pickLoc(existing.summary || existing.excerpt, 'ar');
      const trilingual = await translateTrilingual(nextTitle, nextBody);
      if (payload.title) patch.title = trilingual.title;
      if (payload.notes) {
        if (kind === 'article') {
          patch.excerpt = trilingual.summary;
          patch.content = trilingual.summary;
        } else {
          patch.summary = trilingual.summary;
          patch.description = trilingual.summary;
        }
      }
    }

    if (payload.status) patch.status = payload.status;
    if (payload.isFeatured !== undefined) patch.is_featured = Boolean(payload.isFeatured);
    if (payload.commissionMode !== undefined) patch.commission_mode = payload.commissionMode;
    if (payload.commissionValue !== undefined) {
      patch.commission_value = payload.commissionValue;
      if (payload.commissionValue !== null && payload.commissionMode === undefined && !existing.commission_mode) {
        patch.commission_mode = 'fixed';
      }
    }
    if (payload.commissionBasis !== undefined) patch.commission_basis = payload.commissionBasis;

    const effCommMode =
      (patch.commission_mode !== undefined ? patch.commission_mode : existing.commission_mode) || 'fixed';
    const effCommVal = Number(
      (patch.commission_value !== undefined ? patch.commission_value : existing.commission_value) ?? 0
    );

    let routeUpdatedFeeDzd: number | null = null;
    if (payload.supplierPriceDzd !== undefined || payload.supplierPriceText !== undefined) {
      const parsedSup = parseAlgerianDzdPrice(
        (payload.supplierPriceText as string | undefined) ??
          (payload.supplierPriceDzd as number | string | undefined)
      );
      if (parsedSup.dzd && parsedSup.dzd > 0) {
        if (kind === 'accommodation') patch.price_full = parsedSup.dzd;
        else if (kind === 'activity') patch.price_adult = parsedSup.dzd;
        else if (kind === 'dish') patch.price = parsedSup.dzd;
        else if (kind === 'route') routeUpdatedFeeDzd = parsedSup.dzd;
      }
    } else if (payload.priceDzd !== undefined || payload.priceText !== undefined) {
      const parsedUpdatePrice = parseAlgerianDzdPrice(
        (payload.priceText as string | undefined) ??
          (payload.priceDzd as number | string | undefined)
      );
      if (parsedUpdatePrice.dzd && parsedUpdatePrice.dzd > 0) {
        let supplierOut = parsedUpdatePrice.dzd;
        if (payload.priceIsCustomerFinal === true && kind !== 'article') {
          if (effCommMode === 'fixed' && effCommVal > 0 && supplierOut > effCommVal) {
            supplierOut = supplierOut - effCommVal;
          } else if (effCommMode === 'fixed' && effCommVal > 0 && supplierOut <= effCommVal) {
            patch.commission_mode = 'fixed';
            patch.commission_value = 0;
          } else if (effCommMode === 'percent' && effCommVal > 0) {
            supplierOut = Math.max(100, Math.round(supplierOut / (1 + effCommVal / 100)));
          }
        }
        if (kind === 'accommodation') patch.price_full = supplierOut;
        else if (kind === 'activity') patch.price_adult = supplierOut;
        else if (kind === 'dish') patch.price = supplierOut;
        else if (kind === 'route') routeUpdatedFeeDzd = supplierOut;
      }
    }

    if (kind === 'accommodation') {
      if (payload.priceHalfDzd !== undefined) patch.price_half = payload.priceHalfDzd;
      if (payload.extraGuestFeeDzd !== undefined) patch.extra_guest_fee_full = payload.extraGuestFeeDzd;
      if (payload.bedrooms !== undefined) patch.bedrooms = payload.bedrooms;
      if (payload.beds !== undefined) patch.beds = payload.beds;
      if (payload.bathrooms !== undefined) patch.bathrooms = payload.bathrooms;
      if (payload.baseGuests !== undefined) patch.base_guests = payload.baseGuests;
      if (payload.maxGuests !== undefined) patch.max_guests = payload.maxGuests;
      if (payload.minDays !== undefined) patch.min_days = payload.minDays;
      if (payload.checkInTime !== undefined) patch.check_in_time = payload.checkInTime;
      if (payload.checkOutTime !== undefined) patch.check_out_time = payload.checkOutTime;
      if (payload.stayType !== undefined) patch.type = payload.stayType;
      if (payload.allowedGroups !== undefined) patch.allowed_groups = payload.allowedGroups;
      if (payload.childrenAllowed !== undefined) patch.children_allowed = payload.childrenAllowed;
      if (payload.infantsAllowed !== undefined) patch.infants_allowed = payload.infantsAllowed;
    } else if (kind === 'activity') {
      if (payload.category !== undefined) patch.category = payload.category;
      if (payload.durationMinutes !== undefined) patch.duration_minutes = payload.durationMinutes;
      if (payload.difficulty !== undefined) patch.difficulty = payload.difficulty;
      if (payload.languages !== undefined) patch.languages = payload.languages;
      if (payload.startTimes !== undefined) patch.start_times = payload.startTimes;
      if (payload.pricingMode !== undefined) patch.price_mode = payload.pricingMode;
      if (payload.priceChildDzd !== undefined) patch.price_child = payload.priceChildDzd;
      if (payload.minGuests !== undefined) patch.min_participants = payload.minGuests;
      if (payload.maxGuests !== undefined) patch.max_participants = payload.maxGuests;
    } else if (kind === 'dish') {
      if (payload.category !== undefined) patch.category = payload.category;
      if (payload.deliveryFeeDzd !== undefined) patch.delivery_fee = payload.deliveryFeeDzd;
      if (payload.prepHours !== undefined) patch.prep_hours = payload.prepHours;
      if (payload.spiceLevel !== undefined) patch.spice_level = payload.spiceLevel;
      if (payload.dietaryTags !== undefined) patch.dietary = payload.dietaryTags;
      if (payload.servingUnit !== undefined) patch.unit = payload.servingUnit;
      if (
        payload.fulfillmentDineIn !== undefined ||
        payload.fulfillmentPickup !== undefined ||
        payload.fulfillmentDelivery !== undefined
      ) {
        const nextFul: string[] = [];
        if (payload.fulfillmentDineIn) nextFul.push('dine_in');
        if (payload.fulfillmentPickup) nextFul.push('pickup');
        if (payload.fulfillmentDelivery) nextFul.push('delivery');
        if (nextFul.length > 0) patch.fulfillment = nextFul;
      }
    } else if (kind === 'route') {
      if (payload.durationMinutes !== undefined) patch.duration_minutes = payload.durationMinutes;
      if (payload.distanceMeters !== undefined) patch.distance_km = Number(payload.distanceMeters) / 1000;
      if (payload.difficulty !== undefined) patch.difficulty = payload.difficulty;
      if (payload.languages !== undefined) patch.languages = payload.languages;
      if (payload.startTimes !== undefined) patch.start_times = payload.startTimes;
      if (payload.transportIncluded !== undefined) patch.transport_included = payload.transportIncluded;
    } else if (kind === 'article') {
      if (payload.category !== undefined) patch.category = payload.category;
      if (payload.tags !== undefined) patch.tags = payload.tags;
      if (payload.authorName !== undefined) patch.author_name = payload.authorName;
    }

    if (payload.locationName || payload.ksarName) {
      const { locationId, ksarId } = await resolveLocationAndKsar(
        payload.locationName ? String(payload.locationName) : undefined,
        payload.ksarName ? String(payload.ksarName) : undefined
      );
      if (locationId && kind !== 'route' && kind !== 'article') patch.location_id = locationId;
      if (ksarId && (kind === 'accommodation' || kind === 'route')) patch.ksar_id = ksarId;
    }

    if (payload.partnerName) {
      const pId = await resolvePartnerId(String(payload.partnerName));
      if (pId && kind !== 'article' && kind !== 'route') patch.partner_id = pId;
    }

    // Images handling
    let currentUrls = extractImageUrls(existing.images, existing.cover_path);
    if (Array.isArray(payload.replaceImageUrls)) {
      currentUrls = payload.replaceImageUrls.map(String);
    } else {
      if (Array.isArray(payload.removeImageIndexes)) {
        const dropIdx = new Set(payload.removeImageIndexes.map(Number));
        currentUrls = currentUrls.filter((_, idx) => !dropIdx.has(idx));
      }
      if (Array.isArray(payload.removeImageUrls)) {
        const drops = payload.removeImageUrls.map((s) => String(s).toLowerCase());
        currentUrls = currentUrls.filter((u) => !drops.some((d) => u.toLowerCase().includes(d)));
      }
      if (Array.isArray(payload.appendImageUrls)) {
        currentUrls = Array.from(new Set([...currentUrls, ...payload.appendImageUrls.map(String)]));
      }
    }

    if (
      payload.replaceImageUrls ||
      payload.appendImageUrls ||
      payload.removeImageIndexes ||
      payload.removeImageUrls
    ) {
      if (kind === 'article') {
        patch.cover_path = currentUrls[0] || existing.cover_path;
      } else {
        patch.images = toDbImageObjects(currentUrls, pickLoc(existing.title, 'ar') || 'GHAEXPLORE');
      }
    }

    const id = String(existing.id);
    const { data, error } = await admin.from(table).update(patch).eq('id', id).select('*').single();
    if (error || !data) {
      return { ok: false, error: error?.message || 'Update failed' };
    }

    const updated = data as Record<string, unknown>;
    if (kind === 'route' && (routeUpdatedFeeDzd !== null || payload.pricingMode !== undefined || payload.extraGuestFeeDzd !== undefined)) {
      const { data: existingGuides } = await admin
        .from('route_guides')
        .select('partner_id, fee, fee_mode, is_default')
        .eq('route_id', id);
      const targetGuide = (existingGuides || []).find((g) => g.is_default) || (existingGuides || [])[0];
      if (targetGuide) {
        const guidePatch: Record<string, unknown> = {};
        if (routeUpdatedFeeDzd !== null) guidePatch.fee = routeUpdatedFeeDzd;
        if (payload.pricingMode !== undefined) guidePatch.fee_mode = String(payload.pricingMode);
        if (payload.extraGuestFeeDzd !== undefined) guidePatch.extra_person_fee = Number(payload.extraGuestFeeDzd);
        await admin
          .from('route_guides')
          .update(guidePatch)
          .eq('route_id', id)
          .eq('partner_id', String(targetGuide.partner_id));
      } else if (routeUpdatedFeeDzd !== null) {
        const guidePartnerId =
          (payload.partnerName ? await resolvePartnerId(String(payload.partnerName)) : undefined) ||
          (await admin.from('partners').select('id').eq('is_active', true).limit(1).maybeSingle()).data?.id;
        if (guidePartnerId) {
          await admin.from('route_guides').insert({
            route_id: id,
            partner_id: String(guidePartnerId),
            fee_mode: String(payload.pricingMode || 'per_person'),
            fee: routeUpdatedFeeDzd,
            group_size_included: Number(payload.maxGuests || 6),
            extra_person_fee: Number(payload.extraGuestFeeDzd || 0),
            is_default: true
          });
        }
      }
    }
    let amenitiesLinked: number | undefined;
    if (kind === 'accommodation') {
      if (Array.isArray(payload.amenityHints)) {
        amenitiesLinked = await linkAccommodationAmenities(id, payload.amenityHints, 'replace');
      }
      if (Array.isArray(payload.addAmenityHints) && payload.addAmenityHints.length > 0) {
        amenitiesLinked = await linkAccommodationAmenities(id, payload.addAmenityHints, 'add');
      }
      if (Array.isArray(payload.removeAmenityHints) && payload.removeAmenityHints.length > 0) {
        await linkAccommodationAmenities(id, payload.removeAmenityHints, 'remove');
      }
    }
    const updatedUrls = extractImageUrls(updated.images, updated.cover_path);
    await writeAuditLog(String(payload.actor || 'amina-cloud'), 'update', table, id, patch);

    const rawSup = Number(
      updated.price_full ?? updated.price_adult ?? updated.price ?? updated.group_price ?? routeUpdatedFeeDzd ?? 0
    );
    const updatedCommVal = updated.commission_mode && updated.commission_value != null ? Number(updated.commission_value) : 0;
    const customerDisplayPriceDzd =
      rawSup > 0
        ? updated.commission_mode === 'percent'
          ? Math.ceil((rawSup * (1 + updatedCommVal / 100)) / 10) * 10
          : Math.ceil((rawSup + updatedCommVal) / 10) * 10
        : null;

    return {
      ok: true,
      source: 'supabase_cloud',
      kind,
      id,
      slug: String(updated.slug || existing.slug),
      title: pickLoc(updated.title, (payload.locale as TourismLocale) || 'ar'),
      status: updated.status,
      priceDzd: customerDisplayPriceDzd ?? (rawSup || null),
      customerDisplayPriceDzd,
      supplierPriceDzd: rawSup || null,
      priceHalfDzd: updated.price_half ?? null,
      commissionMode: updated.commission_mode ?? null,
      commissionValue: updated.commission_value ?? null,
      commissionBasis: updated.commission_basis ?? null,
      ...(kind === 'accommodation'
        ? {
            specs: {
              bedrooms: updated.bedrooms,
              beds: updated.beds,
              bathrooms: updated.bathrooms
            }
          }
        : {}),
      ...(amenitiesLinked !== undefined ? { amenitiesLinked } : {}),
      imagesCount: updatedUrls.length,
      imageUrls: updatedUrls,
      ...buildListingPreviewUrls(kind, id, String(updated.slug || existing.slug))
    };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbDeleteTourismListing(params: {
  kind: AdminCreatableKind;
  idOrSlugOrTitle: string;
  locale?: TourismLocale;
  actor?: string;
}) {
  try {
    const admin = createAdminClient();
    const existing = await resolveListingRow(params.kind, params.idOrSlugOrTitle);
    if (!existing) {
      return { ok: false, error: `Listing "${params.idOrSlugOrTitle}" not found` };
    }
    const table = KIND_TABLE[params.kind];
    const id = String(existing.id);

    if (params.kind === 'accommodation') {
      await Promise.all([
        admin.from('accommodation_amenities').delete().eq('accommodation_id', id),
        admin.from('price_rules').delete().eq('accommodation_id', id),
        admin.from('addons').delete().eq('accommodation_id', id),
        admin.from('calendar_slots').delete().eq('accommodation_id', id).is('booking_id', null)
      ]);
    } else if (params.kind === 'route') {
      await Promise.all([
        admin.from('route_guides').delete().eq('route_id', id),
        admin.from('route_stops').delete().eq('route_id', id),
        admin.from('addons').delete().eq('route_id', id),
        admin.from('calendar_slots').delete().eq('route_id', id).is('booking_id', null)
      ]);
    } else if (params.kind === 'activity') {
      await Promise.all([
        admin.from('addons').delete().eq('activity_id', id),
        admin.from('calendar_slots').delete().eq('activity_id', id).is('booking_id', null)
      ]);
    } else if (params.kind === 'dish') {
      await Promise.all([
        admin.from('addons').delete().eq('dish_id', id),
        admin.from('calendar_slots').delete().eq('dish_id', id).is('booking_id', null)
      ]);
    }

    const { error } = await admin.from(table).delete().eq('id', id);
    if (error) {
      // Safe fallback to archived if foreign-key bookings exist
      await admin.from(table).update({ status: 'archived', updated_at: new Date().toISOString() }).eq('id', id);
      return { ok: true, archivedInsteadOfDelete: true, id, kind: params.kind, reason: error.message };
    }
    await writeAuditLog(params.actor || 'amina-cloud', 'delete', table, id);
    return { ok: true, deleted: true, id, kind: params.kind };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbSearchTourismBookings(params: {
  locale?: TourismLocale;
  status?: string;
  paymentStatus?: string;
  query?: string;
}) {
  try {
    const admin = createAdminClient();
    let req = admin.from('bookings').select('*').order('created_at', { ascending: false }).limit(50);
    if (params.status) req = req.eq('status', params.status);
    if (params.paymentStatus) req = req.eq('payment_status', params.paymentStatus);
    const { data, error } = await req;
    if (error) return { ok: false, error: error.message };

    const q = (params.query || '').trim().toLowerCase();
    const bookings = (data || []).filter((b) => {
      if (!q) return true;
      const hay = `${b.reference || ''} ${b.customer_name || ''} ${b.customer_phone || ''} ${b.id}`.toLowerCase();
      return hay.includes(q);
    });
    return { ok: true, source: 'supabase_cloud', count: bookings.length, bookings };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbMutateTourismBooking(payload: {
  action: 'confirm' | 'decline' | 'verify_payment' | 'reject_payment' | 'block_dates';
  bookingRefOrId?: string;
  reason?: string;
  paidAmountDzd?: number;
  serviceType?: ServiceType;
  serviceId?: string;
  fromDate?: string;
  toDate?: string;
  half?: 'am' | 'pm';
  note?: string;
  actor?: string;
}) {
  try {
    const admin = createAdminClient();
    if (payload.action === 'block_dates') {
      if (!payload.serviceId || !payload.fromDate || !payload.toDate) {
        return { ok: false, error: 'serviceId, fromDate, and toDate are required' };
      }
      const fkCol =
        payload.serviceType === 'activity'
          ? 'activity_id'
          : payload.serviceType === 'dish'
            ? 'dish_id'
            : payload.serviceType === 'route'
              ? 'route_id'
              : 'accommodation_id';

      const start = new Date(`${payload.fromDate}T00:00:00Z`);
      const end = new Date(`${payload.toDate}T00:00:00Z`);
      const rows: Array<Record<string, unknown>> = [];
      for (let d = new Date(start); d <= end && rows.length < 90; d.setUTCDate(d.getUTCDate() + 1)) {
        rows.push({
          [fkCol]: payload.serviceId,
          day: d.toISOString().split('T')[0],
          half: payload.half || null,
          source: 'admin_block',
          note: payload.note || 'Blocked by Amina Cloud Agent'
        });
      }
      const { error } = await admin.from('calendar_slots').insert(rows);
      if (error) return { ok: false, error: error.message };
      await writeAuditLog(payload.actor || 'amina-cloud', 'block_dates', 'calendar_slots', payload.serviceId, {
        daysCount: rows.length
      });
      return { ok: true, blockedDays: rows.length };
    }

    const ref = (payload.bookingRefOrId || '').trim();
    if (!ref) return { ok: false, error: 'bookingRefOrId is required' };
    const { data: booking } = isUuid(ref)
      ? await admin.from('bookings').select('*').eq('id', ref).maybeSingle()
      : await admin.from('bookings').select('*').ilike('reference', ref).maybeSingle();
    if (!booking) return { ok: false, error: `Booking "${ref}" not found` };

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { updated_at: now };
    if (payload.action === 'confirm') {
      patch.status = 'confirmed';
      patch.confirmed_at = now;
    } else if (payload.action === 'decline') {
      patch.status = booking.status === 'confirmed' ? 'cancelled' : 'declined';
      if (patch.status === 'declined') patch.decline_reason = payload.reason || 'Declined';
      else patch.cancelled_reason = payload.reason || 'Cancelled';
    } else if (payload.action === 'verify_payment') {
      patch.payment_status = 'verified';
      patch.paid_amount = payload.paidAmountDzd ?? booking.total_price ?? 0;
    } else if (payload.action === 'reject_payment') {
      patch.payment_status = 'rejected';
      patch.admin_notes = payload.reason || 'Payment proof rejected';
    }

    const { data: updated, error } = await admin
      .from('bookings')
      .update(patch)
      .eq('id', booking.id)
      .select('*')
      .single();
    if (error) return { ok: false, error: error.message };
    await writeAuditLog(payload.actor || 'amina-cloud', payload.action, 'bookings', String(booking.id), patch);
    return { ok: true, source: 'supabase_cloud', booking: updated };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbSearchTourismPartners(params: {
  query?: string;
  activeOnly?: boolean;
}) {
  try {
    const admin = createAdminClient();
    let req = admin.from('partners').select('*').order('created_at', { ascending: false });
    if (params.activeOnly) req = req.eq('is_active', true);
    const { data, error } = await req;
    if (error) return { ok: false, error: error.message };
    const q = (params.query || '').trim().toLowerCase();
    const partners = (data || []).filter((p) => {
      if (!q) return true;
      return `${p.id} ${p.display_name || ''} ${p.phone || ''} ${p.whatsapp || ''}`.toLowerCase().includes(q);
    });
    return { ok: true, source: 'supabase_cloud', count: partners.length, partners };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}

export async function sbMutateTourismPartner(payload: {
  action: 'create' | 'toggle_active' | 'update';
  partnerIdOrName?: string;
  kind?: 'supplier' | 'guide' | 'host' | 'chef';
  isActive?: boolean;
  displayName?: string;
  phone?: string;
  whatsapp?: string;
  languages?: string[];
  defaultCommissionMode?: 'fixed' | 'percent';
  defaultCommissionValue?: number;
  defaultCommissionBasis?: 'per_booking' | 'per_person' | 'per_day';
  actor?: string;
}) {
  try {
    const admin = createAdminClient();
    if (payload.action === 'create') {
      const name = String(payload.displayName || payload.partnerIdOrName || '').trim();
      if (!name) return { ok: false, error: 'displayName is required to create a partner' };
      const { data: created, error } = await admin
        .from('partners')
        .insert({
          kind: payload.kind || 'supplier',
          display_name: name,
          phone: payload.phone || null,
          whatsapp: payload.whatsapp || payload.phone || null,
          languages: payload.languages || ['ar', 'fr'],
          default_commission_mode: payload.defaultCommissionMode || 'fixed',
          default_commission_value: payload.defaultCommissionValue ?? 1500,
          default_commission_basis: payload.defaultCommissionBasis || 'per_booking',
          is_active: payload.isActive !== false
        })
        .select('*')
        .single();
      if (error) return { ok: false, error: error.message };
      await writeAuditLog(payload.actor || 'amina-cloud', 'create_partner', 'partners', String(created.id), created);
      return { ok: true, source: 'supabase_cloud', partner: created };
    }

    const target = (payload.partnerIdOrName || payload.displayName || '').trim();
    if (!target) return { ok: false, error: 'partnerIdOrName is required' };
    const { data: list } = await admin.from('partners').select('*');
    const found = (list || []).find(
      (p) => p.id === target || String(p.display_name || '').toLowerCase().includes(target.toLowerCase())
    );
    if (!found) return { ok: false, error: `Partner "${target}" not found` };

    const patch: Record<string, unknown> = {};
    if (payload.isActive !== undefined) patch.is_active = payload.isActive;
    if (payload.displayName !== undefined) patch.display_name = payload.displayName;
    if (payload.phone !== undefined) patch.phone = payload.phone;
    if (payload.whatsapp !== undefined) patch.whatsapp = payload.whatsapp;
    if (payload.languages !== undefined) patch.languages = payload.languages;
    if (payload.defaultCommissionMode !== undefined) patch.default_commission_mode = payload.defaultCommissionMode;
    if (payload.defaultCommissionValue !== undefined) patch.default_commission_value = payload.defaultCommissionValue;
    if (payload.defaultCommissionBasis !== undefined) patch.default_commission_basis = payload.defaultCommissionBasis;

    const { data: updated, error } = await admin
      .from('partners')
      .update(patch)
      .eq('id', found.id)
      .select('*')
      .single();
    if (error) return { ok: false, error: error.message };
    await writeAuditLog(payload.actor || 'amina-cloud', 'update_partner', 'partners', String(found.id), patch);
    return { ok: true, source: 'supabase_cloud', partner: updated };
  } catch (err) {
    return { ok: false, error: mapSupabaseTableError(err) };
  }
}
