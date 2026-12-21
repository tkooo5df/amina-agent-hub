'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  ArrowLeft,
  Bell,
  Bot,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  XCircle
} from 'lucide-react';
import type {
  AgentDirectoryEntry,
  AgentRunLogEntry,
  AgentTaskDefinition,
  HubAgentId,
  ManagedPlatform,
  ScheduleIntervalPreset
} from '@/lib/ai/agent-automation';
import type { ProjectProfile } from '@/lib/ai/project-knowledge';
import type { HubLocale } from '@/lib/hub/i18n';

interface WorkspaceOption {
  id: string;
  name: string;
}

interface AgentsManagerProps {
  initialAgents: AgentDirectoryEntry[];
  initialTasks: AgentTaskDefinition[];
  initialRunLogs: AgentRunLogEntry[];
  workspaces: WorkspaceOption[];
  initialProjectProfiles: ProjectProfile[];
  initialInstructionsMap: Record<HubAgentId, string>;
}

const LABELS: Record<
  HubLocale,
  {
    pageTitle: string;
    pageSub: string;
    backToHub: string;
    runDueBtn: string;
    runningDue: string;
    agentsSectionTitle: string;
    tasksCount: string;
    activeAutoCount: string;
    filterAll: string;
    pageMgrQuickTitle: string;
    pageMgrQuickSub: string;
    checkNotifBtn: string;
    bioPlatformLabel: string;
    bioProjectLabel: string;
    bioPlaceholder: string;
    bioSaveBtn: string;
    bioCharLimit: string;
    formTitleAdd: string;
    formTitleEdit: string;
    agentField: string;
    titleField: string;
    descField: string;
    promptField: string;
    projectField: string;
    allProjectsOption: string;
    platformsField: string;
    scheduleField: string;
    customMinutesField: string;
    enabledField: string;
    telegramNotifyField: string;
    saveTaskBtn: string;
    cancelEditBtn: string;
    tasksListTitle: string;
    runNowBtn: string;
    runningNow: string;
    pauseBtn: string;
    enableBtn: string;
    editBtn: string;
    deleteBtn: string;
    nextRunLabel: string;
    lastRunLabel: string;
    neverRun: string;
    logsTitle: string;
    noLogs: string;
    cronCardTitle: string;
    cronCardSub: string;
    showInstr: string;
    presets: Record<ScheduleIntervalPreset, string>;
  }
> = {
  ar: {
    pageTitle: 'مركز الوكلاء والمهام والأتمتة',
    pageSub: 'إدارة كافة الوكلاء، مسير الصفحات (فيسبوك / إنستغرام / تيكتوك)، المهام والجدولة الآلية',
    backToHub: 'العودة للوحة الرئيسية',
    runDueBtn: 'تشغيل المهام المستحقة الآن',
    runningDue: 'جاري تشغيل الأتمتة...',
    agentsSectionTitle: 'الوكلاء المتاحون وقدراتهم',
    tasksCount: 'المهام',
    activeAutoCount: 'أتمتة مفعّلة',
    filterAll: 'كل الوكلاء',
    pageMgrQuickTitle: 'إجراءات سريعة — وكيل مسيّر الصفحات (FB / IG / TikTok)',
    pageMgrQuickSub: 'فحص الإشعارات والرد على كل التعليقات أو تعديل البايو مباشرة عبر المتصفح مع اقتراحات مساعدة',
    checkNotifBtn: 'فتح المنصات + فحص الإشعارات والرد على التعليقات الآن',
    bioPlatformLabel: 'المنصة لتعديل البايو',
    bioProjectLabel: 'المشروع',
    bioPlaceholder: 'اكتب نص البايو الجديد هنا (أو اتركه قصيراً ومقنعاً مع CTA)...',
    bioSaveBtn: 'تعديل / معاينة البايو عبر الوكيل',
    bioCharLimit: 'الحد الأقصى للأحرف',
    formTitleAdd: 'إضافة مهمة جديدة أو أتمتة للوكيل',
    formTitleEdit: 'تعديل المهمة والأتمتة',
    agentField: 'الوكيل المسؤول',
    titleField: 'عنوان المهمة',
    descField: 'وصف مختصر (اختياري)',
    promptField: 'التعليمات والأمر الكامل الذي ينفذه الوكيل',
    projectField: 'المشروع المستهدف',
    allProjectsOption: 'كل المشاريع المتاحة',
    platformsField: 'المنصات المستهدفة',
    scheduleField: 'جدولة الأتمتة (التكرار)',
    customMinutesField: 'الفترة المخصصة (بالدقائق)',
    enabledField: 'مفعّلة للأتمتة',
    telegramNotifyField: 'إرسال النتيجة ولقطات الشاشة على تلغرام تلقائياً',
    saveTaskBtn: 'حفظ المهمة والأتمتة',
    cancelEditBtn: 'إلغاء التعديل',
    tasksListTitle: 'المهام المجدولة واليدوية',
    runNowBtn: 'تشغيل الآن',
    runningNow: 'جاري التنفيذ...',
    pauseBtn: 'إيقاف الأتمتة',
    enableBtn: 'تفعيل',
    editBtn: 'تعديل',
    deleteBtn: 'حذف',
    nextRunLabel: 'التشغيل القادم',
    lastRunLabel: 'آخر تشغيل',
    neverRun: 'لم تُنفّذ بعد',
    logsTitle: 'سجل التنفيذ والأتمتة الأخير',
    noLogs: 'لا توجد عمليات منفذة مسجلة بعد.',
    cronCardTitle: 'رابط الأتمتة السحابية (Cron API)',
    cronCardSub:
      'يستدعي Vercel هذا المسار تلقائياً، كما يمكنك ربطه بأي مجدول مجاني (مثل cron-job.org كل ساعة) مع الترويسة Authorization: Bearer <CRON_SECRET> لتنفيذ مهام كل ساعة أو ساعتين أو 6 ساعات أو يومين بدقة.',
    showInstr: 'عرض تعليمات الوكيل',
    presets: {
      manual: 'تشغيل يدوي فقط',
      every_1h: 'كل ساعة',
      every_2h: 'كل ساعتين',
      every_5h: 'كل 5 ساعات',
      every_6h: 'كل 6 ساعات',
      every_12h: 'كل 12 ساعة',
      every_1d: 'كل يوم (24 ساعة)',
      every_2d: 'كل يومين (48 ساعة)',
      custom_minutes: 'فترة مخصصة بالدقائق'
    }
  },
  fr: {
    pageTitle: 'Centre Agents, Tâches & Automatisations',
    pageSub: 'Gérez tous vos agents, le Page Manager (FB/IG/TikTok), les tâches et la planification automatique',
    backToHub: 'Retour au Hub',
    runDueBtn: 'Exécuter les tâches dues',
    runningDue: 'Exécution en cours...',
    agentsSectionTitle: 'Agents Actifs & Capacités',
    tasksCount: 'Tâches',
    activeAutoCount: 'Auto actives',
    filterAll: 'Tous les agents',
    pageMgrQuickTitle: 'Actions Rapides — Gestionnaire de Pages (FB / IG / TikTok)',
    pageMgrQuickSub: 'Vérifiez notifications & commentaires ou modifiez la Bio directement',
    checkNotifBtn: 'Ouvrir plateformes + vérifier notifications & répondre aux commentaires',
    bioPlatformLabel: 'Plateforme Bio',
    bioProjectLabel: 'Projet',
    bioPlaceholder: 'Nouveau texte de Bio...',
    bioSaveBtn: 'Mettre à jour / Préparer Bio',
    bioCharLimit: 'Limite caractères',
    formTitleAdd: 'Ajouter une tâche ou automatisation',
    formTitleEdit: 'Modifier la tâche',
    agentField: 'Agent',
    titleField: 'Titre',
    descField: 'Description (optionnel)',
    promptField: 'Instructions exécutées par l’agent',
    projectField: 'Projet cible',
    allProjectsOption: 'Tous les projets',
    platformsField: 'Plateformes',
    scheduleField: 'Fréquence d’automatisation',
    customMinutesField: 'Intervalle personnalisé (min)',
    enabledField: 'Activée',
    telegramNotifyField: 'Notifier sur Telegram',
    saveTaskBtn: 'Enregistrer la tâche',
    cancelEditBtn: 'Annuler',
    tasksListTitle: 'Tâches planifiées et manuelles',
    runNowBtn: 'Exécuter',
    runningNow: 'En cours...',
    pauseBtn: 'Pause',
    enableBtn: 'Activer',
    editBtn: 'Modifier',
    deleteBtn: 'Supprimer',
    nextRunLabel: 'Prochaine exécution',
    lastRunLabel: 'Dernière exécution',
    neverRun: 'Jamais exécutée',
    logsTitle: 'Historique récent des exécutions',
    noLogs: 'Aucune exécution enregistrée.',
    cronCardTitle: 'Endpoint d’Automatisation (Cron API)',
    cronCardSub:
      'Déclenchez /api/cron/agents via Vercel Cron ou cron-job.org avec Authorization: Bearer <CRON_SECRET>.',
    showInstr: 'Voir instructions',
    presets: {
      manual: 'Manuel uniquement',
      every_1h: 'Chaque heure',
      every_2h: 'Toutes les 2 heures',
      every_5h: 'Toutes les 5 heures',
      every_6h: 'Toutes les 6 heures',
      every_12h: 'Toutes les 12 heures',
      every_1d: 'Chaque jour (24h)',
      every_2d: 'Tous les 2 jours (48h)',
      custom_minutes: 'Intervalle personnalisé'
    }
  },
  en: {
    pageTitle: 'Agents, Tasks & Automation Center',
    pageSub: 'Manage all AI agents, Social Page Manager (FB/IG/TikTok), tasks, and automated schedules',
    backToHub: 'Back to Hub',
    runDueBtn: 'Run Due Automations Now',
    runningDue: 'Running automations...',
    agentsSectionTitle: 'Registered AI Agents & Capabilities',
    tasksCount: 'Tasks',
    activeAutoCount: 'Active schedules',
    filterAll: 'All Agents',
    pageMgrQuickTitle: 'Quick Actions — Social Page Manager (FB / IG / TikTok)',
    pageMgrQuickSub: 'Open platforms, check notifications & reply to all comments, or update Bio',
    checkNotifBtn: 'Open Platforms + Check Notifications & Reply to All Comments Now',
    bioPlatformLabel: 'Platform',
    bioProjectLabel: 'Project',
    bioPlaceholder: 'Enter new Bio text...',
    bioSaveBtn: 'Preview / Update Bio via Agent',
    bioCharLimit: 'Max characters',
    formTitleAdd: 'Add New Task or Automation',
    formTitleEdit: 'Edit Task & Automation',
    agentField: 'Assigned Agent',
    titleField: 'Task Title',
    descField: 'Short Description (optional)',
    promptField: 'Full Agent Prompt / Instructions',
    projectField: 'Target Project',
    allProjectsOption: 'All Available Projects',
    platformsField: 'Target Platforms',
    scheduleField: 'Automation Interval',
    customMinutesField: 'Custom Interval (minutes)',
    enabledField: 'Automation Enabled',
    telegramNotifyField: 'Send summary & screenshots to Telegram automatically',
    saveTaskBtn: 'Save Task & Schedule',
    cancelEditBtn: 'Cancel Edit',
    tasksListTitle: 'Scheduled & Manual Agent Tasks',
    runNowBtn: 'Run Now',
    runningNow: 'Running...',
    pauseBtn: 'Pause',
    enableBtn: 'Enable',
    editBtn: 'Edit',
    deleteBtn: 'Delete',
    nextRunLabel: 'Next run',
    lastRunLabel: 'Last run',
    neverRun: 'Never executed',
    logsTitle: 'Recent Execution & Automation Logs',
    noLogs: 'No execution logs recorded yet.',
    cronCardTitle: 'Cloud Automation Endpoint (Cron API)',
    cronCardSub:
      'Invoked automatically by Vercel Cron or any external scheduler calling GET /api/cron/agents with Authorization: Bearer <CRON_SECRET>.',
    showInstr: 'Show Instructions',
    presets: {
      manual: 'Manual only',
      every_1h: 'Every 1 hour',
      every_2h: 'Every 2 hours',
      every_5h: 'Every 5 hours',
      every_6h: 'Every 6 hours',
      every_12h: 'Every 12 hours',
      every_1d: 'Every 1 day (24h)',
      every_2d: 'Every 2 days (48h)',
      custom_minutes: 'Custom minutes'
    }
  }
};

const BIO_LIMITS: Record<ManagedPlatform, number> = {
  facebook: 101,
  instagram: 150,
  tiktok: 80
};

function fmtIso(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('en-GB', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso;
  }
}

export function AgentsManagerClient({
  initialAgents,
  initialTasks,
  initialRunLogs,
  workspaces,
  initialProjectProfiles,
  initialInstructionsMap
}: AgentsManagerProps) {
  const [locale, setLocale] = useState<HubLocale>('ar');
  const [agents] = useState<AgentDirectoryEntry[]>(initialAgents);
  const [tasks, setTasks] = useState<AgentTaskDefinition[]>(initialTasks);
  const [runLogs, setRunLogs] = useState<AgentRunLogEntry[]>(initialRunLogs);
  const [projectProfiles, setProjectProfiles] = useState<ProjectProfile[]>(initialProjectProfiles);
  const [togglingProjectAgentKey, setTogglingProjectAgentKey] = useState<string | null>(null);
  const [filterAgent, setFilterAgent] = useState<HubAgentId | 'all'>('all');
  const [expandedInstrAgent, setExpandedInstrAgent] = useState<HubAgentId | null>(null);

  // Task Create/Edit form state
  const [editingTaskId, setEditingTaskId] = useState<string | undefined>(undefined);
  const [formAgentId, setFormAgentId] = useState<HubAgentId>('social_page_manager');
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formWorkspaceId, setFormWorkspaceId] = useState('');
  const [formPlatforms, setFormPlatforms] = useState<ManagedPlatform[]>([
    'facebook',
    'instagram',
    'tiktok'
  ]);
  const [formSchedule, setFormSchedule] = useState<ScheduleIntervalPreset>('every_2h');
  const [formCustomMins, setFormCustomMins] = useState<number>(120);
  const [formEnabled, setFormEnabled] = useState(true);
  const [formNotifyTelegram, setFormNotifyTelegram] = useState(true);
  const [savingTask, setSavingTask] = useState(false);

  // Execution state
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);
  const [runningDue, setRunningDue] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Quick Bio Editor state
  const [bioPlatform, setBioPlatform] = useState<ManagedPlatform>('instagram');
  const [bioWorkspaceId, setBioWorkspaceId] = useState<string>(workspaces[0]?.id || 'default');
  const [bioText, setBioText] = useState('');
  const [submittingBio, setSubmittingBio] = useState(false);

  const t = LABELS[locale];
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  const visibleTasks = useMemo(() => {
    if (filterAgent === 'all') return tasks;
    return tasks.filter((item) => item.agentId === filterAgent);
  }, [tasks, filterAgent]);

  function getAgentDisplayName(entry: AgentDirectoryEntry): string {
    return locale === 'fr' ? entry.nameFr : locale === 'en' ? entry.nameEn : entry.nameAr;
  }

  function getAgentDisplayRole(entry: AgentDirectoryEntry): string {
    return locale === 'fr' ? entry.roleFr : locale === 'en' ? entry.roleEn : entry.roleAr;
  }

  async function refreshSnapshot() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/hub/agents/tasks', { cache: 'no-store' });
      const body = (await res.json()) as {
        ok?: boolean;
        tasks?: AgentTaskDefinition[];
        runLogs?: AgentRunLogEntry[];
      };
      if (body.ok) {
        if (Array.isArray(body.tasks)) setTasks(body.tasks);
        if (Array.isArray(body.runLogs)) setRunLogs(body.runLogs);
      }
    } finally {
      setRefreshing(false);
    }
  }

  function startEditTask(task: AgentTaskDefinition) {
    setEditingTaskId(task.id);
    setFormAgentId(task.agentId);
    setFormTitle(task.title);
    setFormDesc(task.description);
    setFormPrompt(task.prompt);
    setFormWorkspaceId(task.workspaceId || '');
    setFormPlatforms(task.platforms);
    setFormSchedule(task.schedulePreset);
    setFormCustomMins(task.customIntervalMinutes || 60);
    setFormEnabled(task.enabled);
    setFormNotifyTelegram(task.notifyTelegram);
    window.scrollTo({ top: 380, behavior: 'smooth' });
  }

  function resetForm() {
    setEditingTaskId(undefined);
    setFormTitle('');
    setFormDesc('');
    setFormPrompt('');
    setFormWorkspaceId('');
    setFormPlatforms(['facebook', 'instagram', 'tiktok']);
    setFormSchedule('every_2h');
    setFormCustomMins(120);
    setFormEnabled(true);
    setFormNotifyTelegram(true);
  }

  async function handleSaveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!formTitle.trim() || !formPrompt.trim() || savingTask) return;
    setSavingTask(true);
    setActionBanner(null);
    try {
      const res = await fetch('/api/hub/agents/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_task',
          id: editingTaskId,
          agentId: formAgentId,
          title: formTitle.trim(),
          description: formDesc.trim(),
          prompt: formPrompt.trim(),
          workspaceId: formWorkspaceId,
          platforms: formPlatforms,
          enabled: formEnabled,
          schedulePreset: formSchedule,
          customIntervalMinutes: formSchedule === 'custom_minutes' ? formCustomMins : undefined,
          notifyTelegram: formNotifyTelegram
        })
      });
      const body = (await res.json()) as {
        ok?: boolean;
        tasks?: AgentTaskDefinition[];
        runLogs?: AgentRunLogEntry[];
        error?: string;
      };
      if (body.ok && Array.isArray(body.tasks)) {
        setTasks(body.tasks);
        if (Array.isArray(body.runLogs)) setRunLogs(body.runLogs);
        resetForm();
        setActionBanner({ ok: true, text: 'تم حفظ المهمة والجدولة بنجاح.' });
      } else {
        setActionBanner({ ok: false, text: body.error || 'Failed to save task' });
      }
    } finally {
      setSavingTask(false);
    }
  }

  async function handleRunTaskNow(taskId: string) {
    if (runningTaskId || runningDue) return;
    setRunningTaskId(taskId);
    setActionBanner(null);
    try {
      const res = await fetch('/api/hub/agents/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_task', taskId, locale })
      });
      const body = (await res.json()) as {
        ok?: boolean;
        tasks?: AgentTaskDefinition[];
        runLogs?: AgentRunLogEntry[];
        log?: AgentRunLogEntry;
        error?: string;
      };
      if (Array.isArray(body.tasks)) setTasks(body.tasks);
      if (Array.isArray(body.runLogs)) setRunLogs(body.runLogs);
      setActionBanner({
        ok: Boolean(body.ok),
        text: body.log?.summary || body.error || 'Done'
      });
    } finally {
      setRunningTaskId(null);
    }
  }

  async function handleToggleTask(taskId: string, enabled: boolean) {
    const res = await fetch('/api/hub/agents/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_task', taskId, enabled })
    });
    const body = (await res.json()) as { ok?: boolean; tasks?: AgentTaskDefinition[] };
    if (body.ok && Array.isArray(body.tasks)) {
      setTasks(body.tasks);
    }
  }

  async function handleDeleteTask(taskId: string) {
    const res = await fetch(`/api/hub/agents/tasks?taskId=${encodeURIComponent(taskId)}`, {
      method: 'DELETE'
    });
    const body = (await res.json()) as { ok?: boolean; tasks?: AgentTaskDefinition[] };
    if (body.ok && Array.isArray(body.tasks)) {
      setTasks(body.tasks);
    }
  }

  async function handleRunDueNow() {
    if (runningDue) return;
    setRunningDue(true);
    setActionBanner(null);
    try {
      const res = await fetch('/api/hub/agents/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_due' })
      });
      const body = (await res.json()) as {
        ok?: boolean;
        dueCount?: number;
        executed?: Array<{ title: string; ok: boolean }>;
        tasks?: AgentTaskDefinition[];
        runLogs?: AgentRunLogEntry[];
      };
      if (Array.isArray(body.tasks)) setTasks(body.tasks);
      if (Array.isArray(body.runLogs)) setRunLogs(body.runLogs);
      setActionBanner({
        ok: true,
        text: `Due tasks checked (${body.dueCount || 0} executed).`
      });
    } finally {
      setRunningDue(false);
    }
  }

  async function handleToggleProjectAgent(
    workspaceId: string,
    agentId: HubAgentId,
    enabled: boolean
  ) {
    const key = `${workspaceId}:${agentId}`;
    setTogglingProjectAgentKey(key);
    try {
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
        projectProfiles?: ProjectProfile[];
      };
      if (body.ok && Array.isArray(body.projectProfiles)) {
        setProjectProfiles(body.projectProfiles);
        setActionBanner({
          ok: true,
          text: enabled
            ? `تمت إضافة وتفعيل الوكيل (${agentId}) في المشروع (${workspaceId}).`
            : `تمت إزالة الوكيل (${agentId}) من المشروع (${workspaceId}).`
        });
      }
    } finally {
      setTogglingProjectAgentKey(null);
    }
  }

  async function handleQuickBioUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!bioText.trim() || submittingBio) return;
    setSubmittingBio(true);
    setActionBanner(null);
    try {
      const prompt = `قم الآن بتعديل البايو على منصة ${bioPlatform} للمشروع (${bioWorkspaceId}) إلى النص التالي: "${bioText.trim()}" — افتح صفحة تعديل البايو عبر prepareOrEditPlatformBio ثم نفذ الحفظ وأرسل لي لقطة الشاشة كدليل مع أي اقتراحات مساعدة.`;
      const res = await fetch('/api/hub/voice/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: prompt,
          locale,
          agentId: 'social_page_manager',
          activeWorkspaceId: bioWorkspaceId
        })
      });
      const body = (await res.json()) as { ok?: boolean; text?: string; error?: string };
      setActionBanner({
        ok: Boolean(body.ok),
        text: body.text || body.error || 'Completed'
      });
    } finally {
      setSubmittingBio(false);
    }
  }

  const bioMax = BIO_LIMITS[bioPlatform];
  const bioLen = bioText.trim().length;
  const activeAutoTasksCount = tasks.filter((x) => x.enabled && x.schedulePreset !== 'manual').length;

  return (
    <div dir={dir} className="min-h-screen hub-mesh-bg text-[var(--ink)]">
      {/* Frosted Header */}
      <header className="sticky top-0 z-40 hub-glass-header">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-[var(--line)] bg-white/90 hover:bg-[var(--brand-teal-soft)] text-xs font-bold text-[var(--brand-navy)] shrink-0 shadow-xs transition-all"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t.backToHub}</span>
            </Link>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-[var(--brand-navy)] truncate tracking-tight">
                {t.pageTitle}
              </h1>
              <p className="text-[11px] font-medium text-[var(--ink-3)] truncate">{t.pageSub}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRunDueNow()}
              disabled={runningDue}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-gradient-to-r from-[#0B1B3B] to-[#0D7490] text-white text-xs font-bold hover:opacity-95 disabled:opacity-50 shadow-sm transition-all"
            >
              <Sparkles className={`w-3.5 h-3.5 ${runningDue ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{runningDue ? t.runningDue : t.runDueBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => void refreshSnapshot()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[var(--line)] bg-white/90 text-xs font-semibold shadow-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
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
                      : 'text-[var(--ink-2)]'
                  }`}
                >
                  {loc.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Hero Summary Banner */}
        <div className="rounded-2xl bg-gradient-to-r from-[#0B1B3B] via-[#133163] to-[#0D7490] text-white p-5 shadow-[var(--sh-2)] grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="rounded-xl bg-white/10 backdrop-blur px-4 py-3">
            <p className="text-[11px] text-white/75">{t.agentsSectionTitle}</p>
            <p className="text-xl font-bold mt-0.5" dir="ltr">{agents.length}</p>
          </div>
          <div className="rounded-xl bg-white/10 backdrop-blur px-4 py-3">
            <p className="text-[11px] text-white/75">{t.activeAutoCount}</p>
            <p className="text-xl font-bold mt-0.5 text-teal-200" dir="ltr">
              {activeAutoTasksCount}/{tasks.length}
            </p>
          </div>
          <div className="rounded-xl bg-white/10 backdrop-blur px-4 py-3">
            <p className="text-[11px] text-white/75">{t.logsTitle}</p>
            <p className="text-xl font-bold mt-0.5" dir="ltr">{runLogs.length}</p>
          </div>
          <div className="rounded-xl bg-white/10 backdrop-blur px-4 py-3">
            <p className="text-[11px] text-white/75">
              {locale === 'ar' ? 'الاسترداد التلقائي للأخطاء' : 'Self-Healing Engine'}
            </p>
            <p className="text-xs font-bold mt-1.5 text-amber-200">
              {locale === 'ar' ? 'تحليل + إعادة محاولة ×3' : 'Analyze + Retry ×3 Active'}
            </p>
          </div>
        </div>
        {actionBanner && (
          <div
            className={`rounded-2xl border p-4 text-xs whitespace-pre-wrap leading-relaxed flex items-start gap-2.5 ${
              actionBanner.ok
                ? 'bg-[var(--brand-teal-soft)] border-[var(--brand-teal)] text-[var(--brand-navy)]'
                : 'bg-[var(--canvas)] border-[var(--danger)] text-[var(--danger)]'
            }`}
          >
            {actionBanner.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[var(--success)]" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div className="flex-1">{actionBanner.text}</div>
          </div>
        )}

        {/* 1. Agents Directory Grid */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--brand-navy)] flex items-center gap-2">
              <Bot className="w-5 h-5 text-[var(--brand-teal)]" />
              <span>{t.agentsSectionTitle}</span>
            </h2>
            <button
              type="button"
              onClick={() => setFilterAgent('all')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border ${
                filterAgent === 'all'
                  ? 'bg-[var(--brand-navy)] text-white border-[var(--brand-navy)]'
                  : 'bg-[var(--canvas)] border-[var(--line)] text-[var(--ink-2)]'
              }`}
            >
              {t.filterAll} ({tasks.length})
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {agents.map((ag) => {
              const agentTasks = tasks.filter((x) => x.agentId === ag.id);
              const autoCount = agentTasks.filter((x) => x.enabled && x.schedulePreset !== 'manual').length;
              const isSelected = filterAgent === ag.id;
              return (
                <div
                  key={ag.id}
                  className={`rounded-2xl border bg-[var(--canvas)] p-5 shadow-[var(--sh-1)] space-y-3 transition-colors ${
                    isSelected ? 'border-[var(--brand-teal)] ring-1 ring-[var(--brand-teal)]/30' : 'border-[var(--line)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--brand-navy)]">
                        {getAgentDisplayName(ag)}
                      </h3>
                      <p className="text-[11px] text-[var(--brand-teal-strong)] mt-0.5">
                        {ag.scopeAr}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--canvas-2)] border border-[var(--line)]">
                        {t.tasksCount}: {agentTasks.length}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]">
                        {t.activeAutoCount}: {autoCount}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-[var(--ink-2)] leading-relaxed">
                    {getAgentDisplayRole(ag)}
                  </p>

                  <ul className="space-y-1 text-[11px] text-[var(--ink)]">
                    {ag.capabilitiesAr.map((cap) => (
                      <li key={cap} className="flex items-start gap-1.5">
                        <span className="text-[var(--brand-teal-strong)] font-bold">•</span>
                        <span>{cap}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFilterAgent(ag.id);
                          setFormAgentId(ag.id);
                        }}
                        className="h-8 px-3 rounded-xl bg-[var(--brand-navy)] text-white text-[11px] font-semibold hover:bg-[var(--brand-teal-strong)]"
                      >
                        {t.formTitleAdd}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInstrAgent((prev) => (prev === ag.id ? null : ag.id))
                        }
                        className="h-8 px-3 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-[11px] font-medium"
                      >
                        {t.showInstr}
                      </button>
                    </div>
                    <span className="text-[10px] font-mono text-[var(--ink-3)]" dir="ltr">
                      {ag.modelChain[0]}
                    </span>
                  </div>

                  {expandedInstrAgent === ag.id && initialInstructionsMap[ag.id] && (
                    <pre
                      dir="ltr"
                      className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3 text-[10px] whitespace-pre-wrap font-mono max-h-56 overflow-y-auto"
                    >
                      {initialInstructionsMap[ag.id]}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* 2. Per-Project Agent Settings Matrix (Add / Remove Agents per Project) */}
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--canvas)] p-5 shadow-[var(--sh-1)] space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--brand-navy)]">
              {locale === 'ar'
                ? 'إعدادات الوكلاء لكل مشروع (إضافة أو إزالة الوكيل من المشروع)'
                : locale === 'fr'
                  ? 'Paramètres des agents par projet (Ajouter / Retirer)'
                  : 'Per-Project Agent Settings (Add / Remove Agents per Project)'}
            </h2>
            <p className="text-xs text-[var(--ink-2)] mt-0.5">
              {locale === 'ar'
                ? 'تحكم في أي وكيل يعمل على كل مشروع. عند إزالة وكيل من مشروع معين، يتم منعه تلقائياً من التنفيذ أو التحليل على ذلك المشروع.'
                : 'Control which agents are assigned to each project. Removed agents are blocked from executing on that project.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {workspaces.map((ws) => {
              const profile = projectProfiles.find((p) => p.workspaceId === ws.id);
              const enabledSet = new Set<HubAgentId>(
                profile?.enabledAgents || ['amina', 'social_page_manager', 'social_analytics', 'publisher_bot']
              );
              return (
                <div
                  key={ws.id}
                  className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[var(--brand-navy)] truncate">
                        {ws.name}
                      </h3>
                      <p className="text-[11px] font-mono text-[var(--ink-3)] truncate" dir="ltr">
                        {ws.id}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]">
                      {enabledSet.size}/{agents.length}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {agents.map((ag) => {
                      const isEnabled = enabledSet.has(ag.id);
                      const isBusy = togglingProjectAgentKey === `${ws.id}:${ag.id}`;
                      return (
                        <div
                          key={ag.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-white px-3 py-2.5 shadow-2xs"
                        >
                          <span className="text-xs font-semibold text-[var(--brand-navy)] truncate">
                            {getAgentDisplayName(ag)}
                          </span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isEnabled}
                            disabled={isBusy}
                            onClick={() => void handleToggleProjectAgent(ws.id, ag.id, !isEnabled)}
                            className="inline-flex items-center gap-2 shrink-0 disabled:opacity-50"
                          >
                            <span className="text-[10px] font-semibold text-[var(--ink-2)]">
                              {isEnabled
                                ? locale === 'ar'
                                  ? 'مفعّل'
                                  : 'ON'
                                : locale === 'ar'
                                  ? 'مُزال'
                                  : 'OFF'}
                            </span>
                            <span
                              className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors ${
                                isEnabled
                                  ? 'bg-[var(--brand-teal-strong)] justify-end'
                                  : 'bg-slate-300 justify-start'
                              }`}
                            >
                              <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. Quick Page Manager Console (Notifications Sweep + Bio Editor) */}
        <section className="rounded-2xl border border-[var(--brand-teal)]/40 bg-[var(--canvas)] p-5 shadow-[var(--sh-1)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--brand-navy)] flex items-center gap-2">
                <Bell className="w-5 h-5 text-[var(--brand-teal)]" />
                <span>{t.pageMgrQuickTitle}</span>
              </h2>
              <p className="text-xs text-[var(--ink-2)] mt-0.5">{t.pageMgrQuickSub}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleRunTaskNow('task_page_manager_notifications_2h')}
              disabled={runningTaskId === 'task_page_manager_notifications_2h'}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>
                {runningTaskId === 'task_page_manager_notifications_2h'
                  ? t.runningNow
                  : t.checkNotifBtn}
              </span>
            </button>
          </div>

          <form
            onSubmit={handleQuickBioUpdate}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-[var(--line)]"
          >
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-[var(--brand-navy)] mb-1">
                {t.bioProjectLabel}
              </label>
              <select
                value={bioWorkspaceId}
                onChange={(e) => setBioWorkspaceId(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs"
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold text-[var(--brand-navy)] mb-1">
                {t.bioPlatformLabel}
              </label>
              <select
                value={bioPlatform}
                onChange={(e) => setBioPlatform(e.target.value as ManagedPlatform)}
                className="w-full h-10 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs"
              >
                <option value="instagram">Instagram</option>
                <option value="facebook">Facebook</option>
                <option value="tiktok">TikTok</option>
              </select>
            </div>

            <div className="md:col-span-6">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-[var(--brand-navy)]">
                  Bio ({t.bioCharLimit}: {bioLen}/{bioMax})
                </label>
                {bioLen > bioMax && (
                  <span className="text-[10px] font-semibold text-[var(--danger)]">
                    +{bioLen - bioMax}
                  </span>
                )}
              </div>
              <input
                type="text"
                value={bioText}
                onChange={(e) => setBioText(e.target.value)}
                placeholder={t.bioPlaceholder}
                className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
              />
            </div>

            <div className="md:col-span-2 flex items-end">
              <button
                type="submit"
                disabled={submittingBio || !bioText.trim() || bioLen > bioMax}
                className="w-full h-10 px-3 rounded-xl bg-[var(--brand-teal-strong)] text-white text-xs font-semibold hover:bg-[var(--brand-navy)] disabled:opacity-45 inline-flex items-center justify-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{t.bioSaveBtn}</span>
              </button>
            </div>
          </form>
        </section>

        {/* 3. Add / Edit Task & Automation Studio + Tasks List */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Task Builder Form */}
          <section className="lg:col-span-5 bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)] h-fit space-y-4">
            <h2 className="text-base font-semibold text-[var(--brand-navy)] flex items-center gap-2">
              <Plus className="w-5 h-5 text-[var(--brand-teal)]" />
              <span>{editingTaskId ? t.formTitleEdit : t.formTitleAdd}</span>
            </h2>

            <form onSubmit={handleSaveTask} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                    {t.agentField}
                  </label>
                  <select
                    value={formAgentId}
                    onChange={(e) => setFormAgentId(e.target.value as HubAgentId)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs font-medium"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {getAgentDisplayName(a)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                    {t.projectField}
                  </label>
                  <select
                    value={formWorkspaceId}
                    onChange={(e) => setFormWorkspaceId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs font-medium"
                  >
                    <option value="">{t.allProjectsOption}</option>
                    {workspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                  {t.titleField}
                </label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  required
                  className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                  {t.descField}
                </label>
                <input
                  type="text"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                  {t.promptField}
                </label>
                <textarea
                  rows={4}
                  value={formPrompt}
                  onChange={(e) => setFormPrompt(e.target.value)}
                  required
                  className="w-full p-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs leading-relaxed"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-[var(--brand-navy)] mb-1.5">
                  {t.platformsField}
                </span>
                <div className="flex flex-wrap gap-2">
                  {(['facebook', 'instagram', 'tiktok'] as const).map((plat) => {
                    const checked = formPlatforms.includes(plat);
                    return (
                      <label
                        key={plat}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer ${
                          checked
                            ? 'bg-[var(--brand-teal-soft)] border-[var(--brand-teal)] text-[var(--brand-teal-strong)] font-semibold'
                            : 'bg-[var(--canvas-2)] border-[var(--line)] text-[var(--ink-2)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setFormPlatforms((prev) =>
                              prev.includes(plat)
                                ? prev.filter((x) => x !== plat)
                                : [...prev, plat]
                            );
                          }}
                        />
                        <span className="capitalize">{plat}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                    {t.scheduleField}
                  </label>
                  <select
                    value={formSchedule}
                    onChange={(e) => setFormSchedule(e.target.value as ScheduleIntervalPreset)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs font-medium"
                  >
                    {(Object.keys(t.presets) as ScheduleIntervalPreset[]).map((presetKey) => (
                      <option key={presetKey} value={presetKey}>
                        {t.presets[presetKey]}
                      </option>
                    ))}
                  </select>
                </div>

                {formSchedule === 'custom_minutes' && (
                  <div>
                    <label className="block text-xs font-semibold text-[var(--brand-navy)] mb-1">
                      {t.customMinutesField}
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={43200}
                      value={formCustomMins}
                      onChange={(e) => setFormCustomMins(Math.max(5, Number(e.target.value) || 60))}
                      className="w-full h-10 px-3 rounded-xl border border-[var(--line-strong)] bg-[var(--canvas)] text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-1.5 pt-1">
                <label className="flex items-center gap-2 text-xs text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={formEnabled}
                    onChange={(e) => setFormEnabled(e.target.checked)}
                  />
                  <span>{t.enabledField}</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={formNotifyTelegram}
                    onChange={(e) => setFormNotifyTelegram(e.target.checked)}
                  />
                  <span>{t.telegramNotifyField}</span>
                </label>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={savingTask}
                  className="flex-1 h-10 px-4 rounded-xl bg-[var(--brand-navy)] text-white text-xs font-semibold hover:bg-[var(--brand-teal-strong)] disabled:opacity-45 inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{t.saveTaskBtn}</span>
                </button>
                {editingTaskId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="h-10 px-3 rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] text-xs font-medium"
                  >
                    {t.cancelEditBtn}
                  </button>
                )}
              </div>
            </form>
          </section>

          {/* Tasks List + Cron Info */}
          <section className="lg:col-span-7 space-y-4">
            <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)] space-y-4">
              <h2 className="text-base font-semibold text-[var(--brand-navy)] flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-[var(--brand-teal)]" />
                <span>
                  {t.tasksListTitle} ({visibleTasks.length})
                </span>
              </h2>

              <div className="space-y-3">
                {visibleTasks.map((task) => {
                  const agentObj = agents.find((a) => a.id === task.agentId);
                  const isRunning = runningTaskId === task.id || task.lastStatus === 'running';
                  const scheduleLabel =
                    task.schedulePreset === 'custom_minutes'
                      ? `${task.customIntervalMinutes || 60} min`
                      : t.presets[task.schedulePreset];

                  return (
                    <div
                      key={task.id}
                      className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-navy)] text-white">
                              {agentObj ? getAgentDisplayName(agentObj) : task.agentId}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)] inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{scheduleLabel}</span>
                            </span>
                            {task.platforms.map((p) => (
                              <span
                                key={p}
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium border border-[var(--line)] bg-[var(--canvas)] capitalize"
                              >
                                {p}
                              </span>
                            ))}
                          </div>
                          <h3 className="text-sm font-semibold text-[var(--brand-navy)]">
                            {task.title}
                          </h3>
                          {task.description && (
                            <p className="text-xs text-[var(--ink-2)]">{task.description}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRunTaskNow(task.id)}
                            disabled={isRunning}
                            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-[var(--brand-teal-strong)] text-white text-[11px] font-semibold hover:bg-[var(--brand-navy)] disabled:opacity-50"
                          >
                            <Play className="w-3 h-3" />
                            <span>{isRunning ? t.runningNow : t.runNowBtn}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleTask(task.id, !task.enabled)}
                            className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-[11px] font-semibold ${
                              task.enabled
                                ? 'border-[var(--warning)]/40 bg-[var(--canvas)] text-[var(--warning)]'
                                : 'border-[var(--brand-teal)] bg-[var(--brand-teal-soft)] text-[var(--brand-teal-strong)]'
                            }`}
                          >
                            {task.enabled ? (
                              <>
                                <Pause className="w-3 h-3" />
                                <span>{t.pauseBtn}</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3" />
                                <span>{t.enableBtn}</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => startEditTask(task)}
                            className="h-8 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--canvas)] text-[11px] font-medium"
                          >
                            {t.editBtn}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteTask(task.id)}
                            aria-label={t.deleteBtn}
                            className="h-8 px-2 rounded-lg text-[var(--danger)] hover:bg-[var(--danger)]/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--ink-2)]" dir="ltr">
                        <span>
                          {t.nextRunLabel}: <strong>{fmtIso(task.nextRunAt)}</strong>
                        </span>
                        <span>·</span>
                        <span>
                          {t.lastRunLabel}:{' '}
                          <strong>{task.lastRunAt ? fmtIso(task.lastRunAt) : t.neverRun}</strong>
                        </span>
                        {task.lastStatus !== 'idle' && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              task.lastStatus === 'ok'
                                ? 'bg-[var(--brand-teal-soft)] text-[var(--success)]'
                                : task.lastStatus === 'error'
                                  ? 'bg-[var(--canvas)] text-[var(--danger)]'
                                  : 'bg-[var(--canvas)] text-[var(--brand-teal-strong)]'
                            }`}
                          >
                            {task.lastStatus}
                          </span>
                        )}
                      </div>

                      {task.lastSummary && (
                        <p className="text-xs text-[var(--ink)] bg-[var(--canvas)] border border-[var(--line)] rounded-lg p-2.5 whitespace-pre-wrap leading-relaxed">
                          {task.lastSummary}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Cloud Cron Endpoint Card */}
            <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)] space-y-2">
              <h3 className="text-sm font-semibold text-[var(--brand-navy)]">{t.cronCardTitle}</h3>
              <p className="text-xs text-[var(--ink-2)] leading-relaxed">{t.cronCardSub}</p>
              <code
                dir="ltr"
                className="block rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3 text-xs font-mono text-[var(--brand-teal-strong)]"
              >
                GET /api/cron/agents · Authorization: Bearer $CRON_SECRET
              </code>
            </div>

            {/* Execution Logs */}
            <div className="bg-[var(--canvas)] border border-[var(--line)] rounded-2xl p-5 shadow-[var(--sh-1)] space-y-3">
              <h2 className="text-base font-semibold text-[var(--brand-navy)]">{t.logsTitle}</h2>
              {runLogs.length === 0 ? (
                <p className="text-xs text-[var(--ink-2)]">{t.noLogs}</p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto">
                  {runLogs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-[var(--line)] bg-[var(--canvas-2)] p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--brand-navy)]">
                          {log.taskTitle}
                        </span>
                        <span className="text-[11px] text-[var(--ink-3)]" dir="ltr">
                          {log.trigger} · {fmtIso(log.finishedAt)} · {log.durationMs}ms ·{' '}
                          {log.status.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-[var(--ink)] whitespace-pre-wrap">{log.summary}</p>
                      {log.screenshots.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {log.screenshots.map((s) => (
                            <a
                              key={s}
                              href={s}
                              target="_blank"
                              rel="noreferrer"
                              className="w-20 h-14 rounded-lg overflow-hidden border border-[var(--line)] block"
                            >
                              <Image
                                src={s}
                                alt="Run proof"
                                width={80}
                                height={56}
                                unoptimized
                                className="w-full h-full object-cover"
                              />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
