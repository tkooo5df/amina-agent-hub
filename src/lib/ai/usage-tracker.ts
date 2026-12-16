import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/shared';

export type UsageServiceKind =
  | 'llm'
  | 'stt'
  | 'tts'
  | 'vision'
  | 'translation'
  | 'cloudinary'
  | 'publisher';

export interface ModelUsageBucket {
  service: UsageServiceKind;
  provider: string;
  model: string;
  callsOk: number;
  calls429: number;
  callsError: number;
  inputTokens: number;
  outputTokens: number;
  characters: number;
  bytes: number;
  totalLatencyMs: number;
  lastStatus: 'ok' | 'rate_limited' | 'error';
  lastUsedAt: string;
}

export interface UsageStoreData {
  todayDate: string;
  today: Record<string, ModelUsageBucket>;
  allTime: Record<string, ModelUsageBucket>;
}

const isVercelRuntime = () => process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

const USAGE_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'ai-usage.json'
);

function hasSupabaseBackend(): boolean {
  return Boolean(
    !isTestEnv() &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

const USAGE_SETTINGS_KEY = 'telegram_ai_usage';

function getTodayIsoDate(): string {
  return new Date().toISOString().split('T')[0];
}

function isTestEnv(): boolean {
  return process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
}

let memoryUsage: UsageStoreData | null = null;
let pendingDelta: {
  todayDate: string;
  today: Record<string, ModelUsageBucket>;
  allTime: Record<string, ModelUsageBucket>;
} | null = null;

function createEmptyStore(): UsageStoreData {
  return {
    todayDate: getTodayIsoDate(),
    today: {},
    allTime: {}
  };
}

function loadStore(): UsageStoreData {
  const currentDay = getTodayIsoDate();

  if (!memoryUsage) {
    if (!isTestEnv() && fs.existsSync(USAGE_FILE_PATH)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(USAGE_FILE_PATH, 'utf8')) as UsageStoreData;
        memoryUsage = {
          todayDate: parsed.todayDate || currentDay,
          today: parsed.today || {},
          allTime: parsed.allTime || {}
        };
      } catch {
        memoryUsage = createEmptyStore();
      }
    } else {
      memoryUsage = createEmptyStore();
    }
  }

  if (memoryUsage.todayDate !== currentDay) {
    memoryUsage.todayDate = currentDay;
    memoryUsage.today = {};
  }

  return memoryUsage;
}

function persistStore(store: UsageStoreData): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(USAGE_FILE_PATH), { recursive: true });
    fs.writeFileSync(USAGE_FILE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Non-critical telemetry persistence failure
  }
}

export function recordAiUsage(entry: {
  service: UsageServiceKind;
  provider: string;
  model: string;
  status: 'ok' | 'rate_limited' | 'error';
  inputTokens?: number;
  outputTokens?: number;
  characters?: number;
  bytes?: number;
  latencyMs?: number;
}): void {
  const store = loadStore();
  const key = `${entry.service}:${entry.provider}:${entry.model}`;
  const nowIso = new Date().toISOString();

  const applyToBucket = (map: Record<string, ModelUsageBucket>) => {
    const existing = map[key] || {
      service: entry.service,
      provider: entry.provider,
      model: entry.model,
      callsOk: 0,
      calls429: 0,
      callsError: 0,
      inputTokens: 0,
      outputTokens: 0,
      characters: 0,
      bytes: 0,
      totalLatencyMs: 0,
      lastStatus: entry.status,
      lastUsedAt: nowIso
    };

    if (entry.status === 'ok') existing.callsOk += 1;
    else if (entry.status === 'rate_limited') existing.calls429 += 1;
    else existing.callsError += 1;

    existing.inputTokens += Math.max(0, Math.round(entry.inputTokens || 0));
    existing.outputTokens += Math.max(0, Math.round(entry.outputTokens || 0));
    existing.characters += Math.max(0, Math.round(entry.characters || 0));
    existing.bytes += Math.max(0, Math.round(entry.bytes || 0));
    existing.totalLatencyMs += Math.max(0, Math.round(entry.latencyMs || 0));
    existing.lastStatus = entry.status;
    existing.lastUsedAt = nowIso;

    map[key] = existing;
  };

  applyToBucket(store.today);
  applyToBucket(store.allTime);

  const currentDay = getTodayIsoDate();
  if (!pendingDelta || pendingDelta.todayDate !== currentDay) {
    pendingDelta = { todayDate: currentDay, today: {}, allTime: {} };
  }
  applyToBucket(pendingDelta.today);
  applyToBucket(pendingDelta.allTime);

  persistStore(store);
}

function mergeUsageMaps(
  base: Record<string, ModelUsageBucket>,
  delta: Record<string, ModelUsageBucket>
): Record<string, ModelUsageBucket> {
  const merged: Record<string, ModelUsageBucket> = { ...base };
  for (const [key, inc] of Object.entries(delta)) {
    const prev = merged[key];
    if (!prev) {
      merged[key] = { ...inc };
    } else {
      merged[key] = {
        ...prev,
        callsOk: prev.callsOk + inc.callsOk,
        calls429: prev.calls429 + inc.calls429,
        callsError: prev.callsError + inc.callsError,
        inputTokens: prev.inputTokens + inc.inputTokens,
        outputTokens: prev.outputTokens + inc.outputTokens,
        characters: prev.characters + inc.characters,
        bytes: prev.bytes + inc.bytes,
        totalLatencyMs: prev.totalLatencyMs + inc.totalLatencyMs,
        lastStatus: inc.lastUsedAt >= prev.lastUsedAt ? inc.lastStatus : prev.lastStatus,
        lastUsedAt: inc.lastUsedAt >= prev.lastUsedAt ? inc.lastUsedAt : prev.lastUsedAt
      };
    }
  }
  return merged;
}

export async function hydrateAiUsageFromDb(): Promise<UsageStoreData> {
  const local = loadStore();
  if (!hasSupabaseBackend()) return local;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', USAGE_SETTINGS_KEY)
      .maybeSingle();

    if (data?.value && typeof data.value === 'object') {
      const remote = data.value as Partial<UsageStoreData>;
      const currentDay = getTodayIsoDate();
      const baseToday = remote.todayDate === currentDay ? remote.today || {} : {};
      const baseAll = remote.allTime || {};
      const deltaToday =
        pendingDelta && pendingDelta.todayDate === currentDay ? pendingDelta.today : {};
      const deltaAll = pendingDelta ? pendingDelta.allTime : {};

      memoryUsage = {
        todayDate: currentDay,
        today: mergeUsageMaps(baseToday, deltaToday),
        allTime: mergeUsageMaps(baseAll, deltaAll)
      };
    }
  } catch {
    // Non-critical telemetry hydration fallback
  }
  return loadStore();
}

export async function flushAiUsageToDb(): Promise<void> {
  if (!hasSupabaseBackend() || !pendingDelta) return;
  const deltaToFlush = pendingDelta;
  pendingDelta = null;

  try {
    const admin = createAdminClient();
    const currentDay = getTodayIsoDate();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', USAGE_SETTINGS_KEY)
      .maybeSingle();

    const remote = (data?.value as Partial<UsageStoreData> | undefined) || {};
    const baseToday = remote.todayDate === currentDay ? remote.today || {} : {};
    const baseAll = remote.allTime || {};

    const nextStore: UsageStoreData = {
      todayDate: currentDay,
      today: mergeUsageMaps(baseToday, deltaToFlush.todayDate === currentDay ? deltaToFlush.today : {}),
      allTime: mergeUsageMaps(baseAll, deltaToFlush.allTime)
    };

    memoryUsage = nextStore;
    await admin.from('site_settings').upsert({
      key: USAGE_SETTINGS_KEY,
      value: JSON.parse(JSON.stringify(nextStore)) as Json,
      is_public: false,
      updated_at: new Date().toISOString()
    });
  } catch {
    // Restore delta if flush failed
    pendingDelta = deltaToFlush;
  }
}

export function getAiUsageSnapshot(): UsageStoreData {
  const store = loadStore();
  return {
    todayDate: store.todayDate,
    today: { ...store.today },
    allTime: { ...store.allTime }
  };
}

export function resetAiUsageForTests(): void {
  memoryUsage = createEmptyStore();
  pendingDelta = null;
}
