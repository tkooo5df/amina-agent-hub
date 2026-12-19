'use client';

import React, { useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Bot,
  Brain,
  CalendarClock,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Layers,
  Link2,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  Paperclip,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  FileText,
  ChevronDown,
  ChevronUp,
  Volume2,
  VolumeX,
  Wrench,
  XCircle
} from 'lucide-react';
import { HUB_MESSAGES, type HubLocale } from '@/lib/hub/i18n';
import type { getHubOverviewSnapshot, LiveProbeResult } from '@/lib/hub/dashboard-data';

type HubData = Awaited<ReturnType<typeof getHubOverviewSnapshot>>;
type TabKey = 'overview' | 'models' | 'sites' | 'memory' | 'copilot';
type MemoryItem = HubData['memories'][number];
type ProjectProfileItem = HubData['projectProfiles'][number];
type SkillDocItem = HubData['skills'][number];
type DeliverableItem = NonNullable<HubData['copilotSession']['turns'][number]['deliverables']>[number];

interface CopilotTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  mediaUrls?: string[];
  screenshots?: string[];
  proofLinks?: string[];
  toolsUsed?: string[];
  deliverables?: DeliverableItem[];
  workspaceId?: string;
  audioUrl?: string;
  attempts?: number;
  recovered?: boolean;
}

function formatNum(val: number): string {
  return Math.round(val).toLocaleString('en-US');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function StatusPill({
  ok,
  warn,
  label
}: {
  ok?: boolean;
  warn?: boolean;
  label: string;
}) {
  const cls = ok
    ? 'bg-[var(--brand-teal-soft)] text-[var(--success)] border-[var(--success)]/30'
    : warn
      ? 'bg-[var(--canvas-2)] text-[var(--warning)] border-[var(--warning)]/40'
      : 'bg-[var(--canvas-2)] text-[var(--danger)] border-[var(--danger)]/35';
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${cls}`}
    >
      {ok ? (
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <XCircle className="w-3.5 h-3.5 shrink-0" />
      )}
      <span>{label}</span>
    </span>
  );
}

function WorkspaceAccountsBox({
  title,
  live,
  labels
}: {
  title: string;
  live: HubData['publisher']['live'];
  labels: {
    online: string;
    offline: string;
    groupsCountLabel: string;
    templatesCountLabel: string;
    socialPlatformsLabel: string;
  };
}) {
  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--brand-navy)]">{title}</span>
        <StatusPill
          ok={live.reachable}
          warn={!live.reachable}
          label={live.reachable ? labels.online : labels.offline}
        />
      </div>
      {live.reachable ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-[var(--canvas)] border border-[var(--line)] p-2.5">
              <p className="text-[11px] text-[var(--ink-2)]">{labels.groupsCountLabel}</p>
              <p className="text-sm font-semibold text-[var(--brand-navy)]" dir="ltr">
                {live.selectedGroups}/{live.groupsCount}
              </p>
            </div>
            <div className="rounded-lg bg-[var(--canvas)] border border-[var(--line)] p-2.5">
              <p className="text-[11px] text-[var(--ink-2)]">{labels.templatesCountLabel}</p>
              <p className="text-sm font-semibold text-[var(--brand-navy)]" dir="ltr">
                {live.commentTemplates}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" dir="ltr">
            <span className="text-[11px] text-[var(--ink-2)] me-1">{labels.socialPlatformsLabel}:</span>
            {(['facebook', 'instagram', 'tiktok'] as const).map((plat) => {
              const hasRecent = live.recentSocialHistory.some(
                (h) => h.platform === plat && h.status === 'published'
              );
              const authFlag =
                plat === 'facebook'
                  ? live.facebookLoggedIn
                  : plat === 'instagram'
                    ? live.socialAuth.instagramLoggedIn
                    : live.socialAuth.tiktokLoggedIn;
              const ready = Boolean(authFlag || hasRecent || (plat === 'facebook' && live.groupsCount > 0));
              return (
                <span
                  key={plat}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    ready
                      ? 'bg-[var(--brand-teal-soft)] text-[var(--success)] border-[var(--success)]/30'
                      : 'bg-[var(--canvas)] text-[var(--ink-2)] border-[var(--line)]'
                  }`}
                >
                  {plat}
                </span>
              );
            })}
          </div>
        </>
      ) : (
        <p className="text-xs text-[var(--warning)]" dir="ltr">
          {live.error || labels.offline}
        </p>
      )}
    </div>
  );
}

export function AgentHubClient({ initialData }: { initialData: HubData }) {
  const router = useRouter();
  const [locale, setLocale] = useState<HubLocale>('ar');
  const [tab, setTab] = useState<TabKey>('overview');
  const [data, setData] = useState<HubData>(initialData);
  const [scope, setScope] = useState<'today' | 'allTime'>('today');
  const [chainFilter, setChainFilter] = useState<'llm' | 'tts' | 'stt' | 'image'>('llm');
  const [refreshing, setRefreshing] = useState(false);

  const [probes, setProbes] = useState<LiveProbeResult[] | null>(null);
  const [probing, setProbing] = useState(false);

  const [pubUrl, setPubUrl] = useState(initialData.publisher.baseUrl);
  const [pubWorkspace, setPubWorkspace] = useState(initialData.publisher.workspaceId);
  const [savingPub, setSavingPub] = useState(false);
  const [pubFeedback, setPubFeedback] = useState<string>('');

  const [syncingHook, setSyncingHook] = useState(false);
  const [hookFeedback, setHookFeedback] = useState<string>('');
  const [syncingGhHook, setSyncingGhHook] = useState(false);
  const [ghHookFeedback, setGhHookFeedback] = useState<string>('');

  const [pubBotWs, setPubBotWs] = useState(initialData.publisherBot.config.defaultWorkspaceId);
  const [pubBotLabel, setPubBotLabel] = useState(initialData.publisherBot.config.workspaceLabel);
  const [pubBotBrief, setPubBotBrief] = useState(initialData.publisherBot.config.projectBrief);
  const [pubBotUrl, setPubBotUrl] = useState(initialData.publisherBot.config.publisherBaseUrl);
  const [pubBotKey, setPubBotKey] = useState('');
  const [pubBotKeyUnlocked, setPubBotKeyUnlocked] = useState(false);
  const [pubBotAllowAll, setPubBotAllowAll] = useState(
    Boolean(initialData.publisherBot.config.allowAllWorkspaces)
  );
  const [savingPubBot, setSavingPubBot] = useState(false);
  const [pubBotFeedback, setPubBotFeedback] = useState<string>('');

  // Long-Term Memory state
  const [memories, setMemories] = useState<MemoryItem[]>(initialData.memories || []);
  const [memSearch, setMemSearch] = useState('');
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memCategory, setMemCategory] = useState<MemoryItem['category']>('fact');
  const [memWorkspaceId, setMemWorkspaceId] = useState('');
  const [memImportance, setMemImportance] = useState<'normal' | 'high'>('normal');
  const [savingMem, setSavingMem] = useState(false);

  // Instructions, Per-Project Memory & SKILL.md state
  const [customGlobalInstructions, setCustomGlobalInstructions] = useState(
    initialData.customGlobalInstructions || ''
  );
  const [savingGlobalInstr, setSavingGlobalInstr] = useState(false);
  const [globalInstrFeedback, setGlobalInstrFeedback] = useState('');
  const [showCoreInstructions, setShowCoreInstructions] = useState(true);
  const [showPublisherInstructions, setShowPublisherInstructions] = useState(false);
  const [showSocialAnalyticsInstructions, setShowSocialAnalyticsInstructions] = useState(false);
  const [showPageManagerInstructions, setShowPageManagerInstructions] = useState(false);
  const [socialAnalytics, setSocialAnalytics] = useState(initialData.socialAnalytics);
  const [refreshingAnalytics, setRefreshingAnalytics] = useState(false);

  const [projectProfiles, setProjectProfiles] = useState<ProjectProfileItem[]>(
    initialData.projectProfiles || []
  );
  const initialFirstWs =
    initialData.projectProfiles?.[0]?.workspaceId ||
    initialData.allWorkspaces?.[0]?.id ||
    'default';
  const [selectedProjWsId, setSelectedProjWsId] = useState<string>(initialFirstWs);
  const activeProjObj = useMemo(
    () =>
      projectProfiles.find((p) => p.workspaceId === selectedProjWsId) ||
      projectProfiles[0] || {
        workspaceId: selectedProjWsId,
        name: selectedProjWsId,
        description: '',
        domainUrl: '',
        audience: '',
        tone: '',
        contacts: '',
        productsOrServices: '',
        publishingRules: '',
        memorySummary: '',
        customInstructions: '',
        enabledAgents: ['amina', 'social_page_manager', 'social_analytics', 'publisher_bot'],
        agentSettings: {},
        updatedAt: ''
      },
    [projectProfiles, selectedProjWsId]
  );
  const [projForm, setProjForm] = useState<ProjectProfileItem>(activeProjObj);
  const [savingProjProfile, setSavingProjProfile] = useState(false);
  const [projFeedback, setProjFeedback] = useState('');

  const [skills, setSkills] = useState<SkillDocItem[]>(initialData.skills || []);
  const [skillIdEditing, setSkillIdEditing] = useState<string | undefined>(undefined);
  const [skillName, setSkillName] = useState('');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillScope, setSkillScope] = useState<'global' | 'project'>('global');
  const [skillWorkspaceId, setSkillWorkspaceId] = useState(initialFirstWs);
  const [skillContent, setSkillContent] = useState('');
  const [savingSkill, setSavingSkill] = useState(false);
  const skillFileRef = useRef<HTMLInputElement | null>(null);

  // Voice Copilot state (persisted via /api/hub/voice/chat)
  const [turns, setTurns] = useState<CopilotTurn[]>(
    (initialData.copilotSession?.turns || []).map((turn) => ({
      id: turn.id,
      role: turn.role,
      text: turn.text,
      mediaUrls: turn.mediaUrls,
      screenshots: turn.screenshots,
      proofLinks: turn.proofLinks,
      toolsUsed: turn.toolsUsed,
      deliverables: turn.deliverables,
      workspaceId: turn.workspaceId
    }))
  );
  const [stagedMedia, setStagedMedia] = useState<string[]>(
    initialData.copilotSession?.stagedMedia || []
  );
  const [copilotWorkspaceId, setCopilotWorkspaceId] = useState<string>(
    initialData.copilotSession?.activeWorkspaceId || ''
  );
  const [copilotAgentId, setCopilotAgentId] = useState<
    'amina' | 'social_page_manager' | 'social_analytics'
  >('amina');
  const [autoVoiceReply, setAutoVoiceReply] = useState(true);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [busyStage, setBusyStage] = useState<'idle' | 'transcribing' | 'thinking'>('idle');
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const t = HUB_MESSAGES[locale];
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  const activeBuckets = useMemo(() => {
    const map = scope === 'today' ? data.usage.today : data.usage.allTime;
    return Object.values(map).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
  }, [data.usage, scope]);

  const totals = useMemo(() => {
    let ok = 0;
    let r429 = 0;
    let err = 0;
    for (const b of activeBuckets) {
      ok += b.callsOk;
      r429 += b.calls429;
      err += b.callsError;
    }
    const all = ok + r429 + err;
    const rate = all > 0 ? Math.round((ok / all) * 100) : 100;
    return { ok, r429, err, all, rate };
  }, [activeBuckets]);

  const serviceSummaries = useMemo(() => {
    const map = new Map<
      string,
      { service: string; ok: number; r429: number; err: number; tokens: number; chars: number; bytes: number }
    >();
    for (const b of activeBuckets) {
      const cur = map.get(b.service) || {
        service: b.service,
        ok: 0,
        r429: 0,
        err: 0,
        tokens: 0,
        chars: 0,
        bytes: 0
      };
      cur.ok += b.callsOk;
      cur.r429 += b.calls429;
      cur.err += b.callsError;
      cur.tokens += b.inputTokens + b.outputTokens;
      cur.chars += b.characters;
      cur.bytes += b.bytes;
      map.set(b.service, cur);
    }
    return Array.from(map.values());
  }, [activeBuckets]);

  const maxServiceCalls = useMemo(() => {
    return Math.max(
      1,
      ...serviceSummaries.map((s) => s.ok + s.r429 + s.err)
    );
  }, [serviceSummaries]);

  const maxModelCalls = useMemo(() => {
    return Math.max(
      1,
      ...activeBuckets.map((b) => b.callsOk + b.calls429 + b.callsError)
    );
  }, [activeBuckets]);

  const rankedBuckets = useMemo(() => {
    return [...activeBuckets].sort((a, b) => {
      const aScore = a.callsOk + a.calls429 + a.callsError;
      const bScore = b.callsOk + b.calls429 + b.callsError;
      return bScore - aScore;
    });
  }, [activeBuckets]);

  const chainHierarchy = useMemo(() => {
    const models = data.modelChains[chainFilter];
    const allowedServices =
      chainFilter === 'llm'
        ? new Set(['llm', 'translation'])
        : chainFilter === 'tts'
          ? new Set(['tts'])
          : chainFilter === 'stt'
            ? new Set(['stt'])
            : new Set(['vision', 'image']);

    const rows = models.map((modelId, idx) => {
      const matching = activeBuckets.filter(
        (b) => b.model === modelId && allowedServices.has(b.service)
      );
      let ok = 0;
      let r429 = 0;
      let err = 0;
      let tokens = 0;
      let chars = 0;
      let totalLatencyMs = 0;
      let lastStatus: 'ok' | 'rate_limited' | 'error' | 'standby' = 'standby';
      let lastUsedAt = '';

      for (const m of matching) {
        ok += m.callsOk;
        r429 += m.calls429;
        err += m.callsError;
        tokens += m.inputTokens + m.outputTokens;
        chars += m.characters;
        totalLatencyMs += m.totalLatencyMs;
        if (!lastUsedAt || m.lastUsedAt > lastUsedAt) {
          lastUsedAt = m.lastUsedAt;
          lastStatus = m.lastStatus;
        }
      }

      const calls = ok + r429 + err;
      const healthPct = calls > 0 ? Math.round((ok / calls) * 100) : 100;
      const avgMs = calls > 0 ? Math.round(totalLatencyMs / calls) : 0;
      const probe = probes?.find((p) => p.id === modelId);
      const isEleven = modelId.startsWith('eleven_');

      return {
        modelId,
        rank: idx + 1,
        provider: isEleven ? 'ElevenLabs' : 'Gemini',
        tierLabel:
          idx === 0
            ? t.tierPrimary
            : idx === 1
              ? t.tierSecondary
              : `${t.tierFallback} #${idx}`,
        isPrimary: idx === 0,
        ok,
        r429,
        err,
        calls,
        tokens,
        chars,
        avgMs,
        healthPct,
        lastStatus,
        probe,
        isEleven
      };
    });

    const totalChainCalls = Math.max(
      1,
      rows.reduce((sum, r) => sum + r.calls, 0)
    );
    return rows.map((r) => ({
      ...r,
      sharePct: r.calls > 0 ? Math.round((r.calls / totalChainCalls) * 100) : 0
    }));
  }, [activeBuckets, chainFilter, data.modelChains, probes, t.tierFallback, t.tierPrimary, t.tierSecondary]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/hub/overview', { cache: 'no-store' });
      if (res.status === 401) {
        router.refresh();
        return;
      }
      const body = (await res.json()) as { ok?: boolean; data?: HubData };
      if (body.ok && body.data) {
        setData(body.data);
        if (Array.isArray(body.data.memories)) {
          setMemories(body.data.memories);
        }
        if (Array.isArray(body.data.projectProfiles)) {
          setProjectProfiles(body.data.projectProfiles);
        }
        if (Array.isArray(body.data.skills)) {
          setSkills(body.data.skills);
        }
        if (typeof body.data.customGlobalInstructions === 'string') {
          setCustomGlobalInstructions(body.data.customGlobalInstructions);
        }
        if (body.data.socialAnalytics) {
          setSocialAnalytics(body.data.socialAnalytics);
        }
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRefreshSocialAnalytics() {
    setRefreshingAnalytics(true);
    try {
      const res = await fetch('/api/hub/analytics/social', { cache: 'no-store' });
      const body = (await res.json()) as {
        ok?: boolean;
        projectsCount?: number;
        projects?: HubData['socialAnalytics']['projects'];
      };
      if (body.ok && Array.isArray(body.projects)) {
        setSocialAnalytics({
          ok: true,
          projectsCount: body.projectsCount ?? body.projects.length,
          projects: body.projects
        });
      }
    } finally {
      setRefreshingAnalytics(false);
    }
  }

  async function handleLiveProbe() {
    setProbing(true);
    try {
      const res = await fetch('/api/hub/live-check', { method: 'POST' });
      const body = (await res.json()) as { ok?: boolean; probes?: LiveProbeResult[] };
      if (body.ok && body.probes) {
        setProbes(body.probes);
      }
    } finally {
      setProbing(false);
    }
  }

  async function handleSavePublisher(e: React.FormEvent) {
    e.preventDefault();
    setSavingPub(true);
    setPubFeedback('');
    try {
      const res = await fetch('/api/hub/publisher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: pubUrl, workspaceId: pubWorkspace })
      });
      const body = (await res.json()) as {
        ok?: boolean;
        error?: string;
        live?: { ok?: boolean; error?: string; counts?: { selectedGroups?: number } };
      };
      if (!body.ok) {
        setPubFeedback(body.error || 'Error saving publisher config');
      } else if (body.live?.ok) {
        setPubFeedback(
          `${t.online} (${formatNum(body.live.counts?.selectedGroups || 0)})`
        );
      } else {
        setPubFeedback(body.live?.error || t.offline);
      }
      await handleRefresh();
    } finally {
      setSavingPub(false);
    }
  }

  async function handleSyncWebhook() {
    setSyncingHook(true);
    setHookFeedback('');
    try {
      const res = await fetch('/api/hub/webhook/sync', { method: 'POST' });
      const body = (await res.json()) as { ok?: boolean; webhookUrl?: string; error?: string };
      if (body.ok && body.webhookUrl) {
        setHookFeedback(body.webhookUrl);
        await handleRefresh();
      } else {
        setHookFeedback(body.error || 'Sync failed');
      }
    } finally {
      setSyncingHook(false);
    }
  }

  async function handleSyncGhexploreWebhook() {
    setSyncingGhHook(true);
    setGhHookFeedback('');
    try {
      const res = await fetch('/api/hub/ghexplore-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: data.ghexploreBot.workspaceId,
          syncWebhook: true
        })
      });
      const body = (await res.json()) as { ok?: boolean; webhookUrl?: string; error?: string };
      if (body.ok && body.webhookUrl) {
        setGhHookFeedback(body.webhookUrl);
        await handleRefresh();
      } else {
        setGhHookFeedback(body.error || 'Sync failed');
      }
    } finally {
      setSyncingGhHook(false);
    }
  }

  async function handleSavePublisherBot(e: React.FormEvent) {
    e.preventDefault();
    setSavingPubBot(true);
    setPubBotFeedback('');
    try {
      const selectedWs = data.publisherBot.workspaces.find((w) => w.id === pubBotWs);
      const label = selectedWs?.name || pubBotLabel || pubBotWs;
      const res = await fetch('/api/hub/publisher-bot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          defaultWorkspaceId: pubBotWs,
          workspaceLabel: label,
          projectBrief: pubBotBrief,
          publisherBaseUrl: pubBotUrl,
          allowAllWorkspaces: pubBotAllowAll,
          ...(pubBotKey.trim() ? { publisherApiKey: pubBotKey.trim() } : {}),
          syncWebhook: true
        })
      });
      const body = (await res.json()) as { ok?: boolean; webhookUrl?: string; error?: string };
      if (body.ok) {
        setPubBotLabel(label);
        setPubBotKey('');
        setPubBotFeedback(body.webhookUrl || 'Saved');
        await handleRefresh();
      } else {
        setPubBotFeedback(body.error || 'Error');
      }
    } finally {
      setSavingPubBot(false);
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.refresh();
  }

  function selectProjectForKnowledge(wsId: string) {
    setSelectedProjWsId(wsId);
    setProjFeedback('');
    const found = projectProfiles.find((p) => p.workspaceId === wsId);
    if (found) {
      setProjForm(found);
    } else {
      const wsInfo = data.allWorkspaces.find((w) => w.id === wsId);
      setProjForm({
        workspaceId: wsId,
        name: wsInfo?.name || wsId,
        description: wsInfo?.description || '',
        domainUrl: '',
        audience: '',
        tone: '',
        contacts: '',
        productsOrServices: '',
        publishingRules: '',
        memorySummary: '',
        customInstructions: '',
        enabledAgents: ['amina', 'social_page_manager', 'social_analytics', 'publisher_bot'],
        agentSettings: {},
        updatedAt: ''
      });
    }
  }

  async function handleToggleProjectAgent(
    workspaceId: string,
    agentId: 'amina' | 'social_page_manager' | 'social_analytics' | 'publisher_bot',
    enabled: boolean
  ) {
    const res = await fetch('/api/hub/knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'toggle_project_agent',
        workspaceId,
        agentId,
        enabled
      })
    });
    const body = (await res.json()) as {
      ok?: boolean;
      project?: ProjectProfileItem;
      projectProfiles?: ProjectProfileItem[];
    };
    if (body.ok) {
      if (Array.isArray(body.projectProfiles)) {
        setProjectProfiles(body.projectProfiles);
      }
      if (body.project && body.project.workspaceId === projForm.workspaceId) {
        setProjForm(body.project);
      }
    }
  }

  async function handleSaveGlobalInstructions(e: React.FormEvent) {
    e.preventDefault();
    setSavingGlobalInstr(true);
    setGlobalInstrFeedback('');
    try {
      const res = await fetch('/api/hub/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_global_instructions',
          customGlobalInstructions
        })
      });
      const body = (await res.json()) as { ok?: boolean; customGlobalInstructions?: string };
      if (body.ok) {
        setCustomGlobalInstructions(body.customGlobalInstructions || '');
        setGlobalInstrFeedback(t.savedSuccess);
      }
    } finally {
      setSavingGlobalInstr(false);
    }
  }

  async function handleSaveProjectProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!projForm.workspaceId) return;
    setSavingProjProfile(true);
    setProjFeedback('');
    try {
      const res = await fetch('/api/hub/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_project_profile',
          ...projForm
        })
      });
      const body = (await res.json()) as {
        ok?: boolean;
        project?: ProjectProfileItem;
        projectProfiles?: ProjectProfileItem[];
      };
      if (body.ok) {
        if (Array.isArray(body.projectProfiles)) {
          setProjectProfiles(body.projectProfiles);
        }
        if (body.project) {
          setProjForm(body.project);
        }
        setProjFeedback(t.savedSuccess);
      }
    } finally {
      setSavingProjProfile(false);
    }
  }

  async function handleSkillFileImport(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const text = await file.text();
    if (!skillName.trim()) {
      setSkillName(file.name.replace(/\.md$/i, ''));
    }
    setSkillContent(text);
    if (skillFileRef.current) skillFileRef.current.value = '';
  }

  async function handleSaveSkill(e: React.FormEvent) {
    e.preventDefault();
    if (!skillName.trim() || !skillContent.trim() || savingSkill) return;
    setSavingSkill(true);
    try {
      const res = await fetch('/api/hub/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_skill',
          skillId: skillIdEditing,
          name: skillName.trim(),
          description: skillDesc.trim(),
          scope: skillScope,
          workspaceId: skillScope === 'project' ? skillWorkspaceId : undefined,
          enabled: true,
          content: skillContent.trim()
        })
      });
      const body = (await res.json()) as { ok?: boolean; skills?: SkillDocItem[] };
      if (body.ok && Array.isArray(body.skills)) {
        setSkills(body.skills);
        setSkillIdEditing(undefined);
        setSkillName('');
        setSkillDesc('');
        setSkillContent('');
      }
    } finally {
      setSavingSkill(false);
    }
  }

  async function handleToggleSkill(skillId: string, enabled: boolean) {
    const res = await fetch('/api/hub/knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_skill', skillId, enabled })
    });
    const body = (await res.json()) as { ok?: boolean; skills?: SkillDocItem[] };
    if (body.ok && Array.isArray(body.skills)) {
      setSkills(body.skills);
    }
  }

  async function handleDeleteSkill(skillId: string) {
    const res = await fetch(`/api/hub/knowledge?skillId=${encodeURIComponent(skillId)}`, {
      method: 'DELETE'
    });
    const body = (await res.json()) as { ok?: boolean; skills?: SkillDocItem[] };
    if (body.ok && Array.isArray(body.skills)) {
      setSkills(body.skills);
    }
  }

  async function handleSaveMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim() || savingMem) return;
    setSavingMem(true);
    try {
      const res = await fetch('/api/hub/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: memTitle.trim(),
          content: memContent.trim(),
          category: memCategory,
          workspaceId: memWorkspaceId || undefined,
          importance: memImportance
        })
      });
      const body = (await res.json()) as { ok?: boolean; memories?: MemoryItem[] };
      if (body.ok && Array.isArray(body.memories)) {
        setMemories(body.memories);
        setMemTitle('');
        setMemContent('');
      }
    } finally {
      setSavingMem(false);
    }
  }

  async function handleDeleteMemory(id: string) {
    const res = await fetch(`/api/hub/memory?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    const body = (await res.json()) as { ok?: boolean; memories?: MemoryItem[] };
    if (body.ok && Array.isArray(body.memories)) {
      setMemories(body.memories);
    }
  }

  async function handleMediaUpload(files: FileList | null) {
    if (!files || files.length === 0 || uploadingMedia) return;
    setUploadingMedia(true);
    try {
      const fd = new FormData();
      Array.from(files).slice(0, 6).forEach((file) => fd.append('files', file));
      const res = await fetch('/api/hub/media/upload', { method: 'POST', body: fd });
      const body = (await res.json()) as { ok?: boolean; stagedMedia?: string[] };
      if (body.ok && Array.isArray(body.stagedMedia)) {
        setStagedMedia(body.stagedMedia);
      }
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleResetCopilot() {
    if (busyStage !== 'idle') return;
    const res = await fetch('/api/hub/voice/chat', { method: 'DELETE' });
    const body = (await res.json()) as { ok?: boolean };
    if (body.ok) {
      setTurns([]);
      setStagedMedia([]);
    }
  }

  async function sendCopilotMessage(rawText: string) {
    const clean = rawText.trim();
    if ((!clean && stagedMedia.length === 0) || busyStage !== 'idle') return;
    setChatInput('');
    const optimisticUser: CopilotTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean || `(${stagedMedia.length} media)`,
      mediaUrls: stagedMedia.length > 0 ? [...stagedMedia] : undefined,
      workspaceId: copilotWorkspaceId || undefined
    };
    setTurns((prev) => [...prev, optimisticUser]);
    setBusyStage('thinking');

    try {
      const res = await fetch('/api/hub/voice/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: clean,
          locale,
          activeWorkspaceId: copilotWorkspaceId,
          agentId: copilotAgentId,
          mediaUrls: stagedMedia
        })
      });
      const body = (await res.json()) as {
        ok?: boolean;
        text?: string;
        attempts?: number;
        recovered?: boolean;
        screenshots?: string[];
        proofLinks?: string[];
        toolsUsed?: string[];
        deliverables?: DeliverableItem[];
        stagedMedia?: string[];
        activeWorkspaceId?: string;
        turns?: CopilotTurn[];
        error?: string;
      };
      const replyText = body.ok && body.text ? body.text : body.error || 'Error';

      let audioUrl: string | undefined;
      if (autoVoiceReply && replyText) {
        try {
          const ttsRes = await fetch('/api/hub/voice/speak', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: replyText.slice(0, 600), locale })
          });
          if (ttsRes.ok) {
            const blob = await ttsRes.blob();
            audioUrl = URL.createObjectURL(blob);
            const audio = new Audio(audioUrl);
            void audio.play().catch(() => {});
          }
        } catch {
          // Text reply still displayed cleanly
        }
      }

      if (Array.isArray(body.turns) && body.turns.length > 0) {
        setTurns(
          body.turns.map((item, idx) =>
            idx === body.turns!.length - 1 && item.role === 'assistant'
              ? {
                  ...item,
                  ...(audioUrl ? { audioUrl } : {}),
                  ...(body.attempts ? { attempts: body.attempts } : {}),
                  ...(body.recovered !== undefined ? { recovered: body.recovered } : {})
                }
              : item
          )
        );
      } else {
        setTurns((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: replyText,
            screenshots: body.screenshots,
            proofLinks: body.proofLinks,
            toolsUsed: body.toolsUsed,
            deliverables: body.deliverables,
            audioUrl,
            attempts: body.attempts,
            recovered: body.recovered
          }
        ]);
      }

      if (Array.isArray(body.stagedMedia)) {
        setStagedMedia(body.stagedMedia);
      }
      if (typeof body.activeWorkspaceId === 'string') {
        setCopilotWorkspaceId(body.activeWorkspaceId);
      }
      void handleRefresh();
    } finally {
      setBusyStage('idle');
    }
  }

  async function toggleMic() {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 400) return;
        setBusyStage('transcribing');
        try {
          const fd = new FormData();
          fd.append('audio', blob, 'voice.webm');
          fd.append('locale', locale);
          const res = await fetch('/api/hub/voice/transcribe', { method: 'POST', body: fd });
          const body = (await res.json()) as { ok?: boolean; text?: string };
          if (body.ok && body.text?.trim()) {
            setBusyStage('idle');
            await sendCopilotMessage(body.text);
          } else {
            setBusyStage('idle');
          }
        } catch {
          setBusyStage('idle');
        }
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
    } catch {
      setRecording(false);
    }
  }

  const elevenPct =
    data.elevenlabs.limit > 0
      ? Math.min(100, Math.round((data.elevenlabs.remaining / data.elevenlabs.limit) * 100))
      : 0;

  return (
    <div dir={dir} className="min-h-screen flex flex-col hub-mesh-bg text-[var(--ink)]">
      {/* Top Sticky Frosted Glass Header */}
      <header className="sticky top-0 z-40 hub-glass-header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-[#0B1B3B] via-[#133163] to-[#0D7490] text-white flex items-center justify-center shrink-0 shadow-[var(--sh-1)]">
              <Bot className="w-5 h-5" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-[var(--brand-navy)] truncate tracking-tight">
                {t.brandName}
              </h1>
              <p className="text-[11px] font-medium text-[var(--ink-3)] truncate">{t.brandSub}</p>
            </div>
          </div>

          {/* Desktop Navigation Pills */}
          <nav className="hidden lg:flex items-center gap-1 rounded-full bg-[var(--canvas-2)]/90 border border-[var(--line)] p-1 shadow-inner">
            {(
              [
                ['overview', t.tabs.overview, Activity],
                ['models', t.tabs.models, Cpu],
                ['sites', t.tabs.sites, Globe],
                ['memory', t.tabs.memory, Brain],
                ['copilot', t.tabs.copilot, MessageSquare]
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-all ${
                  tab === key
                    ? 'bg-gradient-to-r from-[#0B1B3B] to-[#0D7490] text-white shadow-sm'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-white/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          {/* Header Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/agents"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-gradient-to-r from-[#0EA5A4]/15 to-[#0D7490]/15 border border-[#0EA5A4]/35 text-xs font-bold text-[var(--brand-teal-strong)] hover:from-[#0B1B3B] hover:to-[#0D7490] hover:text-white transition-all shadow-xs"
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>{t.agentsPageBtn}</span>
            </Link>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[var(--line)] bg-white/90 hover:bg-white text-xs font-semibold text-[var(--ink)] shadow-xs transition-all"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t.refresh}</span>
            </button>

            <div className="flex items-center rounded-xl border border-[var(--line)] bg-white/90 p-0.5 shadow-xs">
              {(['ar', 'fr', 'en'] as const).map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setLocale(loc)}
                  className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-all ${
                    locale === loc
                      ? 'bg-[var(--brand-navy)] text-white'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {loc.toUpperCase()}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleLogout}
              title={t.logout}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[var(--line)] bg-white/90 hover:bg-red-50 hover:border-red-200 text-xs font-semibold text-[var(--danger)] transition-all"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t.logout}</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Bar */}
        <div className="lg:hidden border-t border-[var(--line)] px-4 py-2 grid grid-cols-3 sm:grid-cols-6 gap-1.5">
          {(
            [
              ['overview', t.tabs.overview, Activity],
              ['models', t.tabs.models, Cpu],
              ['sites', t.tabs.sites, Globe],
              ['memory', t.tabs.memory, Brain],
              ['copilot', t.tabs.copilot, MessageSquare]
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold truncate ${
                tab === key
                  ? 'bg-gradient-to-r from-[#0B1B3B] to-[#0D7490] text-white'
                  : 'bg-[var(--canvas-2)] text-[var(--ink-2)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
          <Link
            href="/agents"
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)] truncate"
          >
            <CalendarClock className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t.agentsPageBtn}</span>
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Executive Operational Status Strip */}
        <div className="rounded-2xl bg-gradient-to-r from-[#0B1B3B] via-[#122C5E] to-[#0D7490] text-white px-5 py-3.5 shadow-[var(--sh-2)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 backdrop-blur text-[11px] font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>{locale === 'ar' ? 'التنفيذ الذكي والاسترداد التلقائي مفعّل' : 'Self-Healing Auto-Recovery Active'}</span>
            </span>
            <span className="text-xs text-white/85">
              {locale === 'ar'
                ? `${data.allWorkspaces.length} مشاريع متصلة · ${projectProfiles.length} ملفات إعدادات · ${memories.length} ذاكرة محفوظة`
                : `${data.allWorkspaces.length} Connected Projects · ${projectProfiles.length} Project Configs · ${memories.length} Memories`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('copilot')}
              className="h-8 px-3 rounded-xl bg-white text-[#0B1B3B] text-xs font-bold hover:bg-slate-100 transition-colors"
            >
              {t.tabs.copilot}
            </button>
            <button
              type="button"
              onClick={() => setTab('sites')}
              className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors"
            >
              {t.tabs.sites}
            </button>
            <Link
              href="/agents"
              className="inline-flex items-center h-8 px-3 rounded-xl bg-teal-400/25 hover:bg-teal-400/35 border border-teal-300/40 text-white text-xs font-semibold transition-colors"
            >
              {t.agentsPageBtn}
            </Link>
          </div>
        </div>
        {tab === 'overview' && (
          <>
            {/* Top 4 KPI Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--ink-2)]">{t.kpiCallsToday}</span>
                  <Activity className="w-4 h-4 text-[var(--brand-teal)]" />
                </div>
                <p className="text-2xl font-semibold text-[var(--brand-navy)]" dir="ltr">
                  {formatNum(totals.all)}
                </p>
                <p className="text-xs text-[var(--success)] mt-1">
                  {t.kpiSuccessRate}: <bdi dir="ltr">{totals.rate}%</bdi> ({formatNum(totals.ok)} OK ·{' '}
                  {formatNum(totals.r429)} 429)
                </p>
              </div>

              <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--ink-2)]">{t.kpiElevenLabs}</span>
                  <Volume2 className="w-4 h-4 text-[var(--brand-teal)]" />
                </div>
                {data.elevenlabs.ok ? (
                  <>
                    <p className="text-2xl font-semibold text-[var(--brand-navy)]" dir="ltr">
                      {formatNum(data.elevenlabs.remaining)}
                    </p>
                    <div className="w-full h-1.5 bg-[var(--canvas-3)] rounded-full overflow-hidden mt-2">
                      <div
                        className="h-full bg-[var(--brand-teal-strong)] rounded-full"
                        style={{ width: `${elevenPct}%` }}
                      />
                    </div>
                    <p className="text-xs text-[var(--ink-2)] mt-1.5">
                      {t.kpiRemaining}: <bdi dir="ltr">{elevenPct}%</bdi> ({data.elevenlabs.tier})
                      {data.elevenlabs.resetIso ? ` · ${t.kpiResetDate}: ${data.elevenlabs.resetIso}` : ''}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-[var(--danger)]">
                    {data.elevenlabs.error || t.offline}
                  </p>
                )}
              </div>

              <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--ink-2)]">{t.kpiTelegram}</span>
                  <Radio className="w-4 h-4 text-[var(--brand-teal)]" />
                </div>
                <p className="text-lg font-semibold text-[var(--brand-navy)] truncate" dir="ltr">
                  {data.telegram.username ? `@${data.telegram.username}` : '@digitmine_bot'}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <StatusPill
                    ok={Boolean(data.telegram.webhookUrl)}
                    label={data.telegram.webhookUrl ? 'Webhook ON' : t.offline}
                  />
                  <span className="text-xs text-[var(--ink-2)]">
                    {t.pendingUpdates}: <bdi dir="ltr">{data.telegram.pendingUpdateCount}</bdi>
                  </span>
                </div>
              </div>

              <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-medium text-[var(--ink-2)]">{t.kpiTourismRevenue}</span>
                  <Layers className="w-4 h-4 text-[var(--brand-gold)]" />
                </div>
                <p className="text-2xl font-semibold text-[var(--brand-navy)]" dir="ltr">
                  {formatNum(data.tourism.bookings.monthRevenueDzd)} DA
                </p>
                <p className="text-xs text-[var(--ink-2)] mt-1">
                  {t.kpiMargin}: <bdi dir="ltr">{formatNum(data.tourism.bookings.monthMarginDzd)} DA</bdi> ·{' '}
                  {t.pendingBookings}: <bdi dir="ltr">{data.tourism.bookings.pending}</bdi>
                </p>
              </div>
            </section>

            {/* Live Provider Probe */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.liveProbeTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)]">
                    Gemini LLMs · Gemini Image · ElevenLabs · Social Publisher
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLiveProbe}
                  disabled={probing}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-teal-strong)] hover:bg-[var(--brand-navy)] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
                  <span>{probing ? t.checkingLive : t.runLiveCheck}</span>
                </button>
              </div>

              {probes ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {probes.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3.5 flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--ink)] truncate">
                          {p.label}
                        </span>
                        <span className="text-[11px] text-[var(--ink-3)]" dir="ltr">
                          {p.latencyMs}ms
                        </span>
                      </div>
                      <StatusPill ok={p.ok} warn={p.status.includes('429')} label={p.status} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3">
                    <p className="text-xs text-[var(--ink-2)] mb-1">Gemini API</p>
                    <StatusPill ok={data.geminiConfigured} label={data.geminiConfigured ? 'Ready' : t.offline} />
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3">
                    <p className="text-xs text-[var(--ink-2)] mb-1">ElevenLabs</p>
                    <StatusPill ok={data.elevenlabs.ok} label={data.elevenlabs.ok ? t.online : t.offline} />
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3">
                    <p className="text-xs text-[var(--ink-2)] mb-1">Cloudinary</p>
                    <StatusPill ok={data.cloudinaryConfigured} label={data.cloudinaryConfigured ? 'Ready' : t.offline} />
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3">
                    <p className="text-xs text-[var(--ink-2)] mb-1">Publisher</p>
                    <StatusPill
                      ok={data.publisher.live.reachable}
                      warn={!data.publisher.live.reachable}
                      label={data.publisher.live.reachable ? t.online : t.offline}
                    />
                  </div>
                </div>
              )}
            </section>

            {/* Service Breakdown */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                  {t.serviceBreakdown}
                </h2>
                <div className="inline-flex rounded-xl bg-[var(--canvas-2)] border border-[var(--line)] p-1">
                  <button
                    type="button"
                    onClick={() => setScope('today')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                      scope === 'today' ? 'bg-[var(--brand-navy)] text-white' : 'text-[var(--ink-2)]'
                    }`}
                  >
                    {t.scopeToday}
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('allTime')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                      scope === 'allTime' ? 'bg-[var(--brand-navy)] text-white' : 'text-[var(--ink-2)]'
                    }`}
                  >
                    {t.scopeAllTime}
                  </button>
                </div>
              </div>

              {serviceSummaries.length === 0 ? (
                <p className="text-sm text-[var(--ink-2)] py-6 text-center">{t.noUsageYet}</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {serviceSummaries.map((s) => {
                    const total = Math.max(1, s.ok + s.r429 + s.err);
                    const okPct = Math.round((s.ok / total) * 100);
                    const r429Pct = Math.round((s.r429 / total) * 100);
                    const errPct = Math.max(0, 100 - okPct - r429Pct);
                    const sharePct = Math.round(((s.ok + s.r429 + s.err) / maxServiceCalls) * 100);

                    return (
                      <div
                        key={s.service}
                        className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--brand-navy)]">
                            {s.service}
                          </span>
                          <span className="text-xs font-semibold text-[var(--success)]" dir="ltr">
                            {okPct}% OK
                          </span>
                        </div>

                        {/* Stacked Health Bar (OK / 429 / Error) */}
                        <div className="w-full h-2 rounded-full bg-[var(--canvas-3)] overflow-hidden flex">
                          {okPct > 0 && (
                            <div
                              className="h-full bg-[var(--success)]"
                              style={{ width: `${okPct}%` }}
                            />
                          )}
                          {r429Pct > 0 && (
                            <div
                              className="h-full bg-[var(--warning)]"
                              style={{ width: `${r429Pct}%` }}
                            />
                          )}
                          {errPct > 0 && (
                            <div
                              className="h-full bg-[var(--danger)]"
                              style={{ width: `${errPct}%` }}
                            />
                          )}
                        </div>

                        {/* Relative Traffic Share Bar */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-[var(--ink-2)]">
                            <span dir="ltr">
                              {formatNum(s.ok)} OK · {formatNum(s.r429)} 429 · {formatNum(s.err)} ERR
                            </span>
                            <span dir="ltr">{sharePct}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-[var(--canvas-3)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--brand-teal-strong)]"
                              style={{ width: `${sharePct}%` }}
                            />
                          </div>
                        </div>

                        {(s.tokens > 0 || s.chars > 0 || s.bytes > 0) && (
                          <p className="text-xs text-[var(--ink-2)]" dir="ltr">
                            {s.tokens > 0 ? `${formatNum(s.tokens)} tokens` : ''}
                            {s.tokens > 0 && (s.chars > 0 || s.bytes > 0) ? ' · ' : ''}
                            {s.chars > 0 ? `${formatNum(s.chars)} chars` : ''}
                            {s.chars > 0 && s.bytes > 0 ? ' · ' : ''}
                            {s.bytes > 0 ? formatBytes(s.bytes) : ''}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Gemini Primary -> Secondary -> Fallback Quota Matrix */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.geminiChainsTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.geminiChainsSub}</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 bg-[var(--canvas-2)] border border-[var(--line)] rounded-xl p-1">
                  {(
                    [
                      ['llm', t.catLlm],
                      ['tts', t.catTts],
                      ['stt', t.catStt],
                      ['image', t.catImage]
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setChainFilter(key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        chainFilter === key
                          ? 'bg-[var(--brand-navy)] text-white'
                          : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-3">
                {chainHierarchy.map((item) => {
                  const okBarPct = item.calls > 0 ? Math.round((item.ok / item.calls) * 100) : 100;
                  const r429BarPct = item.calls > 0 ? Math.round((item.r429 / item.calls) * 100) : 0;
                  const errBarPct = item.calls > 0 ? Math.max(0, 100 - okBarPct - r429BarPct) : 0;

                  const pillOk = item.probe
                    ? item.probe.ok
                    : item.lastStatus === 'ok' || item.lastStatus === 'standby';
                  const pillWarn = item.probe
                    ? item.probe.status.includes('429') || item.probe.status.includes('503')
                    : item.lastStatus === 'rate_limited';
                  const pillLabel = item.probe
                    ? item.probe.status
                    : item.lastStatus === 'standby'
                      ? t.standby
                      : item.lastStatus;

                  return (
                    <div
                      key={`${chainFilter}:${item.modelId}`}
                      className={`rounded-xl border p-4 transition-colors ${
                        item.isPrimary
                          ? 'border-[var(--brand-teal)]/50 bg-[var(--brand-teal-soft)]/35'
                          : 'border-[var(--line)] bg-[var(--canvas-2)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold ${
                              item.isPrimary
                                ? 'bg-[var(--brand-navy)] text-white'
                                : 'bg-[var(--canvas)] border border-[var(--line)] text-[var(--ink-2)]'
                            }`}
                          >
                            <bdi dir="ltr">#{item.rank}</bdi> · {item.tierLabel}
                          </span>
                          <span className="font-mono text-xs sm:text-sm font-semibold text-[var(--brand-navy)] break-all" dir="ltr">
                            {item.modelId}
                          </span>
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[var(--canvas)] border border-[var(--line)] text-[var(--ink-2)]">
                            {item.provider}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          {item.avgMs > 0 && (
                            <span className="text-xs text-[var(--ink-2)] font-mono" dir="ltr">
                              {item.avgMs} ms
                            </span>
                          )}
                          <StatusPill ok={pillOk} warn={pillWarn} label={pillLabel} />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Quota Health Bar */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-[var(--ink-2)]">{t.quotaHealth}</span>
                            <span className="font-semibold text-[var(--ink)]" dir="ltr">
                              {item.calls > 0
                                ? `${item.healthPct}% (${formatNum(item.ok)} OK · ${formatNum(item.r429)} 429 · ${formatNum(item.err)} ERR)`
                                : `100% (${t.standby})`}
                            </span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-[var(--canvas-3)] overflow-hidden flex">
                            <div
                              className="h-full bg-[var(--success)]"
                              style={{ width: `${okBarPct}%` }}
                            />
                            {r429BarPct > 0 && (
                              <div
                                className="h-full bg-[var(--warning)]"
                                style={{ width: `${r429BarPct}%` }}
                              />
                            )}
                            {errBarPct > 0 && (
                              <div
                                className="h-full bg-[var(--danger)]"
                                style={{ width: `${errBarPct}%` }}
                              />
                            )}
                          </div>
                        </div>

                        {/* Pipeline Consumption Share Bar */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-[var(--ink-2)]">{t.usageShare}</span>
                            <span className="font-semibold text-[var(--brand-navy)]">
                              {item.isEleven && data.elevenlabs.ok ? (
                                <bdi dir="ltr">
                                  {formatNum(data.elevenlabs.remaining)} / {formatNum(data.elevenlabs.limit)} chr ({elevenPct}%)
                                </bdi>
                              ) : item.calls > 0 ? (
                                <>
                                  <bdi dir="ltr">{item.sharePct}%</bdi> · <bdi dir="ltr">{formatNum(item.calls)}</bdi>{' '}
                                  {t.callsLabel}
                                  {item.tokens > 0 ? (
                                    <>
                                      {' '}· <bdi dir="ltr">{formatNum(item.tokens)} tok</bdi>
                                    </>
                                  ) : item.chars > 0 ? (
                                    <>
                                      {' '}· <bdi dir="ltr">{formatNum(item.chars)} chr</bdi>
                                    </>
                                  ) : null}
                                </>
                              ) : (
                                <>
                                  <bdi dir="ltr">0%</bdi> · <bdi dir="ltr">0</bdi> {t.callsLabel}
                                </>
                              )}
                            </span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-[var(--canvas-3)] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                item.isEleven
                                  ? 'bg-[var(--brand-gold)]'
                                  : item.isPrimary
                                    ? 'bg-[var(--brand-teal-strong)]'
                                    : 'bg-[var(--brand-navy)]'
                              }`}
                              style={{
                                width: `${
                                  item.isEleven && data.elevenlabs.ok
                                    ? elevenPct
                                    : Math.max(item.sharePct, item.calls > 0 ? 4 : 0)
                                }%`
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {tab === 'models' && (
          <>
            {/* Active Agents Roster */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
              <h2 className="text-base font-semibold text-[var(--brand-navy)] mb-4">
                {t.agentsRosterTitle}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(
                  [
                    {
                      name: 'Amina Executive Voice Copilot',
                      role: 'Full CRUD on stays, activities, dishes, routes, articles, bookings & partners',
                      chain: data.modelChains.llm.join(' -> ')
                    },
                    {
                      name: `DIGITMINE Bot (@${data.telegram.username || 'digitmine_bot'}) — CONTIDIGITAL Only`,
                      role: 'Strictly isolated to CONTIDIGITAL (contidigital.online): chats, AI proof screenshots, 19+ suppliers, stock, accounting, ads, employees & exchange rate (ZERO GHAEXPLORE/Abride access)',
                      chain: data.modelChains.stt.join(' -> ')
                    },
                    {
                      name: `GHEXPLORE Bot (@${data.ghexploreBot.username || 'GHEXPLOREAGENT_BOT'}) — Site + Publisher`,
                      role: `Bound exclusively to GHAEXPLORE tourism site (${data.ghexploreBot.websiteUrl}) & FBLIVE workspace ${data.ghexploreBot.workspaceLabel} (${data.ghexploreBot.workspaceId})`,
                      chain: data.modelChains.llm.join(' -> ')
                    },
                    {
                      name: `Publisher-Only Bot (@${data.publisherBot.username || 'ABRIDEAGENT_BOT'})`,
                      role: `Exclusive Social Publisher & Facebook Groups agent (${data.publisherBot.config.workspaceLabel}) — zero tourism tools`,
                      chain: data.modelChains.llm.join(' -> ')
                    },
                    {
                      name: 'Social Page Manager Agent (All Projects)',
                      role: 'Opens Facebook, Instagram & TikTok every 2h -> checks notifications & new posts -> reads & replies to ALL comments -> edits Bio & gives helpful suggestions',
                      chain: data.modelChains.llm.join(' -> ')
                    },
                    {
                      name: 'Social Media Analytics Agent (All Projects)',
                      role: 'Multi-project Facebook, Instagram & TikTok page/account analyst with live Insights browser access & growth tips',
                      chain: data.modelChains.llm.join(' -> ')
                    },
                    {
                      name: 'Voice Synthesis Pipeline',
                      role: 'Gemini Amina Aoede -> ElevenLabs Jessica (eleven_v3) -> Edge / Multi-chunk MP3',
                      chain: data.modelChains.tts.join(' -> ')
                    },
                    {
                      name: 'Web & AI Image Engine',
                      role: 'Openverse + Wikimedia web image search & Gemini AI image generation -> Cloudinary',
                      chain: data.modelChains.image.join(' -> ')
                    }
                  ] as const
                ).map((agent) => (
                  <div
                    key={agent.name}
                    className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--brand-navy)]">
                        {agent.name}
                      </span>
                      <StatusPill ok label="Active" />
                    </div>
                    <p className="text-xs text-[var(--ink-2)]">{agent.role}</p>
                    <p className="text-[11px] font-mono text-[var(--brand-teal-strong)] break-all" dir="ltr">
                      {agent.chain}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {/* Visual Consumption Bars by Model */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                  {t.modelBarTitle}
                </h2>
                <div className="inline-flex rounded-xl bg-[var(--canvas-2)] border border-[var(--line)] p-1">
                  <button
                    type="button"
                    onClick={() => setScope('today')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                      scope === 'today' ? 'bg-[var(--brand-navy)] text-white' : 'text-[var(--ink-2)]'
                    }`}
                  >
                    {t.scopeToday}
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('allTime')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                      scope === 'allTime' ? 'bg-[var(--brand-navy)] text-white' : 'text-[var(--ink-2)]'
                    }`}
                  >
                    {t.scopeAllTime}
                  </button>
                </div>
              </div>

              {rankedBuckets.length === 0 ? (
                <p className="text-sm text-[var(--ink-2)] py-6 text-center">{t.noUsageYet}</p>
              ) : (
                <div className="space-y-3">
                  {rankedBuckets.map((b) => {
                    const calls = b.callsOk + b.calls429 + b.callsError;
                    const barPct = Math.max(4, Math.round((calls / maxModelCalls) * 100));
                    const okPct = calls > 0 ? Math.round((b.callsOk / calls) * 100) : 100;
                    const volLabel =
                      b.inputTokens + b.outputTokens > 0
                        ? `${formatNum(b.inputTokens + b.outputTokens)} tok`
                        : b.characters > 0
                          ? `${formatNum(b.characters)} chr`
                          : formatBytes(b.bytes);

                    return (
                      <div
                        key={`bar:${b.service}:${b.provider}:${b.model}`}
                        className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-2 py-0.5 rounded bg-[var(--canvas)] border border-[var(--line)] font-semibold uppercase text-[10px] text-[var(--brand-navy)]">
                              <bdi dir="ltr">{b.service}</bdi>
                            </span>
                            <span className="font-mono font-semibold text-[var(--ink)] truncate" dir="ltr">
                              {b.provider}/{b.model}
                            </span>
                          </div>
                          <span className="text-[var(--ink-2)] font-medium">
                            <bdi dir="ltr">{formatNum(calls)}</bdi> {t.callsLabel} · <bdi dir="ltr">{volLabel}</bdi> ·{' '}
                            <bdi dir="ltr">{okPct}% OK</bdi>
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-[var(--canvas-3)] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              b.lastStatus === 'rate_limited'
                                ? 'bg-[var(--warning)]'
                                : b.lastStatus === 'error'
                                  ? 'bg-[var(--danger)]'
                                  : 'bg-[var(--brand-teal-strong)]'
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Detailed Models Table */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                  {t.modelsTelemetryTitle}
                </h2>
              </div>

              {activeBuckets.length === 0 ? (
                <p className="text-sm text-[var(--ink-2)] py-8 text-center">{t.noUsageYet}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--line)] text-xs text-[var(--ink-2)] text-start">
                        <th className="py-3 pe-4 font-semibold text-start">{t.colService}</th>
                        <th className="py-3 pe-4 font-semibold text-start">{t.colModel}</th>
                        <th className="py-3 pe-4 font-semibold text-start">{t.colOk}</th>
                        <th className="py-3 pe-4 font-semibold text-start">{t.col429}</th>
                        <th className="py-3 pe-4 font-semibold text-start">{t.colErr}</th>
                        <th className="py-3 pe-4 font-semibold text-start">{t.colLatency}</th>
                        <th className="py-3 pe-4 font-semibold text-start">{t.colVolume}</th>
                        <th className="py-3 font-semibold text-start">{t.colStatus}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeBuckets.map((b) => {
                        const calls = b.callsOk + b.calls429 + b.callsError;
                        const avgMs = calls > 0 ? Math.round(b.totalLatencyMs / calls) : 0;
                        return (
                          <tr
                            key={`${b.service}:${b.provider}:${b.model}`}
                            className="border-b border-[var(--line)] last:border-b-0 hover:bg-[var(--canvas-2)]"
                          >
                            <td className="py-3 pe-4 text-start font-medium uppercase text-xs text-[var(--brand-navy)]">
                              <bdi dir="ltr">{b.service}</bdi>
                            </td>
                            <td className="py-3 pe-4 text-start font-mono text-xs">
                              <bdi dir="ltr">
                                {b.provider}/{b.model}
                              </bdi>
                            </td>
                            <td className="py-3 pe-4 text-start text-xs font-semibold text-[var(--success)]">
                              <bdi dir="ltr">{formatNum(b.callsOk)}</bdi>
                            </td>
                            <td className="py-3 pe-4 text-start text-xs text-[var(--warning)]">
                              <bdi dir="ltr">{formatNum(b.calls429)}</bdi>
                            </td>
                            <td className="py-3 pe-4 text-start text-xs text-[var(--danger)]">
                              <bdi dir="ltr">{formatNum(b.callsError)}</bdi>
                            </td>
                            <td className="py-3 pe-4 text-start text-xs text-[var(--ink-2)]">
                              <bdi dir="ltr">{avgMs} ms</bdi>
                            </td>
                            <td className="py-3 pe-4 text-start text-xs text-[var(--ink-2)]">
                              <bdi dir="ltr">
                                {b.inputTokens + b.outputTokens > 0
                                  ? `${formatNum(b.inputTokens + b.outputTokens)} tok`
                                  : b.characters > 0
                                    ? `${formatNum(b.characters)} chr`
                                    : formatBytes(b.bytes)}
                              </bdi>
                            </td>
                            <td className="py-3 text-start">
                              <div className="space-y-1.5 min-w-[110px]">
                                <StatusPill
                                  ok={b.lastStatus === 'ok'}
                                  warn={b.lastStatus === 'rate_limited'}
                                  label={b.lastStatus}
                                />
                                <div className="w-24 h-1.5 rounded-full bg-[var(--canvas-3)] overflow-hidden flex">
                                  <div
                                    className="h-full bg-[var(--success)]"
                                    style={{ width: `${calls > 0 ? Math.round((b.callsOk / calls) * 100) : 100}%` }}
                                  />
                                  {b.calls429 > 0 && (
                                    <div
                                      className="h-full bg-[var(--warning)]"
                                      style={{ width: `${Math.round((b.calls429 / calls) * 100)}%` }}
                                    />
                                  )}
                                  {b.callsError > 0 && (
                                    <div
                                      className="h-full bg-[var(--danger)]"
                                      style={{ width: `${Math.round((b.callsError / calls) * 100)}%` }}
                                    />
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'sites' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Left Column: CONTIDIGITAL Store + GHAEXPLORE Tourism Site + All Available FBLIVE Projects */}
            <div className="space-y-6">
              {/* CONTIDIGITAL Digital Store Card */}
              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                      متجر CONTIDIGITAL (الاشتراكات الرقمية)
                    </h2>
                    <p className="text-xs text-[var(--ink-2)] mt-1" dir="ltr">
                      {data.contidigital.siteUrl}
                    </p>
                  </div>
                  <StatusPill
                    ok={data.contidigital.connected}
                    warn={data.contidigital.configured && !data.contidigital.connected}
                    label={data.contidigital.connected ? t.online : t.offline}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {[
                    ['مبيعات اليوم', `${formatNum(data.contidigital.today.revenueDzd)} DA (${data.contidigital.today.ordersCount})`],
                    ['مبيعات الشهر', `${formatNum(data.contidigital.month.revenueDzd)} DA (${data.contidigital.month.ordersCount})`],
                    ['سعر الصرف', `${data.contidigital.exchangeRateDzdPerUsd} DA/$`],
                    ['المحادثات المنتظرة', String(data.contidigital.operations.unreadChatsCount)],
                    ['إيصالات للمراجعة', String(data.contidigital.operations.pendingReceiptsCount)],
                    ['نقص المخزون / الإثباتات', `${data.contidigital.operations.lowStockOffersCount} / ${data.contidigital.catalog.customerProofsCount}`]
                  ].map(([label, val]) => (
                    <div key={label} className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3">
                      <p className="text-[11px] text-[var(--ink-2)]">{label}</p>
                      <p className="text-sm font-semibold text-[var(--brand-navy)] mt-0.5" dir="ltr">
                        {val}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-3 pt-1">
                  <a
                    href={data.contidigital.siteUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold hover:bg-[var(--brand-navy)]"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>{t.openPublicSite}</span>
                  </a>
                  <a
                    href={data.contidigital.adminUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[var(--ink)] bg-[var(--canvas)] text-[var(--ink)] text-xs font-semibold hover:bg-[var(--canvas-2)]"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>{t.openAdminSite}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setCopilotAgentId('amina');
                      setTab('copilot');
                    }}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[var(--brand-teal)] bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)] text-xs font-semibold hover:bg-[var(--brand-teal)] hover:text-white transition-colors"
                  >
                    <MessageSquare className="w-4 h-4" />
                    <span>تشغيل أمينة على المتجر</span>
                  </button>
                </div>
              </section>

              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.tourismSiteTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)] mt-1" dir="ltr">
                    {data.tourism.siteUrl}
                  </p>
                </div>
                <StatusPill ok label={t.online} />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  [t.staysLabel, `${data.tourism.catalog.stays.published}/${data.tourism.catalog.stays.total}`],
                  [t.activitiesLabel, `${data.tourism.catalog.activities.published}/${data.tourism.catalog.activities.total}`],
                  [t.dishesLabel, `${data.tourism.catalog.dishes.published}/${data.tourism.catalog.dishes.total}`],
                  [t.routesLabel, `${data.tourism.catalog.routes.published}/${data.tourism.catalog.routes.total}`],
                  [t.articlesLabel, `${data.tourism.catalog.articles.published}/${data.tourism.catalog.articles.total}`],
                  [t.partnersLabel, `${data.tourism.catalog.partnersActive}/${data.tourism.catalog.partnersTotal}`]
                ].map(([label, val]) => (
                  <div key={label} className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3">
                    <p className="text-[11px] text-[var(--ink-2)]">{label}</p>
                    <p className="text-lg font-semibold text-[var(--brand-navy)] mt-0.5" dir="ltr">
                      {val}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-3 pt-1">
                <div className="rounded-xl bg-[var(--canvas-2)] p-3 border border-[var(--line)]">
                  <p className="text-[11px] text-[var(--ink-2)]">{t.pendingBookings}</p>
                  <p className="text-base font-semibold text-[var(--warning)]" dir="ltr">
                    {data.tourism.bookings.pending}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--canvas-2)] p-3 border border-[var(--line)]">
                  <p className="text-[11px] text-[var(--ink-2)]">{t.receiptsPending}</p>
                  <p className="text-base font-semibold text-[var(--info)]" dir="ltr">
                    {data.tourism.bookings.receiptsToVerify}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--canvas-2)] p-3 border border-[var(--line)]">
                  <p className="text-[11px] text-[var(--ink-2)]">{t.confirmedBookings}</p>
                  <p className="text-base font-semibold text-[var(--success)]" dir="ltr">
                    {data.tourism.bookings.confirmed}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-2">
                <a
                  href={data.tourism.siteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold hover:bg-[var(--brand-navy)]"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>{t.openPublicSite}</span>
                </a>
                <a
                  href={data.tourism.adminUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[var(--ink)] bg-[var(--canvas)] text-[var(--ink)] text-xs font-semibold hover:bg-[var(--canvas-2)]"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>{t.openAdminSite}</span>
                </a>
              </div>
              </section>

              {/* All Available FBLIVE Projects */}
              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.allWorkspacesTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)] mt-1">{t.allWorkspacesSub}</p>
                </div>

                {data.allWorkspaces.length === 0 ? (
                  <p className="text-xs text-[var(--ink-2)]">{t.noItems}</p>
                ) : (
                  <div className="space-y-3">
                    {data.allWorkspaces.map((ws) => (
                      <div
                        key={ws.id}
                        className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: ws.color || 'var(--brand-teal)' }}
                            />
                            <span className="text-sm font-semibold text-[var(--brand-navy)] truncate">
                              {ws.name}
                            </span>
                            <span className="text-[11px] font-mono text-[var(--ink-3)]" dir="ltr">
                              ({ws.id})
                            </span>
                            {ws.isActiveWorkspace && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]">
                                {t.activeBadge}
                              </span>
                            )}
                          </div>
                          <StatusPill
                            ok={ws.reachable}
                            warn={!ws.reachable}
                            label={ws.reachable ? t.online : t.offline}
                          />
                        </div>

                        {ws.reachable && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
                            <span>
                              {t.groupsCountLabel}:{' '}
                              <strong className="text-[var(--brand-navy)]" dir="ltr">
                                {ws.selectedGroups}/{ws.groupsCount}
                              </strong>{' '}
                              · {t.templatesCountLabel}:{' '}
                              <strong className="text-[var(--brand-navy)]" dir="ltr">
                                {ws.commentTemplates}
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setCopilotWorkspaceId(ws.id);
                                setTab('copilot');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--brand-navy)] text-white text-[11px] font-semibold hover:bg-[var(--brand-teal-strong)]"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>{t.tabs.copilot}</span>
                            </button>
                          </div>
                        )}

                        {(() => {
                          const wsProfile = projectProfiles.find((p) => p.workspaceId === ws.id);
                          const enabledSet = new Set(
                            wsProfile?.enabledAgents || [
                              'amina',
                              'social_page_manager',
                              'social_analytics',
                              'publisher_bot'
                            ]
                          );
                          const agentList = [
                            ['amina', t.agentAminaLabel],
                            ['social_page_manager', t.agentPageManagerLabel],
                            ['social_analytics', t.agentSocialAnalyticsLabel],
                            ['publisher_bot', 'Publisher Bot']
                          ] as const;
                          return (
                            <div className="pt-3 border-t border-[var(--line)] space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[11px] font-bold text-[var(--brand-navy)]">
                                  {t.projAgentsTitle} ({enabledSet.size}/4)
                                </p>
                                <button
                                  type="button"
                                  onClick={() => {
                                    selectProjectForKnowledge(ws.id);
                                    setTab('memory');
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--brand-teal-strong)] hover:underline"
                                >
                                  <Wrench className="w-3 h-3" />
                                  <span>{t.projectKnowledgeTitle}</span>
                                </button>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {agentList.map(([agId, agLabel]) => {
                                  const active = enabledSet.has(agId);
                                  return (
                                    <button
                                      key={agId}
                                      type="button"
                                      role="switch"
                                      aria-checked={active}
                                      onClick={() => void handleToggleProjectAgent(ws.id, agId, !active)}
                                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${
                                        active
                                          ? 'bg-white border-[var(--brand-teal)]/50 text-[var(--brand-navy)] shadow-xs'
                                          : 'bg-[var(--canvas-2)]/70 border-[var(--line)] text-[var(--ink-3)]'
                                      }`}
                                    >
                                      <span className="truncate">{agLabel}</span>
                                      <span
                                        className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors shrink-0 ${
                                          active
                                            ? 'bg-[var(--brand-teal-strong)] justify-end'
                                            : 'bg-slate-300 justify-start'
                                        }`}
                                      >
                                        <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Right Column: Social Publisher + Telegram Webhook */}
            <div className="space-y-6">
              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Share2 className="w-5 h-5 text-[var(--brand-teal)]" />
                    <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                      {t.publisherTitle}
                    </h2>
                  </div>
                  <StatusPill
                    ok={data.publisher.live.reachable}
                    warn={!data.publisher.live.reachable}
                    label={data.publisher.live.reachable ? t.online : t.offline}
                  />
                </div>

                <WorkspaceAccountsBox
                  title={t.ghaexploreAccountsTitle}
                  live={data.publisher.live}
                  labels={{
                    online: t.online,
                    offline: t.offline,
                    groupsCountLabel: t.groupsCountLabel,
                    templatesCountLabel: t.templatesCountLabel,
                    socialPlatformsLabel: t.socialPlatformsLabel
                  }}
                />

                <form onSubmit={handleSavePublisher} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--ink)] mb-1">
                      {t.publisherUrlLabel}
                    </label>
                    <input
                      type="url"
                      value={pubUrl}
                      onChange={(e) => setPubUrl(e.target.value)}
                      dir="ltr"
                      placeholder="https://publisher-tunnel.trycloudflare.com"
                      className="w-full h-11 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono"
                    />
                    <p className="text-[11px] text-[var(--ink-2)] mt-1">{t.publisherUrlHelp}</p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--ink)] mb-1">
                      {t.workspaceLabel}
                    </label>
                    {data.publisherBot.workspaces.length > 0 ? (
                      <select
                        value={pubWorkspace}
                        onChange={(e) => setPubWorkspace(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-medium"
                      >
                        {data.publisherBot.workspaces.map((ws) => (
                          <option key={ws.id} value={ws.id}>
                            {ws.name} ({ws.id})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={pubWorkspace}
                        onChange={(e) => setPubWorkspace(e.target.value)}
                        dir="ltr"
                        className="w-full h-11 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono"
                      />
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="submit"
                      disabled={savingPub}
                      className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-50"
                    >
                      <Link2 className="w-4 h-4" />
                      <span>{savingPub ? t.saving : t.savePublisher}</span>
                    </button>
                    {pubFeedback && <span className="text-xs text-[var(--ink-2)]">{pubFeedback}</span>}
                  </div>
                </form>
              </section>

              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Radio className="w-5 h-5 text-[var(--brand-teal)]" />
                    <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                      {t.telegramTitle}
                    </h2>
                  </div>
                  <StatusPill
                    ok={Boolean(data.telegram.webhookUrl)}
                    label={data.telegram.webhookUrl ? 'Connected' : t.offline}
                  />
                </div>

                <div className="text-xs text-[var(--ink-2)] space-y-1 bg-[var(--canvas-2)] border border-[var(--line)] rounded-xl p-3" dir="ltr">
                  <p className="font-mono break-all">URL: {data.telegram.webhookUrl || 'Not set'}</p>
                  <p>
                    IP: {data.telegram.ipAddress || '-'} · Pending: {data.telegram.pendingUpdateCount} · Secret:{' '}
                    {data.telegram.secretEnabled ? 'ON' : 'OFF'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={handleSyncWebhook}
                    disabled={syncingHook}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold hover:bg-[var(--brand-navy)] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${syncingHook ? 'animate-spin' : ''}`} />
                    <span>{syncingHook ? t.syncing : t.syncWebhookBtn}</span>
                  </button>
                  {hookFeedback && (
                    <span className="text-xs text-[var(--success)] font-mono truncate" dir="ltr">
                      {hookFeedback}
                    </span>
                  )}
                </div>
              </section>

              {/* Dedicated GHEXPLORE Bot (@GHEXPLOREAGENT_BOT) */}
              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Bot className="w-5 h-5 text-[var(--brand-teal)]" />
                    <div>
                      <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                        {t.ghexploreBotTitle}
                      </h2>
                      <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.ghexploreBotSub}</p>
                    </div>
                  </div>
                  <StatusPill
                    ok={Boolean(data.ghexploreBot.webhookUrl)}
                    warn={!data.ghexploreBot.webhookUrl}
                    label={data.ghexploreBot.webhookUrl ? 'Connected' : t.offline}
                  />
                </div>

                <div className="text-xs text-[var(--ink-2)] space-y-1 bg-[var(--canvas-2)] border border-[var(--line)] rounded-xl p-3" dir="ltr">
                  <p className="font-semibold text-[var(--brand-navy)]">
                    @{data.ghexploreBot.username || 'GHEXPLOREAGENT_BOT'} · Workspace: {data.ghexploreBot.workspaceLabel} ({data.ghexploreBot.workspaceId})
                  </p>
                  <p className="font-mono break-all">
                    URL: {data.ghexploreBot.webhookUrl || 'Not bound yet'}
                  </p>
                  <p className="font-mono break-all">
                    Tourism Site: {data.ghexploreBot.websiteUrl}
                  </p>
                  <p>
                    Pending: {data.ghexploreBot.pendingUpdateCount} · Secret: {data.ghexploreBot.secretEnabled ? 'ON' : 'OFF'}
                  </p>
                </div>

                <WorkspaceAccountsBox
                  title={t.ghaexploreAccountsTitle}
                  live={data.ghexploreBot.live}
                  labels={{
                    online: t.online,
                    offline: t.offline,
                    groupsCountLabel: t.groupsCountLabel,
                    templatesCountLabel: t.templatesCountLabel,
                    socialPlatformsLabel: t.socialPlatformsLabel
                  }}
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={handleSyncGhexploreWebhook}
                    disabled={syncingGhHook}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold hover:bg-[var(--brand-navy)] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${syncingGhHook ? 'animate-spin' : ''}`} />
                    <span>{syncingGhHook ? t.syncing : t.syncGhexploreWebhookBtn}</span>
                  </button>
                  {ghHookFeedback && (
                    <span className="text-xs text-[var(--success)] font-mono truncate" dir="ltr">
                      {ghHookFeedback}
                    </span>
                  )}
                </div>
              </section>

              {/* Dedicated Publisher-Only Bot (@ABRIDEAGENT_BOT) */}
              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Bot className="w-5 h-5 text-[var(--brand-teal)]" />
                    <div>
                      <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                        {t.publisherBotTitle}
                      </h2>
                      <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.publisherBotSub}</p>
                    </div>
                  </div>
                  <StatusPill
                    ok={Boolean(data.publisherBot.webhookUrl)}
                    warn={!data.publisherBot.webhookUrl}
                    label={data.publisherBot.webhookUrl ? 'Connected' : t.offline}
                  />
                </div>

                <div className="text-xs text-[var(--ink-2)] space-y-1 bg-[var(--canvas-2)] border border-[var(--line)] rounded-xl p-3" dir="ltr">
                  <p className="font-semibold text-[var(--brand-navy)]">
                    @{data.publisherBot.username || 'ABRIDEAGENT_BOT'} · Workspace: {data.publisherBot.config.workspaceLabel}
                  </p>
                  <p className="font-mono break-all">
                    URL: {data.publisherBot.webhookUrl || 'Not bound yet'}
                  </p>
                  <p>
                    Pending: {data.publisherBot.pendingUpdateCount} · Secret: {data.publisherBot.secretEnabled ? 'ON' : 'OFF'}
                  </p>
                </div>

                <WorkspaceAccountsBox
                  title={t.abrideAccountsTitle}
                  live={data.publisherBot.live}
                  labels={{
                    online: t.online,
                    offline: t.offline,
                    groupsCountLabel: t.groupsCountLabel,
                    templatesCountLabel: t.templatesCountLabel,
                    socialPlatformsLabel: t.socialPlatformsLabel
                  }}
                />

                <form onSubmit={handleSavePublisherBot} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--ink)] mb-1">
                      {t.targetProjectLabel}
                    </label>
                    {data.publisherBot.workspaces.length > 0 ? (
                      <select
                        value={pubBotWs}
                        onChange={(e) => {
                          const id = e.target.value;
                          setPubBotWs(id);
                          const found = data.publisherBot.workspaces.find((w) => w.id === id);
                          if (found) setPubBotLabel(found.name);
                        }}
                        className="w-full h-11 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-medium"
                      >
                        {data.publisherBot.workspaces.map((ws) => (
                          <option key={ws.id} value={ws.id}>
                            {ws.name} ({ws.id})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={pubBotWs}
                        onChange={(e) => setPubBotWs(e.target.value)}
                        dir="ltr"
                        className="w-full h-11 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--ink)] mb-1">
                      {t.projectBriefLabel}
                    </label>
                    <input
                      type="text"
                      value={pubBotBrief}
                      onChange={(e) => setPubBotBrief(e.target.value)}
                      placeholder={t.projectBriefPlaceholder}
                      className="w-full h-11 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--ink)] mb-1">
                      {t.botPublisherUrlLabel}
                    </label>
                    <input
                      type="url"
                      value={pubBotUrl}
                      onChange={(e) => setPubBotUrl(e.target.value)}
                      dir="ltr"
                      placeholder={data.publisher.baseUrl}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[var(--ink)] mb-1">
                      {t.botPublisherKeyLabel}
                    </label>
                    <input
                      type="password"
                      name="abride_optional_api_token"
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      readOnly={!pubBotKeyUnlocked}
                      onFocus={() => setPubBotKeyUnlocked(true)}
                      value={pubBotKey}
                      onChange={(e) => setPubBotKey(e.target.value)}
                      dir="ltr"
                      placeholder={data.publisherBot.config.hasCustomApiKey ? '********' : 'fbp_...'}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono"
                    />
                  </div>

                  <label className="flex items-center gap-2.5 text-xs text-[var(--ink)] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={pubBotAllowAll}
                      onChange={(e) => setPubBotAllowAll(e.target.checked)}
                      className="h-4 w-4 rounded border-[var(--line-strong)] accent-[var(--brand-teal-strong)]"
                    />
                    <span>{t.allowAllWorkspacesLabel}</span>
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="submit"
                      disabled={savingPubBot}
                      className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-4 h-4 ${savingPubBot ? 'animate-spin' : ''}`} />
                      <span>{savingPubBot ? t.saving : t.saveAndBindBot}</span>
                    </button>
                    {pubBotFeedback && (
                      <span className="text-xs text-[var(--success)] font-mono truncate" dir="ltr">
                        {pubBotFeedback}
                      </span>
                    )}
                  </div>
                </form>
              </section>
            </div>
          </div>
        )}

        {tab === 'memory' && (
          <div className="space-y-6">
            {/* 1. Per-Project Memory & Instructions */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.projectKnowledgeTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.projectKnowledgeSub}</p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {(projectProfiles.length > 0
                    ? projectProfiles.map((p) => ({ id: p.workspaceId, name: p.name }))
                    : data.allWorkspaces.map((w) => ({ id: w.id, name: w.name }))
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectProjectForKnowledge(p.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                        projForm.workspaceId === p.id
                          ? 'bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]'
                          : 'bg-[var(--canvas-2)] text-[var(--ink)] border-[var(--line)] hover:border-[var(--brand-teal)]'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <form onSubmit={handleSaveProjectProfile} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                        {t.projDomainLabel}
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={projForm.domainUrl}
                        onChange={(e) => setProjForm({ ...projForm, domainUrl: e.target.value })}
                        placeholder="https://..."
                        className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                        {t.projContactsLabel}
                      </label>
                      <input
                        type="text"
                        value={projForm.contacts}
                        onChange={(e) => setProjForm({ ...projForm, contacts: e.target.value })}
                        placeholder="07... / WhatsApp / Email"
                        className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      {t.projAudienceLabel}
                    </label>
                    <input
                      type="text"
                      value={projForm.audience}
                      onChange={(e) => setProjForm({ ...projForm, audience: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      {t.projToneLabel}
                    </label>
                    <input
                      type="text"
                      value={projForm.tone}
                      onChange={(e) => setProjForm({ ...projForm, tone: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      {t.projProductsLabel}
                    </label>
                    <textarea
                      rows={2}
                      value={projForm.productsOrServices}
                      onChange={(e) =>
                        setProjForm({ ...projForm, productsOrServices: e.target.value })
                      }
                      className="w-full p-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      {t.projPublishingRulesLabel}
                    </label>
                    <textarea
                      rows={2}
                      value={projForm.publishingRules}
                      onChange={(e) =>
                        setProjForm({ ...projForm, publishingRules: e.target.value })
                      }
                      className="w-full p-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    />
                  </div>

                  <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3.5 space-y-2">
                    <div>
                      <p className="text-xs font-semibold text-[var(--brand-navy)]">
                        {t.projAgentsTitle} ({projForm.name})
                      </p>
                      <p className="text-[11px] text-[var(--ink-2)]">{t.projAgentsSub}</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(
                        [
                          ['amina', t.agentAminaLabel],
                          ['social_page_manager', t.agentPageManagerLabel],
                          ['social_analytics', t.agentSocialAnalyticsLabel],
                          ['publisher_bot', 'Publisher Bot']
                        ] as const
                      ).map(([agId, agLabel]) => {
                        const enabled = (
                          projForm.enabledAgents || [
                            'amina',
                            'social_page_manager',
                            'social_analytics',
                            'publisher_bot'
                          ]
                        ).includes(agId);
                        return (
                          <button
                            key={agId}
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            onClick={() => {
                              const current = new Set(
                                projForm.enabledAgents || [
                                  'amina',
                                  'social_page_manager',
                                  'social_analytics',
                                  'publisher_bot'
                                ]
                              );
                              if (enabled) current.delete(agId);
                              else current.add(agId);
                              setProjForm({
                                ...projForm,
                                enabledAgents: Array.from(current)
                              });
                            }}
                            className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                              enabled
                                ? 'bg-white border-[var(--brand-teal)]/50 text-[var(--brand-navy)] shadow-xs'
                                : 'bg-[var(--canvas)] border-[var(--line)] text-[var(--ink-3)]'
                            }`}
                          >
                            <span className="truncate">{agLabel}</span>
                            <span
                              className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors shrink-0 ${
                                enabled
                                  ? 'bg-[var(--brand-teal-strong)] justify-end'
                                  : 'bg-slate-300 justify-start'
                              }`}
                            >
                              <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="space-y-3 flex flex-col">
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      {t.projMemorySummaryLabel}
                    </label>
                    <textarea
                      rows={4}
                      value={projForm.memorySummary}
                      onChange={(e) => setProjForm({ ...projForm, memorySummary: e.target.value })}
                      className="w-full p-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs leading-relaxed"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[var(--brand-navy)] mb-1">
                      {t.projInstructionsLabel} ({projForm.name})
                    </label>
                    <textarea
                      rows={4}
                      value={projForm.customInstructions}
                      onChange={(e) =>
                        setProjForm({ ...projForm, customInstructions: e.target.value })
                      }
                      className="w-full p-3 rounded-xl border border-[var(--brand-teal)] bg-[var(--canvas-2)] text-xs leading-relaxed"
                    />
                  </div>

                  <div className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[var(--brand-navy)]">
                      {t.effectivePromptPreviewLabel}
                    </p>
                    <pre
                      dir="auto"
                      className="text-[11px] text-[var(--ink-2)] whitespace-pre-wrap font-mono max-h-28 overflow-y-auto"
                    >
                      {[
                        projForm.memorySummary && `[Memory] ${projForm.memorySummary}`,
                        projForm.customInstructions && `[Instructions] ${projForm.customInstructions}`,
                        ...skills
                          .filter(
                            (s) =>
                              s.enabled &&
                              (s.scope === 'global' || s.workspaceId === projForm.workspaceId)
                          )
                          .map((s) => `[SKILL.md: ${s.name}] ${s.content.slice(0, 140)}...`)
                      ]
                        .filter(Boolean)
                        .join('\n') || t.noItems}
                    </pre>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={savingProjProfile}
                      className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold hover:bg-[var(--brand-navy)] disabled:opacity-45"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{savingProjProfile ? t.saving : t.saveProjectKnowledgeBtn}</span>
                    </button>
                    {projFeedback && (
                      <span className="text-xs font-semibold text-[var(--success)]">
                        {projFeedback}
                      </span>
                    )}
                  </div>
                </div>
              </form>
            </section>

            {/* 2. Mandatory SKILL.md Extensions */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <FileText className="w-5 h-5 text-[var(--brand-teal)]" />
                  <div>
                    <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                      {t.skillsTitle} ({skills.length})
                    </h2>
                    <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.skillsSub}</p>
                  </div>
                </div>

                <div>
                  <input
                    ref={skillFileRef}
                    type="file"
                    accept=".md,.txt,text/markdown,text/plain"
                    className="hidden"
                    onChange={(e) => void handleSkillFileImport(e.target.files)}
                  />
                  <button
                    type="button"
                    onClick={() => skillFileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas-2)] hover:bg-[var(--canvas)] text-xs font-semibold text-[var(--brand-navy)]"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t.uploadSkillFileBtn}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <form onSubmit={handleSaveSkill} className="lg:col-span-5 space-y-3">
                  <input
                    type="text"
                    value={skillName}
                    onChange={(e) => setSkillName(e.target.value)}
                    placeholder={t.skillNamePlaceholder}
                    className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                  />
                  <input
                    type="text"
                    value={skillDesc}
                    onChange={(e) => setSkillDesc(e.target.value)}
                    placeholder={t.skillDescPlaceholder}
                    className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={skillScope}
                      onChange={(e) => setSkillScope(e.target.value === 'project' ? 'project' : 'global')}
                      className="h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    >
                      <option value="global">{t.skillScopeGlobal}</option>
                      <option value="project">{t.skillScopeProject}</option>
                    </select>
                    {skillScope === 'project' && (
                      <select
                        value={skillWorkspaceId}
                        onChange={(e) => setSkillWorkspaceId(e.target.value)}
                        className="h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                      >
                        {(projectProfiles.length > 0
                          ? projectProfiles.map((p) => ({ id: p.workspaceId, name: p.name }))
                          : data.allWorkspaces.map((w) => ({ id: w.id, name: w.name }))
                        ).map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <textarea
                    rows={6}
                    value={skillContent}
                    onChange={(e) => setSkillContent(e.target.value)}
                    placeholder={t.skillContentPlaceholder}
                    className="w-full p-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs font-mono leading-relaxed"
                  />
                  <button
                    type="submit"
                    disabled={savingSkill || !skillName.trim() || !skillContent.trim()}
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-45"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{savingSkill ? t.saving : t.saveSkillBtn}</span>
                  </button>
                </form>

                <div className="lg:col-span-7 space-y-2.5 max-h-[380px] overflow-y-auto">
                  {skills.length === 0 ? (
                    <p className="text-xs text-[var(--ink-2)] py-8 text-center">{t.noItems}</p>
                  ) : (
                    skills.map((sk) => (
                      <div
                        key={sk.id}
                        className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]">
                              {sk.scope === 'project' ? sk.workspaceId : 'global'}
                            </span>
                            <span className="text-xs font-semibold text-[var(--brand-navy)]">
                              {sk.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={sk.enabled}
                                onChange={(e) => void handleToggleSkill(sk.id, e.target.checked)}
                                className="accent-[var(--brand-teal-strong)]"
                              />
                              <span>{t.skillEnabledLabel}</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setSkillIdEditing(sk.id);
                                setSkillName(sk.name);
                                setSkillDesc(sk.description);
                                setSkillScope(sk.scope);
                                if (sk.workspaceId) setSkillWorkspaceId(sk.workspaceId);
                                setSkillContent(sk.content);
                              }}
                              className="px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-[11px] font-medium"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSkill(sk.id)}
                              className="p-1 rounded-lg text-[var(--danger)] hover:bg-[var(--danger)]/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <pre className="text-[11px] text-[var(--ink-2)] whitespace-pre-wrap font-mono max-h-24 overflow-y-auto">
                          {sk.content}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>

            {/* 3. Core Agent & Publisher Bot System Instructions */}
            <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.coreInstructionsTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.coreInstructionsSub}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCoreInstructions((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs font-semibold text-[var(--brand-navy)]"
                >
                  {showCoreInstructions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span>{t.showInstructionsBtn}</span>
                </button>
              </div>

              {showCoreInstructions && (
                <pre
                  dir="ltr"
                  className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 text-[11px] text-[var(--ink)] whitespace-pre-wrap font-mono max-h-72 overflow-y-auto leading-relaxed"
                >
                  {data.coreInstructions}
                </pre>
              )}

              <div className="border-t border-[var(--line)] pt-3">
                <button
                  type="button"
                  onClick={() => setShowPublisherInstructions((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-navy)]"
                >
                  {showPublisherInstructions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span>{t.publisherInstructionsTitle}</span>
                </button>
                {showPublisherInstructions && (
                  <pre
                    dir="ltr"
                    className="mt-2 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 text-[11px] text-[var(--ink)] whitespace-pre-wrap font-mono max-h-60 overflow-y-auto leading-relaxed"
                  >
                    {data.publisherBotInstructions}
                  </pre>
                )}
              </div>

              <div className="border-t border-[var(--line)] pt-3">
                <button
                  type="button"
                  onClick={() => setShowSocialAnalyticsInstructions((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-navy)]"
                >
                  {showSocialAnalyticsInstructions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span>{t.socialAnalyticsInstructionsTitle}</span>
                </button>
                {showSocialAnalyticsInstructions && (
                  <pre
                    dir="ltr"
                    className="mt-2 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 text-[11px] text-[var(--ink)] whitespace-pre-wrap font-mono max-h-60 overflow-y-auto leading-relaxed"
                  >
                    {data.socialAnalyticsInstructions}
                  </pre>
                )}
              </div>

              <div className="border-t border-[var(--line)] pt-3">
                <button
                  type="button"
                  onClick={() => setShowPageManagerInstructions((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-navy)]"
                >
                  {showPageManagerInstructions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  <span>{t.pageManagerInstructionsTitle}</span>
                </button>
                {showPageManagerInstructions && (
                  <pre
                    dir="ltr"
                    className="mt-2 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 text-[11px] text-[var(--ink)] whitespace-pre-wrap font-mono max-h-60 overflow-y-auto leading-relaxed"
                  >
                    {data.socialPageManagerInstructions}
                  </pre>
                )}
              </div>

              <form onSubmit={handleSaveGlobalInstructions} className="space-y-2.5 pt-2 border-t border-[var(--line)]">
                <label className="block text-xs font-semibold text-[var(--brand-navy)]">
                  {t.customGlobalInstructionsLabel}
                </label>
                <textarea
                  rows={3}
                  value={customGlobalInstructions}
                  onChange={(e) => setCustomGlobalInstructions(e.target.value)}
                  className="w-full p-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs leading-relaxed"
                />
                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={savingGlobalInstr}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-45"
                  >
                    <span>{savingGlobalInstr ? t.saving : t.saveGlobalInstructionsBtn}</span>
                  </button>
                  {globalInstrFeedback && (
                    <span className="text-xs font-semibold text-[var(--success)]">
                      {globalInstrFeedback}
                    </span>
                  )}
                </div>
              </form>
            </section>

            {/* 4. General Long-Term Memories */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Add/Update Memory */}
            <section className="lg:col-span-5 bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4 h-fit">
              <div className="flex items-center gap-2.5">
                <Brain className="w-5 h-5 text-[var(--brand-teal)]" />
                <div>
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                    {t.memoryAddTitle}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.memorySub}</p>
                </div>
              </div>

              <form onSubmit={handleSaveMemory} className="space-y-3">
                <div>
                  <input
                    type="text"
                    value={memTitle}
                    onChange={(e) => setMemTitle(e.target.value)}
                    placeholder={t.memoryTitlePlaceholder}
                    className="w-full h-11 px-3.5 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[var(--ink-2)] mb-1">
                      {t.memoryCategoryLabel}
                    </label>
                    <select
                      value={memCategory}
                      onChange={(e) => setMemCategory(e.target.value as MemoryItem['category'])}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    >
                      {(['fact', 'project', 'rule', 'strategy', 'preference', 'contact', 'workflow'] as const).map(
                        (cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[var(--ink-2)] mb-1">
                      {t.memoryWorkspaceLabel}
                    </label>
                    <select
                      value={memWorkspaceId}
                      onChange={(e) => setMemWorkspaceId(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    >
                      <option value="">Global / All</option>
                      {data.allWorkspaces.map((ws) => (
                        <option key={ws.id} value={ws.id}>
                          {ws.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder={t.memoryContentPlaceholder}
                  className="w-full p-3.5 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs leading-relaxed"
                />

                <div className="flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={memImportance === 'high'}
                      onChange={(e) => setMemImportance(e.target.checked ? 'high' : 'normal')}
                      className="h-4 w-4 accent-[var(--brand-teal-strong)]"
                    />
                    <span>{t.memoryImportanceHigh}</span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingMem || !memTitle.trim() || !memContent.trim()}
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-45"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{savingMem ? t.saving : t.memorySaveBtn}</span>
                  </button>
                </div>
              </form>
            </section>

            {/* Stored Memories List */}
            <section className="lg:col-span-7 bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-6 shadow-[var(--sh-1)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-[var(--brand-navy)]">
                  {t.memoryTitle} ({memories.length})
                </h2>
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="w-4 h-4 text-[var(--ink-3)] absolute top-1/2 -translate-y-1/2 start-3" />
                  <input
                    type="text"
                    value={memSearch}
                    onChange={(e) => setMemSearch(e.target.value)}
                    placeholder={t.memorySearchPlaceholder}
                    className="w-full h-10 ps-9 pe-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                  />
                </div>
              </div>

              {memories.length === 0 ? (
                <p className="text-xs text-[var(--ink-2)] py-8 text-center">{t.memoryEmpty}</p>
              ) : (
                <div className="space-y-3 max-h-[540px] overflow-y-auto">
                  {memories
                    .filter((m) => {
                      const q = memSearch.trim().toLowerCase();
                      if (!q) return true;
                      return `${m.title} ${m.content} ${m.category} ${m.workspaceId || ''}`
                        .toLowerCase()
                        .includes(q);
                    })
                    .map((m) => (
                      <div
                        key={m.id}
                        className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]">
                              {m.category}
                            </span>
                            {m.workspaceId && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--canvas)] border border-[var(--line)] text-[var(--ink-2)]">
                                {m.workspaceId}
                              </span>
                            )}
                            {m.importance === 'high' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--warning)]/15 text-[var(--warning)]">
                                ★
                              </span>
                            )}
                            <h3 className="text-xs font-semibold text-[var(--brand-navy)]">
                              {m.title}
                            </h3>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleDeleteMemory(m.id)}
                            aria-label={t.memoryDeleteBtn}
                            className="p-1.5 rounded-lg text-[var(--danger)] hover:bg-[var(--danger)]/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <p className="text-xs text-[var(--ink)] whitespace-pre-wrap leading-relaxed">
                          {m.content}
                        </p>
                      </div>
                    ))}
                </div>
              )}
            </section>
          </div>
          </div>
        )}

        {tab === 'copilot' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Interactive Voice Copilot */}
            <section className="lg:col-span-7 bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)] flex flex-col min-h-[560px]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--line)]">
                <div className="flex items-center gap-2.5">
                  <Bot className="w-5 h-5 text-[var(--brand-teal)]" />
                  <h2 className="text-base font-semibold text-[var(--brand-navy)]">{t.copilotTitle}</h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={copilotAgentId}
                    onChange={(e) =>
                      setCopilotAgentId(
                        e.target.value as 'amina' | 'social_page_manager' | 'social_analytics'
                      )
                    }
                    aria-label={t.copilotAgentLabel}
                    className="h-9 px-2.5 rounded-xl border border-[var(--brand-teal)] bg-[var(--brand-teal-soft)] text-xs font-semibold text-[var(--brand-teal-strong)]"
                  >
                    <option value="amina">{t.agentAminaLabel}</option>
                    <option value="social_page_manager">{t.agentPageManagerLabel}</option>
                    <option value="social_analytics">{t.agentSocialAnalyticsLabel}</option>
                  </select>

                  <select
                    value={copilotWorkspaceId}
                    onChange={(e) => setCopilotWorkspaceId(e.target.value)}
                    aria-label={t.copilotWorkspaceScope}
                    className="h-9 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs font-medium text-[var(--brand-navy)]"
                  >
                    <option value="">{t.copilotAllProjectsAuto}</option>
                    {data.allWorkspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name} ({ws.selectedGroups}/{ws.groupsCount})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setAutoVoiceReply((v) => !v)}
                    title={t.copilotVoiceToggle}
                    className={`h-9 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 ${
                      autoVoiceReply
                        ? 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]'
                        : 'border-[var(--line)] bg-[var(--canvas)] text-[var(--ink-2)]'
                    }`}
                  >
                    {autoVoiceReply ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleResetCopilot()}
                    disabled={busyStage !== 'idle'}
                    title={t.copilotResetBtn}
                    className="h-9 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-xs font-medium text-[var(--ink-2)] inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t.copilotResetBtn}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 border-b border-[var(--line)] bg-[var(--canvas-2)]/60 px-2 rounded-b-xl">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_analytics');
                      void sendCopilotMessage(
                        copilotWorkspaceId
                          ? `حلل حسابات وصفحات المشروع (${copilotWorkspaceId}) وأعطني الأرقام والنصائح العملية`
                          : 'حلل كل المشاريع وأرقام السوشل ميديا لكل مشروع وأعطني أهم النصائح والتحسينات'
                      );
                    }}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)] border border-[var(--brand-teal)]/30 text-[11px] font-semibold hover:bg-[var(--brand-teal)] hover:text-white transition-colors disabled:opacity-45"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>{t.socialAnalyticsQuickAnalyze}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_page_manager');
                      void sendCopilotMessage(
                        'افتح الآن فيسبوك وإنستغرام وتيكتوك، توجه إلى الإشعارات، وإذا وجد منشور جديد أو تعليقات اقرأها كلها ورد عليها ثم أعطني الملخص والاقتراحات المساعدة'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--brand-teal)]/35 bg-[var(--brand-teal-soft)] hover:bg-[var(--brand-teal)] hover:text-white text-[11px] font-semibold text-[var(--brand-teal-strong)] disabled:opacity-45"
                  >
                    {t.pageManagerCheckBtn}
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_page_manager');
                      void sendCopilotMessage(
                        'افحص البايو الحالي في صفحات فيسبوك وإنستغرام وتيكتوك واقترح تعديلات أفضل ثم انتظر موافقتي أو طبّقها'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    {t.pageManagerBioBtn}
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_page_manager');
                      void sendCopilotMessage(
                        'أعطني اقتراحات مساعدة لتحسين التفاعل والردود في الصفحات بناءً على ذاكرة المشروع والتعليقات الأخيرة'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    {t.pageManagerTipsBtn}
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_analytics');
                      void sendCopilotMessage(
                        'افتح لوحة تحليلات إنستغرام (Instagram Insights) وحلل الأرقام والتفاعل الظاهرة وأرسل لي التقرير ولقطة الشاشة'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    {t.socialAnalyticsOpenIg}
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_analytics');
                      void sendCopilotMessage(
                        'افتح لوحة تحليلات Meta Business Suite (Facebook & Instagram Insights) وحلل الوصول والتفاعل وأعطني نصائح'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    {t.socialAnalyticsOpenFb}
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('social_analytics');
                      void sendCopilotMessage(
                        'افتح لوحة تحليلات TikTok Analytics وحلل المشاهدات والتفاعل وأعطني نصائح لتحسين الأداء'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    {t.socialAnalyticsOpenTt}
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('amina');
                      void sendCopilotMessage(
                        'أعطني التقرير اليومي الكامل لمتجر CONTIDIGITAL: المبيعات اليوم، المحادثات غير المقروءة، الإيصالات المعلقة، ونقص المخزون'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--brand-navy)]/30 bg-[var(--brand-navy)]/5 hover:bg-[var(--brand-navy)] hover:text-white text-[11px] font-semibold text-[var(--brand-navy)] disabled:opacity-45"
                  >
                    تقرير CONTIDIGITAL
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('amina');
                      void sendCopilotMessage(
                        'اقرأي آخر المحادثات غير المقروءة في CONTIDIGITAL ولخصي لي طلبات الزبائن حتى أرد عليها'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    رسائل CONTIDIGITAL
                  </button>
                  <button
                    type="button"
                    disabled={busyStage !== 'idle'}
                    onClick={() => {
                      setCopilotAgentId('amina');
                      void sendCopilotMessage(
                        'أعطني تقرير المحاسبة وتحاليل الموظفين (المبيعات وعدد الحسابات وصافي الربح) لآخر 30 يوم في CONTIDIGITAL'
                      );
                    }}
                    className="h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] text-[11px] font-medium text-[var(--ink)] disabled:opacity-45"
                  >
                    محاسبة وموظفي المتجر
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRefreshSocialAnalytics()}
                  disabled={refreshingAnalytics}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-[11px] font-semibold text-[var(--brand-navy)] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingAnalytics ? 'animate-spin' : ''}`} />
                  <span>{t.socialAnalyticsRefreshBtn}</span>
                </button>
              </div>

              {socialAnalytics && socialAnalytics.projects.length > 0 && (
                <div className="py-2.5 border-b border-[var(--line)]">
                  <div className="flex items-center justify-between mb-1.5 px-1">
                    <span className="text-[11px] font-semibold text-[var(--brand-navy)] flex items-center gap-1.5">
                      <BarChart3 className="w-3.5 h-3.5 text-[var(--brand-teal)]" />
                      <span>{t.socialAnalyticsTitle}</span>
                    </span>
                    <span className="text-[10px] text-[var(--ink-3)]">
                      {socialAnalytics.projectsCount} projects
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {socialAnalytics.projects.slice(0, 6).map((proj) => (
                      <button
                        key={proj.workspaceId}
                        type="button"
                        onClick={() => {
                          setCopilotWorkspaceId(proj.workspaceId);
                          setCopilotAgentId('social_analytics');
                        }}
                        className={`text-start rounded-xl border p-2.5 transition-colors ${
                          copilotWorkspaceId === proj.workspaceId
                            ? 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)]/50'
                            : 'border-[var(--line)] bg-[var(--canvas-2)] hover:border-[var(--brand-teal)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-[var(--brand-navy)] truncate">
                            {proj.workspaceName}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--brand-teal-strong)]" dir="ltr">
                            {proj.social.successRatePct}%
                          </span>
                        </div>
                        <p className="text-[10px] text-[var(--ink-2)] mt-1" dir="ltr">
                          FB {proj.groups.selected}/{proj.groups.total} · Q:{proj.social.queuedMediaCount} · Pub:{proj.social.publishedCount}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex-1 overflow-y-auto py-4 space-y-3 max-h-[460px]">
                {turns.length === 0 ? (
                  <p className="text-sm text-[var(--ink-2)] text-center py-12">
                    {t.copilotPlaceholder}
                  </p>
                ) : (
                  turns.map((turn) => (
                    <div
                      key={turn.id}
                      className={`rounded-2xl p-4 text-sm max-w-[92%] space-y-2.5 shadow-xs ${
                        turn.role === 'user'
                          ? 'bg-gradient-to-r from-[#0B1B3B] to-[#16346B] text-white ms-auto'
                          : 'bg-white border border-[var(--line)] text-[var(--ink)] me-auto'
                      }`}
                    >
                      {turn.role === 'assistant' && turn.attempts && turn.attempts > 1 && (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <Sparkles className="w-3 h-3" />
                          <span>
                            {locale === 'ar'
                              ? `تم التحليل والإصلاح التلقائي (${turn.attempts} محاولات)`
                              : `Self-Healing Recovery (${turn.attempts} attempts)`}
                          </span>
                        </div>
                      )}
                      {turn.mediaUrls && turn.mediaUrls.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {turn.mediaUrls.map((u) => (
                            <a
                              key={u}
                              href={u}
                              target="_blank"
                              rel="noreferrer"
                              className="w-16 h-16 rounded-lg overflow-hidden border border-white/20 block"
                            >
                              <Image
                                src={u}
                                alt="Attached"
                                width={64}
                                height={64}
                                unoptimized
                                className="w-full h-full object-cover"
                              />
                            </a>
                          ))}
                        </div>
                      )}

                      <p className="whitespace-pre-wrap leading-relaxed">{turn.text}</p>

                      {turn.deliverables && turn.deliverables.length > 0 && (
                        <div className="space-y-2 pt-1">
                          {turn.deliverables.map((deliv, dIdx) => {
                            if (deliv.kind === 'text' && deliv.text) {
                              return (
                                <div
                                  key={dIdx}
                                  className="rounded-xl border border-[var(--brand-teal)]/40 bg-[var(--canvas)] p-3 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-semibold text-[var(--brand-navy)]">
                                      {deliv.title || 'Text Deliverable'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void navigator.clipboard?.writeText(deliv.text || '')}
                                      className="px-2 py-0.5 rounded-md border border-[var(--line)] bg-[var(--canvas-2)] text-[10px] font-semibold text-[var(--brand-teal-strong)]"
                                    >
                                      Copy
                                    </button>
                                  </div>
                                  <pre className="whitespace-pre-wrap text-xs text-[var(--ink)] font-sans leading-relaxed">
                                    {deliv.text}
                                  </pre>
                                </div>
                              );
                            }
                            if (deliv.kind === 'document' && deliv.text) {
                              const fname = deliv.filename || 'deliverable.md';
                              return (
                                <div
                                  key={dIdx}
                                  className="rounded-xl border border-[var(--line)] bg-[var(--canvas)] p-3 flex items-center justify-between gap-2"
                                >
                                  <span className="text-xs font-mono text-[var(--brand-navy)] truncate" dir="ltr">
                                    {fname}
                                  </span>
                                  <a
                                    href={`data:text/plain;charset=utf-8,${encodeURIComponent(deliv.text)}`}
                                    download={fname}
                                    className="px-2.5 py-1 rounded-lg bg-[var(--brand-navy)] text-white text-[11px] font-semibold shrink-0"
                                  >
                                    Download
                                  </a>
                                </div>
                              );
                            }
                            return null;
                          })}
                        </div>
                      )}

                      {turn.toolsUsed && turn.toolsUsed.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1" dir="ltr">
                          <Wrench className="w-3 h-3 text-[var(--ink-3)]" />
                          {turn.toolsUsed.map((toolName) => (
                            <span
                              key={toolName}
                              className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--canvas)] border border-[var(--line)] text-[var(--ink-2)]"
                            >
                              {toolName}
                            </span>
                          ))}
                        </div>
                      )}

                      {turn.screenshots && turn.screenshots.length > 0 && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          {turn.screenshots.map((shotUrl) => (
                            <a
                              key={shotUrl}
                              href={shotUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--canvas)] block"
                            >
                              <Image
                                src={shotUrl}
                                alt="Proof screenshot"
                                width={320}
                                height={200}
                                unoptimized
                                className="w-full h-32 object-cover"
                              />
                            </a>
                          ))}
                        </div>
                      )}

                      {turn.proofLinks && turn.proofLinks.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1" dir="ltr">
                          {turn.proofLinks.map((link) => (
                            <a
                              key={link}
                              href={link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--canvas)] border border-[var(--line)] text-[11px] font-medium text-[var(--brand-teal-strong)] hover:underline max-w-full truncate"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">{link}</span>
                            </a>
                          ))}
                        </div>
                      )}

                      {turn.audioUrl && (
                        <button
                          type="button"
                          onClick={() => void new Audio(turn.audioUrl).play().catch(() => {})}
                          className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-teal-strong)]"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>{t.playVoice}</span>
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="pt-3 border-t border-[var(--line)] space-y-2.5">
                {stagedMedia.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 bg-[var(--canvas-2)] border border-[var(--line)] rounded-xl p-2">
                    <span className="text-[11px] font-medium text-[var(--ink-2)] px-1">
                      {t.copilotStagedMediaLabel} ({stagedMedia.length}):
                    </span>
                    {stagedMedia.map((u) => (
                      <div key={u} className="relative w-10 h-10 rounded-lg overflow-hidden border border-[var(--line)]">
                        <Image
                          src={u}
                          alt="Staged"
                          width={40}
                          height={40}
                          unoptimized
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {busyStage !== 'idle' && (
                  <p className="text-xs text-[var(--brand-teal-strong)] font-medium">
                    {busyStage === 'transcribing' ? t.transcribing : t.thinking}
                  </p>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => void handleMediaUpload(e.target.files)}
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMic}
                    disabled={busyStage !== 'idle'}
                    aria-label={recording ? t.stopMic : t.startMic}
                    className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                      recording
                        ? 'bg-[var(--danger)] text-white'
                        : 'bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)] hover:bg-[var(--brand-teal)] hover:text-white'
                    }`}
                  >
                    {recording ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busyStage !== 'idle' || uploadingMedia}
                    title={uploadingMedia ? t.copilotUploadingMedia : t.copilotAttachMedia}
                    className="h-11 w-11 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] hover:bg-[var(--canvas-2)] flex items-center justify-center shrink-0 text-[var(--ink)] disabled:opacity-45"
                  >
                    <Paperclip className={`w-4 h-4 ${uploadingMedia ? 'animate-pulse' : ''}`} />
                  </button>

                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void sendCopilotMessage(chatInput);
                      }
                    }}
                    placeholder={t.copilotPlaceholder}
                    className="flex-1 h-11 px-3.5 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-sm"
                  />

                  <button
                    type="button"
                    onClick={() => void sendCopilotMessage(chatInput)}
                    disabled={busyStage !== 'idle' || (!chatInput.trim() && stagedMedia.length === 0)}
                    className="h-11 px-4 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Send className="w-4 h-4" />
                    <span className="hidden sm:inline">{t.send}</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Right Column: Telegram History + Media + Audit Log */}
            <div className="lg:col-span-5 space-y-6">
              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <h2 className="text-sm font-semibold text-[var(--brand-navy)] mb-3">
                  {t.telegramSessionTitle}
                </h2>
                {data.telegram.history.length === 0 ? (
                  <p className="text-xs text-[var(--ink-2)]">{t.noItems}</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {data.telegram.history.slice(-6).map((m, idx) => (
                      <div
                        key={idx}
                        className="rounded-xl bg-[var(--canvas-2)] border border-[var(--line)] px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-[var(--brand-navy)] me-2">
                          {m.role === 'user' ? 'Admin:' : 'Amina:'}
                        </span>
                        <span className="text-[var(--ink-2)]">{m.content.slice(0, 180)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <div className="flex items-center gap-2 mb-3">
                  <ImageIcon className="w-4 h-4 text-[var(--brand-teal)]" />
                  <h2 className="text-sm font-semibold text-[var(--brand-navy)]">
                    {t.recentMediaTitle}
                  </h2>
                </div>
                {data.recentMedia.length === 0 ? (
                  <p className="text-xs text-[var(--ink-2)]">{t.noItems}</p>
                ) : (
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                    {data.recentMedia.slice(0, 12).map((m) => (
                      <a
                        key={m.url}
                        href={m.url}
                        target="_blank"
                        rel="noreferrer"
                        className="aspect-square rounded-lg overflow-hidden border border-[var(--line)] bg-[var(--canvas-2)] block"
                      >
                        <Image
                          src={m.url}
                          alt={m.caption || 'Media'}
                          width={120}
                          height={120}
                          unoptimized
                          className="w-full h-full object-cover"
                        />
                      </a>
                    ))}
                  </div>
                )}
              </section>

              <section className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)]">
                <h2 className="text-sm font-semibold text-[var(--brand-navy)] mb-3">
                  {t.auditLogTitle}
                </h2>
                {data.auditLogs.length === 0 ? (
                  <p className="text-xs text-[var(--ink-2)]">{t.noItems}</p>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {data.auditLogs.slice(0, 10).map((log) => (
                      <div
                        key={log.id}
                        className="flex items-center justify-between gap-2 text-xs border-b border-[var(--line)] last:border-b-0 py-1.5"
                      >
                        <span className="font-mono text-[var(--brand-navy)] truncate" dir="ltr">
                          {log.action} · {log.entity}
                        </span>
                        <span className="text-[11px] text-[var(--ink-3)] shrink-0" dir="ltr">
                          {log.created_at.slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
