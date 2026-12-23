import 'server-only';

export function getContidigitalConfig() {
  const siteUrl = (
    process.env.CONTIDIGITAL_SITE_URL ||
    process.env.NEXT_PUBLIC_CONTIDIGITAL_SITE_URL ||
    'https://www.contidigital.online'
  )
    .trim()
    .replace(/\/+$/, '');

  const baseUrl = (
    process.env.CONTIDIGITAL_API_BASE_URL || `${siteUrl}/api/external/agent/v1`
  )
    .trim()
    .replace(/\/+$/, '');

  const apiKey = (
    process.env.CONTIDIGITAL_AGENT_API_KEY ||
    process.env.AMINA_AGENT_API_KEY ||
    ''
  ).trim();

  return { siteUrl, baseUrl, apiKey };
}

export function isContidigitalConfigured(): boolean {
  const { apiKey } = getContidigitalConfig();
  return Boolean(apiKey);
}

async function contidigitalRequest<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: Record<string, unknown>;
    timeoutMs?: number;
  } = {}
): Promise<T & { ok?: boolean; error?: string; status?: number }> {
  const { baseUrl, apiKey } = getContidigitalConfig();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: 'CONTIDIGITAL_AGENT_API_KEY is missing in AMINA_AGENT_HUB environment.'
    } as T & { ok: false; error: string; status: number };
  }

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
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
          : `ContiDigital API HTTP ${res.status}`;
      return { ok: false, status: res.status, error: errMsg, ...payload } as T & {
        ok: false;
        error: string;
        status: number;
      };
    }

    return payload as T & { ok?: boolean };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : String(err)
    } as T & { ok: false; error: string; status: number };
  }
}

export interface ContidigitalOverview {
  ok: boolean;
  error?: string;
  siteName?: string;
  siteUrl?: string;
  exchangeRateDzdPerUsd?: number;
  today?: {
    date: string;
    ordersCount: number;
    revenueDzd: number;
    revenueUsd: number;
  };
  month?: {
    ordersCount: number;
    revenueDzd: number;
    revenueUsd: number;
  };
  operations?: {
    unreadChatsCount: number;
    pendingReceiptsCount: number;
    lowStockOffersCount: number;
    lowStockOffers: Array<{
      offerId: string;
      productName: string;
      offerName: string;
      stock: number;
      priceDzd: number;
    }>;
  };
  catalog?: {
    productsTotal: number;
    activeOffersTotal: number;
    customerProofsCount: number;
  };
  staff?: {
    employeesCount: number;
    employeesMonthOrders: number;
    employeesMonthAccountsSold: number;
    employeesMonthDzd: number;
  };
}

export async function fetchContidigitalOverview(): Promise<ContidigitalOverview> {
  return contidigitalRequest<ContidigitalOverview>('/overview', { timeoutMs: 8000 });
}

export async function listContidigitalChats(params: {
  unreadOnly?: boolean;
  includeUnpaid?: boolean;
  query?: string;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.unreadOnly) qs.set('unreadOnly', 'true');
  if (params.includeUnpaid) qs.set('includeUnpaid', 'true');
  if (params.query?.trim()) qs.set('query', params.query.trim());
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return contidigitalRequest(`/chats${suffix}`);
}

export async function readContidigitalChat(orderIdOrNumber: string) {
  return contidigitalRequest(`/chats/${encodeURIComponent(orderIdOrNumber.trim())}`);
}

export async function replyContidigitalChat(payload: {
  orderIdOrNumber: string;
  message: string;
  internalNote?: boolean;
  attachmentUrl?: string;
  approvePayment?: boolean;
  triggerAutoDeliver?: boolean;
  deliveredPayload?: string;
}) {
  return contidigitalRequest('/chats/reply', {
    method: 'POST',
    body: payload as Record<string, unknown>
  });
}

export async function listContidigitalOrders(params: {
  status?: string;
  paymentStatus?: string;
  query?: string;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.paymentStatus) qs.set('paymentStatus', params.paymentStatus);
  if (params.query?.trim()) qs.set('query', params.query.trim());
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return contidigitalRequest(`/orders${suffix}`);
}

export async function mutateContidigitalOrder(payload: {
  action: 'approve_payment' | 'reject_payment' | 'auto_deliver' | 'manual_deliver' | 'cancel';
  orderIdOrNumber: string;
  reason?: string;
  deliveredPayload?: string;
}) {
  return contidigitalRequest('/orders/action', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    timeoutMs: 25000
  });
}

export async function recordContidigitalOfflineSale(payload: {
  customerName: string;
  customerPhone?: string | null;
  productId?: string;
  offerId?: string;
  productQuery?: string;
  quantity?: number;
  priceDzd?: number | null;
  screenshotUrl?: string | null;
  caption?: string | null;
  addToProofs?: boolean;
  postToTelegramChannel?: boolean;
}) {
  return contidigitalRequest('/orders/offline', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    timeoutMs: 20000
  });
}

export async function listContidigitalProofs() {
  return contidigitalRequest('/proofs');
}

export async function saveContidigitalProofs(payload: {
  items: Array<{
    url: string;
    customerName?: string | null;
    productName?: string | null;
    priceDzd?: number | null;
    caption?: string | null;
    autoAnalyze?: boolean;
  }>;
  postToTelegramChannel?: boolean;
}) {
  return contidigitalRequest('/proofs', {
    method: 'POST',
    body: payload as Record<string, unknown>,
    timeoutMs: 30000
  });
}

export async function deleteContidigitalProof(id: string) {
  return contidigitalRequest(`/proofs?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: { id }
  });
}

export async function searchContidigitalSuppliers(query: string = '') {
  const qs = query.trim() ? `?query=${encodeURIComponent(query.trim())}` : '';
  return contidigitalRequest(`/suppliers/search${qs}`, { timeoutMs: 25000 });
}

export interface ZeroAiSupplierSearchResponse {
  ok: boolean;
  error?: string;
  mode?: 'panel' | 'results';
  text?: string;
  reply_markup?: {
    inline_keyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>>;
  };
}

export async function searchContidigitalZeroAi(payload: {
  query?: string;
  callbackData?: string;
  page?: number;
}): Promise<ZeroAiSupplierSearchResponse> {
  return contidigitalRequest<ZeroAiSupplierSearchResponse>('/suppliers/zero-ai-search', {
    method: 'POST',
    body: payload,
    timeoutMs: 32000
  });
}

export async function listContidigitalProducts(params: {
  query?: string;
  lowStockOnly?: boolean;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.query?.trim()) qs.set('query', params.query.trim());
  if (params.lowStockOnly) qs.set('lowStockOnly', 'true');
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return contidigitalRequest(`/products${suffix}`);
}

export async function mutateContidigitalProduct(payload: Record<string, unknown>) {
  return contidigitalRequest('/products/mutate', {
    method: 'POST',
    body: payload
  });
}

export async function fetchContidigitalAccounting(params: { since?: string; until?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.since) qs.set('since', params.since);
  if (params.until) qs.set('until', params.until);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return contidigitalRequest(`/accounting${suffix}`, { timeoutMs: 20000 });
}

export async function fetchContidigitalAds(params: { since?: string; until?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.since) qs.set('since', params.since);
  if (params.until) qs.set('until', params.until);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return contidigitalRequest(`/ads${suffix}`, { timeoutMs: 20000 });
}

export async function mutateContidigitalAds(payload: Record<string, unknown>) {
  return contidigitalRequest('/ads/mutate', {
    method: 'POST',
    body: payload
  });
}

export async function listContidigitalEmployees() {
  return contidigitalRequest('/employees');
}

export async function mutateContidigitalEmployee(payload: Record<string, unknown>) {
  return contidigitalRequest('/employees/mutate', {
    method: 'POST',
    body: payload
  });
}

export async function fetchContidigitalExchangeRate() {
  return contidigitalRequest('/exchange-rate');
}

export async function updateContidigitalExchangeRate(payload: {
  rate: number;
  recalculateOffersFromUsd?: boolean;
}) {
  return contidigitalRequest('/exchange-rate', {
    method: 'POST',
    body: payload
  });
}

export async function searchContidigitalCustomers(params: { query?: string; limit?: number } = {}) {
  const qs = new URLSearchParams();
  if (params.query?.trim()) qs.set('query', params.query.trim());
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return contidigitalRequest(`/customers${suffix}`);
}

export async function listContidigitalCoupons() {
  return contidigitalRequest('/coupons');
}

export async function mutateContidigitalCoupon(payload: Record<string, unknown>) {
  return contidigitalRequest('/coupons/mutate', {
    method: 'POST',
    body: payload
  });
}

export async function fetchContidigitalAiManager() {
  return contidigitalRequest('/ai-manager', { timeoutMs: 20000 });
}

export async function mutateContidigitalAiManager(payload: Record<string, unknown>) {
  const action = String(payload.action || 'run');
  const hasExplicitBatch = payload.batchOffset !== undefined || payload.batchLimit !== undefined;
  const hasFamily = typeof payload.family === 'string' && payload.family.trim().length > 0;

  if (action !== 'run' || hasFamily || hasExplicitBatch) {
    return contidigitalRequest('/ai-manager', {
      method: 'POST',
      body: payload,
      timeoutMs: 55000
    });
  }

  // Full catalog run: step through batched slices so CONTIDIGITAL serverless never exceeds 60s
  const t0 = Date.now();
  let offset = 0;
  let hasMore = true;
  let batches = 0;
  let mergedRun: Record<string, any> | null = null;

  while (hasMore && Date.now() - t0 < 95000 && batches < 20) {
    batches += 1;
    const res = (await contidigitalRequest('/ai-manager', {
      method: 'POST',
      body: { ...payload, batchOffset: offset, batchLimit: 25 },
      timeoutMs: 55000
    })) as { ok?: boolean; run?: Record<string, any>; error?: string };

    if (!res?.ok || !res.run) {
      if (mergedRun) break;
      return res;
    }

    const r = res.run;
    if (!mergedRun) {
      mergedRun = { ...r, items: Array.isArray(r.items) ? r.items.slice(0, 60) : [] };
    } else {
      mergedRun.finishedAt = r.finishedAt;
      mergedRun.durationMs = Number(mergedRun.durationMs || 0) + Number(r.durationMs || 0);
      mergedRun.familiesScanned = Number(mergedRun.familiesScanned || 0) + Number(r.familiesScanned || 0);
      mergedRun.offersUpdated = Number(mergedRun.offersUpdated || 0) + Number(r.offersUpdated || 0);
      mergedRun.offersCreated = Number(mergedRun.offersCreated || 0) + Number(r.offersCreated || 0);
      mergedRun.offersOutOfStock = Number(mergedRun.offersOutOfStock || 0) + Number(r.offersOutOfStock || 0);
      mergedRun.descriptionsUpdated = Number(mergedRun.descriptionsUpdated || 0) + Number(r.descriptionsUpdated || 0);
      mergedRun.imagesGenerated = Number(mergedRun.imagesGenerated || 0) + Number(r.imagesGenerated || 0);
      mergedRun.productsCreated = Number(mergedRun.productsCreated || 0) + Number(r.productsCreated || 0);
      mergedRun.errorsCount = Number(mergedRun.errorsCount || 0) + Number(r.errorsCount || 0);
      if (r.organizeSummary) mergedRun.organizeSummary = r.organizeSummary;
      if (Array.isArray(r.items)) {
        mergedRun.items = [...(mergedRun.items || []), ...r.items].slice(0, 80);
      }
    }

    hasMore = Boolean(r.hasMore && r.nextOffset !== null && r.nextOffset !== undefined);
    if (hasMore) {
      offset = Number(r.nextOffset);
    }
  }

  return {
    ok: true,
    batches,
    partial: hasMore,
    nextOffset: hasMore ? offset : null,
    run: mergedRun
  };
}
