import 'server-only';
import { getPublisherStatus, getPublisherWorkspaces, getPublisherDisplayConfig } from '@/lib/ai/publisher-client';
import {
  fetchContidigitalOverview,
  getContidigitalConfig
} from '@/lib/contidigital/contidigital-client';
import { fetchTourismHubOverview, getTourismSiteBaseUrl } from '@/lib/tourism/tourism-client';
import { ADMIN_VOICE_INSTRUCTIONS, ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/admin-voice';
import {
  getStoredPublisherBotConfig,
  PUBLISHER_AGENT_INSTRUCTIONS,
  toPublisherConnection,
  toSafePublisherBotConfig
} from '@/lib/ai/publisher-agent';
import { getAiUsageSnapshot, hydrateAiUsageFromDb } from '@/lib/ai/usage-tracker';
import { getElevenLabsApiKey, getGeminiApiKey } from '@/lib/ai/voice-services';
import { listRecentCloudinaryMedia } from '@/lib/cloudinary/server';
import {
  getAllowedTelegramAdminIds,
  getPublisherTelegramBotToken,
  getTelegramBotToken
} from '@/lib/telegram/bot-handler';
import { getResolvedGhexploreBotConfig } from '@/lib/telegram/ghexplore-config';
import {
  getRecentUploadedMediaHistory,
  hydrateTelegramSessionFromDb
} from '@/lib/telegram/session-store';
import {
  hydrateMemoriesFromDb,
  hydrateWebCopilotSession,
  type WorkspaceKnowledgeSummary
} from '@/lib/ai/agent-memory';
import {
  hydrateProjectKnowledge,
  syncProjectProfilesWithWorkspaces
} from '@/lib/ai/project-knowledge';
import { SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS } from '@/lib/ai/social-analytics-agent';
import { getAllProjectsSocialAnalytics } from '@/lib/ai/social-analytics-tools';
import { SOCIAL_PAGE_MANAGER_INSTRUCTIONS } from '@/lib/ai/social-page-manager-agent';
import { getAgentAutomationSnapshot } from '@/lib/ai/agent-automation';

export interface LiveProbeResult {
  id: string;
  category: 'llm' | 'tts' | 'image' | 'platform';
  label: string;
  ok: boolean;
  status: string;
  latencyMs: number;
  detail?: string;
}

export async function getElevenLabsCredits() {
  const key = getElevenLabsApiKey();
  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || 'cgSgspJ2msm6clMCkdW9';
  const modelId = process.env.ELEVENLABS_MODEL_ID?.trim() || 'eleven_v3';

  if (!key) {
    return {
      configured: false,
      ok: false,
      tier: 'unconfigured',
      used: 0,
      limit: 0,
      remaining: 0,
      voiceId,
      modelId,
      resetIso: null as string | null,
      error: 'ELEVENLABS_API_KEY missing'
    };
  }

  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      signal: AbortSignal.timeout(7000),
      headers: { 'xi-api-key': key }
    });
    if (!res.ok) {
      return {
        configured: true,
        ok: false,
        tier: 'unknown',
        used: 0,
        limit: 0,
        remaining: 0,
        voiceId,
        modelId,
        resetIso: null as string | null,
        error: `HTTP ${res.status}`
      };
    }
    const data = (await res.json()) as {
      tier?: string;
      character_count?: number;
      character_limit?: number;
      next_character_count_reset_unix?: number;
    };
    const used = Number(data.character_count || 0);
    const limit = Number(data.character_limit || 0);
    const remaining = Math.max(0, limit - used);
    const resetIso = data.next_character_count_reset_unix
      ? new Date(data.next_character_count_reset_unix * 1000).toISOString().split('T')[0]
      : null;

    return {
      configured: true,
      ok: true,
      tier: data.tier || 'free',
      used,
      limit,
      remaining,
      voiceId,
      modelId,
      resetIso,
      error: null as string | null
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      tier: 'unknown',
      used: 0,
      limit: 0,
      remaining: 0,
      voiceId,
      modelId,
      resetIso: null as string | null,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

export async function getTelegramWebhookLiveInfo(tokenOverride?: string | null) {
  const token = tokenOverride === undefined ? getTelegramBotToken() : tokenOverride?.trim() || null;
  const adminIds = Array.from(getAllowedTelegramAdminIds());
  if (!token) {
    return {
      configured: false,
      ok: false,
      username: null as string | null,
      webhookUrl: '',
      pendingUpdateCount: 0,
      ipAddress: null as string | null,
      lastErrorMessage: null as string | null,
      adminCount: adminIds.length,
      secretEnabled: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim())
    };
  }

  try {
    const [meRes, infoRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(5000) }),
      fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`, {
        signal: AbortSignal.timeout(5000)
      })
    ]);
    const meJson = (await meRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { username?: string };
    };
    const infoJson = (await infoRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: {
        url?: string;
        pending_update_count?: number;
        ip_address?: string;
        last_error_message?: string;
      };
    };

    return {
      configured: true,
      ok: Boolean(meJson.ok && infoJson.ok),
      username: meJson.result?.username || null,
      webhookUrl: infoJson.result?.url || '',
      pendingUpdateCount: Number(infoJson.result?.pending_update_count || 0),
      ipAddress: infoJson.result?.ip_address || null,
      lastErrorMessage: infoJson.result?.last_error_message || null,
      adminCount: adminIds.length,
      secretEnabled: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim())
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      username: null as string | null,
      webhookUrl: '',
      pendingUpdateCount: 0,
      ipAddress: null as string | null,
      lastErrorMessage: err instanceof Error ? err.message : String(err),
      adminCount: adminIds.length,
      secretEnabled: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim())
    };
  }
}

function formatPublisherLiveSummary(
  res: Awaited<ReturnType<typeof getPublisherStatus>> | { ok: false; status: number; error: string },
  fallbackWorkspaceId: string
) {
  if (res.ok) {
    return {
      reachable: true,
      workspaceId: res.data.workspaceId,
      runtimeStatus: res.data.runtime.status || 'idle',
      groupsCount: res.data.counts.groups,
      selectedGroups: res.data.counts.selectedGroups,
      commentTemplates: res.data.counts.commentTemplates,
      socialMediaQueued: res.data.counts.socialMedia,
      groupCategories: res.data.groupCategories || {},
      facebookLoggedIn: Boolean((res.data.runtime as { loggedIn?: boolean }).loggedIn),
      socialAuth: res.data.runtime.socialAuth || {},
      recentSocialHistory: (res.data.recentSocialHistory || []).slice(0, 6),
      error: null as string | null
    };
  }
  return {
    reachable: false,
    workspaceId: fallbackWorkspaceId,
    runtimeStatus: 'offline',
    groupsCount: 0,
    selectedGroups: 0,
    commentTemplates: 0,
    socialMediaQueued: 0,
    groupCategories: {} as Record<string, number>,
    facebookLoggedIn: false,
    socialAuth: {} as { tiktokLoggedIn?: boolean | null; instagramLoggedIn?: boolean | null },
    recentSocialHistory: [] as Array<{ platform?: string; status?: string; note?: string }>,
    error: res.error
  };
}

export async function getHubOverviewSnapshot() {
  await hydrateAiUsageFromDb();
  const usage = getAiUsageSnapshot();

  const adminIds = Array.from(getAllowedTelegramAdminIds());
  const primaryChatId = Number(adminIds[0] || 0);

  const publisherBotConfig = await getStoredPublisherBotConfig();
  const ghexploreBotConfig = await getResolvedGhexploreBotConfig();
  const abrideConn = toPublisherConnection(publisherBotConfig);

  const [
    tourismOverview,
    contidigitalOverview,
    elevenRes,
    webhookRes,
    publisherBotWebhookRes,
    ghexploreBotWebhookRes,
    publisherConfig,
    publisherLive,
    ghexploreLive,
    abrideLive,
    publisherWorkspacesRes,
    mainWorkspacesRes,
    cloudMediaRes,
    sessionHydrated,
    publisherBotSession,
    ghexploreBotSession,
    memories,
    copilotSession
  ] = await Promise.all([
    fetchTourismHubOverview('ar'),
    fetchContidigitalOverview().catch((e) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : String(e)
    })),
    getElevenLabsCredits(),
    getTelegramWebhookLiveInfo(),
    getTelegramWebhookLiveInfo(getPublisherTelegramBotToken()),
    getTelegramWebhookLiveInfo(ghexploreBotConfig.botToken || null),
    getPublisherDisplayConfig(),
    getPublisherStatus().catch((e) => ({
      ok: false as const,
      status: 0,
      error: e instanceof Error ? e.message : String(e)
    })),
    getPublisherStatus(ghexploreBotConfig.workspaceId).catch((e) => ({
      ok: false as const,
      status: 0,
      error: e instanceof Error ? e.message : String(e)
    })),
    getPublisherStatus(publisherBotConfig.defaultWorkspaceId, abrideConn).catch((e) => ({
      ok: false as const,
      status: 0,
      error: e instanceof Error ? e.message : String(e)
    })),
    getPublisherWorkspaces(abrideConn).catch(() => ({ ok: false as const, status: 0, error: 'Offline' })),
    getPublisherWorkspaces().catch(() => ({ ok: false as const, status: 0, error: 'Offline' })),
    listRecentCloudinaryMedia('ghaexplore/telegram', 12),
    primaryChatId ? hydrateTelegramSessionFromDb(primaryChatId) : Promise.resolve(null),
    primaryChatId
      ? hydrateTelegramSessionFromDb(primaryChatId, 'abride_publisher')
      : Promise.resolve(null),
    primaryChatId
      ? hydrateTelegramSessionFromDb(primaryChatId, 'ghexplore')
      : Promise.resolve(null),
    hydrateMemoriesFromDb(),
    hydrateWebCopilotSession()
  ]);

  const rawAllWs = mainWorkspacesRes.ok
    ? mainWorkspacesRes.data.workspaces || []
    : publisherWorkspacesRes.ok
      ? publisherWorkspacesRes.data.workspaces || []
      : [];
  const activeMainWsId = mainWorkspacesRes.ok ? mainWorkspacesRes.data.activeWorkspaceId || '' : '';

  await syncProjectProfilesWithWorkspaces(rawAllWs).catch(() => []);
  const knowledgeStore = await hydrateProjectKnowledge();

  const allWorkspaces: WorkspaceKnowledgeSummary[] = await Promise.all(
    rawAllWs.slice(0, 12).map(async (ws) => {
      const st = await getPublisherStatus(ws.id).catch((e) => ({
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
          isActiveWorkspace: ws.id === activeMainWsId,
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
        isActiveWorkspace: ws.id === activeMainWsId,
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

  const emptyCount = { total: 0, published: 0, draft: 0 };
  const tourismBaseUrl = getTourismSiteBaseUrl();
  const contiCfg = getContidigitalConfig();

  const recentMedia = [
    ...(primaryChatId ? getRecentUploadedMediaHistory(primaryChatId, 10) : []).map((m) => ({
      url: m.url,
      kind: m.kind,
      createdAt: m.createdAt,
      caption: m.caption || ''
    })),
    ...cloudMediaRes.items.map((c) => ({
      url: c.url,
      kind: c.resourceType,
      createdAt: c.createdAt,
      caption: c.publicId.split('/').pop() || ''
    }))
  ].filter((item, idx, arr) => arr.findIndex((x) => x.url === item.url) === idx);

  const hubUrl = (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : 'http://localhost:3001')
  ).replace(/\/+$/, '');

  const [socialAnalyticsSummary, agentAutomations] = await Promise.all([
    getAllProjectsSocialAnalytics().catch(() => ({
      ok: false,
      projectsCount: 0,
      projects: [] as Awaited<ReturnType<typeof getAllProjectsSocialAnalytics>>['projects']
    })),
    getAgentAutomationSnapshot().catch(() => ({
      agents: [],
      tasks: [],
      runLogs: [],
      updatedAt: new Date().toISOString()
    }))
  ]);

  return {
    generatedAt: new Date().toISOString(),
    hubUrl,
    geminiConfigured: Boolean(getGeminiApiKey()),
    cloudinaryConfigured: Boolean(process.env.CLOUDINARY_CLOUD_NAME || 'ap45qn92'),
    modelChains: {
      llm: [...ADMIN_VOICE_LLM_FALLBACKS],
      stt: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite-preview', 'gemini-3-flash-preview', 'gemini-2.5-flash'],
      tts: [
        'gemini-3.8-flash-tts',
        'gemini-2.5-pro-preview-tts',
        'eleven_v3',
        'eleven_multilingual_v2',
        'eleven_flash_v2_5',
        'gemini-3.1-flash-tts-preview',
        'gemini-3.8-flash-lite-tts',
        'gemini-2.5-flash-preview-tts'
      ],
      image: [
        'gemini-3.1-flash-image-preview',
        'gemini-3-pro-image-preview',
        'gemini-2.5-flash-image',
        'gemini-3.1-flash-lite-image'
      ]
    },
    usage,
    elevenlabs: elevenRes,
    telegram: {
      ...webhookRes,
      primaryChatId: primaryChatId || null,
      history: (sessionHydrated?.history || []).slice(-12).map((m) => ({
        role: m.role,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      })),
      stagedPhotosCount: sessionHydrated?.uploadedPhotos?.length || 0,
      lastItem: sessionHydrated?.lastItem || null
    },
    publisherBot: {
      ...publisherBotWebhookRes,
      config: toSafePublisherBotConfig(publisherBotConfig),
      workspaces: publisherWorkspacesRes.ok ? publisherWorkspacesRes.data.workspaces : [],
      stagedPhotosCount: publisherBotSession?.uploadedPhotos?.length || 0,
      live: formatPublisherLiveSummary(abrideLive, publisherBotConfig.defaultWorkspaceId)
    },
    ghexploreBot: {
      ...ghexploreBotWebhookRes,
      workspaceId: ghexploreBotConfig.workspaceId,
      workspaceLabel: ghexploreBotConfig.workspaceLabel,
      websiteUrl: tourismBaseUrl,
      stagedPhotosCount: ghexploreBotSession?.uploadedPhotos?.length || 0,
      live: formatPublisherLiveSummary(ghexploreLive, ghexploreBotConfig.workspaceId)
    },
    tourism: {
      siteUrl: tourismBaseUrl,
      adminUrl: `${tourismBaseUrl}/ar/admin`,
      connected: tourismOverview.ok,
      catalog: tourismOverview.catalog || {
        stays: emptyCount,
        activities: emptyCount,
        dishes: emptyCount,
        routes: emptyCount,
        articles: emptyCount,
        partnersTotal: 0,
        partnersActive: 0
      },
      bookings: tourismOverview.bookings || {
        pending: 0,
        receiptsToVerify: 0,
        confirmed: 0,
        monthRevenueDzd: 0,
        monthMarginDzd: 0
      }
    },
    contidigital: (() => {
      const contiData = contidigitalOverview && contidigitalOverview.ok ? contidigitalOverview : null;
      return {
        siteUrl: contiCfg.siteUrl,
        adminUrl: `${contiCfg.siteUrl}/idara`,
        connected: Boolean(contiData),
        configured: Boolean(contiCfg.apiKey),
        error: contidigitalOverview && !contidigitalOverview.ok ? contidigitalOverview.error || null : null,
        exchangeRateDzdPerUsd: contiData?.exchangeRateDzdPerUsd ?? 250,
        today: contiData?.today || { date: '', ordersCount: 0, revenueDzd: 0, revenueUsd: 0 },
        month: contiData?.month || { ordersCount: 0, revenueDzd: 0, revenueUsd: 0 },
        operations: contiData?.operations || {
          unreadChatsCount: 0,
          pendingReceiptsCount: 0,
          lowStockOffersCount: 0,
          lowStockOffers: []
        },
        catalog: contiData?.catalog || {
          productsTotal: 0,
          activeOffersTotal: 0,
          customerProofsCount: 0
        },
        staff: contiData?.staff || {
          employeesCount: 0,
          employeesMonthOrders: 0,
          employeesMonthAccountsSold: 0,
          employeesMonthDzd: 0
        }
      };
    })(),
    publisher: {
      ...publisherConfig,
      live: formatPublisherLiveSummary(publisherLive, publisherConfig.workspaceId)
    },
    allWorkspaces,
    memories,
    coreInstructions: ADMIN_VOICE_INSTRUCTIONS,
    publisherBotInstructions: PUBLISHER_AGENT_INSTRUCTIONS,
    socialAnalyticsInstructions: SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS,
    socialPageManagerInstructions: SOCIAL_PAGE_MANAGER_INSTRUCTIONS,
    socialAnalytics: socialAnalyticsSummary,
    agentAutomations,
    customGlobalInstructions: knowledgeStore.customGlobalInstructions,
    projectProfiles: Object.values(knowledgeStore.projects),
    skills: knowledgeStore.skills,
    copilotSession: {
      turns: copilotSession.turns,
      stagedMedia: copilotSession.stagedMedia,
      activeWorkspaceId: copilotSession.activeWorkspaceId,
      summary: copilotSession.summary
    },
    recentMedia: recentMedia.slice(0, 12),
    auditLogs: tourismOverview.auditLogs || []
  };
}

export async function runLiveProviderProbes(): Promise<LiveProbeResult[]> {
  const apiKey = getGeminiApiKey();
  const probes: LiveProbeResult[] = [];

  const geminiModelsToProbe: Array<{ id: string; category: 'llm' | 'tts' | 'image'; label: string }> = [
    { id: 'gemini-3-flash-preview', category: 'llm', label: 'Gemini 3 Flash Preview (Primary)' },
    { id: 'gemini-3.1-flash-lite-preview', category: 'llm', label: 'Gemini 3.1 Flash-Lite Preview' },
    { id: 'gemini-3.5-flash-lite', category: 'llm', label: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3.8-flash', category: 'llm', label: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.8-flash-tts', category: 'tts', label: 'Gemini 3.8 Flash TTS' },
    { id: 'gemini-3.1-flash-image-preview', category: 'image', label: 'Gemini 3.1 Flash Image' },
    { id: 'gemini-2.5-flash-image', category: 'image', label: 'Gemini 2.5 Flash Image' }
  ];

  const probeTasks = geminiModelsToProbe.map(async (m): Promise<LiveProbeResult> => {
    if (!apiKey) {
      return {
        id: m.id,
        category: m.category,
        label: m.label,
        ok: false,
        status: 'MISSING_KEY',
        latencyMs: 0,
        detail: 'GEMINI_API_KEY not configured'
      };
    }
    const t0 = Date.now();
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${m.id}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(7000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'ping' }] }],
            ...(m.category === 'image'
              ? { generationConfig: { responseModalities: ['IMAGE'] } }
              : m.category === 'tts'
                ? {
                    generationConfig: {
                      responseModalities: ['AUDIO'],
                      speechConfig: {
                        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } }
                      }
                    }
                  }
                : { generationConfig: { maxOutputTokens: 4 } })
          })
        }
      );
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        return { id: m.id, category: m.category, label: m.label, ok: true, status: 'OK', latencyMs };
      }
      return {
        id: m.id,
        category: m.category,
        label: m.label,
        ok: false,
        status: res.status === 429 ? '429_QUOTA' : res.status === 503 ? '503_BUSY' : `HTTP_${res.status}`,
        latencyMs
      };
    } catch (err) {
      return {
        id: m.id,
        category: m.category,
        label: m.label,
        ok: false,
        status: 'TIMEOUT',
        latencyMs: Date.now() - t0,
        detail: err instanceof Error ? err.message : String(err)
      };
    }
  });

  const tEl = Date.now();
  const elevenTask = getElevenLabsCredits().then(
    (c): LiveProbeResult => ({
      id: 'elevenlabs',
      category: 'tts',
      label: 'ElevenLabs Voice Credits',
      ok: c.ok,
      status: c.ok ? `${c.remaining.toLocaleString('en-US')} / ${c.limit.toLocaleString('en-US')}` : c.error || 'ERR',
      latencyMs: Date.now() - tEl
    })
  );

  const tPub = Date.now();
  const pubTask = getPublisherStatus()
    .then(
      (res): LiveProbeResult => ({
        id: 'publisher',
        category: 'platform',
        label: 'Social Publisher (GHEXPLORE)',
        ok: res.ok,
        status: res.ok ? `ONLINE (${res.data.counts.selectedGroups} groups)` : res.error,
        latencyMs: Date.now() - tPub
      })
    )
    .catch(
      (err): LiveProbeResult => ({
        id: 'publisher',
        category: 'platform',
        label: 'Social Publisher (GHEXPLORE)',
        ok: false,
        status: 'OFFLINE',
        latencyMs: Date.now() - tPub,
        detail: err instanceof Error ? err.message : String(err)
      })
    );

  const botCfg = await getStoredPublisherBotConfig();
  const tAbride = Date.now();
  const abrideTask = getPublisherStatus(botCfg.defaultWorkspaceId, toPublisherConnection(botCfg))
    .then(
      (res): LiveProbeResult => ({
        id: 'publisher_abride',
        category: 'platform',
        label: `Publisher (${botCfg.workspaceLabel || 'abride'})`,
        ok: res.ok,
        status: res.ok ? `ONLINE (${res.data.counts.selectedGroups} groups)` : res.error,
        latencyMs: Date.now() - tAbride
      })
    )
    .catch(
      (err): LiveProbeResult => ({
        id: 'publisher_abride',
        category: 'platform',
        label: `Publisher (${botCfg.workspaceLabel || 'abride'})`,
        ok: false,
        status: 'OFFLINE',
        latencyMs: Date.now() - tAbride,
        detail: err instanceof Error ? err.message : String(err)
      })
    );

  const tConti = Date.now();
  const contiTask = fetchContidigitalOverview()
    .then(
      (res): LiveProbeResult => ({
        id: 'contidigital',
        category: 'platform',
        label: 'CONTIDIGITAL Store API',
        ok: Boolean(res.ok),
        status: res.ok
          ? `ONLINE (${res.operations?.unreadChatsCount ?? 0} unread chats, ${res.exchangeRateDzdPerUsd ?? 250} DA/$)`
          : res.error || 'ERR',
        latencyMs: Date.now() - tConti
      })
    )
    .catch(
      (err): LiveProbeResult => ({
        id: 'contidigital',
        category: 'platform',
        label: 'CONTIDIGITAL Store API',
        ok: false,
        status: 'OFFLINE',
        latencyMs: Date.now() - tConti,
        detail: err instanceof Error ? err.message : String(err)
      })
    );

  const results = await Promise.all([...probeTasks, elevenTask, pubTask, abrideTask, contiTask]);
  probes.push(...results);
  return probes;
}
