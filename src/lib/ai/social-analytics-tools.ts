import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import { upsertMemory } from '@/lib/ai/agent-memory';
import { isAgentEnabledForProject } from '@/lib/ai/project-knowledge';
import {
  callFbliveApi,
  getFullFbliveState,
  getPublisherWorkspaces,
  inspectPublisherBrowser,
  navigatePublisherBrowser,
  type PublisherConnectionOverride
} from '@/lib/ai/publisher-client';
import { normalizeWorkspaceAlias, toBrowserModelOutput } from '@/lib/ai/publisher-tools';

export interface ProjectSocialAnalyticsSummary {
  ok: boolean;
  workspaceId: string;
  workspaceName: string;
  groups: {
    total: number;
    selected: number;
    totalMemberReach: number;
    byCategory: Record<string, { count: number; selected: number; memberReach: number; posted: number }>;
    byStatus: Record<string, number>;
    recentPosts: Array<{
      groupName: string;
      status: string;
      postUrl?: string;
      publishedAt?: string | null;
    }>;
  };
  social: {
    totalHistory: number;
    publishedCount: number;
    failedCount: number;
    successRatePct: number;
    queuedMediaCount: number;
    auth: {
      facebookLoggedIn: boolean;
      tiktokLoggedIn?: boolean | null;
      instagramLoggedIn?: boolean | null;
    };
    byPlatform: Record<string, { published: number; failed: number; other: number }>;
    recentHistory: Array<{
      platform: string;
      status: string;
      postUrl?: string | null;
      captionSnippet?: string;
      note?: string;
      timestamp?: string | null;
    }>;
  };
  marketplace: {
    recentCount: number;
    wilayasCount: number;
    queuedMediaCount: number;
  };
  engagement: {
    commentsTemplatesCount: number;
    commentsHistoryCount: number;
    friendsHistoryCount: number;
    scheduledQueueCount: number;
    autoScheduleEnabled: boolean;
  };
  error?: string;
}

const PLATFORM_ANALYTICS_URLS: Record<
  'instagram' | 'facebook' | 'tiktok' | 'meta_business',
  string
> = {
  instagram: 'https://www.instagram.com/accounts/insights/',
  facebook: 'https://www.facebook.com/professional_dashboard/insights/',
  meta_business: 'https://business.facebook.com/latest/insights/',
  tiktok: 'https://www.tiktok.com/tiktokstudio/analytics'
};

export async function collectProjectSocialAnalytics(input: {
  workspaceId: string;
  workspaceName?: string;
  refreshFirst?: boolean;
  connection?: PublisherConnectionOverride;
}): Promise<ProjectSocialAnalyticsSummary> {
  const wsId = normalizeWorkspaceAlias(input.workspaceId) || input.workspaceId.trim() || 'default';

  if (input.refreshFirst) {
    await callFbliveApi({
      workspaceId: wsId,
      method: 'POST',
      endpoint: '/api/analytics/refresh',
      connection: input.connection
    }).catch(() => null);
  }

  const stateRes = await getFullFbliveState({
    workspaceId: wsId,
    includeTargets: true,
    connection: input.connection
  });

  if (!stateRes.ok) {
    return {
      ok: false,
      workspaceId: wsId,
      workspaceName: input.workspaceName || wsId,
      groups: { total: 0, selected: 0, totalMemberReach: 0, byCategory: {}, byStatus: {}, recentPosts: [] },
      social: {
        totalHistory: 0,
        publishedCount: 0,
        failedCount: 0,
        successRatePct: 0,
        queuedMediaCount: 0,
        auth: { facebookLoggedIn: false },
        byPlatform: {},
        recentHistory: []
      },
      marketplace: { recentCount: 0, wilayasCount: 58, queuedMediaCount: 0 },
      engagement: {
        commentsTemplatesCount: 0,
        commentsHistoryCount: 0,
        friendsHistoryCount: 0,
        scheduledQueueCount: 0,
        autoScheduleEnabled: false
      },
      error: stateRes.error
    };
  }

  const d = stateRes.data as Record<string, unknown>;
  const campaign = (d.campaign || {}) as Record<string, unknown>;
  const social = (d.social || {}) as Record<string, unknown>;
  const marketplace = (d.marketplace || {}) as Record<string, unknown>;
  const comments = (d.comments || {}) as Record<string, unknown>;
  const friends = (d.friends || {}) as Record<string, unknown>;
  const schedule = (d.schedule || {}) as Record<string, unknown>;
  const runtime = (d.runtime || {}) as Record<string, unknown>;

  const targets = Array.isArray(campaign.targets)
    ? (campaign.targets as Array<Record<string, unknown>>)
    : [];
  const byCategory: ProjectSocialAnalyticsSummary['groups']['byCategory'] = {};
  const byStatus: Record<string, number> = {};
  let totalMemberReach = 0;

  for (const t of targets) {
    const cat = String(t.category || 'عام').trim() || 'عام';
    const members = Number(t.memberCount || 0) || 0;
    const status = String(t.lastStatus || 'never_run').toLowerCase();
    totalMemberReach += members;
    if (!byCategory[cat]) {
      byCategory[cat] = { count: 0, selected: 0, memberReach: 0, posted: 0 };
    }
    byCategory[cat].count += 1;
    if (t.selected) byCategory[cat].selected += 1;
    byCategory[cat].memberReach += members;
    if (status === 'posted' || status === 'pending_approval') {
      byCategory[cat].posted += 1;
    }
    byStatus[status] = (byStatus[status] || 0) + 1;
  }

  const analyticsPosts = Array.isArray(campaign.analyticsPosts)
    ? (campaign.analyticsPosts as Array<Record<string, unknown>>)
    : [];
  const recentPosts = analyticsPosts.slice(0, 12).map((p) => ({
    groupName: String(p.groupName || ''),
    status: String(p.status || 'posted'),
    ...(p.postUrl ? { postUrl: String(p.postUrl) } : {}),
    publishedAt: p.publishedAt ? String(p.publishedAt) : null
  }));

  const socialRecent = Array.isArray(social.recentHistory)
    ? (social.recentHistory as Array<Record<string, unknown>>)
    : [];
  const byPlatform: Record<string, { published: number; failed: number; other: number }> = {};
  let publishedCount = 0;
  let failedCount = 0;

  for (const h of socialRecent) {
    const plat = String(h.platform || 'unknown').toLowerCase();
    const st = String(h.status || 'unknown').toLowerCase();
    if (!byPlatform[plat]) byPlatform[plat] = { published: 0, failed: 0, other: 0 };
    if (st === 'published' || st === 'dry_run') {
      byPlatform[plat].published += 1;
      publishedCount += 1;
    } else if (st === 'failed' || st === 'error') {
      byPlatform[plat].failed += 1;
      failedCount += 1;
    } else {
      byPlatform[plat].other += 1;
    }
  }
  const socialAttempts = publishedCount + failedCount;
  const successRatePct = socialAttempts > 0 ? Math.round((publishedCount / socialAttempts) * 100) : 0;

  const socialAuth = (runtime.socialAuth || {}) as {
    tiktokLoggedIn?: boolean | null;
    instagramLoggedIn?: boolean | null;
  };

  return {
    ok: true,
    workspaceId: String(d.workspaceId || wsId),
    workspaceName: input.workspaceName || String(d.workspaceId || wsId),
    groups: {
      total: Number(campaign.targetsTotal ?? targets.length),
      selected: Number(campaign.targetsSelected ?? targets.filter((t) => t.selected).length),
      totalMemberReach,
      byCategory,
      byStatus,
      recentPosts
    },
    social: {
      totalHistory: Number(social.historyCount ?? socialRecent.length),
      publishedCount,
      failedCount,
      successRatePct,
      queuedMediaCount: Array.isArray(social.media) ? social.media.length : 0,
      auth: {
        facebookLoggedIn: Boolean(runtime.loggedIn),
        tiktokLoggedIn: socialAuth.tiktokLoggedIn ?? null,
        instagramLoggedIn: socialAuth.instagramLoggedIn ?? null
      },
      byPlatform,
      recentHistory: socialRecent.slice(0, 10).map((h) => ({
        platform: String(h.platform || ''),
        status: String(h.status || ''),
        postUrl: h.postUrl ? String(h.postUrl) : null,
        captionSnippet: h.captionSnippet ? String(h.captionSnippet) : undefined,
        note: h.note ? String(h.note) : undefined,
        timestamp: h.timestamp ? String(h.timestamp) : null
      }))
    },
    marketplace: {
      recentCount: Array.isArray(marketplace.recentHistory) ? marketplace.recentHistory.length : 0,
      wilayasCount: Number(marketplace.wilayasCount ?? 58),
      queuedMediaCount: Array.isArray(marketplace.media) ? marketplace.media.length : 0
    },
    engagement: {
      commentsTemplatesCount: Array.isArray((comments.settings as { templates?: unknown[] } | undefined)?.templates)
        ? ((comments.settings as { templates: unknown[] }).templates || []).length
        : 0,
      commentsHistoryCount: Number(comments.historyCount ?? 0),
      friendsHistoryCount: Number(friends.historyCount ?? 0),
      scheduledQueueCount: Array.isArray(schedule.queue) ? schedule.queue.length : 0,
      autoScheduleEnabled: Boolean(schedule.scheduleEnabled)
    }
  };
}

export async function getAllProjectsSocialAnalytics(
  connection?: PublisherConnectionOverride,
  lockedWorkspaceId?: string
): Promise<{
  ok: boolean;
  projectsCount: number;
  projects: ProjectSocialAnalyticsSummary[];
  error?: string;
}> {
  const wsRes = await getPublisherWorkspaces(connection).catch((e) => ({
    ok: false as const,
    status: 0,
    error: e instanceof Error ? e.message : String(e)
  }));

  if (!wsRes.ok) {
    return { ok: false, projectsCount: 0, projects: [], error: wsRes.error };
  }

  const locked = lockedWorkspaceId?.trim() || '';
  const rawList = wsRes.data.workspaces || [];
  const list = locked ? rawList.filter((w) => w.id === locked) : rawList;
  const skippedDisabledProjects: Array<{ workspaceId: string; name: string }> = [];
  const allowedList = [];
  for (const ws of list.slice(0, 12)) {
    if (await isAgentEnabledForProject('social_analytics', ws.id)) {
      allowedList.push(ws);
    } else {
      skippedDisabledProjects.push({ workspaceId: ws.id, name: ws.name });
    }
  }

  const projects = await Promise.all(
    allowedList.map((ws) =>
      collectProjectSocialAnalytics({
        workspaceId: ws.id,
        workspaceName: ws.name,
        connection
      })
    )
  );

  return {
    ok: true,
    projectsCount: projects.length,
    projects,
    ...(skippedDisabledProjects.length > 0 ? { skippedDisabledProjects } : {})
  };
}

export function createSocialAnalyticsToolSet(
  getCtx: () => {
    source: 'web' | 'telegram';
    defaultWorkspaceId?: string;
    lockedWorkspaceId?: string;
    connection?: PublisherConnectionOverride;
    cloudinaryFolder?: string;
  }
) {
  function resolveAnalyticsWorkspace(
    ctx: ReturnType<typeof getCtx>,
    requested?: string
  ): { ok: true; workspaceId: string } | { ok: false; error: string } {
    const locked = ctx.lockedWorkspaceId?.trim() || '';
    if (locked) {
      const cleanReq = normalizeWorkspaceAlias(requested) || requested?.trim() || '';
      if (
        cleanReq &&
        cleanReq.toLowerCase() !== locked.toLowerCase() &&
        !['ghexplore', 'ghaexplore'].includes(cleanReq.toLowerCase())
      ) {
        return {
          ok: false,
          error: `Project scope violation: this bot is locked to workspace "${locked}".`
        };
      }
      return { ok: true, workspaceId: locked };
    }
    return {
      ok: true,
      workspaceId: normalizeWorkspaceAlias(requested) || requested?.trim() || ctx.defaultWorkspaceId || 'default'
    };
  }

  return {
    getProjectSocialAnalytics: tool({
      description:
        'Fetch full social media & Facebook groups analytics for an FBLIVE project (groups reach by category, publish success rate, TikTok/Instagram/Facebook history, Marketplace, comments, friends, and schedule queue). Optionally refreshes Facebook analytics first.',
      inputSchema: z.object({
        workspaceId: z
          .string()
          .optional()
          .describe('Workspace ID or project name (e.g. "abride", "default", "GHEXPLORE", "ECOMMERCE")'),
        refreshFirst: z.boolean().default(false)
      }),
      execute: async ({ workspaceId, refreshFirst }) => {
        const ctx = getCtx();
        const resolved = resolveAnalyticsWorkspace(ctx, workspaceId);
        if (!resolved.ok) return resolved;
        const target = resolved.workspaceId;
        if (!(await isAgentEnabledForProject('social_analytics', target))) {
          return {
            ok: false,
            blockedByProjectSettings: true,
            workspaceId: target,
            error: `Social Media Analytics Agent is removed/disabled for project "${target}". Add/enable it in Project Settings first.`
          };
        }
        return collectProjectSocialAnalytics({
          workspaceId: target,
          refreshFirst,
          connection: ctx.connection
        });
      }
    }),

    getAllProjectsSocialAnalytics: tool({
      description:
        'Compare and inspect social media analytics across available FBLIVE projects in one call.',
      inputSchema: z.object({}),
      execute: async () => {
        const ctx = getCtx();
        return getAllProjectsSocialAnalytics(ctx.connection, ctx.lockedWorkspaceId);
      }
    }),

    openPlatformAnalyticsDashboard: tool({
      description:
        'Open the LIVE platform analytics dashboard inside the target project Chrome browser (Instagram Insights, Facebook Professional Dashboard, Meta Business Suite Insights, or TikTok Studio Analytics), wait for metrics to render, and return BOTH the live screenshot vision AND extracted DOM metrics so you can read real numbers and advise Boss Amine!',
      inputSchema: z.object({
        platform: z.enum(['instagram', 'facebook', 'meta_business', 'tiktok']),
        workspaceId: z
          .string()
          .optional()
          .describe('Target project/workspace ID or name whose logged-in Chrome browser should be opened'),
        customUrl: z
          .string()
          .url()
          .optional()
          .describe('Optional specific analytics or profile URL (e.g. a specific Instagram/TikTok/Facebook page URL)'),
        newTab: z.boolean().default(true)
      }),
      execute: async ({ platform, workspaceId, customUrl, newTab }) => {
        const ctx = getCtx();
        const resolved = resolveAnalyticsWorkspace(ctx, workspaceId);
        if (!resolved.ok) return { ...resolved, platform };
        const targetWs = resolved.workspaceId;
        if (!(await isAgentEnabledForProject('social_analytics', targetWs))) {
          return {
            ok: false,
            blockedByProjectSettings: true,
            workspaceId: targetWs,
            platform,
            error: `Social Media Analytics Agent is removed/disabled for project "${targetWs}". Add/enable it in Project Settings first.`
          };
        }
        const url = customUrl?.trim() || PLATFORM_ANALYTICS_URLS[platform];

        const navRes = await navigatePublisherBrowser({
          workspaceId: targetWs,
          url,
          newTab,
          waitUntil: 'domcontentloaded',
          connection: ctx.connection
        });
        if (!navRes.ok) {
          return { ok: false, workspaceId: targetWs, platform, url, error: navRes.error };
        }

        await new Promise((r) => setTimeout(r, 2500));

        const inspectRes = await inspectPublisherBrowser({
          workspaceId: targetWs,
          tabIndex: navRes.data.tabIndex,
          includeScreenshot: true,
          fullPage: false,
          scanFullPage: true,
          maxElements: 180,
          maxTextLength: 10000,
          cloudinaryFolder: ctx.cloudinaryFolder || 'amina-hub/analytics-proofs',
          connection: ctx.connection
        });

        if (!inspectRes.ok) {
          return {
            ok: false,
            workspaceId: targetWs,
            platform,
            url: navRes.data.url,
            error: inspectRes.error
          };
        }

        return {
          ok: true,
          workspaceId: targetWs,
          platform,
          ...inspectRes.data
        };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    saveAnalyticsBenchmark: tool({
      description:
        'Save a discovered social media KPI snapshot, audit finding, or growth strategy benchmark to persistent project memory so future sessions can track progress over time.',
      inputSchema: z.object({
        workspaceId: z.string().min(1),
        platform: z.string().min(2),
        title: z.string().min(2),
        summary: z.string().min(5),
        importance: z.enum(['high', 'normal']).default('normal')
      }),
      execute: async ({ workspaceId, platform, title, summary, importance }) => {
        const ctx = getCtx();
        const resolved = resolveAnalyticsWorkspace(ctx, workspaceId);
        const targetWs = resolved.ok ? resolved.workspaceId : ctx.lockedWorkspaceId || workspaceId;
        const entry = await upsertMemory({
          key: `analytics_${targetWs.toLowerCase()}_${platform.toLowerCase()}_${title
            .toLowerCase()
            .replace(/\s+/g, '_')
            .slice(0, 32)}`,
          title: `[Analytics:${platform}] ${title}`,
          content: summary,
          category: 'strategy',
          workspaceId: targetWs,
          tags: ['analytics', platform.toLowerCase()],
          importance,
          source: ctx.source
        });
        return { ok: true, saved: true, memory: entry };
      }
    })
  };
}
