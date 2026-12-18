import 'server-only';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tool } from 'ai';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import type { PublisherWorkspaceInfo } from '@/lib/ai/publisher-client';
import type { Json } from '@/types/shared';

export type ProjectAgentId =
  | 'amina'
  | 'social_page_manager'
  | 'social_analytics'
  | 'publisher_bot';

export const ALL_PROJECT_AGENT_IDS: ProjectAgentId[] = [
  'amina',
  'social_page_manager',
  'social_analytics',
  'publisher_bot'
];

export interface ProjectAgentSetting {
  enabled: boolean;
  notes?: string;
  updatedAt?: string;
}

export interface ProjectProfile {
  workspaceId: string;
  name: string;
  description: string;
  domainUrl: string;
  audience: string;
  tone: string;
  contacts: string;
  productsOrServices: string;
  publishingRules: string;
  memorySummary: string;
  customInstructions: string;
  enabledAgents: ProjectAgentId[];
  agentSettings: Partial<Record<ProjectAgentId, ProjectAgentSetting>>;
  updatedAt: string;
}

export interface AgentSkillDoc {
  id: string;
  slug: string;
  name: string;
  description: string;
  scope: 'global' | 'project';
  workspaceId?: string;
  enabled: boolean;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectKnowledgeStoreData {
  customGlobalInstructions: string;
  projects: Record<string, ProjectProfile>;
  skills: AgentSkillDoc[];
  updatedAt: string;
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

const KNOWLEDGE_FILE_PATH = path.resolve(
  isVercelRuntime() ? os.tmpdir() : path.resolve(process.cwd(), '.data'),
  'project-knowledge.json'
);
const DB_KNOWLEDGE_KEY = 'agent_hub_project_knowledge';

const DEFAULT_SEED_PROJECTS: Record<
  string,
  Omit<ProjectProfile, 'updatedAt' | 'enabledAgents' | 'agentSettings'>
> = {
  default: {
    workspaceId: 'default',
    name: 'abride',
    description: 'تطبيق abride للنقل والتوصيل والخدمات في الجزائر.',
    domainUrl: 'https://abride.online',
    audience: 'السائقون، الزبائن، المسافرون، ومستخدمو خدمات النقل والتوصيل في الجزائر.',
    tone: 'دارجة جزائرية حيوية وواضحة ومقنعة مع لمسة فرنسية خفيفة عند الحاجة.',
    contacts: '',
    productsOrServices: 'رحلات VTC، نقل بين الولايات، توصيل الطلبات، وحجز السائقين عبر التطبيق.',
    publishingRules:
      'ركز على وضوح العرض، السعر أو الفائدة المباشرة، ودعوة واضحة للتواصل أو تحميل التطبيق مع الالتزام بالكابشن المعتمد من البوس أمين.',
    memorySummary:
      'مشروع abride هو مساحة العمل الرئيسية (id=default) لتطبيق النقل والتوصيل، وله مجموعات فيسبوك ومنصات تيك توك وإنستغرام.',
    customInstructions:
      'عند العمل على مشروع abride: خاطب السائقين والمسافرين بأسلوب جزائري عملي ومباشر، وتأكد من مطابقة الكابشن والوسائط قبل النشر.'
  },
  ws_1795215650945_4666a1: {
    workspaceId: 'ws_1795215650945_4666a1',
    name: 'GHEXPLORE',
    description: 'منصة GHAEXPLORE للسياحة والأصالة في غرداية ووادي ميزاب.',
    domainUrl: 'https://ghaexplore.vercel.app',
    audience: 'السياح الجزائريون والأجانب، العائلات، ومحبو التراث والصحراء والقصور في غرداية.',
    tone: 'دارجة جزائرية راقية ودافئة (أو فرنسية/إنجليزية سياحية أنيقة) تبرز الأصالة والضيافة.',
    contacts: '',
    productsOrServices:
      'إقامات تقليدية، دور ضيافة، مخيمات صحراوية، أنشطة سياحية، أطباق تقليدية، ومسارات ومرشدون سياحيون في غرداية.',
    publishingRules:
      'احترم الأسعار بالدينار الجزائري، تأكد من جودة الصور وخلوها من الصور المؤقتة sample.jpg، ولا تنشر أي عرض دون اعتماد الوصف.',
    memorySummary:
      'مشروع GHEXPLORE مرتبط بقاعدة بيانات منصة السياحة GHAEXPLORE وبنشر العروض السياحية على السوشيال ميديا ومجموعات فيسبوك.',
    customInstructions:
      'عند العمل على GHEXPLORE: اربط العروض السياحية بروابط المنصة الصحيحة، وتأكد من وضوح الأسعار والعمولة والصور قبل النشر.'
  },
  ws_1795293458024_91bbab: {
    workspaceId: 'ws_1795293458024_91bbab',
    name: 'ECOMMERCE',
    description: 'متجر ومشروع التجارة الإلكترونية (ECOMMERCE).',
    domainUrl: '',
    audience: 'المتسوقون عبر الإنترنت في 58 ولاية جزائرية.',
    tone: 'أسلوب تسويقي جزائري مقنع يبرز السعر وجودة المنتج والتوصيل السريع.',
    contacts: '',
    productsOrServices: 'منتجات تجارية متنوعة مع النشر عبر Facebook Marketplace والمجموعات والريلز.',
    publishingRules:
      'اذكر السعر بوضوح، حالة المنتج، وتفاصيل التوصيل عبر الولايات (58 ولاية)، واستخدم Marketplace والمجموعات بدقة.',
    memorySummary:
      'مساحة عمل ECOMMERCE مخصصة للتجارة الإلكترونية وحملات Facebook Marketplace والمجموعات والمنشورات القصيرة.',
    customInstructions:
      'عند العمل على ECOMMERCE: جهّز تفاصيل المنتج (السعر، الولاية، الوصف، الصور) بوضوح قبل النشر في Marketplace أو المجموعات.'
  },
  contidigital: {
    workspaceId: 'contidigital',
    name: 'CONTIDIGITAL (Vault Digital Lux)',
    description: 'متجر CONTIDIGITAL للاشتراكات الرقمية والألعاب والأدوات الذكية في الجزائر والخارج.',
    domainUrl: 'https://www.contidigital.online',
    audience: 'العملاء واللاعبون وصناع المحتوى والمطورون في الجزائر والعالم.',
    tone: 'دارجة جزائرية راقية وواضحة أو عربية فصحى سلسة / فرنسية / إنجليزية عند الحاجة، مع تركيز على الموثوقية والتسليم الفوري.',
    contacts: 'https://www.contidigital.online/support',
    productsOrServices: 'Netflix 4K, ChatGPT Plus, Gemini Advanced, Canva Pro, CapCut Pro, Spotify, Microsoft Office 365, IPTV, Steam, PlayStation, Xbox.',
    publishingRules: 'تدوير جميع الأسعار بالدينار الجزائري للوحدة (مضاعفات 50 دج)، عدم احتساب الطلبات غير المدفوعة في التحاليل والمحاسبة، وإرفاق اسم العميل والسعر والمنتج مع لقطات الإثبات.',
    memorySummary: 'متجر CONTIDIGITAL مربوط مباشرة بوكيل أمينة عبر External Agent Bridge لقراءة والرد على المحادثات، تحليل لقطات العملاء، مقارنة الموردين الـ19، المحاسبة، الإعلانات، الموظفين، وسعر الصرف.',
    customInstructions:
      'عند إدارة CONTIDIGITAL: استخدم أدوات conti* مباشرة لقراءة المحادثات والرد عليها، تحليل لقطات شاشة العملاء وإرفاق السعر والمنتج، مقارنة الموردين، إدارة الموظفين والصلاحيات، متابعة المحاسبة والإعلانات، وتحديث سعر الصرف.'
  }
};

let knowledgeCache: ProjectKnowledgeStoreData | null = null;

function isValidProjectAgentId(val: unknown): val is ProjectAgentId {
  return (
    val === 'amina' ||
    val === 'social_page_manager' ||
    val === 'social_analytics' ||
    val === 'publisher_bot'
  );
}

function buildNormalizedAgentState(
  rawEnabled: unknown,
  rawSettings: unknown,
  fallbackAgents: ProjectAgentId[] = ALL_PROJECT_AGENT_IDS,
  fallbackSettings: Partial<Record<ProjectAgentId, ProjectAgentSetting>> = {}
): {
  enabledAgents: ProjectAgentId[];
  agentSettings: Partial<Record<ProjectAgentId, ProjectAgentSetting>>;
} {
  const enabledAgents = Array.isArray(rawEnabled)
    ? Array.from(new Set(rawEnabled.filter(isValidProjectAgentId)))
    : [...fallbackAgents];

  const srcSettings =
    rawSettings && typeof rawSettings === 'object'
      ? (rawSettings as Record<string, unknown>)
      : {};
  const agentSettings: Partial<Record<ProjectAgentId, ProjectAgentSetting>> = {};

  for (const agId of ALL_PROJECT_AGENT_IDS) {
    const prev = fallbackSettings[agId];
    const incoming =
      srcSettings[agId] && typeof srcSettings[agId] === 'object'
        ? (srcSettings[agId] as Partial<ProjectAgentSetting>)
        : undefined;
    const isEnabled = enabledAgents.includes(agId);
    const notes =
      incoming?.notes !== undefined
        ? String(incoming.notes).trim()
        : prev?.notes;
    agentSettings[agId] = {
      enabled: isEnabled,
      ...(notes ? { notes } : {}),
      ...(incoming?.updatedAt || prev?.updatedAt
        ? { updatedAt: String(incoming?.updatedAt || prev?.updatedAt) }
        : {})
    };
  }

  return { enabledAgents, agentSettings };
}

function createInitialStore(): ProjectKnowledgeStoreData {
  const now = new Date().toISOString();
  const projects: Record<string, ProjectProfile> = {};
  for (const [id, seed] of Object.entries(DEFAULT_SEED_PROJECTS)) {
    const { enabledAgents, agentSettings } = buildNormalizedAgentState(undefined, undefined);
    projects[id] = {
      ...seed,
      enabledAgents,
      agentSettings,
      updatedAt: now
    };
  }
  return {
    customGlobalInstructions: '',
    projects,
    skills: [],
    updatedAt: now
  };
}

function normalizeStore(raw: Partial<ProjectKnowledgeStoreData> | null | undefined): ProjectKnowledgeStoreData {
  const base = createInitialStore();
  if (!raw || typeof raw !== 'object') return base;
  const projects: Record<string, ProjectProfile> = { ...base.projects };
  if (raw.projects && typeof raw.projects === 'object') {
    for (const [id, p] of Object.entries(raw.projects)) {
      if (!p || typeof p !== 'object') continue;
      const cleanId = String(p.workspaceId || id).trim();
      if (!cleanId) continue;
      const existing = projects[cleanId];
      const { enabledAgents, agentSettings } = buildNormalizedAgentState(
        p.enabledAgents,
        p.agentSettings,
        existing?.enabledAgents || ALL_PROJECT_AGENT_IDS,
        existing?.agentSettings || {}
      );
      projects[cleanId] = {
        workspaceId: cleanId,
        name: String(p.name || existing?.name || cleanId),
        description: String(p.description ?? existing?.description ?? ''),
        domainUrl: String(p.domainUrl ?? existing?.domainUrl ?? ''),
        audience: String(p.audience ?? existing?.audience ?? ''),
        tone: String(p.tone ?? existing?.tone ?? ''),
        contacts: String(p.contacts ?? existing?.contacts ?? ''),
        productsOrServices: String(p.productsOrServices ?? existing?.productsOrServices ?? ''),
        publishingRules: String(p.publishingRules ?? existing?.publishingRules ?? ''),
        memorySummary: String(p.memorySummary ?? existing?.memorySummary ?? ''),
        customInstructions: String(p.customInstructions ?? existing?.customInstructions ?? ''),
        enabledAgents,
        agentSettings,
        updatedAt: String(p.updatedAt || existing?.updatedAt || base.updatedAt)
      };
    }
  }
  const skills: AgentSkillDoc[] = Array.isArray(raw.skills)
    ? raw.skills
        .filter((s) => s && typeof s.id === 'string' && typeof s.content === 'string')
        .map((s) => ({
          id: s.id,
          slug: String(s.slug || s.name || s.id)
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '') || s.id,
          name: String(s.name || 'Skill'),
          description: String(s.description || ''),
          scope: s.scope === 'project' ? 'project' : 'global',
          ...(s.scope === 'project' && s.workspaceId ? { workspaceId: String(s.workspaceId) } : {}),
          enabled: s.enabled !== false,
          content: String(s.content),
          createdAt: String(s.createdAt || base.updatedAt),
          updatedAt: String(s.updatedAt || base.updatedAt)
        }))
    : [];

  return {
    customGlobalInstructions: typeof raw.customGlobalInstructions === 'string' ? raw.customGlobalInstructions : '',
    projects,
    skills,
    updatedAt: String(raw.updatedAt || base.updatedAt)
  };
}

function loadStoreFromDisk(): ProjectKnowledgeStoreData {
  if (knowledgeCache) return knowledgeCache;
  if (!isTestEnv() && fs.existsSync(KNOWLEDGE_FILE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(KNOWLEDGE_FILE_PATH, 'utf8')) as Partial<ProjectKnowledgeStoreData>;
      knowledgeCache = normalizeStore(parsed);
      return knowledgeCache;
    } catch {
      // ignore corrupt disk file
    }
  }
  knowledgeCache = createInitialStore();
  return knowledgeCache;
}

function persistStoreToDisk(store: ProjectKnowledgeStoreData): void {
  if (isTestEnv()) return;
  try {
    fs.mkdirSync(path.dirname(KNOWLEDGE_FILE_PATH), { recursive: true });
    fs.writeFileSync(KNOWLEDGE_FILE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.warn('[project-knowledge] Disk write error:', err);
  }
}

export async function hydrateProjectKnowledge(): Promise<ProjectKnowledgeStoreData> {
  const local = loadStoreFromDisk();
  if (!hasSupabaseBackend()) return local;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', DB_KNOWLEDGE_KEY)
      .maybeSingle();
    if (data?.value && typeof data.value === 'object') {
      const remote = normalizeStore(data.value as Partial<ProjectKnowledgeStoreData>);
      if (!local.updatedAt || remote.updatedAt >= local.updatedAt) {
        knowledgeCache = remote;
        persistStoreToDisk(remote);
      }
    }
  } catch (err) {
    console.warn('[project-knowledge] Supabase hydrate skipped:', err);
  }
  return knowledgeCache || local;
}

async function saveKnowledgeStore(next: ProjectKnowledgeStoreData): Promise<ProjectKnowledgeStoreData> {
  const stamped: ProjectKnowledgeStoreData = {
    ...next,
    updatedAt: new Date().toISOString()
  };
  knowledgeCache = stamped;
  persistStoreToDisk(stamped);
  if (hasSupabaseBackend()) {
    try {
      const admin = createAdminClient();
      await admin.from('site_settings').upsert({
        key: DB_KNOWLEDGE_KEY,
        value: JSON.parse(JSON.stringify(stamped)) as Json,
        is_public: false,
        updated_at: stamped.updatedAt
      });
    } catch (err) {
      console.warn('[project-knowledge] Supabase flush skipped:', err);
    }
  }
  return stamped;
}

export function resetProjectKnowledgeCacheForTests(): void {
  knowledgeCache = null;
}

export async function syncProjectProfilesWithWorkspaces(
  workspaces: PublisherWorkspaceInfo[]
): Promise<ProjectProfile[]> {
  const store = await hydrateProjectKnowledge();
  let changed = false;
  const nextProjects = { ...store.projects };
  const now = new Date().toISOString();

  for (const ws of workspaces) {
    if (!ws.id) continue;
    if (!nextProjects[ws.id]) {
      const { enabledAgents, agentSettings } = buildNormalizedAgentState(undefined, undefined);
      nextProjects[ws.id] = {
        workspaceId: ws.id,
        name: ws.name || ws.id,
        description: ws.description || '',
        domainUrl: '',
        audience: '',
        tone: '',
        contacts: '',
        productsOrServices: '',
        publishingRules: '',
        memorySummary: ws.description || `مشروع ${ws.name || ws.id} على FBLIVE.`,
        customInstructions: '',
        enabledAgents,
        agentSettings,
        updatedAt: now
      };
      changed = true;
    } else if (ws.name && nextProjects[ws.id].name !== ws.name) {
      nextProjects[ws.id] = { ...nextProjects[ws.id], name: ws.name };
      changed = true;
    }
  }

  const finalStore = changed
    ? await saveKnowledgeStore({ ...store, projects: nextProjects })
    : store;
  return Object.values(finalStore.projects);
}

export async function getProjectProfile(workspaceIdOrName: string): Promise<ProjectProfile | null> {
  const store = await hydrateProjectKnowledge();
  const clean = workspaceIdOrName.trim().toLowerCase();
  if (!clean) return null;
  if (store.projects[workspaceIdOrName.trim()]) {
    return store.projects[workspaceIdOrName.trim()];
  }
  for (const p of Object.values(store.projects)) {
    if (p.workspaceId.toLowerCase() === clean || p.name.toLowerCase() === clean) {
      return p;
    }
  }
  return null;
}

export async function upsertProjectProfile(input: {
  workspaceId: string;
  name?: string;
  description?: string;
  domainUrl?: string;
  audience?: string;
  tone?: string;
  contacts?: string;
  productsOrServices?: string;
  publishingRules?: string;
  memorySummary?: string;
  customInstructions?: string;
  enabledAgents?: ProjectAgentId[];
  agentSettings?: Partial<Record<ProjectAgentId, ProjectAgentSetting>>;
}): Promise<ProjectProfile> {
  const store = await hydrateProjectKnowledge();
  const wsId = input.workspaceId.trim();
  const existing = store.projects[wsId];
  const now = new Date().toISOString();
  const { enabledAgents, agentSettings } = buildNormalizedAgentState(
    input.enabledAgents,
    input.agentSettings,
    existing?.enabledAgents || ALL_PROJECT_AGENT_IDS,
    existing?.agentSettings || {}
  );

  const updated: ProjectProfile = {
    workspaceId: wsId,
    name: input.name !== undefined ? input.name.trim() : existing?.name || wsId,
    description: input.description !== undefined ? input.description.trim() : existing?.description || '',
    domainUrl: input.domainUrl !== undefined ? input.domainUrl.trim() : existing?.domainUrl || '',
    audience: input.audience !== undefined ? input.audience.trim() : existing?.audience || '',
    tone: input.tone !== undefined ? input.tone.trim() : existing?.tone || '',
    contacts: input.contacts !== undefined ? input.contacts.trim() : existing?.contacts || '',
    productsOrServices:
      input.productsOrServices !== undefined
        ? input.productsOrServices.trim()
        : existing?.productsOrServices || '',
    publishingRules:
      input.publishingRules !== undefined
        ? input.publishingRules.trim()
        : existing?.publishingRules || '',
    memorySummary:
      input.memorySummary !== undefined
        ? input.memorySummary.trim()
        : existing?.memorySummary || '',
    customInstructions:
      input.customInstructions !== undefined
        ? input.customInstructions.trim()
        : existing?.customInstructions || '',
    enabledAgents,
    agentSettings,
    updatedAt: now
  };

  await saveKnowledgeStore({
    ...store,
    projects: {
      ...store.projects,
      [wsId]: updated
    }
  });
  return updated;
}

export async function setProjectAgentMembership(input: {
  workspaceId: string;
  agentId: ProjectAgentId;
  enabled: boolean;
  notes?: string;
}): Promise<ProjectProfile> {
  const existing = await getProjectProfile(input.workspaceId);
  const wsId = existing?.workspaceId || input.workspaceId.trim();
  const currentEnabled = new Set<ProjectAgentId>(
    existing?.enabledAgents || ALL_PROJECT_AGENT_IDS
  );
  if (input.enabled) {
    currentEnabled.add(input.agentId);
  } else {
    currentEnabled.delete(input.agentId);
  }
  const now = new Date().toISOString();
  const nextSettings: Partial<Record<ProjectAgentId, ProjectAgentSetting>> = {
    ...(existing?.agentSettings || {}),
    [input.agentId]: {
      ...(existing?.agentSettings?.[input.agentId] || {}),
      enabled: input.enabled,
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      updatedAt: now
    }
  };
  return upsertProjectProfile({
    workspaceId: wsId,
    name: existing?.name || wsId,
    enabledAgents: Array.from(currentEnabled),
    agentSettings: nextSettings
  });
}

export async function isAgentEnabledForProject(
  agentId: ProjectAgentId,
  workspaceIdOrName?: string
): Promise<boolean> {
  const target = (workspaceIdOrName || '').trim();
  if (!target) return true;
  const profile = await getProjectProfile(target);
  if (!profile) return true;
  return profile.enabledAgents.includes(agentId);
}

export async function getEnabledProjectIdsForAgent(agentId: ProjectAgentId): Promise<string[]> {
  const store = await hydrateProjectKnowledge();
  return Object.values(store.projects)
    .filter((p) => p.enabledAgents.includes(agentId))
    .map((p) => p.workspaceId);
}

export async function saveCustomGlobalInstructions(instructions: string): Promise<string> {
  const store = await hydrateProjectKnowledge();
  const clean = instructions.trim();
  await saveKnowledgeStore({
    ...store,
    customGlobalInstructions: clean
  });
  return clean;
}

export async function listSkillDocs(filter?: {
  scope?: 'global' | 'project';
  workspaceId?: string;
  enabledOnly?: boolean;
}): Promise<AgentSkillDoc[]> {
  const store = await hydrateProjectKnowledge();
  return store.skills.filter((s) => {
    if (filter?.enabledOnly && !s.enabled) return false;
    if (filter?.scope && s.scope !== filter.scope) return false;
    if (filter?.workspaceId && s.workspaceId !== filter.workspaceId) return false;
    return true;
  });
}

export async function upsertSkillDoc(input: {
  id?: string;
  slug?: string;
  name: string;
  description?: string;
  scope?: 'global' | 'project';
  workspaceId?: string;
  enabled?: boolean;
  content: string;
}): Promise<AgentSkillDoc> {
  const store = await hydrateProjectKnowledge();
  const now = new Date().toISOString();
  const cleanName = input.name.trim();
  const cleanSlug =
    (input.slug || cleanName)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06FF_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || crypto.randomUUID().slice(0, 8);
  const scope: 'global' | 'project' = input.scope === 'project' && input.workspaceId?.trim() ? 'project' : 'global';
  const workspaceId = scope === 'project' ? input.workspaceId?.trim() : undefined;

  const existingIdx = store.skills.findIndex(
    (s) =>
      (input.id && s.id === input.id) ||
      (s.slug === cleanSlug && s.scope === scope && (s.workspaceId || '') === (workspaceId || ''))
  );

  const record: AgentSkillDoc = {
    id: existingIdx >= 0 ? store.skills[existingIdx].id : input.id || crypto.randomUUID(),
    slug: cleanSlug,
    name: cleanName,
    description:
      input.description !== undefined
        ? input.description.trim()
        : existingIdx >= 0
          ? store.skills[existingIdx].description
          : '',
    scope,
    ...(workspaceId ? { workspaceId } : {}),
    enabled:
      input.enabled !== undefined
        ? input.enabled
        : existingIdx >= 0
          ? store.skills[existingIdx].enabled
          : true,
    content: input.content.trim(),
    createdAt: existingIdx >= 0 ? store.skills[existingIdx].createdAt : now,
    updatedAt: now
  };

  const nextSkills = [...store.skills];
  if (existingIdx >= 0) {
    nextSkills.splice(existingIdx, 1, record);
  } else {
    nextSkills.unshift(record);
  }
  await saveKnowledgeStore({ ...store, skills: nextSkills });
  return record;
}

export async function deleteSkillDoc(idOrSlug: string): Promise<{ ok: boolean; deleted: boolean }> {
  const clean = idOrSlug.trim().toLowerCase();
  if (!clean) return { ok: false, deleted: false };
  const store = await hydrateProjectKnowledge();
  const next = store.skills.filter(
    (s) => s.id.toLowerCase() !== clean && s.slug.toLowerCase() !== clean
  );
  const deleted = next.length !== store.skills.length;
  if (deleted) {
    await saveKnowledgeStore({ ...store, skills: next });
  }
  return { ok: true, deleted };
}

export function formatProjectProfileLines(p: ProjectProfile, skills: AgentSkillDoc[]): string {
  const lines = [`### PROJECT: "${p.name}" (workspaceId="${p.workspaceId}")`];
  if (p.description) lines.push(`- Description: ${p.description}`);
  if (p.domainUrl) lines.push(`- Domain / URL: ${p.domainUrl}`);
  if (p.audience) lines.push(`- Target Audience: ${p.audience}`);
  if (p.tone) lines.push(`- Brand Voice & Tone: ${p.tone}`);
  if (p.productsOrServices) lines.push(`- Products / Services: ${p.productsOrServices}`);
  if (p.contacts) lines.push(`- Contacts: ${p.contacts}`);
  if (p.publishingRules) lines.push(`- Publishing Rules: ${p.publishingRules}`);
  lines.push(
    `- Enabled Agents: ${p.enabledAgents.length > 0 ? p.enabledAgents.join(', ') : 'NONE (all agents removed)'}`
  );
  for (const agId of p.enabledAgents) {
    const note = p.agentSettings?.[agId]?.notes;
    if (note) {
      lines.push(`- Agent [${agId}] Note: ${note}`);
    }
  }
  if (p.memorySummary) lines.push(`- Project Memory: ${p.memorySummary}`);
  if (p.customInstructions) lines.push(`- Project Instructions: ${p.customInstructions}`);
  const projSkills = skills.filter((s) => s.enabled && s.scope === 'project' && s.workspaceId === p.workspaceId);
  for (const sk of projSkills) {
    lines.push(`\n#### ACTIVE PROJECT SKILL.md [${sk.name}]:\n${sk.content}`);
  }
  return lines.join('\n');
}

export async function buildProjectAndSkillsPromptSection(options: {
  activeWorkspaceId?: string;
  onlyWorkspaceId?: string;
} = {}): Promise<string> {
  const store = await hydrateProjectKnowledge();
  const sections: string[] = [];

  if (store.customGlobalInstructions) {
    sections.push(`=== CUSTOM GLOBAL INSTRUCTIONS (MANDATORY) ===\n${store.customGlobalInstructions}`);
  }

  const globalSkills = store.skills.filter((s) => s.enabled && s.scope === 'global');
  if (globalSkills.length > 0) {
    sections.push(
      `=== MANDATORY GLOBAL SKILL.MD RULES (YOU MUST STRICTLY OBEY ALL OF THESE) ===\n${globalSkills
        .map((sk) => `## SKILL: ${sk.name}${sk.description ? ` (${sk.description})` : ''}\n${sk.content}`)
        .join('\n\n')}`
    );
  }

  const profiles = Object.values(store.projects).filter((p) =>
    options.onlyWorkspaceId ? p.workspaceId === options.onlyWorkspaceId : true
  );

  if (profiles.length > 0) {
    const ordered = [...profiles].sort((a, b) => {
      if (a.workspaceId === options.activeWorkspaceId) return -1;
      if (b.workspaceId === options.activeWorkspaceId) return 1;
      return a.name.localeCompare(b.name);
    });
    sections.push(
      `=== PER-PROJECT MEMORY, INSTRUCTIONS & SKILL.MD PROFILES (${ordered.length} projects) ===\n${ordered
        .map((p) => formatProjectProfileLines(p, store.skills))
        .join('\n\n')}`
    );
  }

  return sections.join('\n\n');
}

export function createProjectKnowledgeTools(
  getCtx: () => {
    defaultWorkspaceId?: string;
    lockedWorkspaceId?: string;
  }
) {
  return {
    getProjectKnowledge: tool({
      description:
        'Read the complete Project Memory, custom Project Instructions, Domain, Audience, Tone, Contacts, Publishing Rules, and attached SKILL.md rules for a specific project or all available projects.',
      inputSchema: z.object({
        workspaceId: z.string().optional().describe('Target workspaceId or project name; omit for all projects')
      }),
      execute: async ({ workspaceId }) => {
        const ctx = getCtx();
        const store = await hydrateProjectKnowledge();
        const target = (ctx.lockedWorkspaceId || workspaceId || '').trim();
        if (target) {
          const profile = await getProjectProfile(target);
          if (!profile) {
            return { ok: false, error: `No project profile found for "${target}".` };
          }
          const skills = store.skills.filter(
            (s) => s.scope === 'global' || s.workspaceId === profile.workspaceId
          );
          return {
            ok: true,
            customGlobalInstructions: store.customGlobalInstructions,
            project: profile,
            skills
          };
        }
        return {
          ok: true,
          customGlobalInstructions: store.customGlobalInstructions,
          projects: Object.values(store.projects),
          skills: store.skills
        };
      }
    }),

    updateProjectKnowledge: tool({
      description:
        'Create or update a project dedicated memory profile and/or its custom project instructions (description, domainUrl, audience, tone, contacts, productsOrServices, publishingRules, memorySummary, customInstructions).',
      inputSchema: z.object({
        workspaceId: z.string().min(1),
        name: z.string().optional(),
        description: z.string().optional(),
        domainUrl: z.string().optional(),
        audience: z.string().optional(),
        tone: z.string().optional(),
        contacts: z.string().optional(),
        productsOrServices: z.string().optional(),
        publishingRules: z.string().optional(),
        memorySummary: z.string().optional(),
        customInstructions: z.string().optional()
      }),
      execute: async (input) => {
        const ctx = getCtx();
        if (ctx.lockedWorkspaceId && input.workspaceId.trim() !== ctx.lockedWorkspaceId) {
          return {
            ok: false,
            error: `Project scope violation: locked to "${ctx.lockedWorkspaceId}".`
          };
        }
        const project = await upsertProjectProfile(input);
        return { ok: true, project };
      }
    }),

    manageSkillMd: tool({
      description:
        'List, create/update, enable/disable, or delete SKILL.md instruction documents (global or bound to a specific project) that the agent must obey.',
      inputSchema: z.object({
        action: z.enum(['list', 'upsert', 'delete']),
        idOrSlug: z.string().optional(),
        name: z.string().optional(),
        description: z.string().optional(),
        scope: z.enum(['global', 'project']).default('global'),
        workspaceId: z.string().optional(),
        enabled: z.boolean().optional(),
        content: z.string().optional().describe('Full SKILL.md markdown content')
      }),
      execute: async ({ action, idOrSlug, name, description, scope, workspaceId, enabled, content }) => {
        const ctx = getCtx();
        if (action === 'list') {
          const skills = await listSkillDocs(
            ctx.lockedWorkspaceId ? { workspaceId: ctx.lockedWorkspaceId } : undefined
          );
          return { ok: true, count: skills.length, skills };
        }
        if (action === 'delete') {
          if (!idOrSlug) return { ok: false, error: 'idOrSlug is required to delete a skill.' };
          return deleteSkillDoc(idOrSlug);
        }
        if (!name || !content) {
          return { ok: false, error: 'name and content are required for action="upsert".' };
        }
        const effectiveScope = ctx.lockedWorkspaceId ? 'project' : scope;
        const effectiveWs = ctx.lockedWorkspaceId || workspaceId;
        const skill = await upsertSkillDoc({
          id: idOrSlug,
          name,
          description,
          scope: effectiveScope,
          workspaceId: effectiveWs,
          enabled,
          content
        });
        return { ok: true, skill };
      }
    })
  };
}
