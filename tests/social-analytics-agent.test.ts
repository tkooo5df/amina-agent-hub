import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  collectProjectSocialAnalytics,
  getAllProjectsSocialAnalytics,
  createSocialAnalyticsToolSet
} from '@/lib/ai/social-analytics-tools';
import {
  createSocialAnalyticsAgent,
  SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS
} from '@/lib/ai/social-analytics-agent';

describe('Social Media Analytics Agent (All Projects)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.PUBLISHER_BASE_URL = 'http://localhost:3737/api/external/v1';
    process.env.PUBLISHER_API_KEY = 'fbp_test_key';
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('collects per-project and cross-project analytics across ALL available FBLIVE projects', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/workspaces')) {
        return new Response(
          JSON.stringify({
            ok: true,
            activeWorkspaceId: 'default',
            workspaces: [
              { id: 'default', name: 'abride' },
              { id: 'ws_1795215650945_4666a1', name: 'GHEXPLORE' },
              { id: 'ws_1795293458024_91bbab', name: 'ECOMMERCE' }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/state')) {
        const parsed = new URL(url);
        const ws = parsed.searchParams.get('workspaceId') || 'default';
        return new Response(
          JSON.stringify({
            ok: true,
            workspaceId: ws,
            campaign: {
              targetsTotal: 2,
              targetsSelected: 1,
              targets: [
                { category: 'Transport', memberCount: 45000, lastStatus: 'posted', selected: true },
                { category: 'Tourism', memberCount: 15000, lastStatus: 'never_run', selected: false }
              ],
              analyticsPosts: [
                { groupName: 'Transport Alger', status: 'posted', postUrl: 'https://facebook.com/groups/1/posts/2' }
              ]
            },
            social: {
              historyCount: 3,
              media: ['img1.jpg'],
              recentHistory: [
                { platform: 'instagram', status: 'published', postUrl: 'https://instagram.com/p/abc' },
                { platform: 'tiktok', status: 'published', postUrl: 'https://tiktok.com/@x/video/1' },
                { platform: 'facebook', status: 'failed', note: 'Session expired' }
              ]
            },
            marketplace: { recentHistory: [{}], wilayasCount: 58, media: [] },
            comments: { settings: { templates: ['T1', 'T2'] }, historyCount: 14 },
            friends: { historyCount: 9 },
            schedule: { queue: ['q1'], scheduleEnabled: true },
            runtime: {
              loggedIn: true,
              socialAuth: { instagramLoggedIn: true, tiktokLoggedIn: true }
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);

    const single = await collectProjectSocialAnalytics({
      workspaceId: 'ws_1795215650945_4666a1',
      workspaceName: 'GHEXPLORE'
    });
    expect(single.ok).toBe(true);
    expect(single.workspaceId).toBe('ws_1795215650945_4666a1');
    expect(single.groups.total).toBe(2);
    expect(single.groups.selected).toBe(1);
    expect(single.groups.totalMemberReach).toBe(60000);
    expect(single.social.publishedCount).toBe(2);
    expect(single.social.failedCount).toBe(1);
    expect(single.social.successRatePct).toBe(67);
    expect(single.social.auth.instagramLoggedIn).toBe(true);
    expect(single.social.auth.tiktokLoggedIn).toBe(true);
    expect(single.engagement.commentsTemplatesCount).toBe(2);

    const all = await getAllProjectsSocialAnalytics();
    expect(all.ok).toBe(true);
    expect(all.projectsCount).toBe(3);
    expect(all.projects.map((p) => p.workspaceName)).toEqual(['abride', 'GHEXPLORE', 'ECOMMERCE']);
  });

  it('opens live Instagram, Meta Business, and TikTok analytics dashboards in the browser and returns vision output', async () => {
    const navigatedUrls: string[] = [];
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/browser/navigate')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        navigatedUrls.push(String(body.url || ''));
        return new Response(
          JSON.stringify({
            ok: true,
            workspaceId: body.workspaceId || 'default',
            tabIndex: 0,
            url: body.url
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/browser/inspect')) {
        return new Response(
          JSON.stringify({
            ok: true,
            workspaceId: 'default',
            tabIndex: 0,
            url: 'https://www.instagram.com/accounts/insights/',
            title: 'Instagram Insights',
            textExcerpt: 'Accounts reached: 18,450 (+24%). Accounts engaged: 1,920.',
            screenshotUrl: 'https://res.cloudinary.com/demo/image/upload/ig-insights.jpg',
            interactiveElements: []
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();

    const tools = createSocialAnalyticsToolSet(() => ({
      source: 'web',
      defaultWorkspaceId: 'default'
    }));

    const igPromise = tools.openPlatformAnalyticsDashboard.execute!(
      { platform: 'instagram', workspaceId: 'abride', newTab: true },
      { toolCallId: 'tc1', messages: [] }
    );
    await vi.advanceTimersByTimeAsync(2600);
    const igResult = (await igPromise) as { ok: boolean; platform: string; screenshotUrl?: string };
    expect(igResult.ok).toBe(true);
    expect(igResult.platform).toBe('instagram');
    expect(igResult.screenshotUrl).toContain('ig-insights.jpg');

    const ttPromise = tools.openPlatformAnalyticsDashboard.execute!(
      { platform: 'tiktok', workspaceId: 'ECOMMERCE', newTab: true },
      { toolCallId: 'tc2', messages: [] }
    );
    await vi.advanceTimersByTimeAsync(2600);
    await ttPromise;

    vi.useRealTimers();

    expect(navigatedUrls).toEqual([
      'https://www.instagram.com/accounts/insights/',
      'https://www.tiktok.com/tiktokstudio/analytics'
    ]);
  });

  it('configures Social Analytics Agent for all projects with analytics, browser, and deliverable tools and NO computer-control tools', () => {
    const agent = createSocialAnalyticsAgent();
    const toolNames = Object.keys(agent.tools);

    expect(toolNames).toContain('getProjectSocialAnalytics');
    expect(toolNames).toContain('getAllProjectsSocialAnalytics');
    expect(toolNames).toContain('openPlatformAnalyticsDashboard');
    expect(toolNames).toContain('saveAnalyticsBenchmark');
    expect(toolNames).toContain('getPublisherWorkspaces');
    expect(toolNames).toContain('browserTabsAndNavigate');
    expect(toolNames).toContain('browserInspectAndAct');
    expect(toolNames).toContain('browserScreenshot');
    expect(toolNames).toContain('deliverOutput');
    expect(toolNames).toContain('getProjectKnowledge');

    // Enforce Phase 0 constraint #6: never attach host computer-control tools to sub-agents
    expect(toolNames).not.toContain('runShell');
    expect(toolNames).not.toContain('readFile');
    expect(toolNames).not.toContain('writeFile');
    expect(toolNames).not.toContain('deleteFile');
    expect(toolNames).not.toContain('killProcess');
    expect(toolNames).not.toContain('installPackage');

    expect(SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS).toContain('ALL available projects');
    expect(SOCIAL_ANALYTICS_AGENT_INSTRUCTIONS).toContain('openPlatformAnalyticsDashboard');
  });
});
