import 'server-only';
import type { AdminCreatableKind, ContentStatus, ServiceType, TourismLocale } from '@/types/shared';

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
    signal: AbortSignal.timeout(options.timeoutMs ?? 45000),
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
    const res = await tourismRequest<{ ok: boolean; snapshot?: TourismOperationalSnapshot }>(
      `/overview?locale=${encodeURIComponent(locale)}`,
      { timeoutMs: 12000 }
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
    return await tourismRequest<TourismHubOverviewResponse>(
      `/overview?locale=${encodeURIComponent(locale)}&includeHubOverview=true`,
      { timeoutMs: 15000 }
    );
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function fetchTourismReferenceData(locale: TourismLocale = 'ar') {
  return tourismRequest<Record<string, unknown>>(`/reference?locale=${encodeURIComponent(locale)}`);
}

export async function fetchTourismCatalogStats(locale: TourismLocale = 'ar') {
  return tourismRequest<Record<string, unknown>>(
    `/listings?stats=true&locale=${encodeURIComponent(locale)}`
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
  return tourismRequest<Record<string, unknown>>(`/listings?${qs.toString()}`);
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
  return tourismRequest<Record<string, unknown>>(`/listings?${qs.toString()}`);
}

export async function createTourismListing(payload: Record<string, unknown>) {
  return tourismRequest<Record<string, unknown>>('/listings', {
    method: 'POST',
    body: payload,
    timeoutMs: 55000
  });
}

export async function appendTourismListingPhotos(params: {
  kind: AdminCreatableKind;
  idOrSlug: string;
  imageUrls: string[];
  actor?: string;
}) {
  return tourismRequest<Record<string, unknown>>('/listings', {
    method: 'PATCH',
    body: { action: 'photos', ...params }
  });
}

export async function toggleTourismListingStatus(params: {
  kind: AdminCreatableKind;
  idOrSlug: string;
  status: ContentStatus;
  actor?: string;
}) {
  return tourismRequest<Record<string, unknown>>('/listings', {
    method: 'PATCH',
    body: { action: 'status', ...params }
  });
}

export async function updateTourismListing(payload: Record<string, unknown>) {
  return tourismRequest<Record<string, unknown>>('/listings', {
    method: 'PATCH',
    body: { action: 'update', ...payload },
    timeoutMs: 55000
  });
}

export async function deleteTourismListing(params: {
  kind: AdminCreatableKind;
  idOrSlugOrTitle: string;
  locale?: TourismLocale;
  actor?: string;
}) {
  return tourismRequest<Record<string, unknown>>('/listings', {
    method: 'DELETE',
    body: params
  });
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
  return tourismRequest<Record<string, unknown>>(`/bookings?${qs.toString()}`);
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
  return tourismRequest<Record<string, unknown>>('/bookings', {
    method: 'POST',
    body: payload
  });
}

export async function searchTourismPartners(params: {
  locale?: TourismLocale;
  query?: string;
  activeOnly?: boolean;
}) {
  const qs = new URLSearchParams({ locale: params.locale || 'ar' });
  if (params.query) qs.set('query', params.query);
  if (params.activeOnly) qs.set('activeOnly', 'true');
  return tourismRequest<Record<string, unknown>>(`/partners?${qs.toString()}`);
}

export async function mutateTourismPartner(payload: {
  action: 'toggle_active' | 'update';
  partnerIdOrName: string;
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
  return tourismRequest<Record<string, unknown>>('/partners', {
    method: 'PATCH',
    body: payload
  });
}
