import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Json } from '@/types/shared';

export const GHEXPLORE_BOT_SETTINGS_KEY = 'agent_hub_ghexplore_bot_config';
export const DEFAULT_GHEXPLORE_WORKSPACE_ID = 'ws_1795215650945_4666a1';
export const GHEXPLORE_ALLOWED_WORKSPACE_ALIASES = [
  'GHEXPLORE',
  'GHAEXPLORE',
  'ghexplore',
  'ghaexplore',
  'السياحة'
] as const;

export interface StoredGhexploreBotConfig {
  botToken: string;
  workspaceId: string;
  workspaceLabel: string;
  updatedAt?: string;
}

let cachedConfig: { value: StoredGhexploreBotConfig; fetchedAt: number } | null = null;

function readEnvBotToken(): string {
  return process.env.GHEXPLORE_TELEGRAM_BOT_TOKEN?.trim() || '';
}

function readEnvWorkspaceId(): string {
  return process.env.GHEXPLORE_WORKSPACE_ID?.trim() || DEFAULT_GHEXPLORE_WORKSPACE_ID;
}

export async function getResolvedGhexploreBotConfig(): Promise<StoredGhexploreBotConfig> {
  const envToken = readEnvBotToken();
  const envWorkspace = readEnvWorkspaceId();
  if (envToken) {
    return {
      botToken: envToken,
      workspaceId: envWorkspace,
      workspaceLabel: 'GHEXPLORE'
    };
  }

  if (cachedConfig && Date.now() - cachedConfig.fetchedAt < 15000) {
    return cachedConfig.value;
  }

  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', GHEXPLORE_BOT_SETTINGS_KEY)
      .maybeSingle();
    const raw = (data?.value as Partial<StoredGhexploreBotConfig> | undefined) || {};
    const val: StoredGhexploreBotConfig = {
      botToken: String(raw.botToken || '').trim(),
      workspaceId: String(raw.workspaceId || '').trim() || envWorkspace,
      workspaceLabel: String(raw.workspaceLabel || '').trim() || 'GHEXPLORE',
      updatedAt: raw.updatedAt
    };
    cachedConfig = { value: val, fetchedAt: Date.now() };
    return val;
  } catch {
    return {
      botToken: '',
      workspaceId: envWorkspace,
      workspaceLabel: 'GHEXPLORE'
    };
  }
}

export async function saveStoredGhexploreBotConfig(input: {
  botToken?: string;
  workspaceId?: string;
  workspaceLabel?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const current = await getResolvedGhexploreBotConfig();
    const nextToken =
      input.botToken !== undefined ? input.botToken.trim() : current.botToken || readEnvBotToken();
    const nextWs = input.workspaceId?.trim() || current.workspaceId || DEFAULT_GHEXPLORE_WORKSPACE_ID;
    const payload: StoredGhexploreBotConfig = {
      botToken: nextToken,
      workspaceId: nextWs,
      workspaceLabel: input.workspaceLabel?.trim() || current.workspaceLabel || 'GHEXPLORE',
      updatedAt: new Date().toISOString()
    };
    const admin = createAdminClient();
    const { error } = await admin.from('site_settings').upsert({
      key: GHEXPLORE_BOT_SETTINGS_KEY,
      value: payload as unknown as Json,
      is_public: false,
      updated_at: payload.updatedAt
    });
    if (error) return { ok: false, error: error.message };
    cachedConfig = { value: payload, fetchedAt: Date.now() };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
