import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ModelMessage } from 'ai';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/shared';

export interface FocusedListingSummary {
  kind: 'accommodation' | 'activity' | 'dish' | 'route' | 'article';
  id: string;
  slug: string;
  title: string;
}

export interface UploadedMediaRecord {
  url: string;
  kind: 'image' | 'video';
  caption?: string;
  createdAt: string;
}

export interface TelegramChatSession {
  history: ModelMessage[];
  summary?: string;
  uploadedPhotos: string[];
  latestPhotoBatch?: string[];
  latestPhotoBatchAt?: string;
  voiceOnly: boolean;
  lastItem: FocusedListingSummary | null;
  updatedAt: string;
}

const isVercelRuntime = () => process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

const SESSION_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'telegram-sessions.json'
);
const MEDIA_ARCHIVE_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'telegram-media-history.json'
);
const MAX_HISTORY = 24;
const MAX_MEDIA_ARCHIVE = 50;

function hasSupabaseBackend(): boolean {
  return Boolean(
    !isTestEnv() &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

const memoryStore = new Map<string, TelegramChatSession>();
const mediaArchiveStore = new Map<string, UploadedMediaRecord[]>();
let diskLoaded = false;
let mediaDiskLoaded = false;

function getMemoryKey(chatId: number, botKey: string = 'default'): string {
  const clean = botKey.trim() || 'default';
  return clean === 'default' ? String(chatId) : `${clean}:${chatId}`;
}

function getDbSessionKey(chatId: number, botKey: string = 'default'): string {
  const clean = botKey.trim() || 'default';
  return clean === 'default' ? `telegram_session:${chatId}` : `telegram_session:${clean}:${chatId}`;
}

function getDbMediaKey(chatId: number, botKey: string = 'default'): string {
  const clean = botKey.trim() || 'default';
  return clean === 'default' ? `telegram_media:${chatId}` : `telegram_media:${clean}:${chatId}`;
}

function isTestEnv(): boolean {
  return process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
}

function loadMediaArchiveOnce(): void {
  if (mediaDiskLoaded || isTestEnv()) return;
  mediaDiskLoaded = true;
  try {
    if (!fs.existsSync(MEDIA_ARCHIVE_FILE_PATH)) return;
    const raw = fs.readFileSync(MEDIA_ARCHIVE_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, UploadedMediaRecord[]>;
    for (const [key, list] of Object.entries(parsed)) {
      if (key && Array.isArray(list)) {
        mediaArchiveStore.set(key, list.slice(0, MAX_MEDIA_ARCHIVE));
      }
    }
  } catch (err) {
    console.warn('[telegram-session] Could not load media archive:', err);
  }
}

function persistMediaArchive(): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(MEDIA_ARCHIVE_FILE_PATH), { recursive: true });
    const obj: Record<string, UploadedMediaRecord[]> = {};
    mediaArchiveStore.forEach((value, key) => {
      obj[String(key)] = value;
    });
    fs.writeFileSync(MEDIA_ARCHIVE_FILE_PATH, JSON.stringify(obj, null, 2), 'utf8');
  } catch (err) {
    console.warn('[telegram-session] Could not persist media archive:', err);
  }
}

export function recordUploadedMediaHistory(
  chatId: number,
  items: Array<{ url: string; kind: 'image' | 'video'; caption?: string }>,
  botKey: string = 'default'
): void {
  if (!items.length) return;
  loadMediaArchiveOnce();
  const memKey = getMemoryKey(chatId, botKey);
  const existing = mediaArchiveStore.get(memKey) || [];
  const now = new Date().toISOString();
  const additions: UploadedMediaRecord[] = items.map((item) => ({
    url: item.url,
    kind: item.kind,
    ...(item.caption ? { caption: item.caption } : {}),
    createdAt: now
  }));
  const seen = new Set<string>();
  const merged = [...additions, ...existing].filter((entry) => {
    if (!entry.url || seen.has(entry.url)) return false;
    seen.add(entry.url);
    return true;
  });
  mediaArchiveStore.set(memKey, merged.slice(0, MAX_MEDIA_ARCHIVE));
  persistMediaArchive();
}

export function getRecentUploadedMediaHistory(
  chatId: number,
  limit: number = 15,
  botKey: string = 'default'
): UploadedMediaRecord[] {
  loadMediaArchiveOnce();
  return (mediaArchiveStore.get(getMemoryKey(chatId, botKey)) || []).slice(0, limit);
}

function loadFromDiskOnce(): void {
  if (diskLoaded || isTestEnv()) return;
  diskLoaded = true;
  try {
    if (!fs.existsSync(SESSION_FILE_PATH)) return;
    const raw = fs.readFileSync(SESSION_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, TelegramChatSession>;
    for (const [key, session] of Object.entries(parsed)) {
      if (key && session) {
        memoryStore.set(key, {
          history: Array.isArray(session.history) ? session.history.slice(-MAX_HISTORY) : [],
          summary: typeof session.summary === 'string' ? session.summary : '',
          uploadedPhotos: Array.isArray(session.uploadedPhotos) ? session.uploadedPhotos : [],
          latestPhotoBatch: Array.isArray(session.latestPhotoBatch) ? session.latestPhotoBatch : [],
          latestPhotoBatchAt: typeof session.latestPhotoBatchAt === 'string' ? session.latestPhotoBatchAt : undefined,
          voiceOnly: session.voiceOnly ?? true,
          lastItem: session.lastItem ?? null,
          updatedAt: session.updatedAt || new Date().toISOString()
        });
      }
    }
  } catch (err) {
    console.warn('[telegram-session] Could not load session store:', err);
  }
}

function persistToDisk(): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(SESSION_FILE_PATH), { recursive: true });
    const obj: Record<string, TelegramChatSession> = {};
    memoryStore.forEach((value, key) => {
      obj[String(key)] = value;
    });
    fs.writeFileSync(SESSION_FILE_PATH, JSON.stringify(obj, null, 2), 'utf8');
  } catch (err) {
    console.warn('[telegram-session] Could not persist session store:', err);
  }
}

export function getTelegramSession(chatId: number, botKey: string = 'default'): TelegramChatSession {
  loadFromDiskOnce();
  const memKey = getMemoryKey(chatId, botKey);
  const existing = memoryStore.get(memKey);
  if (existing) return existing;

  const created: TelegramChatSession = {
    history: [],
    summary: '',
    uploadedPhotos: [],
    latestPhotoBatch: [],
    voiceOnly: true,
    lastItem: null,
    updatedAt: new Date().toISOString()
  };
  memoryStore.set(memKey, created);
  return created;
}

function summarizeOverflow(prevSummary: string, dropped: ModelMessage[]): string {
  if (!dropped.length) return prevSummary;
  const snippets = dropped
    .map((m) => {
      const txt = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
      const clean = txt.replace(/\s+/g, ' ').trim().slice(0, 140);
      return clean ? `${m.role === 'user' ? 'Boss' : 'Amina'}: ${clean}` : '';
    })
    .filter(Boolean);
  if (!snippets.length) return prevSummary;
  const merged = prevSummary ? `${prevSummary}\n${snippets.join(' | ')}` : snippets.join(' | ');
  return merged.slice(-1800);
}

export function saveTelegramSession(
  chatId: number,
  patch: Partial<TelegramChatSession>,
  botKey: string = 'default'
): TelegramChatSession {
  const memKey = getMemoryKey(chatId, botKey);
  const current = getTelegramSession(chatId, botKey);
  const rawHistory = patch.history ?? current.history;
  let nextSummary = patch.summary ?? current.summary ?? '';
  let trimmedHistory = rawHistory;
  if (rawHistory.length > MAX_HISTORY) {
    const overflow = rawHistory.length - MAX_HISTORY;
    nextSummary = summarizeOverflow(nextSummary, rawHistory.slice(0, overflow));
    trimmedHistory = rawHistory.slice(overflow);
  }
  const next: TelegramChatSession = {
    ...current,
    ...patch,
    history: trimmedHistory,
    summary: nextSummary,
    updatedAt: new Date().toISOString()
  };
  memoryStore.set(memKey, next);
  persistToDisk();
  return next;
}

export function resetTelegramSession(chatId: number, botKey: string = 'default'): TelegramChatSession {
  const current = getTelegramSession(chatId, botKey);
  return saveTelegramSession(
    chatId,
    {
      history: [],
      summary: '',
      uploadedPhotos: [],
      latestPhotoBatch: [],
      latestPhotoBatchAt: undefined,
      lastItem: null,
      voiceOnly: current.voiceOnly
    },
    botKey
  );
}

/**
 * Stores a newly arrived photo album/burst cleanly without accidentally prepending stale leftover photos
 * from an unrelated older listing or > 15 minutes ago.
 */
export function recordFreshUploadedPhotoBatch(
  chatId: number,
  newUrls: string[],
  options: { botKey?: string; replaceStale?: boolean } = {}
): string[] {
  const botKey = options.botKey || 'default';
  const cleanNew = Array.from(new Set(newUrls.filter((u) => /^https?:\/\//i.test(u))));
  if (cleanNew.length === 0) {
    return getTelegramSession(chatId, botKey).uploadedPhotos;
  }
  const current = getTelegramSession(chatId, botKey);
  const nowIso = new Date().toISOString();
  const prevAtMs = current.latestPhotoBatchAt ? Date.parse(current.latestPhotoBatchAt) : 0;
  const isStale = !prevAtMs || Date.now() - prevAtMs > 10 * 60 * 1000;
  const shouldReplace = options.replaceStale ?? (cleanNew.length >= 2 || isStale);

  const nextUploaded = shouldReplace
    ? cleanNew
    : Array.from(new Set([...current.uploadedPhotos, ...cleanNew]));

  saveTelegramSession(
    chatId,
    {
      uploadedPhotos: nextUploaded,
      latestPhotoBatch: cleanNew,
      latestPhotoBatchAt: nowIso
    },
    botKey
  );
  return nextUploaded;
}

export async function hydrateTelegramSessionFromDb(
  chatId: number,
  botKey: string = 'default'
): Promise<TelegramChatSession> {
  const local = getTelegramSession(chatId, botKey);
  if (!hasSupabaseBackend()) return local;

  try {
    const admin = createAdminClient();
    const memKey = getMemoryKey(chatId, botKey);
    const sessionKey = getDbSessionKey(chatId, botKey);
    const mediaKey = getDbMediaKey(chatId, botKey);

    const { data: rows } = await admin
      .from('site_settings')
      .select('key, value')
      .in('key', [sessionKey, mediaKey]);

    for (const row of rows || []) {
      if (row.key === sessionKey && row.value && typeof row.value === 'object') {
        const s = row.value as Partial<TelegramChatSession>;
        const hydrated: TelegramChatSession = {
          history: Array.isArray(s.history) ? s.history.slice(-MAX_HISTORY) : [],
          summary: typeof s.summary === 'string' ? s.summary : '',
          uploadedPhotos: Array.isArray(s.uploadedPhotos) ? s.uploadedPhotos : [],
          latestPhotoBatch: Array.isArray(s.latestPhotoBatch) ? s.latestPhotoBatch : [],
          latestPhotoBatchAt: typeof s.latestPhotoBatchAt === 'string' ? s.latestPhotoBatchAt : undefined,
          voiceOnly: s.voiceOnly ?? true,
          lastItem: s.lastItem ?? null,
          updatedAt: s.updatedAt || new Date().toISOString()
        };
        memoryStore.set(memKey, hydrated);
      } else if (row.key === mediaKey && Array.isArray(row.value)) {
        const list = (row.value as unknown as UploadedMediaRecord[]).slice(0, MAX_MEDIA_ARCHIVE);
        const existing = mediaArchiveStore.get(memKey) || [];
        const seen = new Set<string>();
        const merged = [...existing, ...list].filter((entry) => {
          if (!entry?.url || seen.has(entry.url)) return false;
          seen.add(entry.url);
          return true;
        });
        mediaArchiveStore.set(memKey, merged.slice(0, MAX_MEDIA_ARCHIVE));
      }
    }
  } catch (err) {
    console.warn('[telegram-session] Could not hydrate from Supabase:', err);
  }

  return getTelegramSession(chatId, botKey);
}

export async function flushTelegramSessionToDb(chatId: number, botKey: string = 'default'): Promise<void> {
  if (!hasSupabaseBackend()) return;
  try {
    const admin = createAdminClient();
    const session = getTelegramSession(chatId, botKey);
    const media = getRecentUploadedMediaHistory(chatId, MAX_MEDIA_ARCHIVE, botKey);
    const nowIso = new Date().toISOString();

    await admin.from('site_settings').upsert([
      {
        key: getDbSessionKey(chatId, botKey),
        value: JSON.parse(JSON.stringify(session)) as Json,
        is_public: false,
        updated_at: nowIso
      },
      {
        key: getDbMediaKey(chatId, botKey),
        value: JSON.parse(JSON.stringify(media)) as Json,
        is_public: false,
        updated_at: nowIso
      }
    ]);
  } catch (err) {
    console.warn('[telegram-session] Could not flush to Supabase:', err);
  }
}
