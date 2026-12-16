import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createMemoryAndKnowledgeTools,
  deleteMemory,
  listMemories,
  resetMemoryCacheForTests,
  searchMemories,
  upsertMemory
} from '@/lib/ai/agent-memory';
import {
  createPublisherToolSet,
  resolveScopedWorkspace,
  type PublisherToolsRuntimeContext
} from '@/lib/ai/publisher-tools';

function makeUnrestrictedHubCtx(): PublisherToolsRuntimeContext {
  return {
    actor: 'agent-hub:web',
    cloudinaryFolder: 'amina-hub/web',
    connection: { baseUrl: 'http://localhost:3737/api/external/v1', apiKey: 'fbp_test_key' },
    resolveWorkspaceId: (requested) => requested?.trim() || 'ws_1795215650945_4666a1',
    auditPrefix: 'publisher'
  };
}

describe('Persistent Agent Memory & Unrestricted Multi-Project FBLIVE Access', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    resetMemoryCacheForTests();
    process.env = { ...originalEnv };
    process.env.PUBLISHER_BASE_URL = 'http://localhost:3737/api/external/v1';
    process.env.PUBLISHER_API_KEY = 'fbp_test_key';
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetMemoryCacheForTests();
  });

  it('stores, searches, updates, and deletes persistent agent memories', async () => {
    const tools = createMemoryAndKnowledgeTools(() => ({
      source: 'web',
      defaultWorkspaceId: 'default'
    }));

    const saved1 = (await tools.rememberMemory.execute!(
      {
        title: 'Abride Tone',
        content: 'Always write energetic Darija posts with WhatsApp contact 0782307777',
        category: 'strategy',
        workspaceId: 'default',
        importance: 'high'
      },
      {} as never
    )) as { ok: boolean; memory: { id: string; key: string } };
    expect(saved1.ok).toBe(true);

    await upsertMemory({
      title: 'Ecommerce Free Shipping',
      content: 'Free delivery on orders above 5000 DZD',
      category: 'rule',
      workspaceId: 'ws_1795293458024_91bbab'
    });

    const foundAbride = (await tools.searchMemories.execute!(
      { query: 'Darija', limit: 10 },
      {} as never
    )) as { ok: boolean; count: number; memories: Array<{ title: string }> };
    expect(foundAbride.ok).toBe(true);
    expect(foundAbride.count).toBe(1);
    expect(foundAbride.memories[0].title).toBe('Abride Tone');

    const byWs = await searchMemories({ workspaceId: 'ws_1795293458024_91bbab' });
    expect(byWs).toHaveLength(1);
    expect(byWs[0].title).toBe('Ecommerce Free Shipping');

    // Update by same key/title
    await tools.rememberMemory.execute!(
      {
        title: 'Abride Tone',
        content: 'Updated Darija + French tone',
        category: 'strategy',
        workspaceId: 'default',
        importance: 'normal'
      },
      {} as never
    );
    expect(await listMemories()).toHaveLength(2);

    const deleted = (await tools.forgetMemory.execute!(
      { idOrKey: saved1.memory.id },
      {} as never
    )) as { ok: boolean; deleted: boolean };
    expect(deleted.ok).toBe(true);
    expect(deleted.deleted).toBe(true);
    expect(await listMemories()).toHaveLength(1);

    await deleteMemory('ecommerce_free_shipping');
    expect(await listMemories()).toHaveLength(0);
  });

  it('allows unrestricted multi-project access, workspace switching/creation, and expanded browser/publishing controls', async () => {
    const capturedCalls: Array<{ url: string; lockHeader: string | null; body: Record<string, unknown> | null }> = [];
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      capturedCalls.push({ url, lockHeader: headers.get('x-locked-workspace'), body });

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

      return new Response(
        JSON.stringify({
          ok: true,
          workspaceId: String(body?.workspaceId || 'default'),
          status: 200,
          result: { ok: true }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const ctx = makeUnrestrictedHubCtx();
    expect(resolveScopedWorkspace(ctx, 'ابريد')).toMatchObject({
      ok: true,
      workspaceId: 'default',
      locked: false
    });
    expect(resolveScopedWorkspace(ctx, 'ECOMMERCE')).toMatchObject({
      ok: true,
      workspaceId: 'ECOMMERCE',
      locked: false
    });

    const tools = createPublisherToolSet(() => ctx);

    const wsRes = (await tools.getPublisherWorkspaces.execute!({}, {} as never)) as {
      ok: boolean;
      workspaces: Array<{ id: string; name: string }>;
    };
    expect(wsRes.ok).toBe(true);
    expect(wsRes.workspaces).toHaveLength(3);

    const swRes = (await tools.manageFbliveWorkspaceAndCampaign.execute!(
      {
        action: 'workspace_switch',
        targetId: 'ws_1795293458024_91bbab',
        append: true,
        clear: false,
        waitForCompletion: false
      },
      {} as never
    )) as { ok: boolean };
    expect(swRes.ok).toBe(true);

    const navNative = (await tools.browserTabsAndNavigate.execute!(
      {
        mode: 'launch_native_google',
        workspaceId: 'abride',
        newTab: false,
        openIfClosed: false,
        waitUntil: 'domcontentloaded'
      },
      {} as never
    )) as { ok: boolean };
    expect(navNative.ok).toBe(true);

    const dlgAct = (await tools.browserInspectAndAct.execute!(
      {
        mode: 'act',
        workspaceId: 'ECOMMERCE',
        includeScreenshot: false,
        fullPage: false,
        scanFullPage: false,
        returnInspect: false,
        actions: [{ action: 'set_dialog_mode', value: 'accept' }]
      },
      {} as never
    )) as { ok: boolean };
    expect(dlgAct.ok).toBe(true);

    // Ensure NO x-locked-workspace header is sent when unrestricted
    for (const c of capturedCalls) {
      expect(c.lockHeader).toBeNull();
    }
  });
});
