import 'server-only';
import type { AdminCreatableKind, ContentStatus, ServiceType, TourismLocale } from '@/types/shared';
import {
  sbCreateTourismListing,
  sbDeleteTourismListing,
  sbFetchTourismCatalogStats,
  sbFetchTourismHubOverview,
  sbFetchTourismReferenceData,
  sbFindTourismListings,
  sbGetTourismListingDetails,
  sbMutateTourismBooking,
  sbMutateTourismPartner,
  sbSearchTourismBookings,
  sbSearchTourismPartners,
  sbUpdateTourismListing
} from '@/lib/tourism/tourism-supabase-fallback';

function canUseSupabaseCloudFallback(): boolean {
  const isTest = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
  return Boolean(
    !isTest &&
      process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );
}

function getTourismApiConfig() {
  const siteUrl = (
    process.env.TOURISM_SITE_URL ||
    process.env.NEXT_PUBLIC_TOURISM_SITE_URL ||
    'https://ghaexplore.vercel.app'
  )
    .trim()
    .replace(/\/+$/, '');

  const rawBase = (process.env.TOURISM_API_BASE_URL || `${siteUrl}/api/external/agent/v1`)
    .trim()
    .replace(/\/+$/, '');

  const apiKey = (
    process.env.TOURISM_AGENT_API_KEY ||
    process.env.TELEGRAM_WEBHOOK_SECRET ||
    ''
  ).trim();

  return { baseUrl: rawBase, siteUrl, apiKey };
}

export function getTourismSiteBaseUrl(): string {
  return getTourismApiConfig().siteUrl;
}

async function tourismRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const { baseUrl, apiKey } = getTourismApiConfig();
  if (!apiKey) {
    throw new Error('TOURISM_AGENT_API_KEY (or TELEGRAM_WEBHOOK_SECRET) is missing.');
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    signal: AbortSignal.timeout(options.timeoutMs ?? 12000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Tourism API HTTP ${res.status}`;
    return { ok: false, error: errMsg, status: res.status, ...payload } as T;
  }

  return payload as T;
}

async function withCloudFallback<T extends { ok?: boolean; status?: number }>(
  httpCall: () => Promise<T>,
  supabaseCall: () => Promise<T>
): Promise<T> {
  try {
    const res = await httpCall();
    if (res && res.ok) return res;
    if (canUseSupabaseCloudFallback()) {
      const sbRes = await supabaseCall();
      const httpAuthOrMissing = res?.status === 401 || res?.status === 403 || res?.status === 404;
      if (sbRes && (sbRes.ok || httpAuthOrMissing || !res)) return sbRes;
    }
    return res;
  } catch (err) {
    if (canUseSupabaseCloudFallback()) {
      return supabaseCall();
    }
    throw err;
  }
}

export interface TourismOperationalSnapshot {
  today: string;
  pendingCount: number;
  receiptsToVerify: number;
  arrivingToday: number;
  activeConfirmed: number;
  monthConfirmedCount: number;
  monthRevenueDzd: number;
  monthMarginDzd: number;
  bookingsUrl: string;
  reportsUrl: string;
}

export interface TourismHubOverviewResponse {
  ok: boolean;
  error?: string;
  snapshot?: TourismOperationalSnapshot;
  catalog?: {
    stays: { total: number; published: number; draft: number };
    activities: { total: number; published: number; draft: number };
    dishes: { total: number; published: number; draft: number };
    routes: { total: number; published: number; draft: number };
    articles: { total: number; published: number; draft: number };
    partnersTotal: number;
    partnersActive: number;
  };
  bookings?: {
    pending: number;
    receiptsToVerify: number;
    confirmed: number;
    monthRevenueDzd: number;
    monthMarginDzd: number;
  };
  auditLogs?: Array<{
    id: string;
    actor: string | null;
    action: string;
    entity: string;
    entity_id: string | null;
    created_at: string;
  }>;
}

export async function fetchTourismOperationalSnapshot(
  locale: TourismLocale = 'ar'
): Promise<TourismOperationalSnapshot | null> {
  try {
    const res = await withCloudFallback(
      () =>
        tourismRequest<{ ok: boolean; snapshot?: TourismOperationalSnapshot }>(
          `/overview?locale=${encodeURIComponent(locale)}`,
          { timeoutMs: 7000 }
        ),
      () => sbFetchTourismHubOverview(locale)
    );
    return res.ok && res.snapshot ? res.snapshot : null;
  } catch {
    return null;
  }
}

export async function fetchTourismHubOverview(
  locale: TourismLocale = 'ar'
): Promise<TourismHubOverviewResponse> {
  try {
    return await withCloudFallback(
      () =>
        tourismRequest<TourismHubOverviewResponse>(
          `/overview?locale=${encodeURIComponent(locale)}&includeHubOverview=true`,
          { timeoutMs: 8000 }
        ),
      () => sbFetchTourismHubOverview(locale)
    );
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function fetchTourismReferenceData(locale: TourismLocale = 'ar') {
  return withCloudFallback(
    () => tourismRequest<Record<string, unknown>>(`/reference?locale=${encodeURIComponent(locale)}`),
    () => sbFetchTourismReferenceData(locale) as Promise<Record<string, unknown>>
  );
}

export async function fetchTourismCatalogStats(locale: TourismLocale = 'ar') {
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>(
        `/listings?stats=true&locale=${encodeURIComponent(locale)}`
      ),
    () => sbFetchTourismCatalogStats(locale) as Promise<Record<string, unknown>>
  );
}

export async function findTourismListings(params: {
  kind: AdminCreatableKind;
  query?: string;
  locale?: TourismLocale;
}) {
  const qs = new URLSearchParams({
    kind: params.kind,
    locale: params.locale || 'ar'
  });
  if (params.query) qs.set('query', params.query);
  return withCloudFallback(
    () => tourismRequest<Record<string, unknown>>(`/listings?${qs.toString()}`),
    () => sbFindTourismListings(params) as Promise<Record<string, unknown>>
  );
}

export async function getTourismListingDetails(params: {
  kind: AdminCreatableKind;
  idOrSlugOrTitle: string;
  locale?: TourismLocale;
}) {
  const qs = new URLSearchParams({
    kind: params.kind,
    idOrSlugOrTitle: params.idOrSlugOrTitle,
    locale: params.locale || 'ar'
  });
  return withCloudFallback(
    () => tourismRequest<Record<string, unknown>>(`/listings?${qs.toString()}`),
    () => sbGetTourismListingDetails(params) as Promise<Record<string, unknown>>
  );
}

export async function createTourismListing(payload: Record<string, unknown>) {
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/listings', {
        method: 'POST',
        body: payload,
        timeoutMs: 55000
      }),
    () => sbCreateTourismListing(payload) as Promise<Record<string, unknown>>
  );
}

export async function appendTourismListingPhotos(params: {
  kind: AdminCreatableKind;
  idOrSlug: string;
  imageUrls: string[];
  actor?: string;
}) {
  const cleanIncoming = Array.from(
    new Set(
      (params.imageUrls || [])
        .map((u) => String(u || '').trim())
        .filter((u) => /^https?:\/\//i.test(u))
    )
  );
  if (cleanIncoming.length === 0) {
    return {
      ok: false,
      error: 'No valid image URLs provided.'
    } as Record<string, unknown>;
  }

  let existingUrls: string[] = [];
  let resolvedTarget = params.idOrSlug;
  try {
    const details = (await getTourismListingDetails({
      kind: params.kind,
      idOrSlugOrTitle: params.idOrSlug
    })) as {
      ok?: boolean;
      id?: string;
      images?: Array<{ url?: string; path?: string } | string>;
    };
    if (details?.ok) {
      if (details.id) resolvedTarget = String(details.id);
      if (Array.isArray(details.images)) {
        existingUrls = details.images
          .map((item) =>
            typeof item === 'string'
              ? item.trim()
              : String(item?.url || item?.path || '').trim()
          )
          .filter(Boolean);
      }
    }
  } catch {
    // Continue gracefully if pre-check fails
  }

  const existingSet = new Set(existingUrls.map((u) => u.toLowerCase()));
  const trulyNew = cleanIncoming.filter((u) => !existingSet.has(u.toLowerCase()));
  const alreadyAttachedCount = cleanIncoming.length - trulyNew.length;

  if (trulyNew.length === 0 && existingUrls.length > 0) {
    return {
      ok: true,
      alreadyAttached: true,
      newlyAddedCount: 0,
      alreadyAttachedCount,
      photosCount: existingUrls.length,
      imagesCount: existingUrls.length,
      verified: true,
      note: 'All requested photo URLs are already attached to this listing. Do NOT re-append them.'
    } as Record<string, unknown>;
  }

  const urlsToAppend = trulyNew.length > 0 ? trulyNew : cleanIncoming;
  const writeRes = await withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/listings', {
        method: 'PATCH',
        body: { action: 'photos', ...params, idOrSlug: resolvedTarget, imageUrls: urlsToAppend }
      }),
    () =>
      sbUpdateTourismListing({
        kind: params.kind,
        idOrSlugOrTitle: resolvedTarget,
        appendImageUrls: urlsToAppend,
        actor: params.actor
      }) as Promise<Record<string, unknown>>
  );

  if (writeRes && writeRes.ok) {
    return {
      ...writeRes,
      newlyAddedCount: urlsToAppend.length,
      alreadyAttachedCount,
      verified: true
    };
  }
  return writeRes;
}

export async function toggleTourismListingStatus(params: {
  kind: AdminCreatableKind;
  idOrSlug: string;
  status: ContentStatus;
  actor?: string;
}) {
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/listings', {
        method: 'PATCH',
        body: { action: 'status', ...params }
      }),
    () =>
      sbUpdateTourismListing({
        kind: params.kind,
        idOrSlugOrTitle: params.idOrSlug,
        status: params.status,
        actor: params.actor
      }) as Promise<Record<string, unknown>>
  );
}

export async function updateTourismListing(payload: Record<string, unknown>) {
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/listings', {
        method: 'PATCH',
        body: { action: 'update', ...payload },
        timeoutMs: 55000
      }),
    () => sbUpdateTourismListing(payload) as Promise<Record<string, unknown>>
  );
}

export async function deleteTourismListing(params: {
  kind: AdminCreatableKind;
  idOrSlugOrTitle: string;
  locale?: TourismLocale;
  actor?: string;
}) {
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/listings', {
        method: 'DELETE',
        body: params
      }),
    () => sbDeleteTourismListing(params) as Promise<Record<string, unknown>>
  );
}

export async function searchTourismBookings(params: {
  locale?: TourismLocale;
  status?: string;
  paymentStatus?: string;
  query?: string;
}) {
  const qs = new URLSearchParams({ locale: params.locale || 'ar' });
  if (params.status) qs.set('status', params.status);
  if (params.paymentStatus) qs.set('paymentStatus', params.paymentStatus);
  if (params.query) qs.set('query', params.query);
  return withCloudFallback(
    () => tourismRequest<Record<string, unknown>>(`/bookings?${qs.toString()}`),
    () => sbSearchTourismBookings(params) as Promise<Record<string, unknown>>
  );
}

export async function mutateTourismBooking(payload: {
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
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/bookings', {
        method: 'POST',
        body: payload
      }),
    () => sbMutateTourismBooking(payload) as Promise<Record<string, unknown>>
  );
}

export async function searchTourismPartners(params: {
  locale?: TourismLocale;
  query?: string;
  activeOnly?: boolean;
}) {
  const qs = new URLSearchParams({ locale: params.locale || 'ar' });
  if (params.query) qs.set('query', params.query);
  if (params.activeOnly) qs.set('activeOnly', 'true');
  return withCloudFallback(
    () => tourismRequest<Record<string, unknown>>(`/partners?${qs.toString()}`),
    () => sbSearchTourismPartners(params) as Promise<Record<string, unknown>>
  );
}

export async function mutateTourismPartner(payload: {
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
  return withCloudFallback(
    () =>
      tourismRequest<Record<string, unknown>>('/partners', {
        method: payload.action === 'create' ? 'POST' : 'PATCH',
        body: payload
      }),
    () => sbMutateTourismPartner(payload) as Promise<Record<string, unknown>>
  );
}
