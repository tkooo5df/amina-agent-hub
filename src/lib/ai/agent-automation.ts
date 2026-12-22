import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  ADMIN_VOICE_LLM_FALLBACKS,
  createAdminVoiceAgent
} from '@/lib/ai/admin-voice';
import { createContidigitalOnlyAgent } from '@/lib/ai/contidigital-agent';
import { createPublisherOnlyAgent, getStoredPublisherBotConfig } from '@/lib/ai/publisher-agent';
import { createSocialAnalyticsAgent } from '@/lib/ai/social-analytics-agent';
import { createSocialPageManagerAgent } from '@/lib/ai/social-page-manager-agent';
import { getEnabledProjectIdsForAgent, isAgentEnabledForProject } from '@/lib/ai/project-knowledge';
import { runWithSelfHealingRecovery, type AgentResultLike } from '@/lib/ai/resilient-runner';
import type { Json } from '@/types/shared';

export type HubAgentId =
  | 'amina'
  | 'social_page_manager'
  | 'social_analytics'
  | 'publisher_bot';

export type ScheduleIntervalPreset =
  | 'manual'
  | 'every_1h'
  | 'every_2h'
  | 'every_5h'
  | 'every_6h'
  | 'every_12h'
  | 'every_1d'
  | 'every_2d'
  | 'custom_minutes';

export type ManagedPlatform = 'facebook' | 'instagram' | 'tiktok';

export interface AgentTaskDefinition {
  id: string;
  agentId: HubAgentId;
  title: string;
  description: string;
  prompt: string;
  workspaceId?: string;
  platforms: ManagedPlatform[];
  enabled: boolean;
  schedulePreset: ScheduleIntervalPreset;
  customIntervalMinutes?: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: 'idle' | 'running' | 'ok' | 'error';
  lastSummary?: string;
  lastDurationMs?: number;
  lastScreenshots?: string[];
  notifyTelegram: boolean;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRunLogEntry {
  id: string;
  taskId: string;
  taskTitle: string;
  agentId: HubAgentId;
  workspaceId?: string;
  trigger: 'manual' | 'cron' | 'api';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'ok' | 'error';
  modelUsed?: string;
  summary: string;
  toolsUsed: string[];
  screenshots: string[];
}

export interface AgentAutomationStoreData {
  tasks: AgentTaskDefinition[];
  runLogs: AgentRunLogEntry[];
  updatedAt: string;
}

export interface AgentDirectoryEntry {
  id: HubAgentId;
  nameAr: string;
  nameFr: string;
  nameEn: string;
  roleAr: string;
  roleFr: string;
  roleEn: string;
  scopeAr: string;
  capabilitiesAr: string[];
  modelChain: readonly string[];
  supportsCopilot: boolean;
}

export const AGENT_DIRECTORY: AgentDirectoryEntry[] = [
  {
    id: 'amina',
    nameAr: 'أمينة — الوكيل الرئيسي والمنسّق',
    nameFr: 'Amina — Orchestrateur Principal',
    nameEn: 'Amina — Main Executive Orchestrator',
    roleAr:
      'العقل المركزي لكل النظام: إدارة منصة السياحة GHAEXPLORE، التنسيق مع الوكلاء المختصين، الذاكرة الدائمة، ومشاريع FBLIVE.',
    roleFr:
      'Cerveau central du système : gestion GHAEXPLORE, délégation aux agents spécialisés, mémoire et FBLIVE.',
    roleEn:
      'Central brain across tourism CRUD, specialist agent delegation, persistent memory, and FBLIVE projects.',
    scopeAr: 'كل المشاريع + منصة السياحة + تلغرام الرئيسي',
    capabilitiesAr: [
      'تسيير منتجات CONTIDIGITAL كل 5 ساعات (أرخص مورد + ربح 40% + أوصاف 3 لغات + تخمين الصور)',
      'إدارة الإقامات والأنشطة والأطباق والمسارات والحجوزات في GHAEXPLORE',
      'التنسيق وتفويض المهام لوكيل التحليلات ووكيل مسير الصفحات',
      'ذاكرة طويلة المدى وقراءة مهارات SKILL.md',
      'توليد الصور بالذكاء الاصطناعي والبحث في الويب'
    ],
    modelChain: ADMIN_VOICE_LLM_FALLBACKS,
    supportsCopilot: true
  },
  {
    id: 'social_page_manager',
    nameAr: 'وكيل مسيّر الصفحات (FB / IG / TikTok)',
    nameFr: 'Agent Gestionnaire de Pages (FB / IG / TikTok)',
    nameEn: 'Social Page Manager Agent (FB / IG / TikTok)',
    roleAr:
      'فتح جميع المنصات كل ساعتين، تفقد الإشعارات والمنشورات الجديدة، قراءة كل التعليقات والرد عليها، تقديم اقتراحات مساعدة، وتعديل البايو.',
    roleFr:
      'Ouvre Facebook, Instagram & TikTok, lit les notifications et nouveaux commentaires, répond à tous, suggère des améliorations et modifie la bio.',
    roleEn:
      'Opens FB, IG & TikTok, monitors notifications & new post comments every 2h, replies to all, gives suggestions & edits Bio.',
    scopeAr: 'كل المشاريع (فيسبوك، إنستغرام، تيكتوك) — بدون أدوات الحاسوب',
    capabilitiesAr: [
      'فتح كل المنصات والتوجه تلقائياً إلى صفحة الإشعارات',
      'فحص المنشورات الجديدة وقراءة جميع التعليقات والرد عليها كل ساعتين أو حسب الجدولة',
      'تعديل وحفظ البايو (Bio) مع التحقق من حدود الأحرف لكل منصة',
      'تقديم اقتراحات مساعدة وأفكار محتوى وقوالب ردود ذكية من ذاكرة المشروع'
    ],
    modelChain: ADMIN_VOICE_LLM_FALLBACKS,
    supportsCopilot: true
  },
  {
    id: 'social_analytics',
    nameAr: 'وكيل تحليلات السوشل ميديا',
    nameFr: 'Agent Analytique Réseaux Sociaux',
    nameEn: 'Social Media Analytics Agent',
    roleAr:
      'تحليل أرقام الصفحات والحسابات، قراءة لوحات Instagram Insights وMeta Business Suite وTikTok Studio، واقتراح خطط النمو.',
    roleFr:
      'Analyse les performances des comptes, ouvre Insights/TikTok Studio et propose des recommandations chiffrées.',
    roleEn:
      'Analyzes account & group metrics, inspects live Insights dashboards, and recommends growth actions.',
    scopeAr: 'كل المشاريع (abride، GHEXPLORE، ECOMMERCE) — بدون أدوات الحاسوب',
    capabilitiesAr: [
      'تجميع إحصائيات المجموعات والوصول ونسب النجاح عبر كل المشاريع',
      'فتح لوحات Insights (إنستغرام، فيسبوك، Meta Business، تيكتوك) بالرؤية المباشرة',
      'حفظ نقاط القياس المرجعية (Benchmarks) وتقارير Markdown'
    ],
    modelChain: ADMIN_VOICE_LLM_FALLBACKS,
    supportsCopilot: true
  },
  {
    id: 'publisher_bot',
    nameAr: 'وكيل النشر (Publisher Bot)',
    nameFr: 'Agent Publication Sociale',
    nameEn: 'Dedicated Social Publisher Agent',
    roleAr:
      'النشر المجدول والفوري في مجموعات فيسبوك والريلز ومقاطع تيكتوك وإنستغرام وMarketplace عبر 58 ولاية.',
    roleFr: 'Publication ciblée Groupes Facebook, Reels, TikTok, Instagram et Marketplace.',
    roleEn: 'Targeted publishing across Facebook Groups, Reels, TikTok, Instagram, and 58-wilaya Marketplace.',
    scopeAr: 'مشاريع النشر المحددة (abride / المشاريع المختارة) — بدون أدوات السياحة أو الحاسوب',
    capabilitiesAr: [
      'النشر في مجموعات فيسبوك المختارة مع التحقق ولقطة الشاشة',
      'نشر الريلز والفيديو المتعدد المنصات',
      'تشغيل الرد الآلي على تعليقات المجموعات والـ Marketplace'
    ],
    modelChain: ADMIN_VOICE_LLM_FALLBACKS,
    supportsCopilot: false
  }
];

const PRESET_INTERVAL_MS: Record<Exclude<ScheduleIntervalPreset, 'manual' | 'custom_minutes'>, number> = {
  every_1h: 60 * 60 * 1000,
  every_2h: 2 * 60 * 60 * 1000,
  every_5h: 5 * 60 * 60 * 1000,
  every_6h: 6 * 60 * 60 * 1000,
  every_12h: 12 * 60 * 60 * 1000,
  every_1d: 24 * 60 * 60 * 1000,
  every_2d: 48 * 60 * 60 * 1000
};

export function intervalToMs(
  preset: ScheduleIntervalPreset,
  customIntervalMinutes?: number
): number | null {
  if (preset === 'manual') return null;
  if (preset === 'custom_minutes') {
    const mins = Number(customIntervalMinutes || 0);
    if (!Number.isFinite(mins) || mins < 5) return null;
    return Math.round(mins * 60 * 1000);
  }
  return PRESET_INTERVAL_MS[preset] ?? null;
}

export function computeNextRunIso(
  preset: ScheduleIntervalPreset,
  customIntervalMinutes?: number,
  fromMs = Date.now(),
  enabled = true
): string | null {
  if (!enabled) return null;
  const ms = intervalToMs(preset, customIntervalMinutes);
  if (!ms) return null;
  return new Date(fromMs + ms).toISOString();
}

export function isTaskDue(task: AgentTaskDefinition, nowMs = Date.now()): boolean {
  if (!task.enabled) return false;
  const interval = intervalToMs(task.schedulePreset, task.customIntervalMinutes);
  if (!interval) return false;
  if (!task.nextRunAt) return true;
  const nextMs = Date.parse(task.nextRunAt);
  if (!Number.isFinite(nextMs)) return true;
  return nextMs <= nowMs;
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

const AUTOMATION_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'agent-automations.json'
);
const DB_AUTOMATION_KEY = 'agent_hub_automations';

function createDefaultTasks(nowIso: string): AgentTaskDefinition[] {
  const twoHoursLater = new Date(Date.parse(nowIso) + PRESET_INTERVAL_MS.every_2h).toISOString();
  const sixHoursLater = new Date(Date.parse(nowIso) + PRESET_INTERVAL_MS.every_6h).toISOString();
  const oneDayLater = new Date(Date.parse(nowIso) + PRESET_INTERVAL_MS.every_1d).toISOString();

  return [
    {
      id: 'task_page_manager_notifications_2h',
      agentId: 'social_page_manager',
      title: 'مراقبة الإشعارات والرد على كل التعليقات (كل ساعتين)',
      description:
        'يفتح فيسبوك وإنستغرام وتيكتوك، يتجه للإشعارات والمنشورات الجديدة، يقرأ كل التعليقات غير المجاب عنها ويرد عليها بالكامل مع تقديم اقتراحات مساعدة.',
      prompt:
        'قم الآن بفتح منصات Facebook وInstagram وTikTok عبر المتصفح، توجه إلى الإشعارات لكل منصة وتحقق من وجود منشورات جديدة أو تعليقات. اقرأ جميع التعليقات بدقة ورد على كل تعليق بأسلوب احترافي يطابق ذاكرة المشروع، ثم لخص لي ما تم الرد عليه مع أي اقتراحات مساعدة مفيدة ولقطات الشاشة.',
      workspaceId: '',
      platforms: ['facebook', 'instagram', 'tiktok'],
      enabled: true,
      schedulePreset: 'every_2h',
      nextRunAt: twoHoursLater,
      lastRunAt: null,
      lastStatus: 'idle',
      notifyTelegram: true,
      isDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'task_page_manager_bio_audit',
      agentId: 'social_page_manager',
      title: 'مراجعة وتعديل البايو + اقتراحات تحسين الصفحات',
      description:
        'يفحص البايو الحالي في صفحات فيسبوك وإنستغرام وتيكتوك ويقترح أو يطبّق بايو أقوى مع دعوة واضحة للتواصل وروابط المشروع.',
      prompt:
        'افحص البايو (Bio) الحالي لحسابات Facebook وInstagram وTikTok الخاصة بالمشروع، قارنه بمعلومات المشروع في الذاكرة، اقترح 3 صيغ احترافية للبايو ضمن حد الأحرف المسموح لكل منصة، وزوّدني باقتراحات مساعدة لتحسين مظهر الصفحات.',
      workspaceId: '',
      platforms: ['facebook', 'instagram', 'tiktok'],
      enabled: true,
      schedulePreset: 'manual',
      nextRunAt: null,
      lastRunAt: null,
      lastStatus: 'idle',
      notifyTelegram: false,
      isDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'task_social_analytics_daily',
      agentId: 'social_analytics',
      title: 'تقرير تحليلات السوشل ميديا لكل المشاريع (يومي)',
      description:
        'يحلل أرقام كل المشاريع (abride وGHEXPLORE وECOMMERCE) ويتفقد لوحات Insights لحسابات إنستغرام وفيسبوك وتيكتوك ويقترح تحسينات.',
      prompt:
        'حلل أرقام وإحصائيات كل المشاريع المتاحة في السوشل ميديا، افتح لوحات التحليلات المتاحة، واحفظ أهم المؤشرات (Benchmarks) مع نصائح عملية لزيادة الوصول والتفاعل.',
      workspaceId: '',
      platforms: ['facebook', 'instagram', 'tiktok'],
      enabled: false,
      schedulePreset: 'every_1d',
      nextRunAt: oneDayLater,
      lastRunAt: null,
      lastStatus: 'idle',
      notifyTelegram: true,
      isDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'task_amina_operations_6h',
      agentId: 'amina',
      title: 'مراجعة حالة المشاريع والحجوزات المعلقة (كل 6 ساعات)',
      description:
        'أمينة تراجع الحجوزات المعلقة وإيصالات الدفع في GHAEXPLORE وحالة النشر في كل مساحات FBLIVE وترفع ملخصاً فورياً.',
      prompt:
        'تفقد حالة النظام بالكامل عبر getAllSystemData: راجع الحجوزات المعلقة والإيصالات في GHAEXPLORE وحالة مساحات FBLIVE، وأعطني ملخصاً مركزاً بأهم ما يحتاج تدخل فوري.',
      workspaceId: '',
      platforms: ['facebook'],
      enabled: false,
      schedulePreset: 'every_6h',
      nextRunAt: sixHoursLater,
      lastRunAt: null,
      lastStatus: 'idle',
      notifyTelegram: true,
      isDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    {
      id: 'task_amina_contidigital_products_5h',
      agentId: 'amina',
      title: 'مسير منتجات CONTIDIGITAL الذكي — الوكيل AMINE (كل 5 ساعات)',
      description:
        'الوكيل AMINE يقارن كل الموردين، يربط أرخص العروض المتوفرة بربح +60%، يحدّث المخزون، يكتب الأوصاف بكل اللغات (AR/FR/EN) مع خاص/عام والمدة، ويرتب العروض حسب المدة ونوع الحساب، ويخمّن صور المنتجات ويرفع التقرير لتيليغرام.',
      prompt:
        'قم الآن بتشغيل مسير المنتجات بالذكاء الاصطناعي لمتجر CONTIDIGITAL عبر أداة contiAiProductManager (action: "run", dryRun: false). تأكد من مقارنة الموردين، ربط أرخص العروض المتاحة بهامش ربح 60%، تحديث المخزون، ترتيب العروض حسب المدة وخاص/عام، كتابة الأوصاف باللغات الثلاث وتخمين الصور الناقصة، ثم قدّم ملخصاً منظماً بالنتائج.',
      workspaceId: 'contidigital',
      platforms: [],
      enabled: true,
      schedulePreset: 'every_5h',
      nextRunAt: new Date(Date.parse(nowIso) + PRESET_INTERVAL_MS.every_5h).toISOString(),
      lastRunAt: null,
      lastStatus: 'idle',
      notifyTelegram: true,
      isDefault: true,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];
}

let automationCache: AgentAutomationStoreData | null = null;
const runningTaskIds = new Set<string>();

function createInitialAutomationStore(): AgentAutomationStoreData {
  const nowIso = new Date().toISOString();
  return {
    tasks: createDefaultTasks(nowIso),
    runLogs: [],
    updatedAt: nowIso
  };
}

function normalizeTask(raw: Partial<AgentTaskDefinition>, fallbackIso: string): AgentTaskDefinition {
  const preset: ScheduleIntervalPreset =
    raw.schedulePreset &&
    [
      'manual',
      'every_1h',
      'every_2h',
      'every_5h',
      'every_6h',
      'every_12h',
      'every_1d',
      'every_2d',
      'custom_minutes'
    ].includes(raw.schedulePreset)
      ? raw.schedulePreset
      : 'manual';
  const enabled = raw.enabled !== false;
  const customMins =
    preset === 'custom_minutes' && Number.isFinite(Number(raw.customIntervalMinutes))
      ? Math.max(5, Math.round(Number(raw.customIntervalMinutes)))
      : undefined;

  const platformsRaw = Array.isArray(raw.platforms) ? raw.platforms : ['facebook', 'instagram', 'tiktok'];
  const platforms = platformsRaw.filter(
    (p): p is ManagedPlatform => p === 'facebook' || p === 'instagram' || p === 'tiktok'
  );

  const nextRunAt =
    preset === 'manual' || !enabled
      ? null
      : typeof raw.nextRunAt === 'string' && raw.nextRunAt
        ? raw.nextRunAt
        : computeNextRunIso(preset, customMins, Date.now(), enabled);

  return {
    id: String(raw.id || `task_${crypto.randomBytes(5).toString('hex')}`),
    agentId:
      raw.agentId &&
      ['amina', 'social_page_manager', 'social_analytics', 'publisher_bot'].includes(raw.agentId)
        ? raw.agentId
        : 'social_page_manager',
    title: String(raw.title || 'مهمة وكيل').trim(),
    description: String(raw.description || '').trim(),
    prompt: String(raw.prompt || '').trim(),
    workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId.trim() : '',
    platforms: platforms.length > 0 ? platforms : ['facebook', 'instagram', 'tiktok'],
    enabled,
    schedulePreset: preset,
    ...(customMins ? { customIntervalMinutes: customMins } : {}),
    nextRunAt,
    lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : null,
    lastStatus:
      raw.lastStatus === 'running' || raw.lastStatus === 'ok' || raw.lastStatus === 'error'
        ? raw.lastStatus
        : 'idle',
    ...(raw.lastSummary ? { lastSummary: String(raw.lastSummary) } : {}),
    ...(typeof raw.lastDurationMs === 'number' ? { lastDurationMs: raw.lastDurationMs } : {}),
    ...(Array.isArray(raw.lastScreenshots)
      ? { lastScreenshots: raw.lastScreenshots.filter((u) => typeof u === 'string').slice(0, 6) }
      : {}),
    notifyTelegram: Boolean(raw.notifyTelegram),
    ...(raw.isDefault ? { isDefault: true } : {}),
    createdAt: String(raw.createdAt || fallbackIso),
    updatedAt: String(raw.updatedAt || fallbackIso)
  };
}

function normalizeAutomationStore(
  raw: Partial<AgentAutomationStoreData>
): AgentAutomationStoreData {
  const base = createInitialAutomationStore();
  let tasks = Array.isArray(raw.tasks)
    ? raw.tasks
        .filter((t) => t && typeof t.title === 'string' && typeof t.prompt === 'string')
        .map((t) => normalizeTask(t, base.updatedAt))
    : base.tasks;

  // Ensure new built-in default tasks (like CONTIDIGITAL 5h AI Product Manager) exist
  for (const defTask of base.tasks) {
    if (!tasks.some((t) => t.id === defTask.id)) {
      tasks = [...tasks, defTask];
    }
  }

  const runLogs = Array.isArray(raw.runLogs)
    ? raw.runLogs.slice(-50)
    : [];

  return {
    tasks,
    runLogs,
    updatedAt: String(raw.updatedAt || base.updatedAt)
  };
}

function loadStoreFromDisk(): AgentAutomationStoreData {
  if (automationCache) return automationCache;
  if (!isTestEnv() && fs.existsSync(AUTOMATION_FILE_PATH)) {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(AUTOMATION_FILE_PATH, 'utf8')
      ) as Partial<AgentAutomationStoreData>;
      automationCache = normalizeAutomationStore(parsed);
      return automationCache;
    } catch {
      // ignore invalid JSON
    }
  }
  automationCache = createInitialAutomationStore();
  return automationCache;
}

function persistStoreToDisk(store: AgentAutomationStoreData): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(AUTOMATION_FILE_PATH), { recursive: true });
    fs.writeFileSync(AUTOMATION_FILE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.warn('[agent-automation] Disk write failed:', err);
  }
}

export function resetAutomationStoreForTests(): void {
  automationCache = createInitialAutomationStore();
  runningTaskIds.clear();
}

export async function hydrateAgentAutomationStore(): Promise<AgentAutomationStoreData> {
  const local = loadStoreFromDisk();
  if (!hasSupabaseBackend()) return local;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', DB_AUTOMATION_KEY)
      .maybeSingle();
    if (data?.value && typeof data.value === 'object') {
      const remote = normalizeAutomationStore(data.value as Partial<AgentAutomationStoreData>);
      if (!local.updatedAt || remote.updatedAt >= local.updatedAt) {
        automationCache = remote;
        persistStoreToDisk(remote);
      }
    }
  } catch (err) {
    console.warn('[agent-automation] Supabase hydrate skipped:', err);
  }
  return automationCache || local;
}

async function saveAutomationStore(
  next: AgentAutomationStoreData
): Promise<AgentAutomationStoreData> {
  const stamped: AgentAutomationStoreData = {
    ...next,
    runLogs: next.runLogs.slice(-50),
    updatedAt: new Date().toISOString()
  };
  automationCache = stamped;
  persistStoreToDisk(stamped);
  if (hasSupabaseBackend()) {
    try {
      const admin = createAdminClient();
      await admin.from('site_settings').upsert({
        key: DB_AUTOMATION_KEY,
        value: JSON.parse(JSON.stringify(stamped)) as Json,
        is_public: false,
        updated_at: stamped.updatedAt
      });
    } catch (err) {
      console.warn('[agent-automation] Supabase save failed:', err);
    }
  }
  return stamped;
}

export async function getAgentAutomationSnapshot() {
  const store = await hydrateAgentAutomationStore();
  return {
    agents: AGENT_DIRECTORY,
    tasks: store.tasks,
    runLogs: [...store.runLogs].reverse(),
    updatedAt: store.updatedAt
  };
}

export async function upsertAgentTask(input: {
  id?: string;
  agentId: HubAgentId;
  title: string;
  description?: string;
  prompt: string;
  workspaceId?: string;
  platforms?: ManagedPlatform[];
  enabled?: boolean;
  schedulePreset: ScheduleIntervalPreset;
  customIntervalMinutes?: number;
  notifyTelegram?: boolean;
}): Promise<{ ok: boolean; task: AgentTaskDefinition; tasks: AgentTaskDefinition[] }> {
  const store = await hydrateAgentAutomationStore();
  const nowIso = new Date().toISOString();
  const existing = input.id ? store.tasks.find((t) => t.id === input.id) : undefined;
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true;
  const preset = input.schedulePreset;
  const customMins =
    preset === 'custom_minutes'
      ? Math.max(5, Math.round(Number(input.customIntervalMinutes || existing?.customIntervalMinutes || 60)))
      : undefined;

  const shouldResetNextRun =
    !existing ||
    existing.schedulePreset !== preset ||
    existing.customIntervalMinutes !== customMins ||
    existing.enabled !== enabled;

  const task = normalizeTask(
    {
      ...existing,
      id: existing?.id || `task_${crypto.randomBytes(5).toString('hex')}`,
      agentId: input.agentId,
      title: input.title,
      description: input.description ?? existing?.description ?? '',
      prompt: input.prompt,
      workspaceId: input.workspaceId ?? existing?.workspaceId ?? '',
      platforms: input.platforms ?? existing?.platforms ?? ['facebook', 'instagram', 'tiktok'],
      enabled,
      schedulePreset: preset,
      customIntervalMinutes: customMins,
      nextRunAt: shouldResetNextRun
        ? computeNextRunIso(preset, customMins, Date.now(), enabled)
        : existing?.nextRunAt ?? null,
      notifyTelegram:
        input.notifyTelegram !== undefined
          ? Boolean(input.notifyTelegram)
          : existing?.notifyTelegram ?? false,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso
    },
    nowIso
  );

  const nextTasks = existing
    ? store.tasks.map((t) => (t.id === existing.id ? task : t))
    : [task, ...store.tasks];

  const saved = await saveAutomationStore({
    ...store,
    tasks: nextTasks
  });

  return { ok: true, task, tasks: saved.tasks };
}

export async function toggleAgentTask(
  taskId: string,
  enabled: boolean
): Promise<{ ok: boolean; task?: AgentTaskDefinition; tasks: AgentTaskDefinition[]; error?: string }> {
  const store = await hydrateAgentAutomationStore();
  const existing = store.tasks.find((t) => t.id === taskId);
  if (!existing) {
    return { ok: false, tasks: store.tasks, error: 'Task not found' };
  }
  const nowIso = new Date().toISOString();
  const updated: AgentTaskDefinition = {
    ...existing,
    enabled,
    nextRunAt: computeNextRunIso(existing.schedulePreset, existing.customIntervalMinutes, Date.now(), enabled),
    updatedAt: nowIso
  };
  const saved = await saveAutomationStore({
    ...store,
    tasks: store.tasks.map((t) => (t.id === taskId ? updated : t))
  });
  return { ok: true, task: updated, tasks: saved.tasks };
}

export async function deleteAgentTask(
  taskId: string
): Promise<{ ok: boolean; tasks: AgentTaskDefinition[] }> {
  const store = await hydrateAgentAutomationStore();
  const saved = await saveAutomationStore({
    ...store,
    tasks: store.tasks.filter((t) => t.id !== taskId)
  });
  return { ok: true, tasks: saved.tasks };
}

async function sendOwnerTelegramCronReport(input: {
  task: AgentTaskDefinition;
  status: 'ok' | 'error';
  summary: string;
  screenshots: string[];
}) {
  const ws = (input.task.workspaceId || '').trim().toLowerCase();
  // Strictly isolate @digitmine_bot (TELEGRAM_BOT_TOKEN) to CONTIDIGITAL tasks only
  const token =
    ws === 'contidigital'
      ? process.env.TELEGRAM_BOT_TOKEN?.trim()
      : ws === 'ws_1795215650945_4666a1' || ws === 'ghexplore'
        ? process.env.GHEXPLORE_TELEGRAM_BOT_TOKEN?.trim()
        : ws === 'default' || ws === 'abride'
          ? process.env.PUBLISHER_TELEGRAM_BOT_TOKEN?.trim()
          : process.env.GHEXPLORE_TELEGRAM_BOT_TOKEN?.trim() ||
            process.env.PUBLISHER_TELEGRAM_BOT_TOKEN?.trim();
  const adminIds = (process.env.TELEGRAM_ADMIN_CHAT_ID || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const chatId = adminIds[0];
  if (!token || !chatId) return;

  const icon = input.status === 'ok' ? '🤖' : '⚠️';
  const bodyText = `${icon} [أتمتة: ${input.task.title}]\n\n${input.summary.slice(0, 3200)}`;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: bodyText,
        disable_web_page_preview: true
      }),
      signal: AbortSignal.timeout(10000)
    });

    for (const shot of input.screenshots.slice(0, 2)) {
      await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          photo: shot,
          caption: `لقطة شاشة: ${input.task.title}`
        }),
        signal: AbortSignal.timeout(10000)
      }).catch(() => null);
    }
  } catch (err) {
    console.warn('[agent-automation] Telegram report failed:', err);
  }
}

export async function runAgentTaskById(
  taskId: string,
  options: {
    trigger?: 'manual' | 'cron' | 'api';
    locale?: 'ar' | 'fr' | 'en';
    overrideWorkspaceId?: string;
    overridePrompt?: string;
  } = {}
): Promise<{
  ok: boolean;
  task?: AgentTaskDefinition;
  log?: AgentRunLogEntry;
  error?: string;
}> {
  if (runningTaskIds.has(taskId)) {
    return { ok: false, error: 'Task is already running' };
  }
  const store = await hydrateAgentAutomationStore();
  const target = store.tasks.find((t) => t.id === taskId);
  if (!target) {
    return { ok: false, error: 'Task not found' };
  }

  runningTaskIds.add(taskId);
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const trigger = options.trigger || 'manual';
  const locale = options.locale || 'ar';
  const workspaceId = (options.overrideWorkspaceId ?? target.workspaceId ?? '').trim();

  if (workspaceId && !(await isAgentEnabledForProject(target.agentId, workspaceId))) {
    runningTaskIds.delete(taskId);
    const errMsg = `الوكيل "${target.agentId}" مُزال/معطّل حالياً من إعدادات المشروع "${workspaceId}". قم بإضافته في إعدادات المشروع أولاً.`;
    return { ok: false, error: errMsg };
  }

  const enabledProjectsList = await getEnabledProjectIdsForAgent(target.agentId);
  const promptBase = (options.overridePrompt || target.prompt).trim();
  const platformsNote = target.platforms.length > 0 ? `[Target Platforms: ${target.platforms.join(', ')}] ` : '';
  const wsNote = workspaceId
    ? `[Active Project ID: ${workspaceId}] `
    : `[Enabled Projects ONLY for this agent: ${enabledProjectsList.join(', ') || 'none'}] `;
  const fullPrompt = `${wsNote}${platformsNote}${promptBase}`;

  await saveAutomationStore({
    ...store,
    tasks: store.tasks.map((t) =>
      t.id === taskId ? { ...t, lastStatus: 'running', updatedAt: startedAt } : t
    )
  });

  try {
    const toolsUsedSet = new Set<string>();
    const screenshots: string[] = [];
    const actor = `${trigger}:${target.agentId}`;
    const pubCfg =
      target.agentId === 'publisher_bot'
        ? await getStoredPublisherBotConfig().catch(() => null)
        : null;

    const runOut = await runWithSelfHealingRecovery<AgentResultLike>({
      models: ADMIN_VOICE_LLM_FALLBACKS,
      maxRecoveryAttempts: 2,
      runModelAttempt: async ({ modelId, recoveryInstruction }) => {
        const promptToSend = recoveryInstruction
          ? `${fullPrompt}\n\n${recoveryInstruction}`
          : fullPrompt;

        if (target.agentId === 'social_page_manager') {
          const agent = createSocialPageManagerAgent({ defaultActor: actor, modelId });
          return (await agent.generate({
            messages: [{ role: 'user', content: promptToSend }],
            options: {
              locale,
              actor,
              defaultWorkspaceId: workspaceId || undefined,
              sessionNote: `Automated Task "${target.title}" (${trigger})`
            }
          })) as unknown as AgentResultLike;
        }
        if (target.agentId === 'social_analytics') {
          const agent = createSocialAnalyticsAgent({ defaultActor: actor, modelId });
          return (await agent.generate({
            messages: [{ role: 'user', content: promptToSend }],
            options: {
              locale,
              actor,
              defaultWorkspaceId: workspaceId || undefined,
              sessionNote: `Automated Task "${target.title}" (${trigger})`
            }
          })) as unknown as AgentResultLike;
        }
        if (target.agentId === 'publisher_bot') {
          const agent = createPublisherOnlyAgent({
            defaultActor: actor,
            modelId,
            defaultWorkspaceId: workspaceId || pubCfg?.defaultWorkspaceId || 'default',
            workspaceLabel: pubCfg?.workspaceLabel || 'abride'
          });
          return (await agent.generate({
            messages: [{ role: 'user', content: promptToSend }],
            options: {
              locale,
              actor,
              defaultWorkspaceId: workspaceId || pubCfg?.defaultWorkspaceId || 'default'
            }
          })) as unknown as AgentResultLike;
        }
        if (target.agentId === 'amina' && workspaceId === 'contidigital') {
          const agent = createContidigitalOnlyAgent({ defaultActor: actor, modelId });
          return (await agent.generate({
            messages: [{ role: 'user', content: promptToSend }],
            options: {
              locale,
              actor,
              sessionNote: `Automated Task "${target.title}" (${trigger})`
            }
          })) as unknown as AgentResultLike;
        }
        const agent = createAdminVoiceAgent({ defaultActor: actor, modelId });
        return (await agent.generate({
          messages: [{ role: 'user', content: promptToSend }],
          options: {
            locale,
            actor,
            defaultWorkspaceId: workspaceId || undefined,
            sessionNote: `Automated Task "${target.title}" (${trigger})`
          }
        })) as unknown as AgentResultLike;
      }
    });

    const modelUsed = runOut.modelUsed;
    const generatedText = String(runOut.result.text || '').trim() || 'تم تنفيذ المهمة بنجاح.';
    const recoveryPrefix =
      runOut.attempts > 1
        ? `[Auto-Recovery x${runOut.attempts}${runOut.recovered ? ' ✓' : ''}] `
        : '';

    for (const step of runOut.result.steps || []) {
      for (const tc of step.toolCalls || []) {
        toolsUsedSet.add(tc.toolName);
      }
      for (const tr of step.toolResults || []) {
        toolsUsedSet.add(tr.toolName);
        const out = tr.output as Record<string, unknown> | undefined;
        if (!out) continue;
        if (typeof out.screenshotUrl === 'string' && /^https?:\/\//i.test(out.screenshotUrl)) {
          screenshots.push(out.screenshotUrl);
        }
        if (typeof out.proofScreenshotUrl === 'string' && /^https?:\/\//i.test(out.proofScreenshotUrl)) {
          screenshots.push(out.proofScreenshotUrl);
        }
        if (Array.isArray(out.screenshots)) {
          for (const s of out.screenshots) {
            if (typeof s === 'string' && /^https?:\/\//i.test(s)) {
              screenshots.push(s);
            }
          }
        }
      }
    }

    const finishedAtMs = Date.now();
    const finishedAt = new Date(finishedAtMs).toISOString();
    const durationMs = finishedAtMs - startedAtMs;
    const status: 'ok' | 'error' = runOut.diagnosis.hasRecoverableFailure && !runOut.recovered ? 'error' : 'ok';
    const summary = `${recoveryPrefix}${generatedText}`;
    const uniqueShots = Array.from(new Set(screenshots)).slice(0, 6);
    const toolsUsed = Array.from(toolsUsedSet);

    const latestStore = await hydrateAgentAutomationStore();
    const latestTask = latestStore.tasks.find((t) => t.id === taskId) || target;
    const updatedTask: AgentTaskDefinition = {
      ...latestTask,
      lastRunAt: finishedAt,
      nextRunAt: computeNextRunIso(
        latestTask.schedulePreset,
        latestTask.customIntervalMinutes,
        finishedAtMs,
        latestTask.enabled
      ),
      lastStatus: status,
      lastSummary: summary.slice(0, 1200),
      lastDurationMs: durationMs,
      lastScreenshots: uniqueShots,
      updatedAt: finishedAt
    };

    const log: AgentRunLogEntry = {
      id: `run_${crypto.randomBytes(5).toString('hex')}`,
      taskId: updatedTask.id,
      taskTitle: updatedTask.title,
      agentId: updatedTask.agentId,
      workspaceId: workspaceId || undefined,
      trigger,
      startedAt,
      finishedAt,
      durationMs,
      status,
      modelUsed,
      summary: summary.slice(0, 1500),
      toolsUsed,
      screenshots: uniqueShots
    };

    await saveAutomationStore({
      ...latestStore,
      tasks: latestStore.tasks.map((t) => (t.id === taskId ? updatedTask : t)),
      runLogs: [...latestStore.runLogs, log]
    });

    if (trigger === 'cron' && updatedTask.notifyTelegram) {
      await sendOwnerTelegramCronReport({
        task: updatedTask,
        status,
        summary,
        screenshots: uniqueShots
      });
    }

    return { ok: status === 'ok', task: updatedTask, log, ...(status === 'error' ? { error: summary } : {}) };
  } finally {
    runningTaskIds.delete(taskId);
  }
}

export async function runDueAutomatedTasks(options: {
  trigger?: 'cron' | 'api';
  maxTasks?: number;
} = {}): Promise<{
  ok: boolean;
  checkedCount: number;
  dueCount: number;
  executed: Array<{ taskId: string; title: string; ok: boolean; error?: string }>;
}> {
  const store = await hydrateAgentAutomationStore();
  const nowMs = Date.now();
  const dueTasks = store.tasks.filter((t) => isTaskDue(t, nowMs)).slice(0, options.maxTasks || 4);
  const executed: Array<{ taskId: string; title: string; ok: boolean; error?: string }> = [];

  for (const task of dueTasks) {
    const res = await runAgentTaskById(task.id, { trigger: options.trigger || 'cron' });
    executed.push({
      taskId: task.id,
      title: task.title,
      ok: res.ok,
      ...(res.error ? { error: res.error } : {})
    });
  }

  return {
    ok: true,
    checkedCount: store.tasks.length,
    dueCount: dueTasks.length,
    executed
  };
}
