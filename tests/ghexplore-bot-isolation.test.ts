import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as ghexploreWebhookGet, POST as ghexploreWebhookPost } from '@/app/api/telegram/ghexplore-webhook/route';
import { createAdminVoiceAgent } from '@/lib/ai/admin-voice';
import { handleProactivePublisherCallback } from '@/lib/telegram/bot-handler';
import { saveTelegramSession } from '@/lib/telegram/session-store';

describe('GHEXPLORE Dedicated Bot (@GHEXPLOREAGENT_BOT) isolation & wiring', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-gemini-key';
    process.env.GHEXPLORE_TELEGRAM_BOT_TOKEN = '9012516008:test-ghexplore-token';
    process.env.GHEXPLORE_WORKSPACE_ID = 'ws_1795215650945_4666a1';
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-webhook-secret';
    process.env.TELEGRAM_ADMIN_CHAT_ID = '7506216384';
    process.env.TOURISM_SITE_URL = 'https://ghaexplore.vercel.app';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('reports ghexplore_only scope with GHAEXPLORE site and GHEXPLORE workspace from GET', async () => {
    const res = await ghexploreWebhookGet();
    const json = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.scope).toBe('ghexplore_only');
    expect(json.configured).toBe(true);
    expect(json.workspaceId).toBe('ws_1795215650945_4666a1');
    expect(json.websiteUrl).toBe('https://ghaexplore.vercel.app');
    expect(json.secretEnabled).toBe(true);
  });

  it('rejects unauthorized webhook secret on POST', async () => {
    const req = new Request('https://amina-agents.vercel.app/api/telegram/ghexplore-webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': 'wrong-secret'
      },
      body: JSON.stringify({ update_id: 1 })
    });
    const res = await ghexploreWebhookPost(req);
    expect(res.status).toBe(401);
  });

  it('exposes GHAEXPLORE Tourism + FBLIVE Publisher tools and EXCLUDES CONTIDIGITAL tools', async () => {
    const agent = createAdminVoiceAgent({
      defaultActor: 'telegram:ghexplore:7506216384',
      botKey: 'ghexplore',
      defaultWorkspaceId: 'ws_1795215650945_4666a1',
      workspaceLabel: 'GHEXPLORE',
      strictWorkspace: true
    });

    const tools = (agent as unknown as { tools: Record<string, { execute?: (args: Record<string, unknown>) => Promise<unknown> }> }).tools;
    const toolNames = Object.keys(tools);

    // GHAEXPLORE website tools
    expect(toolNames).toContain('getTodaySummary');
    expect(toolNames).toContain('createAdminListing');
    expect(toolNames).toContain('searchAdminBookings');
    expect(toolNames).toContain('confirmBooking');
    expect(toolNames).toContain('searchPartners');

    // FBLIVE publisher & browser tools
    expect(toolNames).toContain('publishToFacebookGroups');
    expect(toolNames).toContain('publishToSocialMedia');
    expect(toolNames).toContain('listFacebookGroups');
    expect(toolNames).toContain('manageFbliveWorkspaceAndCampaign');
    expect(toolNames).toContain('browserTabsAndNavigate');
    expect(toolNames).toContain('browserInspectAndAct');

    // Must exclude CONTIDIGITAL tools completely
    expect(toolNames).not.toContain('contiGetStoreOverview');
    expect(toolNames).not.toContain('contiListChats');
    expect(toolNames).not.toContain('contiAnalyzeAndPublishCustomerProofs');
    expect(toolNames).not.toContain('contiExchangeRate');

    // Attempting to access another FBLIVE workspace (abride/default or ECOMMERCE) must be blocked
    const deniedStatus = (await tools.getPublisherStatus.execute?.({
      workspaceId: 'default'
    })) as { ok?: boolean; error?: string };
    expect(deniedStatus.ok).toBe(false);
    expect(deniedStatus.error).toContain('Project scope violation');

    const deniedDelegate = (await tools.delegateToSocialPageManagerAgent.execute?.({
      task: 'Check notifications',
      workspaceId: 'abride'
    })) as { ok?: boolean; error?: string };
    expect(deniedDelegate.ok).toBe(false);
    expect(deniedDelegate.error).toContain('Project scope violation');
  });

  it('routes GHEXPLORE workspace publisher callbacks directly to GHEXPLORE_TELEGRAM_BOT_TOKEN', async () => {
    saveTelegramSession(7506216384, { voiceOnly: false }, 'ghexplore');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 }));

    const res = await handleProactivePublisherCallback({
      jobId: `ghex-cb-${Date.now()}`,
      workspaceId: 'ws_1795215650945_4666a1',
      botKey: 'ghexplore',
      jobType: 'groups',
      chatId: 7506216384,
      runtimeStatus: 'completed',
      summary: { posted: 2, pendingApproval: 0, skipped: 0, remaining: 0 }
    });

    expect(res.ok).toBe(true);
    const telegramCallUrls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(
      telegramCallUrls.some((u) => u.includes('9012516008:test-ghexplore-token'))
    ).toBe(true);
    fetchMock.mockRestore();
  });
});
