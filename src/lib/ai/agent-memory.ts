import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tool, type ModelMessage } from 'ai';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getFullFbliveState,
  getPublisherStatus,
  getPublisherWorkspaces,
  type PublisherConnectionOverride
} from '@/lib/ai/publisher-client';
import { getAiUsageSnapshot } from '@/lib/ai/usage-tracker';
import { listRecentCloudinaryMedia } from '@/lib/cloudinary/server';
import { fetchTourismHubOverview, getTourismSiteBaseUrl } from '@/lib/tourism/tourism-client';
import {
  fetchContidigitalOverview,
  getContidigitalConfig
} from '@/lib/contidigital/contidigital-client';
import {
  getRecentUploadedMediaHistory,
  getTelegramSession,
  type FocusedListingSummary
} from '@/lib/telegram/session-store';
import {
  buildProjectAndSkillsPromptSection,
  syncProjectProfilesWithWorkspaces
} from '@/lib/ai/project-knowledge';
import type { Json } from '@/types/shared';

export type MemoryCategory =
  | 'project'
  | 'preference'
  | 'contact'
  | 'strategy'
  | 'workflow'
  | 'fact'
  | 'rule';

export interface AgentMemoryEntry {
  id: string;
  key: string;
  title: string;
  content: string;
  category: MemoryCategory;
  workspaceId?: string;
  tags: string[];
  importance: 'high' | 'normal';
  source: 'web' | 'telegram' | 'auto';
  createdAt: string;
  updatedAt: string;
}

export interface WebCopilotDeliverable {
  kind: 'text' | 'image' | 'document';
  title?: string;
  text?: string;
  imageUrls?: string[];
  filename?: string;
}

export interface WebCopilotTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mediaUrls?: string[];
  screenshots?: string[];
  proofLinks?: string[];
  toolsUsed?: string[];
  deliverables?: WebCopilotDeliverable[];
  workspaceId?: string;
  createdAt: string;
}

export interface WebCopilotSession {
  turns: WebCopilotTurn[];
  modelHistory: ModelMessage[];
  summary: string;
  stagedMedia: string[];
  activeWorkspaceId: string;
  lastItem: FocusedListingSummary | null;
  updatedAt: string;
}

export interface WorkspaceKnowledgeSummary {
  id: string;
  name: string;
  description?: string;
  color?: string;
  reachable: boolean;
  isActiveWorkspace?: boolean;
  runtimeStatus: string;
  groupsCount: number;
  selectedGroups: number;
  commentTemplates: number;
  socialMediaQueued: number;
  groupCategories: Record<string, number>;
  facebookLoggedIn: boolean;
  socialAuth: {
    tiktokLoggedIn?: boolean | null;
    instagramLoggedIn?: boolean | null;
  };
  recentSocialHistory: Array<{
    platform?: string;
    status?: string;
    postUrl?: string | null;
    captionSnippet?: string;
    note?: string;
    timestamp?: string | null;
  }>;
  recentGroupPosts: Array<{
    groupName?: string;
    postUrl?: string;
    status?: string;
    publishedAt?: string | null;
  }>;
  error?: string;
}

export interface FullSystemKnowledgeSnapshot {
  generatedAt: string;
  fblive: {
    reachable: boolean;
    activeWorkspaceId: string;
    workspaces: WorkspaceKnowledgeSummary[];
    error?: string;
  };
  tourism: {
    siteUrl: string;
    connected: boolean;
    snapshot?: {
      today: string;
      pendingCount: number;
      receiptsToVerify: number;
      arrivingToday: number;
      activeConfirmed: number;
      monthConfirmedCount: number;
      monthRevenueDzd: number;
      monthMarginDzd: number;
    };
    catalog?: {
      stays: { total: number; published: number; draft: number };
      activities: { total: number; published: number; draft: number };
      dishes: { total: number; published: number; draft: number };
      routes: { total: number; published: number; draft: number };
      articles: { total: number; published: number; draft: number };
      partnersTotal: number;
      partnersActive: number;
    };
  };
  usageToday: {
    totalCalls: number;
    okCalls: number;
    rateLimitedCalls: number;
    errorCalls: number;
    totalTokens: number;
  };
  memories: AgentMemoryEntry[];
  recentMedia: Array<{ url: string; kind: 'image' | 'video'; caption?: string; createdAt?: string }>;
  crossChannelContext: {
    webSummary?: string;
    webTurnsCount: number;
    webStagedMediaCount: number;
    telegramSummary?: string;
    telegramLastItem?: FocusedListingSummary | null;
  };
  promptSummary: string;
}

const isVercelRuntime = () => process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
const isTestEnv = () => process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';

function hasSupabaseBackend(): boolean {
  return Boolean(
    !isTestEnv() &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

const MEMORY_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'agent-memory.json'
);
const WEB_SESSION_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'web-copilot-session.json'
);

const DB_MEMORY_KEY = 'agent_hub_long_term_memory';
const DB_WEB_SESSION_KEY = 'agent_hub_web_copilot_session';
const MAX_MEMORIES = 200;
const MAX_WEB_TURNS = 80;
const MAX_MODEL_HISTORY = 32;

let memoryCache: AgentMemoryEntry[] | null = null;
let webSessionCache: WebCopilotSession | null = null;

function createDefaultWebSession(): WebCopilotSession {
  return {
    turns: [],
    modelHistory: [],
    summary: '',
    stagedMedia: [],
    activeWorkspaceId: '',
    lastItem: null,
    updatedAt: new Date().toISOString()
  };
}

function loadMemoriesFromDisk(): AgentMemoryEntry[] {
  if (memoryCache) return memoryCache;
  if (!isTestEnv() && fs.existsSync(MEMORY_FILE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(MEMORY_FILE_PATH, 'utf8'));
      if (Array.isArray(parsed)) {
        memoryCache = parsed.slice(0, MAX_MEMORIES);
        return memoryCache;
      }
    } catch {
      // ignore corrupt file
    }
  }
  memoryCache = [];
  return memoryCache;
}

function persistMemoriesToDisk(entries: AgentMemoryEntry[]): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(MEMORY_FILE_PATH), { recursive: true });
    fs.writeFileSync(MEMORY_FILE_PATH, JSON.stringify(entries, null, 2), 'utf8');
  } catch (err) {
    console.warn('[agent-memory] Disk write error:', err);
  }
}

export async function hydrateMemoriesFromDb(): Promise<AgentMemoryEntry[]> {
  const local = loadMemoriesFromDisk();
  if (!hasSupabaseBackend()) return local;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', DB_MEMORY_KEY)
      .maybeSingle();
    if (Array.isArray(data?.value)) {
      const remote = (data.value as unknown as AgentMemoryEntry[]).filter(
        (m) => m && typeof m.id === 'string' && typeof m.content === 'string'
      );
      const mergedMap = new Map<string, AgentMemoryEntry>();
      for (const item of [...remote, ...local]) {
        const key = item.key || item.id;
        const existing = mergedMap.get(key);
        if (!existing || String(item.updatedAt || '') >= String(existing.updatedAt || '')) {
          mergedMap.set(key, item);
        }
      }
      memoryCache = Array.from(mergedMap.values())
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, MAX_MEMORIES);
      persistMemoriesToDisk(memoryCache);
    }
  } catch (err) {
    console.warn('[agent-memory] Supabase hydrate skipped:', err);
  }
  return memoryCache || [];
}

async function flushMemoriesToDb(entries: AgentMemoryEntry[]): Promise<void> {
  if (!hasSupabaseBackend()) return;
  try {
    const admin = createAdminClient();
    await admin.from('site_settings').upsert({
      key: DB_MEMORY_KEY,
      value: JSON.parse(JSON.stringify(entries)) as Json,
      is_public: false,
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    console.warn('[agent-memory] Supabase flush skipped:', err);
  }
}

export async function listMemories(): Promise<AgentMemoryEntry[]> {
  return hydrateMemoriesFromDb();
}

export async function searchMemories(params: {
  query?: string;
  category?: MemoryCategory;
  workspaceId?: string;
  limit?: number;
} = {}): Promise<AgentMemoryEntry[]> {
  const all = await hydrateMemoriesFromDb();
  const q = (params.query || '').trim().toLowerCase();
  const cat = params.category;
  const ws = (params.workspaceId || '').trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, params.limit ?? 30));

  return all
    .filter((m) => {
      if (cat && m.category !== cat) return false;
      if (ws && (m.workspaceId || '').trim().toLowerCase() !== ws) return false;
      if (q) {
        const hay = `${m.key} ${m.title} ${m.content} ${m.category} ${(m.tags || []).join(' ')} ${m.workspaceId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit);
}

export async function upsertMemory(input: {
  id?: string;
  key?: string;
  title: string;
  content: string;
  category?: MemoryCategory;
  workspaceId?: string;
  tags?: string[];
  importance?: 'high' | 'normal';
  source?: 'web' | 'telegram' | 'auto';
}): Promise<AgentMemoryEntry> {
  const entries = [...(await hydrateMemoriesFromDb())];
  const now = new Date().toISOString();
  const cleanKey = (input.key || input.title)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .slice(0, 80);

  const existingIdx = entries.findIndex(
    (e) => (input.id && e.id === input.id) || (cleanKey && e.key === cleanKey)
  );

  const record: AgentMemoryEntry = {
    id: existingIdx >= 0 ? entries[existingIdx].id : input.id || crypto.randomUUID(),
    key: cleanKey || crypto.randomUUID().slice(0, 8),
    title: input.title.trim(),
    content: input.content.trim(),
    category: input.category || (existingIdx >= 0 ? entries[existingIdx].category : 'fact'),
    ...(input.workspaceId?.trim() ? { workspaceId: input.workspaceId.trim() } : {}),
    tags: Array.from(new Set((input.tags || []).map((t) => t.trim()).filter(Boolean))),
    importance: input.importance || (existingIdx >= 0 ? entries[existingIdx].importance : 'normal'),
    source: input.source || (existingIdx >= 0 ? entries[existingIdx].source : 'web'),
    createdAt: existingIdx >= 0 ? entries[existingIdx].createdAt : now,
    updatedAt: now
  };

  if (existingIdx >= 0) {
    entries.splice(existingIdx, 1);
  }
  entries.unshift(record);
  const trimmed = entries.slice(0, MAX_MEMORIES);
  memoryCache = trimmed;
  persistMemoriesToDisk(trimmed);
  await flushMemoriesToDb(trimmed);
  return record;
}

export async function deleteMemory(idOrKey: string): Promise<{ ok: boolean; deleted: boolean }> {
  const target = idOrKey.trim().toLowerCase();
  if (!target) return { ok: false, deleted: false };
  const entries = await hydrateMemoriesFromDb();
  const next = entries.filter(
    (e) => e.id.toLowerCase() !== target && e.key.toLowerCase() !== target
  );
  const deleted = next.length !== entries.length;
  if (deleted) {
    memoryCache = next;
    persistMemoriesToDisk(next);
    await flushMemoriesToDb(next);
  }
  return { ok: true, deleted };
}

export function resetMemoryCacheForTests(): void {
  memoryCache = null;
  webSessionCache = null;
}

function loadWebSessionFromDisk(): WebCopilotSession {
  if (webSessionCache) return webSessionCache;
  if (!isTestEnv() && fs.existsSync(WEB_SESSION_FILE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(WEB_SESSION_FILE_PATH, 'utf8')) as Partial<WebCopilotSession>;
      webSessionCache = {
        turns: Array.isArray(parsed.turns) ? parsed.turns.slice(-MAX_WEB_TURNS) : [],
        modelHistory: Array.isArray(parsed.modelHistory)
          ? parsed.modelHistory.slice(-MAX_MODEL_HISTORY)
          : [],
        summary: typeof parsed.summary === 'string' ? parsed.summary : '',
        stagedMedia: Array.isArray(parsed.stagedMedia) ? parsed.stagedMedia : [],
        activeWorkspaceId: typeof parsed.activeWorkspaceId === 'string' ? parsed.activeWorkspaceId : '',
        lastItem: parsed.lastItem ?? null,
        updatedAt: parsed.updatedAt || new Date().toISOString()
      };
      return webSessionCache;
    } catch {
      // ignore corrupt file
    }
  }
  webSessionCache = createDefaultWebSession();
  return webSessionCache;
}

function persistWebSessionToDisk(session: WebCopilotSession): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(WEB_SESSION_FILE_PATH), { recursive: true });
    fs.writeFileSync(WEB_SESSION_FILE_PATH, JSON.stringify(session, null, 2), 'utf8');
  } catch (err) {
    console.warn('[agent-memory] Web session disk write error:', err);
  }
}

export async function hydrateWebCopilotSession(): Promise<WebCopilotSession> {
  const local = loadWebSessionFromDisk();
  if (!hasSupabaseBackend()) return local;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', DB_WEB_SESSION_KEY)
      .maybeSingle();
    if (data?.value && typeof data.value === 'object') {
      const remote = data.value as Partial<WebCopilotSession>;
      if (!local.updatedAt || String(remote.updatedAt || '') >= String(local.updatedAt || '')) {
        webSessionCache = {
          turns: Array.isArray(remote.turns) ? remote.turns.slice(-MAX_WEB_TURNS) : [],
          modelHistory: Array.isArray(remote.modelHistory)
            ? remote.modelHistory.slice(-MAX_MODEL_HISTORY)
            : [],
          summary: typeof remote.summary === 'string' ? remote.summary : '',
          stagedMedia: Array.isArray(remote.stagedMedia) ? remote.stagedMedia : [],
          activeWorkspaceId:
            typeof remote.activeWorkspaceId === 'string' ? remote.activeWorkspaceId : '',
          lastItem: remote.lastItem ?? null,
          updatedAt: remote.updatedAt || new Date().toISOString()
        };
        persistWebSessionToDisk(webSessionCache);
      }
    }
  } catch (err) {
    console.warn('[agent-memory] Web session Supabase hydrate skipped:', err);
  }
  return webSessionCache || createDefaultWebSession();
}

function summarizeDroppedMessages(prevSummary: string, dropped: ModelMessage[]): string {
  if (!dropped.length) return prevSummary;
  const snippets = dropped
    .map((m) => {
      const txt =
        typeof m.content === 'string'
          ? m.content
          : JSON.stringify(m.content);
      const clean = txt.replace(/\s+/g, ' ').trim().slice(0, 140);
      return clean ? `${m.role === 'user' ? 'Admin' : 'Amina'}: ${clean}` : '';
    })
    .filter(Boolean);
  if (!snippets.length) return prevSummary;
  const combined = prevSummary ? `${prevSummary}\n${snippets.join(' | ')}` : snippets.join(' | ');
  return combined.slice(-1800);
}

export async function saveWebCopilotSession(
  patch: Partial<WebCopilotSession>
): Promise<WebCopilotSession> {
  const current = loadWebSessionFromDisk();
  const incomingHistory = patch.modelHistory ?? current.modelHistory;
  let nextSummary = patch.summary ?? current.summary;
  let trimmedHistory = incomingHistory;
  if (incomingHistory.length > MAX_MODEL_HISTORY) {
    const overflow = incomingHistory.length - MAX_MODEL_HISTORY;
    nextSummary = summarizeDroppedMessages(nextSummary, incomingHistory.slice(0, overflow));
    trimmedHistory = incomingHistory.slice(overflow);
  }

  const next: WebCopilotSession = {
    ...current,
    ...patch,
    turns: (patch.turns ?? current.turns).slice(-MAX_WEB_TURNS),
    modelHistory: trimmedHistory,
    summary: nextSummary,
    updatedAt: new Date().toISOString()
  };
  webSessionCache = next;
  persistWebSessionToDisk(next);

  if (hasSupabaseBackend()) {
    try {
      const admin = createAdminClient();
      await admin.from('site_settings').upsert({
        key: DB_WEB_SESSION_KEY,
        value: JSON.parse(JSON.stringify(next)) as Json,
        is_public: false,
        updated_at: next.updatedAt
      });
    } catch (err) {
      console.warn('[agent-memory] Web session Supabase flush skipped:', err);
    }
  }

  return next;
}

export async function resetWebCopilotSession(): Promise<WebCopilotSession> {
  const current = loadWebSessionFromDisk();
  return saveWebCopilotSession({
    turns: [],
    modelHistory: [],
    summary: '',
    stagedMedia: [],
    lastItem: null,
    activeWorkspaceId: current.activeWorkspaceId
  });
}

export async function buildFullSystemKnowledgeContext(options: {
  includeDeepFbliveStates?: boolean;
  connection?: PublisherConnectionOverride;
  primaryTelegramChatId?: number;
  lockedWorkspaceId?: string;
  excludeContidigital?: boolean;
} = {}): Promise<
  FullSystemKnowledgeSnapshot & {
    deepStates?: Record<string, unknown>;
  }
> {
  const lockedWs = options.lockedWorkspaceId?.trim() || '';
  const [memories, workspacesRes, tourismOverview, contidigitalOverview, cloudMediaRes, webSession] = await Promise.all([
    hydrateMemoriesFromDb(),
    getPublisherWorkspaces(options.connection).catch((e) => ({
      ok: false as const,
      status: 0,
      error: e instanceof Error ? e.message : String(e)
    })),
    fetchTourismHubOverview('ar').catch(() => ({ ok: false as const, error: 'Offline' })),
    options.excludeContidigital
      ? Promise.resolve({ ok: false as const, error: 'Excluded by bot scope' })
      : fetchContidigitalOverview().catch(() => ({ ok: false as const, error: 'Offline' })),
    listRecentCloudinaryMedia('ghaexplore/telegram', 10).catch(() => ({
      ok: false,
      items: [] as Array<{ url: string; resourceType: 'image' | 'video'; createdAt: string; publicId: string }>
    })),
    hydrateWebCopilotSession()
  ]);

  const allRawWorkspaces = workspacesRes.ok ? workspacesRes.data.workspaces || [] : [];
  const rawWorkspaces = lockedWs
    ? allRawWorkspaces.filter((w) => w.id === lockedWs)
    : allRawWorkspaces;
  const activeWsId = lockedWs || (workspacesRes.ok ? workspacesRes.data.activeWorkspaceId || 'default' : '');
  await syncProjectProfilesWithWorkspaces(allRawWorkspaces).catch(() => []);
  const projectAndSkillsSection = await buildProjectAndSkillsPromptSection({
    activeWorkspaceId: activeWsId
  }).catch(() => '');

  const workspaceStatuses = await Promise.all(
    rawWorkspaces.slice(0, 12).map(async (ws): Promise<WorkspaceKnowledgeSummary> => {
      const st = await getPublisherStatus(ws.id, options.connection).catch((e) => ({
        ok: false as const,
        status: 0,
        error: e instanceof Error ? e.message : String(e)
      }));
      if (!st.ok) {
        return {
          id: ws.id,
          name: ws.name,
          description: ws.description,
          color: ws.color,
          reachable: false,
          isActiveWorkspace: ws.id === activeWsId,
          runtimeStatus: 'offline',
          groupsCount: 0,
          selectedGroups: 0,
          commentTemplates: 0,
          socialMediaQueued: 0,
          groupCategories: {},
          facebookLoggedIn: false,
          socialAuth: {},
          recentSocialHistory: [],
          recentGroupPosts: [],
          error: st.error
        };
      }
      return {
        id: ws.id,
        name: ws.name,
        description: ws.description,
        color: ws.color,
        reachable: true,
        isActiveWorkspace: ws.id === activeWsId,
        runtimeStatus: st.data.runtime.status || 'idle',
        groupsCount: st.data.counts.groups,
        selectedGroups: st.data.counts.selectedGroups,
        commentTemplates: st.data.counts.commentTemplates,
        socialMediaQueued: st.data.counts.socialMedia,
        groupCategories: st.data.groupCategories || {},
        facebookLoggedIn: Boolean((st.data.runtime as { loggedIn?: boolean }).loggedIn),
        socialAuth: st.data.runtime.socialAuth || {},
        recentSocialHistory: (st.data.recentSocialHistory || []).slice(0, 5),
        recentGroupPosts: (st.data.recentGroupPosts || []).slice(0, 5).map((g) => ({
          groupName: g.groupName,
          postUrl: g.postUrl,
          status: g.status,
          publishedAt: g.publishedAt
        }))
      };
    })
  );

  let deepStates: Record<string, unknown> | undefined;
  if (options.includeDeepFbliveStates && rawWorkspaces.length > 0) {
    const entries = await Promise.all(
      rawWorkspaces.slice(0, 8).map(async (ws) => {
        const res = await getFullFbliveState({
          workspaceId: ws.id,
          includeTargets: false,
          connection: options.connection
        }).catch(() => null);
        return [ws.id, res && res.ok ? res.data : { ok: false }] as const;
      })
    );
    deepStates = Object.fromEntries(entries);
  }

  const usage = getAiUsageSnapshot();
  let okCalls = 0;
  let rateLimitedCalls = 0;
  let errorCalls = 0;
  let totalTokens = 0;
  for (const b of Object.values(usage.today)) {
    okCalls += b.callsOk;
    rateLimitedCalls += b.calls429;
    errorCalls += b.callsError;
    totalTokens += b.inputTokens + b.outputTokens;
  }

  const tgSession = options.primaryTelegramChatId
    ? getTelegramSession(options.primaryTelegramChatId)
    : null;
  const tgMedia = options.primaryTelegramChatId
    ? getRecentUploadedMediaHistory(options.primaryTelegramChatId, 8)
    : [];

  const recentMedia = [
    ...webSession.stagedMedia.map((url) => ({ url, kind: 'image' as const, caption: 'web-staged' })),
    ...tgMedia.map((m) => ({
      url: m.url,
      kind: m.kind,
      caption: m.caption,
      createdAt: m.createdAt
    })),
    ...cloudMediaRes.items.map((c) => ({
      url: c.url,
      kind: c.resourceType,
      caption: c.publicId.split('/').pop() || '',
      createdAt: c.createdAt
    }))
  ]
    .filter((item, idx, arr) => arr.findIndex((x) => x.url === item.url) === idx)
    .slice(0, 12);

  const wsLines = workspaceStatuses.map((w) => {
    const cats = Object.entries(w.groupCategories)
      .slice(0, 6)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ');
    return `- "${w.name}" (id=${w.id}${w.isActiveWorkspace ? ', ACTIVE' : ''}): ${
      w.reachable
        ? `status=${w.runtimeStatus}, groups=${w.selectedGroups}/${w.groupsCount}${cats ? ` [${cats}]` : ''}, fbLogin=${w.facebookLoggedIn}, tiktok=${String(w.socialAuth.tiktokLoggedIn ?? 'unknown')}, insta=${String(w.socialAuth.instagramLoggedIn ?? 'unknown')}, queuedMedia=${w.socialMediaQueued}`
        : `offline (${w.error || 'unreachable'})`
    }`;
  });

  const memLines = memories
    .slice(0, 35)
    .map(
      (m) =>
        `- [${m.category}${m.workspaceId ? `/${m.workspaceId}` : ''}${m.importance === 'high' ? '!' : ''}] ${m.title}: ${m.content}`
    );

  const tourismLine = tourismOverview.ok
    ? `GHAEXPLORE Tourism (${getTourismSiteBaseUrl()}): pending=${tourismOverview.bookings?.pending ?? 0}, receiptsToVerify=${tourismOverview.bookings?.receiptsToVerify ?? 0}, confirmed=${tourismOverview.bookings?.confirmed ?? 0}, monthRev=${tourismOverview.bookings?.monthRevenueDzd ?? 0} DZD, monthMargin=${tourismOverview.bookings?.monthMarginDzd ?? 0} DZD, stays=${tourismOverview.catalog?.stays.total ?? 0}, activities=${tourismOverview.catalog?.activities.total ?? 0}, dishes=${tourismOverview.catalog?.dishes.total ?? 0}, routes=${tourismOverview.catalog?.routes.total ?? 0}, articles=${tourismOverview.catalog?.articles.total ?? 0}, activePartners=${tourismOverview.catalog?.partnersActive ?? 0}`
    : `GHAEXPLORE Tourism: offline or unavailable`;

  const contiLine = contidigitalOverview?.ok
    ? `CONTIDIGITAL Store (${getContidigitalConfig().siteUrl}): rate=${contidigitalOverview.exchangeRateDzdPerUsd ?? 250} DZD/$, today=${contidigitalOverview.today?.ordersCount ?? 0} orders (${contidigitalOverview.today?.revenueDzd ?? 0} DZD), month=${contidigitalOverview.month?.ordersCount ?? 0} orders (${contidigitalOverview.month?.revenueDzd ?? 0} DZD), unreadChats=${contidigitalOverview.operations?.unreadChatsCount ?? 0}, pendingReceipts=${contidigitalOverview.operations?.pendingReceiptsCount ?? 0}, lowStock=${contidigitalOverview.operations?.lowStockOffersCount ?? 0}, employees=${contidigitalOverview.staff?.employeesCount ?? 0}, proofs=${contidigitalOverview.catalog?.customerProofsCount ?? 0}`
    : `CONTIDIGITAL Store: ${contidigitalOverview?.error || 'not configured or unreachable'}`;

  const promptParts = [
    `=== ${lockedWs ? 'BOUND FBLIVE PROJECT' : 'ALL CONNECTED FBLIVE PROJECTS'} (${workspaceStatuses.length}) ===`,
    wsLines.length > 0
      ? wsLines.join('\n')
      : `FBLIVE unreachable (${!workspacesRes.ok ? workspacesRes.error : 'no workspaces'})`,
    `\n=== PLATFORM & HUB TELEMETRY ===`,
    tourismLine,
    ...(options.excludeContidigital ? [] : [contiLine]),
    `AI Usage Today: ${okCalls + rateLimitedCalls + errorCalls} calls (${okCalls} ok, ${rateLimitedCalls} 429, ${errorCalls} err), ${totalTokens} tokens`,
    recentMedia.length > 0
      ? `Recent Uploaded Media (${recentMedia.length}): ${recentMedia
          .slice(0, 6)
          .map((m) => m.url)
          .join(', ')}`
      : 'Recent Uploaded Media: none'
  ];

  if (projectAndSkillsSection) {
    promptParts.push(`\n${projectAndSkillsSection}`);
  }
  if (memLines.length > 0) {
    promptParts.push(`\n=== LONG-TERM PERSISTENT MEMORY (${memories.length} items) ===\n${memLines.join('\n')}`);
  }
  if (webSession.summary) {
    promptParts.push(`\n=== EARLIER CONVERSATION SUMMARY ===\n${webSession.summary}`);
  }
  if (webSession.stagedMedia.length > 0) {
    promptParts.push(`\nWeb Staged Media: ${webSession.stagedMedia.join(', ')}`);
  }

  return {
    generatedAt: new Date().toISOString(),
    fblive: {
      reachable: workspacesRes.ok,
      activeWorkspaceId: activeWsId,
      workspaces: workspaceStatuses,
      ...(!workspacesRes.ok ? { error: workspacesRes.error } : {})
    },
    tourism: {
      siteUrl: getTourismSiteBaseUrl(),
      connected: Boolean(tourismOverview.ok),
      ...(tourismOverview.ok && tourismOverview.snapshot ? { snapshot: tourismOverview.snapshot } : {}),
      ...(tourismOverview.ok && tourismOverview.catalog ? { catalog: tourismOverview.catalog } : {})
    },
    usageToday: {
      totalCalls: okCalls + rateLimitedCalls + errorCalls,
      okCalls,
      rateLimitedCalls,
      errorCalls,
      totalTokens
    },
    memories,
    recentMedia,
    crossChannelContext: {
      ...(webSession.summary ? { webSummary: webSession.summary } : {}),
      webTurnsCount: webSession.turns.length,
      webStagedMediaCount: webSession.stagedMedia.length,
      ...(tgSession?.lastItem ? { telegramLastItem: tgSession.lastItem } : {})
    },
    promptSummary: promptParts.join('\n'),
    ...(deepStates ? { deepStates } : {})
  };
}

export function createMemoryAndKnowledgeTools(
  getCtx: () => {
    source: 'web' | 'telegram';
    defaultWorkspaceId?: string;
    lockedWorkspaceId?: string;
    excludeContidigital?: boolean;
    connection?: PublisherConnectionOverride;
    chatId?: number;
  }
) {
  return {
    rememberMemory: tool({
      description:
        'Save or update an important fact, user preference, rule, contact, project brief, strategy, or workflow into persistent long-term memory across all future sessions (both Web and Telegram). Use proactively whenever Boss Amine shares new info, rules, project details, prices, contacts, or asks you to remember something.',
      inputSchema: z.object({
        title: z.string().min(2).describe('Short clear title of the memory'),
        content: z.string().min(2).describe('Full details to remember'),
        category: z
          .enum(['project', 'preference', 'contact', 'strategy', 'workflow', 'fact', 'rule'])
          .default('fact'),
        workspaceId: z.string().optional().describe('Optional FBLIVE project/workspace ID or name'),
        key: z.string().optional().describe('Optional unique key to update an existing memory'),
        tags: z.array(z.string()).optional(),
        importance: z.enum(['high', 'normal']).default('normal')
      }),
      execute: async ({ title, content, category, workspaceId, key, tags, importance }) => {
        const ctx = getCtx();
        const entry = await upsertMemory({
          key,
          title,
          content,
          category,
          workspaceId: ctx.lockedWorkspaceId || workspaceId || ctx.defaultWorkspaceId,
          tags,
          importance,
          source: ctx.source
        });
        return { ok: true, saved: true, memory: entry };
      }
    }),

    searchMemories: tool({
      description:
        'Search or list all persistent long-term memories (facts, project notes, contacts, strategies, preferences, rules).',
      inputSchema: z.object({
        query: z.string().optional(),
        category: z
          .enum(['project', 'preference', 'contact', 'strategy', 'workflow', 'fact', 'rule'])
          .optional(),
        workspaceId: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30)
      }),
      execute: async ({ query, category, workspaceId, limit }) => {
        const ctx = getCtx();
        const items = await searchMemories({
          query,
          category,
          workspaceId: ctx.lockedWorkspaceId || workspaceId,
          limit
        });
        return { ok: true, count: items.length, memories: items };
      }
    }),

    forgetMemory: tool({
      description: 'Delete an outdated or wrong entry from persistent long-term memory by its id or key.',
      inputSchema: z.object({
        idOrKey: z.string().min(1)
      }),
      execute: async ({ idOrKey }) => {
        return deleteMemory(idOrKey);
      }
    }),

    getAllSystemData: tool({
      description:
        'Get a COMPLETE live overview of the connected system(s): FBLIVE project/workspace status, social accounts, groups & optional deep campaign/marketplace/whatsapp state, GHAEXPLORE tourism data, AI usage, recent media, and stored memories.',
      inputSchema: z.object({
        includeDeepFbliveStates: z
          .boolean()
          .default(true)
          .describe('Set true to fetch full state of connected FBLIVE workspace(s) (campaign, marketplace, social, schedule, flow, whatsapp)')
      }),
      execute: async ({ includeDeepFbliveStates }) => {
        const ctx = getCtx();
        const data = await buildFullSystemKnowledgeContext({
          includeDeepFbliveStates,
          connection: ctx.connection,
          primaryTelegramChatId: ctx.chatId,
          lockedWorkspaceId: ctx.lockedWorkspaceId,
          excludeContidigital: ctx.excludeContidigital
        });
        const { promptSummary: _omit, ...structured } = data;
        void _omit;
        return { ok: true, ...structured };
      }
    })
  };
}
