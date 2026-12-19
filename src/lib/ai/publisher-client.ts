import 'server-only';
import { recordAiUsage } from '@/lib/ai/usage-tracker';
import { uploadBufferToCloudinary } from '@/lib/cloudinary/server';
import { safeErrorMessage } from '@/lib/security/redact';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/shared';

const PUBLISHER_SETTINGS_KEY = 'agent_hub_publisher_config';

export interface StoredPublisherOverride {
  baseUrl?: string;
  workspaceId?: string;
  updatedAt?: string;
}

let cachedOverride: { value: StoredPublisherOverride; fetchedAt: number } | null = null;

export async function getStoredPublisherOverride(): Promise<StoredPublisherOverride> {
  if (cachedOverride && Date.now() - cachedOverride.fetchedAt < 15000) {
    return cachedOverride.value;
  }
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', PUBLISHER_SETTINGS_KEY)
      .maybeSingle();
    const val = (data?.value as StoredPublisherOverride | undefined) || {};
    cachedOverride = { value: val, fetchedAt: Date.now() };
    return val;
  } catch {
    return {};
  }
}

export async function saveStoredPublisherOverride(input: {
  baseUrl?: string;
  workspaceId?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const admin = createAdminClient();
    const cleanUrl = (input.baseUrl || '').trim().replace(/\/+$/, '');
    const normalizedUrl =
      cleanUrl && !cleanUrl.endsWith('/api/external/v1')
        ? `${cleanUrl}/api/external/v1`
        : cleanUrl;
    const payload: StoredPublisherOverride = {
      ...(normalizedUrl ? { baseUrl: normalizedUrl } : {}),
      ...(input.workspaceId?.trim() ? { workspaceId: input.workspaceId.trim() } : {}),
      updatedAt: new Date().toISOString()
    };
    const { error } = await admin.from('site_settings').upsert({
      key: PUBLISHER_SETTINGS_KEY,
      value: payload as unknown as Json,
      is_public: false,
      updated_at: new Date().toISOString()
    });
    if (error) return { ok: false, error: error.message };
    cachedOverride = { value: payload, fetchedAt: Date.now() };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export type PublisherSocialPlatform =
  | 'tiktok'
  | 'instagram'
  | 'facebook'
  | 'both'
  | 'omni'
  | 'insta_fb'
  | 'linkedin';

export type PublisherSocialDestination =
  | 'tiktok'
  | 'instagram'
  | 'facebook'
  | 'insta_fb'
  | 'linkedin';

export interface PublisherWorkspaceInfo {
  id: string;
  name: string;
  color?: string;
  description?: string;
}

export interface PublisherWorkspacesResponse {
  ok: boolean;
  activeWorkspaceId: string;
  workspaces: PublisherWorkspaceInfo[];
}

export interface PublisherStatusResponse {
  ok: boolean;
  workspaceId: string;
  runtime: {
    status?: string;
    campaignStatus?: string;
    commentsStatus?: string;
    friendsStatus?: string;
    marketplaceStatus?: string;
    phase?: string;
    browserOpen?: boolean;
    currentTargetLabel?: string;
    socialAuth?: {
      tiktokLoggedIn?: boolean;
      instagramLoggedIn?: boolean;
    };
    summary?: {
      posted?: number;
      pendingApproval?: number;
      skipped?: number;
      remaining?: number;
    };
    socialRun?: {
      activePlatform?: string;
      step?: string;
      dryRun?: boolean;
    };
    logs?: Array<{
      timestamp?: string;
      level?: string;
      message?: string;
    }>;
  };
  counts: {
    groups: number;
    selectedGroups: number;
    socialMedia: number;
    commentTemplates: number;
  };
  isBusy?: boolean;
  groupCategories?: Record<string, number>;
  queuedSocialMedia?: string[];
  recentSocialHistory?: Array<{
    id?: string | null;
    platform?: string;
    status?: string;
    postUrl?: string | null;
    captionSnippet?: string;
    note?: string;
    timestamp?: string | null;
  }>;
  recentGroupPosts?: Array<{
    targetId?: string | null;
    groupName?: string;
    groupUrl?: string;
    postUrl?: string;
    status?: string;
    message?: string;
    publishedAt?: string | null;
  }>;
  recentLogs?: Array<{
    timestamp?: string | null;
    level?: string;
    message?: string;
  }>;
}

export interface PublisherGroupItem {
  id: string;
  name: string;
  url: string;
  category: string;
  selected: boolean;
  memberCount?: number | null;
  memberCountText?: string | null;
  lastStatus?: string | null;
  lastMessage?: string | null;
  lastPostUrl?: string | null;
  lastRunAt?: string | null;
}

export interface PublisherGroupsListResponse {
  ok: boolean;
  workspaceId: string;
  total: number;
  selectedCount: number;
  matchedCount: number;
  returned: number;
  offset: number;
  categoriesSummary: Record<string, { total: number; selected: number }>;
  groups: PublisherGroupItem[];
}

export interface PublisherJobVerification {
  ok: boolean;
  workspaceId: string;
  jobType: 'groups' | 'social' | 'comments' | 'import' | 'any';
  completed: boolean;
  stillRunning: boolean;
  verifiedSuccess: boolean;
  runtimeStatus: string;
  runtimePhase: string;
  summary: {
    posted?: number;
    pendingApproval?: number;
    skipped?: number;
    remaining?: number;
  };
  newSocialResults: Array<{
    platform?: string;
    status?: string;
    postUrl?: string | null;
    note?: string;
    timestamp?: string | null;
  }>;
  newGroupResults: Array<{
    targetId?: string | null;
    groupName?: string;
    groupUrl?: string;
    postUrl?: string;
    status?: string;
    message?: string;
    publishedAt?: string | null;
  }>;
  proofUrls: string[];
  proofScreenshotUrl?: string;
  failureReasons: string[];
  recentLogs: Array<{ timestamp?: string | null; level?: string; message?: string }>;
}

export interface PublisherConnectionOverride {
  baseUrl?: string;
  apiKey?: string;
  lockedWorkspaceId?: string;
}

export interface PublisherCompletionContext {
  chatId?: number;
  botKey?: string;
  locale?: 'ar' | 'fr' | 'en';
}

export interface PublisherGroupsPostInput {
  workspaceId?: string;
  text: string;
  category?: string;
  targetIds?: string[];
  mediaUrls?: string[];
  dryRun?: boolean;
  waitForProof?: boolean;
  waitTimeoutMs?: number;
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}

export interface PublisherSocialPublishInput {
  workspaceId?: string;
  platform?: PublisherSocialPlatform;
  destinations?: PublisherSocialDestination[];
  instagramPostType?: 'reel' | 'post' | 'story';
  instagramShareToFacebook?: boolean;
  caption?: string;
  title?: string;
  hashtags?: string;
  mediaUrls?: string[];
  dryRun?: boolean;
  waitForProof?: boolean;
  waitTimeoutMs?: number;
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}

export interface PublisherCommentsStartInput {
  workspaceId?: string;
  templates?: string[];
  targetUrls?: string[];
  targetMode?: string;
  postLimit?: number;
  scheduleMode?: 'once' | 'daily' | 'interval';
  scheduleTime?: string;
  scheduleIntervalHours?: number;
  scheduleDurationDays?: number;
  n8nEnabled?: boolean;
  n8nNodes?: unknown[];
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}

const ACKED_JOBS_SETTINGS_KEY = 'agent_hub_acked_publisher_jobs';
const localAckedJobs = new Set<string>();

function buildCompletionWebhook(ctx?: PublisherCompletionContext) {
  if (!ctx?.chatId) return undefined;
  const publicBase = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '')
  )
    .trim()
    .replace(/\/+$/, '') || 'https://amina-agents.vercel.app';
  const secret =
    process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ||
    process.env.PUBLISHER_API_KEY?.trim() ||
    '';
  return {
    url: `${publicBase}/api/telegram/publisher-callback`,
    ...(secret ? { secret } : {}),
    chatId: ctx.chatId,
    botKey: ctx.botKey || 'default',
    locale: ctx.locale || 'ar'
  };
}

export async function isPublisherJobAcked(jobId: string): Promise<boolean> {
  const clean = jobId.trim();
  if (!clean) return false;
  if (localAckedJobs.has(clean)) return true;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', ACKED_JOBS_SETTINGS_KEY)
      .maybeSingle();
    const list = Array.isArray((data?.value as { ids?: unknown[] } | undefined)?.ids)
      ? ((data?.value as { ids: unknown[] }).ids || []).map(String)
      : [];
    if (list.includes(clean)) {
      localAckedJobs.add(clean);
      return true;
    }
  } catch {
    // Ignore DB lookup errors cleanly
  }
  return false;
}

export async function markPublisherJobAcked(
  jobId: string,
  connection?: PublisherConnectionOverride
): Promise<void> {
  const clean = jobId.trim();
  if (!clean) return;
  localAckedJobs.add(clean);
  if (localAckedJobs.size > 200) {
    const oldest = localAckedJobs.values().next().value;
    if (oldest) localAckedJobs.delete(oldest);
  }
  await Promise.allSettled([
    publisherRequest(`/jobs/${encodeURIComponent(clean)}/ack`, {
      method: 'POST',
      connection,
      body: {},
      timeoutMs: 6000
    }),
    (async () => {
      const admin = createAdminClient();
      const { data } = await admin
        .from('site_settings')
        .select('value')
        .eq('key', ACKED_JOBS_SETTINGS_KEY)
        .maybeSingle();
      const existing = Array.isArray((data?.value as { ids?: unknown[] } | undefined)?.ids)
        ? ((data?.value as { ids: unknown[] }).ids || []).map(String)
        : [];
      const merged = [clean, ...existing.filter((x) => x !== clean)].slice(0, 80);
      await admin.from('site_settings').upsert({
        key: ACKED_JOBS_SETTINGS_KEY,
        value: { ids: merged } as unknown as Json,
        is_public: false,
        updated_at: new Date().toISOString()
      });
    })()
  ]);
}

function getPublisherConfig() {
  const baseUrl = (process.env.PUBLISHER_BASE_URL || 'http://localhost:3737/api/external/v1')
    .trim()
    .replace(/\/+$/, '');
  const apiKey = (process.env.PUBLISHER_API_KEY || '').trim();
  const defaultWorkspaceId = (
    process.env.PUBLISHER_WORKSPACE_ID || 'ws_1795215650945_4666a1'
  ).trim();
  return { baseUrl, apiKey, defaultWorkspaceId };
}

export function isPublisherConfigured(): boolean {
  return Boolean(getPublisherConfig().apiKey);
}

export function getPublisherDefaultWorkspaceId(): string {
  return getPublisherConfig().defaultWorkspaceId;
}

export async function getResolvedPublisherDefaultWorkspaceId(
  connection?: PublisherConnectionOverride
): Promise<string> {
  const cfg = await getEffectivePublisherConfig(connection);
  return cfg.defaultWorkspaceId;
}

async function getEffectivePublisherConfig(connection?: PublisherConnectionOverride) {
  const envCfg = getPublisherConfig();
  const stored = await getStoredPublisherOverride();
  const isVercelCloud = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  const envPointsLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(envCfg.baseUrl);
  let baseUrl =
    !isVercelCloud && envPointsLocal
      ? envCfg.baseUrl
      : stored.baseUrl?.trim()
        ? stored.baseUrl.trim().replace(/\/+$/, '')
        : envCfg.baseUrl;
  if (connection?.baseUrl?.trim()) {
    const clean = connection.baseUrl.trim().replace(/\/+$/, '');
    baseUrl = clean.endsWith('/api/external/v1') ? clean : `${clean}/api/external/v1`;
  }
  const apiKey = connection?.apiKey?.trim() || envCfg.apiKey;
  return {
    baseUrl,
    apiKey,
    defaultWorkspaceId: stored.workspaceId?.trim() || envCfg.defaultWorkspaceId
  };
}

async function publisherRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    timeoutMs?: number;
    connection?: PublisherConnectionOverride;
  } = {}
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const { baseUrl, apiKey } = await getEffectivePublisherConfig(options.connection);
  if (!apiKey) {
    return {
      ok: false,
      status: 0,
      error: 'PUBLISHER_API_KEY is missing in environment configuration.'
    };
  }

  const isVercelCloud = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  const pointsToLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(baseUrl);
  if (isVercelCloud && pointsToLocalhost) {
    return {
      ok: false,
      status: 0,
      error:
        'External Publisher app points to localhost:3737. Set a public tunnel URL in the Connected Sites tab (e.g. Cloudflare Tunnel / ngrok).'
    };
  }

  const t0 = Date.now();
  const opName = path.split('?')[0].replace(/^\//, '') || 'status';
  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      signal: AbortSignal.timeout(options.timeoutMs ?? 25000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'ngrok-skip-browser-warning': 'true',
        ...(options.connection?.lockedWorkspaceId
          ? { 'x-locked-workspace': options.connection.lockedWorkspaceId }
          : {}),
        ...(options.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined
    });

    const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        typeof payload.error === 'string' && payload.error.trim()
          ? payload.error.trim()
          : res.status === 404 || res.status === 502 || res.status === 503
            ? `Could not reach the publisher server at ${baseUrl} (HTTP ${res.status} — local PC or FBLIVE tunnel is offline). Only publishing and PC browser tasks require your computer to be turned on; GHAEXPLORE cloud tools remain 100% active.`
            : `Publisher HTTP ${res.status}`;
      recordAiUsage({
        service: 'publisher',
        provider: 'publisher',
        model: opName,
        status: res.status === 429 || res.status === 409 ? 'rate_limited' : 'error',
        latencyMs: Date.now() - t0
      });
      return { ok: false, status: res.status, error: msg };
    }

    recordAiUsage({
      service: 'publisher',
      provider: 'publisher',
      model: opName,
      status: 'ok',
      latencyMs: Date.now() - t0
    });
    return { ok: true, data: payload as T };
  } catch (err) {
    recordAiUsage({
      service: 'publisher',
      provider: 'publisher',
      model: opName,
      status: 'error',
      latencyMs: Date.now() - t0
    });
    const raw = safeErrorMessage(err);
    const offline = /ECONNREFUSED|fetch failed|TimeoutError|abort/i.test(raw);
    return {
      ok: false,
      status: 0,
      error: offline
        ? `Could not reach the publisher server at ${baseUrl}. Make sure the publisher app on port 3737 is running (only publishing & PC browser tasks require your computer on; cloud GHAEXPLORE tools work without the PC).`
        : raw
    };
  }
}

export async function getPublisherWorkspaces(connection?: PublisherConnectionOverride) {
  return publisherRequest<PublisherWorkspacesResponse>('/workspaces', {
    connection,
    timeoutMs: 5500
  });
}

export async function getPublisherStatus(
  workspaceId?: string,
  connection?: PublisherConnectionOverride
) {
  const cfg = await getEffectivePublisherConfig(connection);
  const ws = (workspaceId || cfg.defaultWorkspaceId).trim();
  const qs = ws ? `?workspaceId=${encodeURIComponent(ws)}` : '';
  return publisherRequest<PublisherStatusResponse>(`/status${qs}`, {
    connection,
    timeoutMs: 5500
  });
}

export async function getPublisherDisplayConfig() {
  const cfg = await getEffectivePublisherConfig();
  const stored = await getStoredPublisherOverride();
  return {
    configured: Boolean(cfg.apiKey),
    baseUrl: cfg.baseUrl,
    workspaceId: cfg.defaultWorkspaceId,
    isLocalhost: /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cfg.baseUrl),
    updatedAt: stored.updatedAt || null
  };
}

export async function listPublisherGroups(input: {
  workspaceId?: string;
  search?: string;
  category?: string;
  selected?: boolean;
  status?: string;
  limit?: number;
  offset?: number;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const ws = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const params = new URLSearchParams();
  if (ws) params.set('workspaceId', ws);
  if (input.search?.trim()) params.set('search', input.search.trim());
  if (input.category?.trim()) params.set('category', input.category.trim());
  if (typeof input.selected === 'boolean') params.set('selected', String(input.selected));
  if (input.status?.trim()) params.set('status', input.status.trim());
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  if (input.offset !== undefined) params.set('offset', String(input.offset));
  return publisherRequest<PublisherGroupsListResponse>(`/groups?${params.toString()}`, {
    connection: input.connection,
    timeoutMs: 20000
  });
}

export async function selectPublisherGroups(input: {
  workspaceId?: string;
  mode?: 'replace' | 'add' | 'remove' | 'all' | 'none';
  targetIds?: string[];
  category?: string;
  search?: string;
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    total: number;
    selectedCount: number;
    selectedSample: Array<{ id: string; name: string; url: string; category: string }>;
  }>('/groups/select', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      mode: input.mode || 'replace',
      ...(input.targetIds?.length ? { targetIds: input.targetIds } : {}),
      ...(input.category ? { category: input.category } : {}),
      ...(input.search ? { search: input.search } : {})
    },
    timeoutMs: 20000
  });
}

export async function addPublisherGroup(input: {
  workspaceId?: string;
  url: string;
  name?: string;
  category?: string;
  selected?: boolean;
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    created: boolean;
    group: PublisherGroupItem;
  }>('/groups/add', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      url: input.url,
      ...(input.name ? { name: input.name } : {}),
      ...(input.category ? { category: input.category } : {}),
      selected: input.selected !== false
    },
    timeoutMs: 20000
  });
}

export async function importPublisherGroups(
  workspaceId?: string,
  connection?: PublisherConnectionOverride,
  completionContext?: PublisherCompletionContext
) {
  const cfg = await getEffectivePublisherConfig(connection);
  const ws = (workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(completionContext);
  return publisherRequest<{ ok: boolean; jobId?: string; workspaceId: string; importing: boolean }>(
    '/groups/import',
    {
      method: 'POST',
      connection,
      body: {
        workspaceId: ws,
        jobId,
        ...(completionWebhook ? { completionWebhook } : {})
      },
      timeoutMs: 25000
    }
  );
}

export async function checkPublisherBrowser(input: {
  workspaceId?: string;
  checkSocial?: boolean;
  socialTarget?: 'tiktok' | 'instagram' | 'both';
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    browserOpen: boolean;
    loggedIn: boolean;
    socialAuth: { tiktokLoggedIn?: boolean | null; instagramLoggedIn?: boolean | null } | null;
    url: string;
  }>('/browser/check', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      checkSocial: Boolean(input.checkSocial),
      ...(input.socialTarget ? { socialTarget: input.socialTarget } : {})
    },
    timeoutMs: 55000
  });
}

export async function closePublisherBrowser(
  workspaceId?: string,
  connection?: PublisherConnectionOverride
) {
  const cfg = await getEffectivePublisherConfig(connection);
  const ws = (workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{ ok: boolean; workspaceId: string; browserOpen: boolean }>('/browser/close', {
    method: 'POST',
    connection,
    body: { workspaceId: ws },
    timeoutMs: 15000
  });
}

export async function getPublisherBrowserTabs(input: {
  workspaceId?: string;
  openIfClosed?: boolean;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const ws = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const params = new URLSearchParams();
  if (ws) params.set('workspaceId', ws);
  if (input.openIfClosed) params.set('open', 'true');
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    browserOpen: boolean;
    tabs: Array<{ index: number; url: string; title: string; isActive: boolean }>;
  }>(`/browser/tabs?${params.toString()}`, {
    connection: input.connection,
    timeoutMs: 25000
  });
}

export async function managePublisherBrowserTab(input: {
  workspaceId?: string;
  action: 'new' | 'select' | 'close' | 'reload' | 'back' | 'forward' | 'duplicate' | 'close_others';
  tabIndex?: number;
  url?: string;
  matchUrl?: string;
  matchTitle?: string;
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    workspaceId?: string;
    action: string;
    tabIndex?: number;
    url?: string;
    title?: string;
    remainingTabs?: number;
  }>('/browser/tab', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      action: input.action,
      ...(input.tabIndex !== undefined ? { tabIndex: input.tabIndex } : {}),
      ...(input.url ? { url: input.url } : {}),
      ...(input.matchUrl ? { matchUrl: input.matchUrl } : {}),
      ...(input.matchTitle ? { matchTitle: input.matchTitle } : {})
    },
    timeoutMs: 30000
  });
}

export async function unlockPublisherBrowser(input: {
  workspaceId?: string;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    browserOpen: boolean;
    unlocked: boolean;
    unlock?: { ok?: boolean; message?: string };
  }>('/browser/unlock', {
    method: 'POST',
    connection: input.connection,
    body: { workspaceId },
    timeoutMs: 30000
  });
}

export async function getPublisherBrowserDiagnostics(input: {
  workspaceId?: string;
  tabIndex?: number;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const params = new URLSearchParams();
  if (workspaceId) params.set('workspaceId', workspaceId);
  if (input.tabIndex !== undefined) params.set('tabIndex', String(input.tabIndex));
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    tabIndex: number;
    totalTabs: number;
    url: string;
    title: string;
    frames?: Array<{ name?: string; url: string }>;
    diagnostics?: {
      consoleErrors?: Array<{ type: string; text: string; timestamp: string }>;
      pageErrors?: Array<{ message: string; timestamp: string }>;
      failedRequests?: Array<{ url: string; method: string; reason: string; timestamp: string }>;
      dialogs?: Array<{ type: string; message: string; timestamp: string }>;
    };
  }>(`/browser/diagnostics?${params.toString()}`, {
    connection: input.connection,
    timeoutMs: 20000
  });
}

export async function navigatePublisherBrowser(input: {
  workspaceId?: string;
  url: string;
  newTab?: boolean;
  tabIndex?: number;
  waitUntil?: 'load' | 'domcontentloaded' | 'networkidle';
  timeout?: number;
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    tabIndex: number;
    url: string;
    title: string;
  }>('/browser/navigate', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      url: input.url,
      newTab: Boolean(input.newTab),
      ...(input.tabIndex !== undefined ? { tabIndex: input.tabIndex } : {}),
      ...(input.waitUntil ? { waitUntil: input.waitUntil } : {}),
      ...(input.timeout ? { timeout: input.timeout } : {})
    },
    timeoutMs: 40000
  });
}

async function uploadBase64ScreenshotSafe(
  base64: string | undefined,
  folder: string
): Promise<string | undefined> {
  if (!base64) return undefined;
  try {
    const clean = base64.replace(/^data:[^;]+;base64,/, '');
    if (!clean) return undefined;
    const uploaded = await uploadBufferToCloudinary(Buffer.from(clean, 'base64'), folder);
    return uploaded.url;
  } catch (err) {
    console.warn('[publisher-client] screenshot Cloudinary upload skipped:', safeErrorMessage(err));
    return undefined;
  }
}

export async function inspectPublisherBrowser(input: {
  workspaceId?: string;
  tabIndex?: number;
  includeScreenshot?: boolean;
  fullPage?: boolean;
  scanFullPage?: boolean;
  query?: string;
  maxElements?: number;
  maxTextLength?: number;
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const res = await publisherRequest<Record<string, unknown>>('/browser/inspect', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      ...(input.tabIndex !== undefined ? { tabIndex: input.tabIndex } : {}),
      includeScreenshot: Boolean(input.includeScreenshot),
      fullPage: Boolean(input.fullPage),
      scanFullPage: Boolean(input.scanFullPage),
      ...(input.query ? { query: input.query } : {}),
      maxElements: input.maxElements ?? 180,
      maxTextLength: input.maxTextLength ?? 7000
    },
    timeoutMs: 35000
  });
  if (!res.ok) return res;
  const rawShot = res.data.screenshot as { base64?: string; mimeType?: string } | undefined;
  const cleanVisionBase64 = rawShot?.base64?.replace(/^data:[^;]+;base64,/, '');
  const screenshotUrl = await uploadBase64ScreenshotSafe(
    rawShot?.base64,
    input.cloudinaryFolder || 'ghaexplore/publisher-proofs'
  );
  const { screenshot: _dropped, ...cleanData } = res.data;
  void _dropped;
  return {
    ok: true as const,
    data: {
      ...cleanData,
      ...(screenshotUrl ? { screenshotUrl } : {}),
      ...(cleanVisionBase64
        ? {
            visionBase64: cleanVisionBase64,
            visionMimeType: rawShot?.mimeType || 'image/jpeg'
          }
        : {})
    }
  };
}

export async function capturePublisherScreenshot(input: {
  workspaceId?: string;
  tabIndex?: number;
  fullPage?: boolean;
  type?: 'jpeg' | 'png';
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const res = await publisherRequest<{
    ok: boolean;
    tabIndex: number;
    url: string;
    title: string;
    mimeType: string;
    size: number;
    base64?: string;
  }>('/browser/screenshot', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      ...(input.tabIndex !== undefined ? { tabIndex: input.tabIndex } : {}),
      fullPage: Boolean(input.fullPage),
      type: input.type || 'jpeg',
      quality: 80
    },
    timeoutMs: 30000
  });
  if (!res.ok) return res;
  const cleanVisionBase64 = res.data.base64?.replace(/^data:[^;]+;base64,/, '');
  const screenshotUrl = await uploadBase64ScreenshotSafe(
    res.data.base64,
    input.cloudinaryFolder || 'ghaexplore/publisher-proofs'
  );
  return {
    ok: true as const,
    data: {
      ok: true,
      workspaceId,
      tabIndex: res.data.tabIndex,
      url: res.data.url,
      title: res.data.title,
      mimeType: res.data.mimeType,
      size: res.data.size,
      screenshotUrl,
      ...(cleanVisionBase64
        ? {
            visionBase64: cleanVisionBase64,
            visionMimeType: res.data.mimeType || 'image/jpeg'
          }
        : {})
    }
  };
}

export async function actPublisherBrowser(input: {
  workspaceId?: string;
  tabIndex?: number;
  actions: Array<Record<string, unknown>>;
  returnInspect?: boolean;
  returnScreenshot?: boolean;
  query?: string;
  scanFullPage?: boolean;
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const res = await publisherRequest<Record<string, unknown>>('/browser/act', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      ...(input.tabIndex !== undefined ? { tabIndex: input.tabIndex } : {}),
      actions: input.actions,
      returnInspect: Boolean(input.returnInspect),
      returnScreenshot: input.returnScreenshot !== false,
      ...(input.query ? { query: input.query } : {}),
      ...(input.scanFullPage ? { scanFullPage: true } : {})
    },
    timeoutMs: 45000
  });
  if (!res.ok) return res;
  const rawShot =
    (res.data.screenshot as { base64?: string; mimeType?: string } | undefined) ||
    ((res.data.inspect as { screenshot?: { base64?: string; mimeType?: string } } | undefined)?.screenshot);
  const cleanVisionBase64 = rawShot?.base64?.replace(/^data:[^;]+;base64,/, '');
  const screenshotUrl = await uploadBase64ScreenshotSafe(
    rawShot?.base64,
    input.cloudinaryFolder || 'ghaexplore/publisher-proofs'
  );
  const inspectObj = res.data.inspect as Record<string, unknown> | undefined;
  const cleanInspect = inspectObj
    ? (() => {
        const { screenshot: _s, ...rest } = inspectObj;
        void _s;
        return rest;
      })()
    : undefined;
  const { screenshot: _topShot, inspect: _origInspect, ...restData } = res.data;
  void _topShot;
  void _origInspect;
  return {
    ok: true as const,
    data: {
      ...restData,
      ...(cleanInspect ? { inspect: cleanInspect } : {}),
      ...(screenshotUrl ? { screenshotUrl } : {}),
      ...(cleanVisionBase64
        ? {
            visionBase64: cleanVisionBase64,
            visionMimeType: rawShot?.mimeType || 'image/jpeg'
          }
        : {})
    }
  };
}

const ACTIVE_RUNTIME_STATES = new Set([
  'running',
  'social_publishing',
  'commenting',
  'importing',
  'paused',
  'waiting_confirmation',
  'social_checking'
]);

export async function waitForPublisherJobWithProof(input: {
  workspaceId?: string;
  jobType?: 'groups' | 'social' | 'comments' | 'import' | 'any';
  startedAfterIso?: string;
  maxWaitMs?: number;
  pollIntervalMs?: number;
  captureScreenshot?: boolean;
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
}): Promise<PublisherJobVerification> {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobType = input.jobType || 'any';
  const maxWaitMs = Math.min(70000, Math.max(3000, input.maxWaitMs ?? 45000));
  const pollIntervalMs = Math.max(1500, input.pollIntervalMs ?? 3000);
  const cutoffMs = input.startedAfterIso ? Date.parse(input.startedAfterIso) : Date.now() - 120000;
  const deadline = Date.now() + maxWaitMs;

  // Give the background Playwright worker an initial beat to spin up and record state
  await new Promise((r) => setTimeout(r, 2200));

  let lastStatus: PublisherStatusResponse | null = null;
  let completed = false;

  while (Date.now() <= deadline) {
    const res = await getPublisherStatus(workspaceId, input.connection);
    if (res.ok) {
      lastStatus = res.data;
      const rtStatus = String(res.data.runtime?.status || 'idle').toLowerCase();
      const busy = Boolean(res.data.isBusy) || ACTIVE_RUNTIME_STATES.has(rtStatus);
      if (!busy) {
        completed = true;
        break;
      }
    }
    if (Date.now() + pollIntervalMs > deadline) break;
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  if (!lastStatus) {
    const finalRes = await getPublisherStatus(workspaceId, input.connection);
    if (finalRes.ok) {
      lastStatus = finalRes.data;
      const rtStatus = String(finalRes.data.runtime?.status || 'idle').toLowerCase();
      completed = !finalRes.data.isBusy && !ACTIVE_RUNTIME_STATES.has(rtStatus);
    }
  }

  const runtimeStatus = String(lastStatus?.runtime?.status || 'unknown');
  const runtimePhase = String(lastStatus?.runtime?.phase || 'idle');
  const summary = (lastStatus?.runtime?.summary || {}) as PublisherJobVerification['summary'];

  const isRecentIso = (iso?: string | null) => {
    if (!iso) return false;
    const t = Date.parse(iso);
    return Number.isFinite(t) && t >= cutoffMs;
  };

  const newSocialResults = (lastStatus?.recentSocialHistory || []).filter((h) => isRecentIso(h.timestamp));
  const newGroupResults = (lastStatus?.recentGroupPosts || []).filter((g) => isRecentIso(g.publishedAt));

  const proofUrlsSet = new Set<string>();
  for (const s of newSocialResults) {
    if (s.postUrl && /^https?:\/\//i.test(s.postUrl)) proofUrlsSet.add(s.postUrl);
  }
  for (const g of newGroupResults) {
    const candidate = g.postUrl || g.groupUrl;
    if (candidate && /^https?:\/\//i.test(candidate)) proofUrlsSet.add(candidate);
  }

  let proofScreenshotUrl: string | undefined;
  if (input.captureScreenshot !== false) {
    const tabsRes = await getPublisherBrowserTabs({
      workspaceId,
      openIfClosed: false,
      connection: input.connection
    }).catch(() => null);
    if (tabsRes?.ok && tabsRes.data.browserOpen && tabsRes.data.tabs.length > 0) {
      const shotRes = await capturePublisherScreenshot({
        workspaceId,
        cloudinaryFolder: input.cloudinaryFolder,
        connection: input.connection
      }).catch(() => null);
      if (shotRes?.ok && shotRes.data.screenshotUrl) {
        proofScreenshotUrl = shotRes.data.screenshotUrl;
      }
      if (shotRes?.ok && shotRes.data.url && /^https?:\/\//i.test(shotRes.data.url) && proofUrlsSet.size === 0) {
        proofUrlsSet.add(shotRes.data.url);
      }
    }
  }

  const failureReasons: string[] = [];
  for (const s of newSocialResults) {
    if (s.status === 'failed' || s.status === 'error') {
      failureReasons.push(`${s.platform || 'social'}: ${s.note || 'failed'}`);
    }
  }
  for (const g of newGroupResults) {
    if (g.status === 'failed' || g.status === 'error' || g.status === 'skipped') {
      failureReasons.push(`${g.groupName || 'group'}: ${g.message || g.status}`);
    }
  }
  if (runtimeStatus === 'error') {
    failureReasons.push(`runtime status: error (${runtimePhase})`);
  }

  const socialSuccessCount = newSocialResults.filter(
    (s) => s.status === 'published' || s.status === 'dry_run'
  ).length;
  const groupSuccessCount =
    newGroupResults.filter((g) => g.status === 'posted' || g.status === 'pending_approval').length +
    Number(summary.posted || 0) +
    Number(summary.pendingApproval || 0);

  let verifiedSuccess = false;
  if (jobType === 'social') {
    verifiedSuccess = completed && failureReasons.length === 0 && socialSuccessCount > 0;
  } else if (jobType === 'groups') {
    verifiedSuccess = completed && failureReasons.length === 0 && groupSuccessCount > 0;
  } else if (jobType === 'comments' || jobType === 'import') {
    verifiedSuccess = completed && failureReasons.length === 0 && runtimeStatus !== 'error';
  } else {
    verifiedSuccess =
      completed &&
      failureReasons.length === 0 &&
      (socialSuccessCount > 0 || groupSuccessCount > 0 || runtimeStatus === 'completed');
  }

  return {
    ok: Boolean(lastStatus),
    workspaceId,
    jobType,
    completed,
    stillRunning: !completed,
    verifiedSuccess,
    runtimeStatus,
    runtimePhase,
    summary,
    newSocialResults,
    newGroupResults,
    proofUrls: Array.from(proofUrlsSet),
    ...(proofScreenshotUrl ? { proofScreenshotUrl } : {}),
    failureReasons,
    recentLogs: (lastStatus?.recentLogs || []).slice(0, 8)
  };
}

export async function postToPublisherGroups(input: PublisherGroupsPostInput) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const startedAfterIso = new Date(Date.now() - 2000).toISOString();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  const res = await publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    selectedGroups: number;
    attachedMedia: number;
    dryRun: boolean;
  }>('/groups/post', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      text: input.text,
      ...(input.category ? { category: input.category } : {}),
      ...(input.targetIds?.length ? { targetIds: input.targetIds } : {}),
      ...(input.mediaUrls?.length ? { mediaUrls: input.mediaUrls } : {}),
      dryRun: Boolean(input.dryRun)
    },
    timeoutMs: 30000
  });
  if (!res.ok) return res;
  const effectiveJobId = res.data.jobId || jobId;
  if (input.waitForProof === false) {
    return {
      ok: true as const,
      data: {
        ...res.data,
        jobId: effectiveJobId,
        completed: false,
        stillRunning: true,
        verifiedSuccess: false,
        autoNotifyArmed: Boolean(completionWebhook),
        proofUrls: [] as string[],
        verification: null as PublisherJobVerification | null
      }
    };
  }
  const verification = await waitForPublisherJobWithProof({
    workspaceId: res.data.workspaceId,
    jobType: 'groups',
    startedAfterIso,
    maxWaitMs: input.waitTimeoutMs ?? 38000,
    cloudinaryFolder: input.cloudinaryFolder,
    connection: input.connection
  });
  if (verification.completed) {
    await markPublisherJobAcked(effectiveJobId, input.connection);
  }
  return {
    ok: true as const,
    data: {
      ...res.data,
      jobId: effectiveJobId,
      completed: verification.completed,
      stillRunning: verification.stillRunning,
      verifiedSuccess: verification.verifiedSuccess,
      autoNotifyArmed: verification.stillRunning && Boolean(completionWebhook),
      proofUrls: verification.proofUrls,
      ...(verification.proofScreenshotUrl ? { proofScreenshotUrl: verification.proofScreenshotUrl } : {}),
      verification
    }
  };
}

export async function publishToPublisherSocial(input: PublisherSocialPublishInput) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const startedAfterIso = new Date(Date.now() - 2000).toISOString();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  const res = await publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    platform: string;
    destinations: string[] | null;
    attachedMedia: number;
  }>('/social/publish', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      platform: input.platform || 'omni',
      ...(input.destinations?.length ? { destinations: input.destinations } : {}),
      ...(input.instagramPostType ? { instagramPostType: input.instagramPostType } : {}),
      ...(input.instagramShareToFacebook !== undefined
        ? { instagramShareToFacebook: Boolean(input.instagramShareToFacebook) }
        : {}),
      ...(input.caption ? { caption: input.caption } : {}),
      ...(input.title ? { title: input.title } : {}),
      ...(input.hashtags ? { hashtags: input.hashtags } : {}),
      ...(input.mediaUrls?.length ? { mediaUrls: input.mediaUrls } : {}),
      dryRun: Boolean(input.dryRun)
    },
    timeoutMs: 35000
  });
  if (!res.ok) return res;
  const effectiveJobId = res.data.jobId || jobId;
  if (input.waitForProof === false) {
    return {
      ok: true as const,
      data: {
        ...res.data,
        jobId: effectiveJobId,
        completed: false,
        stillRunning: true,
        verifiedSuccess: false,
        autoNotifyArmed: Boolean(completionWebhook),
        proofUrls: [] as string[],
        verification: null as PublisherJobVerification | null
      }
    };
  }
  const verification = await waitForPublisherJobWithProof({
    workspaceId: res.data.workspaceId,
    jobType: 'social',
    startedAfterIso,
    maxWaitMs: input.waitTimeoutMs ?? 42000,
    cloudinaryFolder: input.cloudinaryFolder,
    connection: input.connection
  });
  if (verification.completed) {
    await markPublisherJobAcked(effectiveJobId, input.connection);
  }
  return {
    ok: true as const,
    data: {
      ...res.data,
      jobId: effectiveJobId,
      completed: verification.completed,
      stillRunning: verification.stillRunning,
      verifiedSuccess: verification.verifiedSuccess,
      autoNotifyArmed: verification.stillRunning && Boolean(completionWebhook),
      proofUrls: verification.proofUrls,
      ...(verification.proofScreenshotUrl ? { proofScreenshotUrl: verification.proofScreenshotUrl } : {}),
      verification
    }
  };
}

export async function startPublisherAutoComments(input: PublisherCommentsStartInput) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    targetsCount: number;
  }>('/comments/start', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      ...(input.templates?.length ? { templates: input.templates } : {}),
      ...(input.targetUrls?.length ? { targetUrls: input.targetUrls } : {}),
      ...(input.targetMode ? { targetMode: input.targetMode } : {}),
      ...(input.postLimit !== undefined ? { postLimit: input.postLimit } : {}),
      ...(input.scheduleMode ? { scheduleMode: input.scheduleMode } : {}),
      ...(input.scheduleTime ? { scheduleTime: input.scheduleTime } : {}),
      ...(input.scheduleIntervalHours !== undefined ? { scheduleIntervalHours: input.scheduleIntervalHours } : {}),
      ...(input.scheduleDurationDays !== undefined ? { scheduleDurationDays: input.scheduleDurationDays } : {}),
      ...(input.n8nEnabled !== undefined ? { n8nEnabled: input.n8nEnabled } : {}),
      ...(input.n8nNodes?.length ? { n8nNodes: input.n8nNodes } : {})
    },
    timeoutMs: 25000
  });
}

export async function stopPublisherAutomation(
  workspaceId?: string,
  connection?: PublisherConnectionOverride
) {
  const cfg = await getEffectivePublisherConfig(connection);
  const ws = (workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{ ok: boolean; workspaceId: string }>('/stop', {
    method: 'POST',
    connection,
    body: { workspaceId: ws },
    timeoutMs: 15000
  });
}

export async function startPublisherFacebookMessaging(input: {
  workspaceId?: string;
  templates?: string[];
  manualUrls?: string[];
  targetMode?: 'feed_posts' | 'post_url' | 'page_posts' | 'group_members' | 'reactors' | 'commenters';
  actionMode?: 'add_and_message' | 'add_only' | 'message_only';
  selectedGroupIds?: string[];
  postLimit?: number;
  delayMinSeconds?: number;
  delayMaxSeconds?: number;
  scheduleMode?: 'once' | 'daily' | 'interval';
  scheduleTime?: string;
  scheduleIntervalHours?: number;
  scheduleDurationDays?: number;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    actionMode: string;
    targetMode: string;
    targetsCount: number;
  }>('/messaging/start', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      ...(input.templates?.length ? { templates: input.templates } : {}),
      ...(input.manualUrls?.length ? { manualUrls: input.manualUrls } : {}),
      ...(input.targetMode ? { targetMode: input.targetMode } : {}),
      ...(input.actionMode ? { actionMode: input.actionMode } : {}),
      ...(input.selectedGroupIds?.length ? { selectedGroupIds: input.selectedGroupIds } : {}),
      ...(input.postLimit !== undefined ? { postLimit: input.postLimit } : {}),
      ...(input.delayMinSeconds !== undefined ? { delayMinSeconds: input.delayMinSeconds } : {}),
      ...(input.delayMaxSeconds !== undefined ? { delayMaxSeconds: input.delayMaxSeconds } : {}),
      ...(input.scheduleMode ? { scheduleMode: input.scheduleMode } : {}),
      ...(input.scheduleTime ? { scheduleTime: input.scheduleTime } : {}),
      ...(input.scheduleIntervalHours !== undefined ? { scheduleIntervalHours: input.scheduleIntervalHours } : {}),
      ...(input.scheduleDurationDays !== undefined ? { scheduleDurationDays: input.scheduleDurationDays } : {})
    },
    timeoutMs: 25000
  });
}

export async function publishInstagramStory(input: {
  workspaceId?: string;
  shareToFacebook?: boolean;
  mediaUrls?: string[];
  dryRun?: boolean;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    instagramPostType: string;
    instagramShareToFacebook: boolean;
    attachedMedia: number;
  }>('/instagram/story', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      shareToFacebook: input.shareToFacebook ?? true,
      ...(input.mediaUrls?.length ? { mediaUrls: input.mediaUrls } : {}),
      dryRun: Boolean(input.dryRun)
    },
    timeoutMs: 35000
  });
}

export async function startInstagramComments(input: {
  workspaceId?: string;
  templates?: string[];
  manualUrls?: string[];
  targetMode?: string;
  postLimit?: number;
  scheduleMode?: 'once' | 'daily' | 'interval';
  scheduleTime?: string;
  scheduleIntervalHours?: number;
  scheduleDurationDays?: number;
  n8nEnabled?: boolean;
  n8nNodes?: unknown[];
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{ ok: boolean; jobId?: string; workspaceId: string }>('/instagram/comments/start', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      ...(input.templates?.length ? { templates: input.templates } : {}),
      ...(input.manualUrls?.length ? { manualUrls: input.manualUrls } : {}),
      ...(input.targetMode ? { targetMode: input.targetMode } : {}),
      ...(input.postLimit !== undefined ? { postLimit: input.postLimit } : {}),
      ...(input.scheduleMode ? { scheduleMode: input.scheduleMode } : {}),
      ...(input.scheduleTime ? { scheduleTime: input.scheduleTime } : {}),
      ...(input.scheduleIntervalHours !== undefined ? { scheduleIntervalHours: input.scheduleIntervalHours } : {}),
      ...(input.scheduleDurationDays !== undefined ? { scheduleDurationDays: input.scheduleDurationDays } : {}),
      ...(input.n8nEnabled !== undefined ? { n8nEnabled: input.n8nEnabled } : {}),
      ...(input.n8nNodes?.length ? { n8nNodes: input.n8nNodes } : {})
    },
    timeoutMs: 25000
  });
}

export async function startInstagramOutreach(input: {
  workspaceId?: string;
  templates?: string[];
  manualUrls?: string[];
  targetMode?: string;
  actionMode?: 'follow_and_dm' | 'follow_only' | 'dm_only';
  postLimit?: number;
  scheduleMode?: 'once' | 'daily' | 'interval';
  scheduleTime?: string;
  scheduleIntervalHours?: number;
  scheduleDurationDays?: number;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    actionMode: string;
    targetMode: string;
  }>('/instagram/outreach/start', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      ...(input.templates?.length ? { templates: input.templates } : {}),
      ...(input.manualUrls?.length ? { manualUrls: input.manualUrls } : {}),
      ...(input.targetMode ? { targetMode: input.targetMode } : {}),
      ...(input.actionMode ? { actionMode: input.actionMode } : {}),
      ...(input.postLimit !== undefined ? { postLimit: input.postLimit } : {}),
      ...(input.scheduleMode ? { scheduleMode: input.scheduleMode } : {}),
      ...(input.scheduleTime ? { scheduleTime: input.scheduleTime } : {}),
      ...(input.scheduleIntervalHours !== undefined ? { scheduleIntervalHours: input.scheduleIntervalHours } : {}),
      ...(input.scheduleDurationDays !== undefined ? { scheduleDurationDays: input.scheduleDurationDays } : {})
    },
    timeoutMs: 25000
  });
}

export async function startLinkedInOutreach(input: {
  workspaceId?: string;
  actionMode?: 'connect_only' | 'connect_with_note' | 'connect_and_message' | 'message_only';
  targetMode?: 'mynetwork_grow' | 'feed_posts' | 'post_url' | 'profile_posts' | 'people_search';
  manualUrls?: string[];
  searchQuery?: string;
  templates?: string[];
  noteTemplates?: string[];
  postLimit?: number;
  delayMinSeconds?: number;
  delayMaxSeconds?: number;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    actionMode: string;
    targetMode: string;
  }>('/linkedin/outreach/start', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      ...(input.actionMode ? { actionMode: input.actionMode } : {}),
      ...(input.targetMode ? { targetMode: input.targetMode } : {}),
      ...(input.manualUrls?.length ? { manualUrls: input.manualUrls } : {}),
      ...(input.searchQuery ? { searchQuery: input.searchQuery } : {}),
      ...(input.templates?.length ? { templates: input.templates } : {}),
      ...(input.noteTemplates?.length ? { noteTemplates: input.noteTemplates } : {}),
      ...(input.postLimit !== undefined ? { postLimit: input.postLimit } : {}),
      ...(input.delayMinSeconds !== undefined ? { delayMinSeconds: input.delayMinSeconds } : {}),
      ...(input.delayMaxSeconds !== undefined ? { delayMaxSeconds: input.delayMaxSeconds } : {})
    },
    timeoutMs: 25000
  });
}

export async function publishToLinkedIn(input: {
  workspaceId?: string;
  caption?: string;
  firstComment?: string;
  mediaUrls?: string[];
  dryRun?: boolean;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const completionWebhook = buildCompletionWebhook(input.completionContext);
  return publisherRequest<{
    ok: boolean;
    jobId?: string;
    workspaceId: string;
    attachedMedia: number;
  }>('/linkedin/publish', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      jobId,
      ...(completionWebhook ? { completionWebhook } : {}),
      ...(input.caption !== undefined ? { caption: input.caption } : {}),
      ...(input.firstComment !== undefined ? { firstComment: input.firstComment } : {}),
      ...(input.mediaUrls?.length ? { mediaUrls: input.mediaUrls } : {}),
      dryRun: Boolean(input.dryRun)
    },
    timeoutMs: 35000
  });
}

export async function importLinkedInCookies(input: {
  workspaceId?: string;
  cookies: unknown[];
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{ ok: boolean; workspaceId: string }>('/linkedin/cookies', {
    method: 'POST',
    connection: input.connection,
    body: { workspaceId, cookies: input.cookies },
    timeoutMs: 25000
  });
}

export async function getFullFbliveState(input: {
  workspaceId?: string;
  includeTargets?: boolean;
  connection?: PublisherConnectionOverride;
} = {}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const ws = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const params = new URLSearchParams();
  if (ws) params.set('workspaceId', ws);
  if (input.includeTargets) params.set('includeTargets', 'true');
  return publisherRequest<Record<string, unknown>>(`/state?${params.toString()}`, {
    connection: input.connection,
    timeoutMs: 20000
  });
}

export async function attachFbliveMedia(input: {
  workspaceId?: string;
  target: 'campaign' | 'social' | 'marketplace' | 'whatsapp';
  mediaUrls?: string[];
  append?: boolean;
  clear?: boolean;
  connection?: PublisherConnectionOverride;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  return publisherRequest<{
    ok: boolean;
    workspaceId: string;
    target: string;
    attached: number;
  }>('/media/attach', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      target: input.target,
      ...(input.mediaUrls?.length ? { mediaUrls: input.mediaUrls } : {}),
      append: input.append !== false,
      clear: Boolean(input.clear)
    },
    timeoutMs: 35000
  });
}

export async function callFbliveApi(input: {
  workspaceId?: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  endpoint: string;
  query?: Record<string, string | number | boolean>;
  body?: Record<string, unknown>;
  switchWorkspace?: boolean;
  waitForCompletion?: boolean;
  waitTimeoutMs?: number;
  jobType?: 'groups' | 'social' | 'comments' | 'import' | 'any';
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
}) {
  const cfg = await getEffectivePublisherConfig(input.connection);
  const workspaceId = (input.workspaceId || cfg.defaultWorkspaceId).trim();
  const jobId = crypto.randomUUID();
  const startedAfterIso = new Date(Date.now() - 2000).toISOString();
  const completionWebhook = buildCompletionWebhook(input.completionContext);

  const res = await publisherRequest<{
    ok: boolean;
    status: number;
    workspaceId: string;
    endpoint: string;
    jobId?: string;
    isImage?: boolean;
    mimeType?: string;
    size?: number;
    base64?: string;
    result?: unknown;
    text?: string;
    contentType?: string;
  }>('/fblive/call', {
    method: 'POST',
    connection: input.connection,
    body: {
      workspaceId,
      method: input.method || 'GET',
      endpoint: input.endpoint,
      ...(input.query ? { query: input.query } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.switchWorkspace !== undefined ? { switchWorkspace: input.switchWorkspace } : {}),
      jobId,
      ...(completionWebhook ? { completionWebhook } : {})
    },
    timeoutMs: 50000
  });

  if (!res.ok) return res;

  let screenshotUrl: string | undefined;
  let visionBase64: string | undefined;
  let visionMimeType: string | undefined;
  if (res.data.isImage && res.data.base64) {
    visionBase64 = res.data.base64.replace(/^data:[^;]+;base64,/, '');
    visionMimeType = res.data.mimeType || 'image/jpeg';
    screenshotUrl = await uploadBase64ScreenshotSafe(
      res.data.base64,
      input.cloudinaryFolder || 'ghaexplore/publisher-proofs'
    );
  }

  const cleanResult: Record<string, unknown> = {
    ok: res.data.ok,
    status: res.data.status,
    workspaceId: res.data.workspaceId,
    endpoint: res.data.endpoint,
    ...(res.data.jobId ? { jobId: res.data.jobId } : {}),
    ...(screenshotUrl ? { screenshotUrl } : {}),
    ...(visionBase64 ? { visionBase64, visionMimeType } : {}),
    ...(res.data.result !== undefined ? { result: res.data.result } : {}),
    ...(res.data.text !== undefined ? { text: res.data.text } : {})
  };

  if (input.waitForCompletion && res.data.jobId) {
    const verification = await waitForPublisherJobWithProof({
      workspaceId: res.data.workspaceId,
      jobType: input.jobType || 'any',
      startedAfterIso,
      maxWaitMs: input.waitTimeoutMs ?? 38000,
      cloudinaryFolder: input.cloudinaryFolder,
      connection: input.connection
    });
    if (verification.completed) {
      await markPublisherJobAcked(res.data.jobId, input.connection);
    }
    return {
      ok: true as const,
      data: {
        ...cleanResult,
        completed: verification.completed,
        stillRunning: verification.stillRunning,
        verifiedSuccess: verification.verifiedSuccess,
        autoNotifyArmed: verification.stillRunning && Boolean(completionWebhook),
        proofUrls: verification.proofUrls,
        ...(verification.proofScreenshotUrl
          ? { proofScreenshotUrl: verification.proofScreenshotUrl }
          : {}),
        verification
      }
    };
  }

  return { ok: true as const, data: cleanResult };
}
