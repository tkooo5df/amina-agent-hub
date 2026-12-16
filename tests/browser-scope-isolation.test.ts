import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createPublisherToolSet,
  resolveScopedWorkspace,
  toBrowserModelOutput,
  type PublisherToolsRuntimeContext
} from '@/lib/ai/publisher-tools';
import { ADMIN_VOICE_LLM_FALLBACKS } from '@/lib/ai/admin-voice';

function makeAbrideCtx(): PublisherToolsRuntimeContext {
  return {
    actor: 'telegram:abride_publisher:1',
    cloudinaryFolder: 'abride/telegram',
    connection: { baseUrl: 'http://localhost:3737/api/external/v1', apiKey: 'fbp_test_key' },
    resolveWorkspaceId: () => 'default',
    lockedWorkspaceId: 'default',
    lockedWorkspaceLabel: 'abride',
    allowedWorkspaceAliases: ['abride', 'default', 'ابريد', 'أبريد'],
    auditPrefix: 'publisher_bot'
  };
}

function makeGhexploreCtx(): PublisherToolsRuntimeContext {
  return {
    actor: 'telegram:default:1',
    cloudinaryFolder: 'ghaexplore/publisher-proofs',
    connection: { baseUrl: 'http://localhost:3737/api/external/v1', apiKey: 'fbp_test_key' },
    resolveWorkspaceId: () => 'ws_1795215650945_4666a1',
    lockedWorkspaceId: 'ws_1795215650945_4666a1',
    lockedWorkspaceLabel: 'GHEXPLORE',
    allowedWorkspaceAliases: ['GHEXPLORE', 'GHAEXPLORE', 'ghexplore', 'ghaexplore'],
    auditPrefix: 'publisher'
  };
}

describe('Project-Scoped Full Browser Control & Bot Isolation', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    process.env.PUBLISHER_BASE_URL = 'http://localhost:3737/api/external/v1';
    process.env.PUBLISHER_API_KEY = 'fbp_test_key';
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('strictly locks @ABRIDEAGENT_BOT to abride (default) and rejects GHEXPLORE/ECOMMERCE', () => {
    const abride = makeAbrideCtx();
    expect(resolveScopedWorkspace(abride, undefined)).toMatchObject({
      ok: true,
      workspaceId: 'default',
      locked: true,
      connection: { lockedWorkspaceId: 'default' }
    });
    expect(resolveScopedWorkspace(abride, 'abride')).toMatchObject({
      ok: true,
      workspaceId: 'default'
    });
    expect(resolveScopedWorkspace(abride, 'ابريد')).toMatchObject({
      ok: true,
      workspaceId: 'default'
    });

    const deniedGhexplore = resolveScopedWorkspace(abride, 'ws_1795215650945_4666a1');
    expect(deniedGhexplore.ok).toBe(false);
    if (!deniedGhexplore.ok) {
      expect(deniedGhexplore.error).toContain('Project scope violation');
    }
    expect(resolveScopedWorkspace(abride, 'ECOMMERCE').ok).toBe(false);
  });

  it('strictly locks Primary Bot to GHEXPLORE and rejects abride (default)', () => {
    const ghex = makeGhexploreCtx();
    expect(resolveScopedWorkspace(ghex, 'GHEXPLORE')).toMatchObject({
      ok: true,
      workspaceId: 'ws_1795215650945_4666a1',
      connection: { lockedWorkspaceId: 'ws_1795215650945_4666a1' }
    });

    const deniedAbride = resolveScopedWorkspace(ghex, 'default');
    expect(deniedAbride.ok).toBe(false);
    expect(resolveScopedWorkspace(ghex, 'abride').ok).toBe(false);
  });

  it('filters workspaces list and blocks workspace switching, creation, deletion & raw cross-workspace routes', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          activeWorkspaceId: 'ws_1795215650945_4666a1',
          workspaces: [
            { id: 'default', name: 'abride' },
            { id: 'ws_1795215650945_4666a1', name: 'GHEXPLORE' },
            { id: 'ws_1795293458024_91bbab', name: 'ECOMMERCE' }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const tools = createPublisherToolSet(makeAbrideCtx);

    const wsList = (await tools.getPublisherWorkspaces.execute!({}, {} as never)) as {
      ok: boolean;
      activeWorkspaceId: string;
      workspaces: Array<{ id: string; name: string }>;
    };
    expect(wsList.ok).toBe(true);
    expect(wsList.activeWorkspaceId).toBe('default');
    expect(wsList.workspaces).toEqual([{ id: 'default', name: 'abride' }]);

    const sw = (await tools.manageFbliveWorkspaceAndCampaign.execute!(
      { action: 'workspace_switch', targetId: 'ws_1795215650945_4666a1', append: true, clear: false, waitForCompletion: true },
      {} as never
    )) as { ok: boolean; error: string };
    expect(sw.ok).toBe(false);
    expect(sw.error).toContain('Project scope violation');

    const cr = (await tools.manageFbliveWorkspaceAndCampaign.execute!(
      { action: 'workspace_create', payload: { name: 'Other' }, append: true, clear: false, waitForCompletion: true },
      {} as never
    )) as { ok: boolean; error: string };
    expect(cr.ok).toBe(false);

    const rawSwitch = (await tools.fbliveRawApi.execute!(
      { method: 'POST', endpoint: '/api/workspaces/switch', waitForCompletion: false },
      {} as never
    )) as { ok: boolean; error: string };
    expect(rawSwitch.ok).toBe(false);

    const rawOtherWs = (await tools.fbliveRawApi.execute!(
      { method: 'DELETE', endpoint: '/api/workspaces/ws_1795215650945_4666a1', waitForCompletion: false },
      {} as never
    )) as { ok: boolean; error: string };
    expect(rawOtherWs.ok).toBe(false);
  });

  it('executes full browser actions (launch, unlock, diagnostics, extended tab actions, act primitives) ONLY on bound workspace with x-locked-workspace', async () => {
    const capturedRequests: Array<{ url: string; lockHeader: string | null; body: Record<string, unknown> | null }> = [];
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      capturedRequests.push({
        url,
        lockHeader: headers.get('x-locked-workspace'),
        body: parsedBody
      });
      return new Response(
        JSON.stringify({
          ok: true,
          workspaceId: 'default',
          tabIndex: 0,
          url: 'https://abride.online/',
          title: 'abride',
          results: [{ action: 'ok' }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const tools = createPublisherToolSet(makeAbrideCtx);

    await tools.browserTabsAndNavigate.execute!(
      { mode: 'unlock', newTab: false, openIfClosed: false, waitUntil: 'domcontentloaded' },
      {} as never
    );
    await tools.browserTabsAndNavigate.execute!(
      { mode: 'diagnostics', tabIndex: 0, newTab: false, openIfClosed: false, waitUntil: 'domcontentloaded' },
      {} as never
    );
    await tools.browserTabsAndNavigate.execute!(
      {
        mode: 'tab_action',
        tabAction: 'duplicate',
        matchUrl: 'facebook.com',
        newTab: false,
        openIfClosed: false,
        waitUntil: 'domcontentloaded'
      },
      {} as never
    );
    await tools.browserInspectAndAct.execute!(
      {
        mode: 'act',
        includeScreenshot: false,
        fullPage: false,
        returnInspect: true,
        actions: [
          { action: 'back' },
          { action: 'shortcut', key: 'Control+V' },
          { action: 'drag_and_drop', sourceSelector: '#a', targetSelector: '#b', frameSelector: 'iframe#main' },
          { action: 'upload_file', mediaUrls: ['https://example.com/photo.jpg'], selector: 'input[type="file"]' },
          { action: 'get_text', selector: 'h1' },
          { action: 'get_cookies' }
        ]
      },
      {} as never
    );

    const crossWsAttempt = (await tools.browserInspectAndAct.execute!(
      {
        mode: 'inspect',
        includeScreenshot: false,
        fullPage: false,
        returnInspect: true,
        workspaceId: 'ws_1795215650945_4666a1'
      },
      {} as never
    )) as { ok: boolean; error: string };
    expect(crossWsAttempt.ok).toBe(false);
    expect(crossWsAttempt.error).toContain('Project scope violation');

    expect(capturedRequests.length).toBeGreaterThanOrEqual(4);
    for (const req of capturedRequests) {
      expect(req.lockHeader).toBe('default');
      if (req.body && 'workspaceId' in req.body) {
        expect(req.body.workspaceId).toBe('default');
      }
    }
    const actReq = capturedRequests.find((r) => r.url.endsWith('/browser/act'));
    expect(actReq).toBeDefined();
    expect(Array.isArray(actReq?.body?.actions)).toBe(true);
    expect((actReq?.body?.actions as Array<{ action: string }>).map((a) => a.action)).toEqual([
      'back',
      'shortcut',
      'drag_and_drop',
      'upload_file',
      'get_text',
      'get_cookies'
    ]);
  });

  it('converts screenshots with visionBase64 into multimodal content output while stripping raw base64 from text JSON', () => {
    const plain = toBrowserModelOutput({ ok: true, url: 'https://abride.online/', title: 'abride' });
    expect(plain).toEqual({
      type: 'json',
      value: { ok: true, url: 'https://abride.online/', title: 'abride' }
    });

    const multimodal = toBrowserModelOutput({
      ok: true,
      url: 'https://abride.online/',
      screenshotUrl: 'https://res.cloudinary.com/demo/image/upload/shot.jpg',
      visionBase64: 'AQIDBA==',
      visionMimeType: 'image/jpeg'
    });
    expect(multimodal.type).toBe('content');
    if (multimodal.type === 'content') {
      expect(multimodal.value).toHaveLength(2);
      expect(multimodal.value[0]).toEqual({
        type: 'text',
        text: JSON.stringify({
          ok: true,
          url: 'https://abride.online/',
          screenshotUrl: 'https://res.cloudinary.com/demo/image/upload/shot.jpg'
        })
      });
      expect(multimodal.value[1]).toEqual({
        type: 'file',
        mediaType: 'image/jpeg',
        data: { type: 'data', data: 'AQIDBA==' }
      });
    }
  });

  it('uses gemini-3-flash-preview as smartest primary LLM and forwards right_click browser action', async () => {
    expect(ADMIN_VOICE_LLM_FALLBACKS[0]).toBe('gemini-3-flash-preview');
    const captured: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.body) captured.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true, workspaceId: 'default', results: [{ action: 'right_click', button: 'right' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      })
    );
    const tools = createPublisherToolSet(makeAbrideCtx);
    const res = (await tools.browserInspectAndAct.execute!(
      {
        mode: 'act',
        includeScreenshot: false,
        fullPage: false,
        scanFullPage: false,
        returnInspect: true,
        actions: [{ action: 'right_click', selector: '[role="row"]' }]
      },
      {} as never
    )) as { ok: boolean };
    expect(res.ok).toBe(true);
    expect((captured[0]?.actions as Array<{ action: string }>)[0]?.action).toBe('right_click');
  });
});
