import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createSocialPageManagerToolSet,
  openPlatformSweepInBrowser,
  validateBioForPlatform
} from '@/lib/ai/social-page-manager-tools';
import {
  createSocialPageManagerAgent,
  SOCIAL_PAGE_MANAGER_INSTRUCTIONS
} from '@/lib/ai/social-page-manager-agent';
import {
  computeNextRunIso,
  deleteAgentTask,
  getAgentAutomationSnapshot,
  intervalToMs,
  isTaskDue,
  resetAutomationStoreForTests,
  toggleAgentTask,
  upsertAgentTask
} from '@/lib/ai/agent-automation';

describe('Social Page Manager Agent & Tasks Automation', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.PUBLISHER_BASE_URL = 'http://localhost:3737/api/external/v1';
    process.env.PUBLISHER_API_KEY = 'fbp_test_key';
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    resetAutomationStoreForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('opens Facebook, Instagram, and TikTok notification pages across browser tabs and captures screenshots', async () => {
    const navigated: string[] = [];
    let tabCounter = 0;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/browser/navigate')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        navigated.push(String(body.url || ''));
        const tabIndex = tabCounter++;
        return new Response(
          JSON.stringify({ ok: true, workspaceId: body.workspaceId, tabIndex, url: body.url }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/browser/inspect')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        return new Response(
          JSON.stringify({
            ok: true,
            url: navigated[Number(body.tabIndex || 0)] || 'https://facebook.com',
            title: 'Notifications',
            textExcerpt: 'New comment on your latest post: شحال السعر؟',
            screenshotUrl: `https://res.cloudinary.com/demo/image/upload/tab-${body.tabIndex}.jpg`,
            interactiveElements: [{ index: 1, tag: 'button', text: 'Reply' }]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();

    const sweepPromise = openPlatformSweepInBrowser({
      workspaceId: 'abride',
      platforms: ['facebook', 'instagram', 'tiktok'],
      mode: 'notifications'
    });
    await vi.advanceTimersByTimeAsync(6000);
    const sweep = await sweepPromise;
    vi.useRealTimers();

    expect(sweep.ok).toBe(true);
    expect(sweep.workspaceId).toBe('default');
    expect(sweep.platformsChecked).toEqual(['facebook', 'instagram', 'tiktok']);
    expect(navigated).toEqual([
      'https://www.facebook.com/notifications',
      'https://www.instagram.com/notifications/',
      'https://www.tiktok.com/notifications'
    ]);
    expect(sweep.screenshots).toHaveLength(3);
  });

  it('validates platform bio character limits and supports comment reply + bio edit actions', async () => {
    expect(validateBioForPlatform('tiktok', 'a'.repeat(81)).valid).toBe(false);
    expect(validateBioForPlatform('tiktok', 'a'.repeat(70)).valid).toBe(true);
    expect(validateBioForPlatform('facebook', 'a'.repeat(102)).valid).toBe(false);
    expect(validateBioForPlatform('instagram', 'a'.repeat(150)).valid).toBe(true);

    const postedActions: Array<Record<string, unknown>[]> = [];
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/browser/act')) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        postedActions.push(body.actions || []);
        return new Response(
          JSON.stringify({
            ok: true,
            screenshotUrl: 'https://res.cloudinary.com/demo/image/upload/reply-proof.jpg',
            inspect: { textExcerpt: 'Reply posted cleanly' }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const tools = createSocialPageManagerToolSet(() => ({
      source: 'web',
      defaultWorkspaceId: 'default'
    }));

    const replyRes = (await tools.replyToSocialCommentInBrowser.execute!(
      {
        workspaceId: 'GHEXPLORE',
        tabIndex: 1,
        replyTriggerElementIndex: 4,
        inputElementIndex: 7,
        replyText: 'مرحبا بك! السعر 6500 دج لليلة مع الفطور.',
        pressEnterToSubmit: true
      },
      { toolCallId: 'tc_reply', messages: [] }
    )) as { ok: boolean; screenshotUrl?: string };

    expect(replyRes.ok).toBe(true);
    expect(replyRes.screenshotUrl).toContain('reply-proof.jpg');
    expect(postedActions[0].some((a) => a.action === 'keyboard_type')).toBe(true);

    const badBioRes = (await tools.prepareOrEditPlatformBio.execute!(
      {
        platform: 'tiktok',
        newBio: 'x'.repeat(100),
        confirmSave: false
      },
      { toolCallId: 'tc_bad_bio', messages: [] }
    )) as { ok: boolean; error?: string };

    expect(badBioRes.ok).toBe(false);
    expect(badBioRes.error).toContain('80');

    const editBioRes = (await tools.prepareOrEditPlatformBio.execute!(
      {
        platform: 'instagram',
        newBio: 'GHAEXPLORE — أصالة وضيافة غرداية 🌴 احجز إقامتك الآن',
        confirmSave: true,
        tabIndex: 2,
        bioElementIndex: 5,
        saveButtonElementIndex: 9
      },
      { toolCallId: 'tc_good_bio', messages: [] }
    )) as { ok: boolean; savedAttempted?: boolean };

    expect(editBioRes.ok).toBe(true);
    expect(editBioRes.savedAttempted).toBe(true);
  });

  it('configures Social Page Manager Agent with required tools and ZERO computer-control tools', () => {
    const agent = createSocialPageManagerAgent();
    const names = Object.keys(agent.tools);

    expect(names).toContain('openAllPlatformsForMonitoring');
    expect(names).toContain('checkPlatformNotificationsAndComments');
    expect(names).toContain('replyToSocialCommentInBrowser');
    expect(names).toContain('prepareOrEditPlatformBio');
    expect(names).toContain('savePageManagerNote');
    expect(names).toContain('startPublisherAutoComments');
    expect(names).toContain('deliverOutput');

    // Enforce Phase 0 constraint #6
    expect(names).not.toContain('runShell');
    expect(names).not.toContain('readFile');
    expect(names).not.toContain('writeFile');
    expect(names).not.toContain('deleteFile');
    expect(names).not.toContain('killProcess');
    expect(names).not.toContain('installPackage');

    expect(SOCIAL_PAGE_MANAGER_INSTRUCTIONS).toContain('every 2 hours');
    expect(SOCIAL_PAGE_MANAGER_INSTRUCTIONS).toContain('BIO MANAGEMENT');
  });

  it('creates, edits, toggles, deletes, and schedules agent automation tasks (1h, 2h, 6h, 2d, custom)', async () => {
    expect(intervalToMs('every_1h')).toBe(3600000);
    expect(intervalToMs('every_2h')).toBe(7200000);
    expect(intervalToMs('every_6h')).toBe(21600000);
    expect(intervalToMs('every_2d')).toBe(172800000);
    expect(intervalToMs('custom_minutes', 90)).toBe(5400000);

    const initial = await getAgentAutomationSnapshot();
    expect(initial.agents.map((a) => a.id)).toContain('social_page_manager');
    const default2h = initial.tasks.find((t) => t.id === 'task_page_manager_notifications_2h');
    expect(default2h?.schedulePreset).toBe('every_2h');
    expect(default2h?.enabled).toBe(true);

    const created = await upsertAgentTask({
      agentId: 'social_page_manager',
      title: 'مراجعة إعلانات وتيكتوك كل 6 ساعات',
      prompt: 'افتح تيكتوك وتحقق من التعليقات والرسائل.',
      platforms: ['tiktok'],
      schedulePreset: 'every_6h',
      enabled: true,
      notifyTelegram: true
    });
    expect(created.ok).toBe(true);
    expect(created.task.schedulePreset).toBe('every_6h');
    expect(created.task.nextRunAt).toBeTruthy();

    // Update schedule to every 2 days
    const updated = await upsertAgentTask({
      id: created.task.id,
      agentId: 'social_page_manager',
      title: 'مراجعة البايو كل يومين',
      prompt: created.task.prompt,
      platforms: ['facebook', 'instagram'],
      schedulePreset: 'every_2d',
      enabled: true
    });
    expect(updated.task.schedulePreset).toBe('every_2d');
    expect(isTaskDue(updated.task, Date.now())).toBe(false);

    const futureDueCheck = Date.now() + 49 * 3600 * 1000;
    expect(isTaskDue(updated.task, futureDueCheck)).toBe(true);

    // Pause stops due evaluation
    const paused = await toggleAgentTask(created.task.id, false);
    expect(paused.task?.enabled).toBe(false);
    expect(paused.task?.nextRunAt).toBeNull();
    expect(isTaskDue(paused.task!, futureDueCheck)).toBe(false);

    const nextIso = computeNextRunIso('every_1h', undefined, 1000000, true);
    expect(nextIso).toBe(new Date(1000000 + 3600000).toISOString());

    const afterDelete = await deleteAgentTask(created.task.id);
    expect(afterDelete.tasks.some((t) => t.id === created.task.id)).toBe(false);
  });
});
