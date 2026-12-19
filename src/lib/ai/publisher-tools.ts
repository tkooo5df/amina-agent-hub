import 'server-only';
import { tool, type JSONValue } from 'ai';
import { z } from 'zod';
import { writeAuditLog } from '@/lib/audit/audit';
import {
  actPublisherBrowser,
  addPublisherGroup,
  attachFbliveMedia,
  callFbliveApi,
  capturePublisherScreenshot,
  checkPublisherBrowser,
  closePublisherBrowser,
  getFullFbliveState,
  getPublisherBrowserDiagnostics,
  getPublisherBrowserTabs,
  getPublisherStatus,
  getPublisherWorkspaces,
  importLinkedInCookies,
  importPublisherGroups,
  inspectPublisherBrowser,
  listPublisherGroups,
  managePublisherBrowserTab,
  markPublisherJobAcked,
  navigatePublisherBrowser,
  postToPublisherGroups,
  publishInstagramStory,
  publishToLinkedIn,
  publishToPublisherSocial,
  selectPublisherGroups,
  startInstagramComments,
  startInstagramOutreach,
  startLinkedInOutreach,
  startPublisherAutoComments,
  startPublisherFacebookMessaging,
  stopPublisherAutomation,
  unlockPublisherBrowser,
  waitForPublisherJobWithProof,
  type PublisherCompletionContext,
  type PublisherConnectionOverride
} from '@/lib/ai/publisher-client';

export interface PublisherToolsRuntimeContext {
  actor: string;
  cloudinaryFolder: string;
  connection?: PublisherConnectionOverride;
  completionContext?: PublisherCompletionContext;
  resolveWorkspaceId: (requested?: string) => string;
  lockedWorkspaceId?: string;
  lockedWorkspaceLabel?: string;
  allowedWorkspaceAliases?: string[];
  auditPrefix: string;
}

export function normalizeWorkspaceAlias(requested?: string): string {
  const raw = (requested || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (lower === 'ابريد' || lower === 'أبريد' || lower === 'abride') {
    return 'default';
  }
  return raw;
}

export function resolveScopedWorkspace(
  ctx: PublisherToolsRuntimeContext,
  requested?: string
):
  | { ok: true; workspaceId: string; connection?: PublisherConnectionOverride; locked: boolean }
  | { ok: false; error: string } {
  const boundId = (ctx.lockedWorkspaceId || '').trim();
  if (!boundId) {
    const normalized = normalizeWorkspaceAlias(requested);
    return {
      ok: true,
      workspaceId: ctx.resolveWorkspaceId(normalized || undefined),
      connection: ctx.connection,
      locked: false
    };
  }

  const raw = (requested || '').trim();
  if (raw) {
    const allowed = new Set<string>([boundId.toLowerCase()]);
    if (ctx.lockedWorkspaceLabel?.trim()) {
      allowed.add(ctx.lockedWorkspaceLabel.trim().toLowerCase());
    }
    for (const alias of ctx.allowedWorkspaceAliases || []) {
      if (alias?.trim()) allowed.add(alias.trim().toLowerCase());
    }
    if (boundId === 'default') {
      allowed.add('abride');
      allowed.add('ابريد');
      allowed.add('أبريد');
    }
    if (!allowed.has(raw.toLowerCase())) {
      return {
        ok: false,
        error: `Project scope violation: this bot is strictly bound to project "${ctx.lockedWorkspaceLabel || boundId}" (${boundId}) only and cannot access or control another project's browser or workspace ("${raw}").`
      };
    }
  }

  return {
    ok: true,
    workspaceId: boundId,
    connection: {
      ...(ctx.connection || {}),
      lockedWorkspaceId: boundId
    },
    locked: true
  };
}

export function toBrowserModelOutput(output: unknown):
  | { type: 'json'; value: JSONValue }
  | {
      type: 'content';
      value: Array<
        | { type: 'text'; text: string }
        | { type: 'file'; mediaType: string; data: { type: 'data'; data: string } }
      >;
    } {
  const rec = (output && typeof output === 'object' ? output : {}) as Record<string, unknown>;
  const visionBase64 = typeof rec.visionBase64 === 'string' ? rec.visionBase64 : undefined;
  const mediaType = typeof rec.visionMimeType === 'string' ? rec.visionMimeType : 'image/jpeg';
  const { visionBase64: _droppedB64, visionMimeType: _droppedMime, ...clean } = rec;
  void _droppedB64;
  void _droppedMime;
  if (!visionBase64) {
    return { type: 'json', value: clean as JSONValue };
  }
  return {
    type: 'content',
    value: [
      { type: 'text', text: JSON.stringify(clean) },
      {
        type: 'file',
        mediaType,
        data: { type: 'data', data: visionBase64 }
      }
    ]
  };
}

const browserActionStepSchema = z.object({
  action: z.enum([
    'click',
    'right_click',
    'dblclick',
    'hover',
    'focus',
    'scroll_to',
    'find_elements',
    'clear',
    'check',
    'uncheck',
    'type',
    'keyboard_type',
    'fill',
    'press',
    'keydown',
    'keyup',
    'shortcut',
    'select',
    'scroll',
    'mouse_move',
    'mouse_down',
    'mouse_up',
    'mouse_wheel',
    'drag_and_drop',
    'back',
    'forward',
    'reload',
    'bring_to_front',
    'wait',
    'wait_for_url',
    'wait_for_text',
    'wait_for_hidden',
    'wait_for_load',
    'upload_file',
    'get_text',
    'get_html',
    'get_attribute',
    'get_cookies',
    'get_storage',
    'viewport',
    'set_dialog_mode',
    'eval'
  ]),
  elementIndex: z.number().int().min(0).optional(),
  selector: z.string().optional(),
  button: z.enum(['left', 'right', 'middle']).optional(),
  frameSelector: z.string().optional(),
  query: z.string().optional().describe('Keyword to filter interactive elements on the entire page when action="find_elements"'),
  maxElements: z.number().int().min(1).max(400).optional(),
  force: z.boolean().optional().describe('Force click/hover even if an overlay or custom wrapper covers the element'),
  placeholder: z.string().optional(),
  label: z.string().optional(),
  testId: z.string().optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  exact: z.boolean().optional(),
  text: z.string().optional(),
  value: z.string().optional(),
  url: z.string().optional(),
  mediaUrls: z.array(z.string().url()).optional(),
  filePath: z.string().optional(),
  attribute: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  targetX: z.number().optional(),
  targetY: z.number().optional(),
  sourceSelector: z.string().optional(),
  targetSelector: z.string().optional(),
  deltaX: z.number().optional(),
  deltaY: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  delayMs: z.number().optional(),
  timeout: z.number().optional(),
  clear: z.boolean().optional(),
  pressEnter: z.boolean().optional(),
  key: z.string().optional(),
  direction: z.enum(['up', 'down', 'top', 'bottom']).optional(),
  amount: z.number().optional(),
  ms: z.number().optional(),
  script: z.string().optional(),
  waitAfterMs: z.number().optional()
});

/**
 * Shared AI SDK toolset giving both Telegram agents full, workspace-isolated
 * access to Facebook Groups, autonomous Chromium control, and post proof capture.
 */
export function createPublisherToolSet(getCtx: () => PublisherToolsRuntimeContext) {
  return {
    getPublisherWorkspaces: tool({
      description:
        'List all available workspaces/projects inside the Social Media Publisher (FBLIVE) app (or only the bound workspace if locked).',
      inputSchema: z.object({}),
      execute: async () => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await getPublisherWorkspaces(scope.connection);
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        if (scope.locked) {
          return {
            ...res.data,
            activeWorkspaceId: scope.workspaceId,
            locked: true,
            workspaces: (res.data.workspaces || []).filter((w) => w.id === scope.workspaceId)
          };
        }
        return res.data;
      }
    }),

    getPublisherStatus: tool({
      description:
        'Check live status, Facebook group counts, categories, social auth state, recent group post URLs, recent social publish history, and recent engine logs for this bound workspace.',
      inputSchema: z.object({
        workspaceId: z.string().optional()
      }),
      execute: async ({ workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        const [statusRes, wsRes] = await Promise.all([
          getPublisherStatus(targetWs, scope.connection),
          getPublisherWorkspaces(scope.connection)
        ]);
        if (!statusRes.ok) {
          return { ok: false, status: statusRes.status, error: statusRes.error };
        }
        const rawWorkspaces = wsRes.ok ? wsRes.data.workspaces : undefined;
        return {
          ...statusRes.data,
          ok: true,
          workspaces:
            scope.locked && Array.isArray(rawWorkspaces)
              ? rawWorkspaces.filter((w) => w.id === targetWs)
              : rawWorkspaces
        };
      }
    }),

    listFacebookGroups: tool({
      description:
        'Search and inspect the actual Facebook Groups stored in the target workspace (names, categories, member counts, URLs, selection state, and last post status/URL). Always use this to distinguish and pick exact Facebook groups before publishing when Boss Amine mentions group names, topics, cities, or categories.',
      inputSchema: z.object({
        search: z.string().optional().describe('Search keyword in group name, URL, or category'),
        category: z.string().optional().describe('Exact category name filter'),
        selectedOnly: z.boolean().optional().describe('Filter only selected or unselected groups'),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
        workspaceId: z.string().optional()
      }),
      execute: async ({ search, category, selectedOnly, limit, offset, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await listPublisherGroups({
          workspaceId: scope.workspaceId,
          search,
          category,
          selected: selectedOnly,
          limit,
          offset,
          connection: scope.connection
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        return res.data;
      }
    }),

    selectFacebookGroups: tool({
      description:
        'Select or deselect specific Facebook Groups in the target workspace by targetIds, category, or search keyword (or select all/none).',
      inputSchema: z.object({
        mode: z.enum(['replace', 'add', 'remove', 'all', 'none']).default('replace'),
        targetIds: z.array(z.string()).optional(),
        category: z.string().optional(),
        search: z.string().optional(),
        workspaceId: z.string().optional()
      }),
      execute: async ({ mode, targetIds, category, search, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await selectPublisherGroups({
          workspaceId: scope.workspaceId,
          mode,
          targetIds,
          category,
          search,
          connection: scope.connection
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        return res.data;
      }
    }),

    addOrImportFacebookGroups: tool({
      description:
        'Either add a specific Facebook Group URL to the target workspace ("add") or scan and import Boss Amine joined Facebook groups automatically via browser ("import").',
      inputSchema: z.object({
        action: z.enum(['add', 'import']),
        url: z.string().url().optional().describe('Required when action is "add"'),
        name: z.string().optional(),
        category: z.string().optional(),
        selected: z.boolean().default(true),
        workspaceId: z.string().optional()
      }),
      execute: async ({ action, url, name, category, selected, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (action === 'add') {
          if (!url) return { ok: false, error: 'Facebook Group URL is required for action="add".' };
          const res = await addPublisherGroup({
            workspaceId: targetWs,
            url,
            name,
            category,
            selected,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        const startedAfterIso = new Date(Date.now() - 2000).toISOString();
        const res = await importPublisherGroups(
          targetWs,
          scope.connection,
          ctx.completionContext
        );
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        const verification = await waitForPublisherJobWithProof({
          workspaceId: targetWs,
          jobType: 'import',
          startedAfterIso,
          maxWaitMs: 35000,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection
        });
        if (verification.completed && res.data.jobId) {
          await markPublisherJobAcked(res.data.jobId, scope.connection);
        }
        return {
          ...res.data,
          completed: verification.completed,
          stillRunning: verification.stillRunning,
          autoNotifyArmed: verification.stillRunning && Boolean(ctx.completionContext?.chatId),
          ...(verification.proofScreenshotUrl
            ? { proofScreenshotUrl: verification.proofScreenshotUrl }
            : {}),
          verification
        };
      }
    }),

    checkPublisherAuth: tool({
      description:
        'Open the bound project isolated Chrome browser profile if needed and verify real login sessions for Facebook and optionally TikTok/Instagram.',
      inputSchema: z.object({
        checkSocial: z.boolean().default(true),
        socialTarget: z.enum(['tiktok', 'instagram', 'both']).default('both'),
        workspaceId: z.string().optional()
      }),
      execute: async ({ checkSocial, socialTarget, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await checkPublisherBrowser({
          workspaceId: scope.workspaceId,
          checkSocial,
          socialTarget,
          connection: scope.connection
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        return res.data;
      }
    }),

    browserTabsAndNavigate: tool({
      description:
        'Ad-hoc Chrome tab & navigation control inside the target project browser. IMPORTANT: NEVER use this to manually perform tasks that already have a programmed engine tool (Facebook Groups, Social Publish, Comments, FB Messaging, Instagram Story/Comments/Outreach, LinkedIn Connect/Publish, Marketplace, WhatsApp, Flow, Android/iOS). Use this ONLY for ad-hoc UI tasks or login checks not covered by an engine tool.',
      inputSchema: z.object({
        mode: z
          .enum([
            'list_tabs',
            'tab_action',
            'navigate',
            'launch',
            'launch_native_google',
            'unlock',
            'diagnostics'
          ])
          .default('navigate'),
        url: z.string().url().optional(),
        tabAction: z
          .enum(['new', 'select', 'close', 'reload', 'back', 'forward', 'duplicate', 'close_others'])
          .optional(),
        tabIndex: z.number().int().min(0).optional(),
        matchUrl: z.string().optional(),
        matchTitle: z.string().optional(),
        newTab: z.boolean().default(false),
        openIfClosed: z.boolean().default(false),
        waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle']).default('domcontentloaded'),
        workspaceId: z.string().optional()
      }),
      execute: async ({
        mode,
        url,
        tabAction,
        tabIndex,
        matchUrl,
        matchTitle,
        newTab,
        openIfClosed,
        waitUntil,
        workspaceId
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (mode === 'launch') {
          const res = await checkPublisherBrowser({
            workspaceId: targetWs,
            checkSocial: false,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (mode === 'launch_native_google') {
          const res = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/browser/launch-native-google',
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (mode === 'unlock') {
          const res = await unlockPublisherBrowser({
            workspaceId: targetWs,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (mode === 'diagnostics') {
          const res = await getPublisherBrowserDiagnostics({
            workspaceId: targetWs,
            tabIndex,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (mode === 'list_tabs') {
          const res = await getPublisherBrowserTabs({
            workspaceId: targetWs,
            openIfClosed,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (mode === 'tab_action') {
          const res = await managePublisherBrowserTab({
            workspaceId: targetWs,
            action: tabAction || 'select',
            tabIndex,
            url,
            matchUrl,
            matchTitle,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (!url) return { ok: false, error: 'Valid http(s) URL is required for mode="navigate".' };
        const res = await navigatePublisherBrowser({
          workspaceId: targetWs,
          url,
          newTab,
          tabIndex,
          waitUntil,
          connection: scope.connection
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    browserInspectAndAct: tool({
      description:
        'Ad-hoc autonomous Chrome inspection + action on the bound project browser ONLY. IMPORTANT: NEVER use this to manually click through Facebook, Instagram, TikTok, or LinkedIn when a programmed engine tool exists (`publishToFacebookGroups`, `publishToSocialMedia`, `startPublisherAutoComments`, `fbliveFacebookMessagingControl`, `fbliveInstagramControl`, `fbliveLinkedInControl`, `fbliveMarketplaceControl`, `fbliveWhatsAppControl`, `fbliveMobileDeviceControl`). Use this ONLY for ad-hoc UI actions without an engine tool (e.g. deleting a specific WhatsApp message or checking a login screen).',
      inputSchema: z.object({
        mode: z.enum(['inspect', 'act']).default('inspect'),
        actions: z.array(browserActionStepSchema).optional(),
        tabIndex: z.number().int().min(0).optional(),
        includeScreenshot: z.boolean().default(true),
        fullPage: z.boolean().default(false),
        scanFullPage: z.boolean().default(false).describe('Set true to scan interactive buttons across the entire scrollable page height'),
        query: z.string().optional().describe('Filter inspected buttons/inputs by keyword across the whole page'),
        maxElements: z.number().int().min(10).max(400).optional(),
        returnInspect: z.boolean().default(true),
        workspaceId: z.string().optional()
      }),
      execute: async ({
        mode,
        actions,
        tabIndex,
        includeScreenshot,
        fullPage,
        scanFullPage,
        query,
        maxElements,
        returnInspect,
        workspaceId
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (mode === 'inspect' || !actions?.length) {
          const res = await inspectPublisherBrowser({
            workspaceId: targetWs,
            tabIndex,
            includeScreenshot,
            fullPage,
            scanFullPage,
            query,
            maxElements,
            cloudinaryFolder: ctx.cloudinaryFolder,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        const res = await actPublisherBrowser({
          workspaceId: targetWs,
          tabIndex,
          actions,
          returnInspect,
          returnScreenshot: includeScreenshot,
          query,
          scanFullPage,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    browserScreenshot: tool({
      description:
        'Capture a live screenshot of the bound project Chrome browser tab so you can visually examine the whole screen, upload it to Cloudinary, and return the public screenshotUrl proof for Boss Amine.',
      inputSchema: z.object({
        tabIndex: z.number().int().min(0).optional(),
        fullPage: z.boolean().default(false),
        workspaceId: z.string().optional()
      }),
      execute: async ({ tabIndex, fullPage, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await capturePublisherScreenshot({
          workspaceId: scope.workspaceId,
          tabIndex,
          fullPage,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    closePublisherBrowser: tool({
      description: 'Close the bound project Chrome browser window cleanly.',
      inputSchema: z.object({
        workspaceId: z.string().optional()
      }),
      execute: async ({ workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await closePublisherBrowser(scope.workspaceId, scope.connection);
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    publishToFacebookGroups: tool({
      description:
        'Publish a post with optional media URLs to Facebook Groups on the target workspace, and AUTOMATICALLY wait up to 45s to verify real completion/progress and capture proof URLs + live browser screenshot. NEVER call before Boss Amine approves the text, and NEVER claim done unless verifiedSuccess is true!',
      inputSchema: z.object({
        text: z.string().min(3),
        category: z.string().optional(),
        targetIds: z.array(z.string()).optional(),
        mediaUrls: z.array(z.string().url()).optional(),
        workspaceId: z.string().optional(),
        dryRun: z.boolean().default(false)
      }),
      execute: async ({ text, category, targetIds, mediaUrls, workspaceId, dryRun }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await postToPublisherGroups({
          workspaceId: scope.workspaceId,
          text,
          category,
          targetIds,
          mediaUrls,
          dryRun,
          waitForProof: true,
          waitTimeoutMs: 38000,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        await writeAuditLog({
          actor: ctx.actor,
          action: `${ctx.auditPrefix}_groups_post`,
          entity: 'external_publisher',
          entityId: res.data.workspaceId,
          diff: {
            selectedGroups: res.data.selectedGroups,
            category: category || 'selected',
            dryRun,
            verifiedSuccess: res.data.verifiedSuccess,
            completed: res.data.completed
          }
        });
        return res.data;
      }
    }),

    publishToSocialMedia: tool({
      description:
        'Publish a video, reel, story, or photo post to TikTok, Instagram, Facebook, LinkedIn, or omni on the target workspace, and AUTOMATICALLY wait up to 50s to verify completion and capture proof URLs + live browser screenshot. NEVER call before Boss Amine provides/approves the caption, and NEVER claim done unless verifiedSuccess is true!',
      inputSchema: z.object({
        caption: z.string().min(3),
        title: z.string().optional(),
        hashtags: z.string().optional(),
        platform: z.enum(['tiktok', 'instagram', 'facebook', 'both', 'omni', 'insta_fb', 'linkedin']).default('omni'),
        destinations: z.array(z.enum(['tiktok', 'instagram', 'facebook', 'insta_fb', 'linkedin'])).optional(),
        instagramPostType: z.enum(['reel', 'post', 'story']).optional(),
        instagramShareToFacebook: z.boolean().optional(),
        mediaUrls: z.array(z.string().url()).optional(),
        workspaceId: z.string().optional(),
        dryRun: z.boolean().default(false)
      }),
      execute: async ({
        caption,
        title,
        hashtags,
        platform,
        destinations,
        instagramPostType,
        instagramShareToFacebook,
        mediaUrls,
        workspaceId,
        dryRun
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await publishToPublisherSocial({
          workspaceId: scope.workspaceId,
          platform,
          destinations,
          instagramPostType,
          instagramShareToFacebook,
          caption,
          title,
          hashtags,
          mediaUrls,
          dryRun,
          waitForProof: true,
          waitTimeoutMs: 42000,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        await writeAuditLog({
          actor: ctx.actor,
          action: `${ctx.auditPrefix}_social_publish`,
          entity: 'external_publisher',
          entityId: res.data.workspaceId,
          diff: {
            platform: res.data.platform,
            destinations: res.data.destinations,
            attachedMedia: res.data.attachedMedia,
            dryRun,
            verifiedSuccess: res.data.verifiedSuccess,
            completed: res.data.completed
          }
        });
        return res.data;
      }
    }),

    waitForPublisherResult: tool({
      description:
        'Poll an ongoing Publisher task (groups, social, comments, import) until it finishes (up to 45s), collect published post URLs, check failures/logs, and capture a live browser screenshot proof.',
      inputSchema: z.object({
        jobType: z.enum(['groups', 'social', 'comments', 'import', 'any']).default('any'),
        waitSeconds: z.number().int().min(5).max(60).default(40),
        workspaceId: z.string().optional()
      }),
      execute: async ({ jobType, waitSeconds, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        return waitForPublisherJobWithProof({
          workspaceId: scope.workspaceId,
          jobType,
          maxWaitMs: waitSeconds * 1000,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection
        });
      }
    }),

    startPublisherAutoComments: tool({
      description:
        'Start automated Facebook comment replies on posts (supports manual URLs, feed/page/groups, daily/interval scheduling, and n8n workflow nodes) for the target workspace.',
      inputSchema: z.object({
        templates: z.array(z.string().min(2)).optional(),
        targetUrls: z.array(z.string()).optional(),
        targetMode: z.string().optional(),
        postLimit: z.number().int().min(1).max(100).default(10),
        scheduleMode: z.enum(['once', 'daily', 'interval']).optional(),
        scheduleTime: z.string().optional(),
        scheduleIntervalHours: z.number().optional(),
        scheduleDurationDays: z.number().optional(),
        n8nEnabled: z.boolean().optional(),
        n8nNodes: z.array(z.record(z.string(), z.unknown())).optional(),
        workspaceId: z.string().optional()
      }),
      execute: async ({
        templates,
        targetUrls,
        targetMode,
        postLimit,
        scheduleMode,
        scheduleTime,
        scheduleIntervalHours,
        scheduleDurationDays,
        n8nEnabled,
        n8nNodes,
        workspaceId
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        const startedAfterIso = new Date(Date.now() - 2000).toISOString();
        const res = await startPublisherAutoComments({
          workspaceId: targetWs,
          templates,
          targetUrls,
          targetMode,
          postLimit,
          scheduleMode,
          scheduleTime,
          scheduleIntervalHours,
          scheduleDurationDays,
          n8nEnabled,
          n8nNodes,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        const verification = await waitForPublisherJobWithProof({
          workspaceId: res.data.workspaceId,
          jobType: 'comments',
          startedAfterIso,
          maxWaitMs: 30000,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection
        });
        if (verification.completed && res.data.jobId) {
          await markPublisherJobAcked(res.data.jobId, scope.connection);
        }
        await writeAuditLog({
          actor: ctx.actor,
          action: `${ctx.auditPrefix}_comments`,
          entity: 'external_publisher',
          entityId: res.data.workspaceId,
          diff: { targetsCount: res.data.targetsCount, postLimit, completed: verification.completed }
        });
        return {
          ...res.data,
          completed: verification.completed,
          stillRunning: verification.stillRunning,
          verifiedSuccess: verification.verifiedSuccess,
          autoNotifyArmed: verification.stillRunning && Boolean(ctx.completionContext?.chatId),
          proofUrls: verification.proofUrls,
          ...(verification.proofScreenshotUrl
            ? { proofScreenshotUrl: verification.proofScreenshotUrl }
            : {}),
          verification
        };
      }
    }),

    stopPublisherAutomation: tool({
      description:
        'Stop any active campaign, auto-comments, or publishing job on the target workspace.',
      inputSchema: z.object({
        workspaceId: z.string().optional()
      }),
      execute: async ({ workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const res = await stopPublisherAutomation(scope.workspaceId, scope.connection);
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        await writeAuditLog({
          actor: ctx.actor,
          action: `${ctx.auditPrefix}_stopped`,
          entity: 'external_publisher',
          entityId: res.data.workspaceId
        });
        return res.data;
      }
    }),

    getFullFbliveState: tool({
      description:
        'Inspect the ENTIRE FBLIVE workspace state in one call: campaign settings/media/targets/analytics, friends, comments, social media, Facebook Marketplace, smart scheduler queue, Google Flow/Montage, WhatsApp Web, and live engine logs.',
      inputSchema: z.object({
        includeTargets: z.boolean().default(false),
        workspaceId: z.string().optional()
      }),
      execute: async ({ includeTargets, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        const res = await getFullFbliveState({
          workspaceId: targetWs,
          includeTargets,
          connection: scope.connection
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        if (scope.locked && Array.isArray(res.data.workspaces)) {
          return {
            ...res.data,
            workspaces: (res.data.workspaces as Array<{ id?: string }>).filter(
              (w) => w.id === targetWs
            )
          };
        }
        return res.data;
      }
    }),

    manageFbliveWorkspaceAndCampaign: tool({
      description:
        'Full unrestricted control over FBLIVE workspaces, media attachments, campaign settings/controls, group categories, auto-discover & join groups, member sync, post analytics refresh, Facebook friends automation, comments settings/controls, social settings, and smart post scheduler.',
      inputSchema: z.object({
        action: z.enum([
          'workspace_create',
          'workspace_update',
          'workspace_switch',
          'workspace_delete',
          'attach_media',
          'campaign_update',
          'campaign_start',
          'campaign_stop',
          'campaign_pause',
          'campaign_resume',
          'campaign_skip',
          'campaign_confirm_next',
          'campaign_reset_session',
          'campaign_start_category',
          'targets_put',
          'targets_manual',
          'category_add',
          'category_rename',
          'category_delete',
          'targets_sync_members',
          'targets_auto_discover_join',
          'analytics_refresh',
          'friends_settings',
          'friends_start',
          'friends_pause',
          'friends_resume',
          'friends_stop',
          'friends_sync_count',
          'friends_clear_history',
          'comments_settings',
          'comments_pause',
          'comments_resume',
          'comments_stop',
          'comments_clear_history',
          'social_settings',
          'social_check_login',
          'social_open_login',
          'social_browser_login',
          'social_clear_history',
          'schedule_list',
          'schedule_create',
          'schedule_delete',
          'schedule_publish_now',
          'schedule_toggle_auto'
        ]),
        workspaceId: z.string().optional(),
        targetId: z.string().optional().describe('Target workspace ID, category name, or schedule ID'),
        mediaTarget: z.enum(['campaign', 'social', 'marketplace', 'whatsapp']).optional(),
        mediaUrls: z.array(z.string().url()).optional(),
        append: z.boolean().default(true),
        clear: z.boolean().default(false),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('JSON body matching FBLIVE route params (e.g. name, message, delaySeconds, mode, scheduledAt, keyword, category, caption, templates)'),
        waitForCompletion: z.boolean().default(true)
      }),
      execute: async ({
        action,
        workspaceId,
        targetId,
        mediaTarget,
        mediaUrls,
        append,
        clear,
        payload,
        waitForCompletion
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (
          scope.locked &&
          ['workspace_create', 'workspace_switch', 'workspace_delete'].includes(action)
        ) {
          return {
            ok: false,
            error: `Project scope violation: "${action}" is blocked because this bot is strictly bound to project "${ctx.lockedWorkspaceLabel || targetWs}" (${targetWs}) only.`
          };
        }
        if (
          scope.locked &&
          action === 'workspace_update' &&
          targetId?.trim() &&
          targetId.trim() !== targetWs
        ) {
          return {
            ok: false,
            error: `Project scope violation: cannot update another workspace ("${targetId.trim()}") from this bound bot.`
          };
        }
        if (action === 'attach_media') {
          const res = await attachFbliveMedia({
            workspaceId: targetWs,
            target: mediaTarget || 'campaign',
            mediaUrls,
            append,
            clear,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }

        const routeMap: Record<
          string,
          {
            method: 'GET' | 'POST' | 'PUT' | 'DELETE';
            endpoint: string;
            wait?: boolean;
          }
        > = {
          workspace_create: { method: 'POST', endpoint: '/api/workspaces' },
          workspace_update: {
            method: 'PUT',
            endpoint: `/api/workspaces/${encodeURIComponent(targetId || targetWs)}`
          },
          workspace_switch: { method: 'POST', endpoint: '/api/workspaces/switch' },
          workspace_delete: {
            method: 'DELETE',
            endpoint: `/api/workspaces/${encodeURIComponent(targetId || '')}`
          },
          campaign_update: { method: 'PUT', endpoint: '/api/campaign' },
          campaign_start: { method: 'POST', endpoint: '/api/campaign/start', wait: true },
          campaign_stop: { method: 'POST', endpoint: '/api/campaign/stop' },
          campaign_pause: { method: 'POST', endpoint: '/api/campaign/pause' },
          campaign_resume: { method: 'POST', endpoint: '/api/campaign/resume' },
          campaign_skip: { method: 'POST', endpoint: '/api/campaign/skip' },
          campaign_confirm_next: { method: 'POST', endpoint: '/api/campaign/confirm-next' },
          campaign_reset_session: { method: 'POST', endpoint: '/api/campaign/reset-session' },
          campaign_start_category: {
            method: 'POST',
            endpoint: '/api/campaign/start-category',
            wait: true
          },
          targets_put: { method: 'PUT', endpoint: '/api/targets' },
          targets_manual: { method: 'POST', endpoint: '/api/targets/manual' },
          category_add: { method: 'POST', endpoint: '/api/categories' },
          category_rename: {
            method: 'PUT',
            endpoint: `/api/categories/${encodeURIComponent(targetId || '')}`
          },
          category_delete: {
            method: 'DELETE',
            endpoint: `/api/categories/${encodeURIComponent(targetId || '')}`
          },
          targets_sync_members: { method: 'POST', endpoint: '/api/targets/sync-members', wait: true },
          targets_auto_discover_join: {
            method: 'POST',
            endpoint: '/api/targets/auto-discover-join',
            wait: true
          },
          analytics_refresh: { method: 'POST', endpoint: '/api/analytics/refresh' },
          friends_settings: { method: 'PUT', endpoint: '/api/friends/settings' },
          friends_start: { method: 'POST', endpoint: '/api/friends/start', wait: true },
          friends_pause: { method: 'POST', endpoint: '/api/friends/pause' },
          friends_resume: { method: 'POST', endpoint: '/api/friends/resume' },
          friends_stop: { method: 'POST', endpoint: '/api/friends/stop' },
          friends_sync_count: { method: 'POST', endpoint: '/api/friends/sync-count' },
          friends_clear_history: { method: 'POST', endpoint: '/api/friends/clear-history' },
          comments_settings: { method: 'PUT', endpoint: '/api/comments/settings' },
          comments_pause: { method: 'POST', endpoint: '/api/comments/pause' },
          comments_resume: { method: 'POST', endpoint: '/api/comments/resume' },
          comments_stop: { method: 'POST', endpoint: '/api/comments/stop' },
          comments_clear_history: { method: 'POST', endpoint: '/api/comments/clear-history' },
          social_settings: { method: 'PUT', endpoint: '/api/social/settings' },
          social_check_login: { method: 'POST', endpoint: '/api/social/check-login' },
          social_open_login: { method: 'POST', endpoint: '/api/social/open-login' },
          social_browser_login: { method: 'POST', endpoint: '/api/social/browser-login' },
          social_clear_history: { method: 'POST', endpoint: '/api/social/clear-history' },
          schedule_list: { method: 'GET', endpoint: '/api/schedule' },
          schedule_create: { method: 'POST', endpoint: '/api/schedule' },
          schedule_delete: {
            method: 'DELETE',
            endpoint: `/api/schedule/${encodeURIComponent(targetId || '')}`
          },
          schedule_publish_now: {
            method: 'POST',
            endpoint: `/api/schedule/${encodeURIComponent(targetId || '')}/publish-now`,
            wait: true
          },
          schedule_toggle_auto: { method: 'POST', endpoint: '/api/schedule/toggle-auto' }
        };

        const spec = routeMap[action];
        const bodyObj =
          action === 'workspace_switch'
            ? { id: targetId || targetWs, ...(payload || {}) }
            : payload;
        const res = await callFbliveApi({
          workspaceId: targetWs,
          method: spec.method,
          endpoint: spec.endpoint,
          body: bodyObj,
          waitForCompletion: Boolean(spec.wait && waitForCompletion),
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    fbliveMarketplaceControl: tool({
      description:
        'Full control over FBLIVE Facebook Marketplace automation across 58 Algerian wilayas: list wilayas, configure product listing (title, price, category, condition, description, selectedWilayas), attach product mediaUrls, publish live (or dryRun) with automatic proof capture, stop, or clear history.',
      inputSchema: z.object({
        action: z.enum(['wilayas', 'configure', 'publish', 'stop', 'clear_history']),
        title: z.string().optional(),
        price: z.union([z.string(), z.number()]).optional(),
        category: z.string().optional(),
        condition: z.string().optional(),
        description: z.string().optional(),
        selectedWilayas: z.array(z.string()).optional(),
        mediaUrls: z.array(z.string().url()).optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
        dryRun: z.boolean().default(false),
        workspaceId: z.string().optional()
      }),
      execute: async ({
        action,
        title,
        price,
        category,
        condition,
        description,
        selectedWilayas,
        mediaUrls,
        settings,
        dryRun,
        workspaceId
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (action === 'wilayas') {
          const res = await callFbliveApi({
            workspaceId: targetWs,
            method: 'GET',
            endpoint: '/api/marketplace/wilayas',
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (action === 'stop') {
          const res = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/marketplace/stop',
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (action === 'clear_history') {
          const res = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/marketplace/clear-history',
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }

        if (mediaUrls?.length) {
          await attachFbliveMedia({
            workspaceId: targetWs,
            target: 'marketplace',
            mediaUrls,
            append: false,
            connection: scope.connection
          });
        }

        const listingPatch: Record<string, unknown> = {};
        if (title !== undefined) listingPatch.title = title;
        if (price !== undefined) listingPatch.price = String(price);
        if (category !== undefined) listingPatch.category = category;
        if (condition !== undefined) listingPatch.condition = condition;
        if (description !== undefined) listingPatch.description = description;
        if (selectedWilayas?.length) listingPatch.selectedWilayas = selectedWilayas;

        if (Object.keys(listingPatch).length > 0 || settings) {
          const cfgRes = await callFbliveApi({
            workspaceId: targetWs,
            method: 'PUT',
            endpoint: '/api/marketplace/settings',
            body: {
              ...(Object.keys(listingPatch).length > 0 ? { listing: listingPatch } : {}),
              ...(settings ? { settings } : {})
            },
            connection: scope.connection
          });
          if (!cfgRes.ok) return { ok: false, status: cfgRes.status, error: cfgRes.error };
          if (action === 'configure') return cfgRes.data;
        }

        const pubRes = await callFbliveApi({
          workspaceId: targetWs,
          method: 'POST',
          endpoint: '/api/marketplace/publish',
          body: { dryRun },
          waitForCompletion: true,
          waitTimeoutMs: 40000,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return pubRes.ok ? pubRes.data : { ok: false, status: pubRes.status, error: pubRes.error };
      }
    }),

    fbliveGoogleFlowAndMontage: tool({
      description:
        'Control FBLIVE Google Flow AI Video Studio & Story Montage Director: sync settings, generate AI videos with Google Flow, send videos to Social Omni, create multi-scene montage scripts, run montage agent, assemble final video, and send montage to Omni.',
      inputSchema: z.object({
        action: z.enum([
          'sync_settings',
          'generate',
          'send_to_omni',
          'montage_create_script',
          'montage_run_agent',
          'montage_assemble',
          'montage_send_to_omni'
        ]),
        payload: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('e.g. prompt, coreIdea, scenesCount, durationPerScene, genre, aspectRatio, outputsCount, autoDownload, resultId, projectId, caption'),
        workspaceId: z.string().optional()
      }),
      execute: async ({ action, payload, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const endpointMap = {
          sync_settings: '/api/flow/sync-settings',
          generate: '/api/flow/generate',
          send_to_omni: '/api/flow/send-to-omni',
          montage_create_script: '/api/flow/montage/create-script',
          montage_run_agent: '/api/flow/montage/run-agent',
          montage_assemble: '/api/flow/montage/assemble',
          montage_send_to_omni: '/api/flow/montage/send-to-omni'
        } as const;
        const res = await callFbliveApi({
          workspaceId: scope.workspaceId,
          method: 'POST',
          endpoint: endpointMap[action],
          body: payload || {},
          waitForCompletion: action === 'montage_run_agent',
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    fbliveWhatsAppControl: tool({
      description:
        'WhatsApp Web automation inside the bound project Chrome browser: check state, launch/focus WhatsApp tab, check login, take screenshot proof, attach mediaUrls, send NEW outgoing messages (ONLY use action="send" when Boss Amine explicitly asks to SEND a message!), create groups, add members, or stop. IMPORTANT: NEVER call action="send" when asked to delete messages, clear a chat, click a call button, or read messages — instead call action="launch" and then use browserInspectAndAct (inspect/hover/right_click/click) directly on the WhatsApp Web UI!',
      inputSchema: z.object({
        action: z.enum([
          'state',
          'settings',
          'launch',
          'check',
          'screenshot',
          'close',
          'attach_media',
          'send',
          'create_group',
          'add_members',
          'stop'
        ]),
        numbersText: z
          .string()
          .optional()
          .describe('Phone numbers newline/comma separated, e.g. "0782307777" or "213782307777"'),
        message: z.string().optional().describe('Message text to send on WhatsApp'),
        groupName: z.string().optional(),
        groupLink: z.string().optional(),
        delaySeconds: z.number().int().min(2).max(60).optional(),
        mediaUrls: z.array(z.string().url()).optional(),
        payload: z.record(z.string(), z.unknown()).optional(),
        workspaceId: z.string().optional()
      }),
      execute: async ({
        action,
        numbersText,
        message,
        groupName,
        groupLink,
        delaySeconds,
        mediaUrls,
        payload,
        workspaceId
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, verifiedSuccess: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (action === 'attach_media') {
          const res = await attachFbliveMedia({
            workspaceId: targetWs,
            target: 'whatsapp',
            mediaUrls,
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, verifiedSuccess: false, status: res.status, error: res.error };
        }
        if (action === 'screenshot') {
          const shotRes = await callFbliveApi({
            workspaceId: targetWs,
            method: 'GET',
            endpoint: '/api/whatsapp/screenshot',
            cloudinaryFolder: ctx.cloudinaryFolder,
            connection: scope.connection
          });
          return shotRes.ok ? shotRes.data : { ok: false, status: shotRes.status, error: shotRes.error };
        }
        const map: Record<string, { method: 'GET' | 'POST' | 'PUT'; endpoint: string; wait?: boolean }> = {
          state: { method: 'GET', endpoint: '/api/whatsapp/state' },
          settings: { method: 'PUT', endpoint: '/api/whatsapp/settings' },
          launch: { method: 'POST', endpoint: '/api/whatsapp/browser/launch' },
          check: { method: 'POST', endpoint: '/api/whatsapp/browser/check' },
          close: { method: 'POST', endpoint: '/api/whatsapp/browser/close' },
          send: { method: 'POST', endpoint: '/api/whatsapp/send', wait: true },
          create_group: { method: 'POST', endpoint: '/api/whatsapp/group/create', wait: true },
          add_members: { method: 'POST', endpoint: '/api/whatsapp/group/add-members', wait: true },
          stop: { method: 'POST', endpoint: '/api/whatsapp/stop' }
        };
        if (mediaUrls?.length && action === 'send') {
          await attachFbliveMedia({
            workspaceId: targetWs,
            target: 'whatsapp',
            mediaUrls,
            connection: scope.connection
          });
        }
        const spec = map[action];
        const mergedBody: Record<string, unknown> = {
          ...(payload || {}),
          ...(numbersText !== undefined ? { numbersText } : {}),
          ...(message !== undefined ? { message } : {}),
          ...(groupName !== undefined ? { groupName } : {}),
          ...(groupLink !== undefined ? { groupLink } : {}),
          ...(delaySeconds !== undefined ? { delaySeconds } : {})
        };
        const res = await callFbliveApi({
          workspaceId: targetWs,
          method: spec.method,
          endpoint: spec.endpoint,
          body: Object.keys(mergedBody).length > 0 ? mergedBody : undefined,
          waitForCompletion: false,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        if (!res.ok) {
          return { ok: false, verifiedSuccess: false, status: res.status, error: res.error };
        }
        if (!spec.wait) {
          return res.data;
        }

        // Poll WhatsApp state until send/group operation completes (up to ~35s) and capture live proof screenshot
        let latestWa: Record<string, unknown> | null = null;
        const deadline = Date.now() + 35000;
        await new Promise((r) => setTimeout(r, 1500));
        while (Date.now() <= deadline) {
          const stRes = await callFbliveApi({
            workspaceId: targetWs,
            method: 'GET',
            endpoint: '/api/whatsapp/state',
            connection: scope.connection
          });
          if (stRes.ok && stRes.data.result && typeof stRes.data.result === 'object') {
            latestWa = stRes.data.result as Record<string, unknown>;
            const rt = (latestWa.runtime as { status?: string } | undefined) || {};
            if (rt.status !== 'running' && rt.status !== 'stopping') break;
          }
          if (Date.now() + 2500 > deadline) break;
          await new Promise((r) => setTimeout(r, 2500));
        }

        const shotRes = await callFbliveApi({
          workspaceId: targetWs,
          method: 'GET',
          endpoint: '/api/whatsapp/screenshot',
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection
        }).catch(() => null);

        const rt =
          (latestWa?.runtime as {
            status?: string;
            loggedIn?: boolean;
            sentCount?: number;
            failedCount?: number;
            totalCount?: number;
            lastError?: string;
            logs?: Array<{ message?: string }>;
          }) || {};
        const completed = rt.status !== 'running' && rt.status !== 'stopping';
        const verifiedSuccess = Boolean(
          completed && Number(rt.sentCount || 0) > 0 && Number(rt.failedCount || 0) === 0 && !rt.lastError
        );
        const screenshotUrl = shotRes?.ok ? (shotRes.data.screenshotUrl as string | undefined) : undefined;
        const visionBase64 = shotRes?.ok ? (shotRes.data.visionBase64 as string | undefined) : undefined;
        const visionMimeType = shotRes?.ok ? (shotRes.data.visionMimeType as string | undefined) : undefined;

        return {
          ok: true,
          workspaceId: targetWs,
          action,
          completed,
          stillRunning: !completed,
          verifiedSuccess,
          runtime: {
            status: rt.status || 'unknown',
            loggedIn: Boolean(rt.loggedIn),
            sentCount: Number(rt.sentCount || 0),
            failedCount: Number(rt.failedCount || 0),
            totalCount: Number(rt.totalCount || 0),
            lastError: rt.lastError || null,
            recentLogs: (rt.logs || []).slice(0, 6).map((l) => l.message)
          },
          ...(screenshotUrl ? { screenshotUrl, proofScreenshotUrl: screenshotUrl } : {}),
          ...(visionBase64 ? { visionBase64, visionMimeType } : {})
        };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    fbliveMobileDeviceControl: tool({
      description:
        'Full Android & iOS phone control + Snapchat Cleanup + Touch Recorder Workflows from FBLIVE: check device status, capture live Android/iOS screenshot to Cloudinary, read UI layout XML/JSON, tap/swipe/type/key, launch Snapchat, start emulator, connect Wi-Fi ADB/WDA, run Snapchat cleanup, or record/replay touch workflows.',
      inputSchema: z.object({
        action: z.enum([
          'android_status',
          'android_screen',
          'android_layout',
          'android_tap',
          'android_swipe',
          'android_text',
          'android_key',
          'android_launch_snapchat',
          'android_start_emulator',
          'android_wifi_discover',
          'android_wifi_connect',
          'snapchat_cleanup_state',
          'snapchat_cleanup_settings',
          'snapchat_cleanup_start',
          'snapchat_cleanup_stop',
          'touch_recorder_state',
          'touch_recorder_start',
          'touch_recorder_stop',
          'touch_recorder_replay_start',
          'touch_recorder_replay_stop',
          'ios_status',
          'ios_screen',
          'ios_layout',
          'ios_tap',
          'ios_swipe',
          'ios_text',
          'ios_key',
          'ios_launch_snapchat',
          'ios_wda_start',
          'ios_wda_stop'
        ]),
        query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        payload: z.record(z.string(), z.unknown()).optional(),
        workspaceId: z.string().optional()
      }),
      execute: async ({ action, query, payload, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        const map: Record<string, { method: 'GET' | 'POST' | 'PUT'; endpoint: string; wait?: boolean }> = {
          android_status: { method: 'GET', endpoint: '/api/android/status' },
          android_screen: { method: 'GET', endpoint: '/api/android/screen' },
          android_layout: { method: 'GET', endpoint: '/api/android/layout' },
          android_tap: { method: 'POST', endpoint: '/api/android/tap' },
          android_swipe: { method: 'POST', endpoint: '/api/android/swipe' },
          android_text: { method: 'POST', endpoint: '/api/android/text' },
          android_key: { method: 'POST', endpoint: '/api/android/key' },
          android_launch_snapchat: { method: 'POST', endpoint: '/api/android/snapchat/launch' },
          android_start_emulator: { method: 'POST', endpoint: '/api/android/emulator/start' },
          android_wifi_discover: { method: 'GET', endpoint: '/api/android/wifi/discover' },
          android_wifi_connect: { method: 'POST', endpoint: '/api/android/wifi/connect' },
          snapchat_cleanup_state: { method: 'GET', endpoint: '/api/android/snapchat/cleanup/state' },
          snapchat_cleanup_settings: { method: 'PUT', endpoint: '/api/android/snapchat/cleanup/settings' },
          snapchat_cleanup_start: {
            method: 'POST',
            endpoint: '/api/android/snapchat/cleanup/start',
            wait: true
          },
          snapchat_cleanup_stop: { method: 'POST', endpoint: '/api/android/snapchat/cleanup/stop' },
          touch_recorder_state: { method: 'GET', endpoint: '/api/android/recorder/state' },
          touch_recorder_start: { method: 'POST', endpoint: '/api/android/recorder/start' },
          touch_recorder_stop: { method: 'POST', endpoint: '/api/android/recorder/stop' },
          touch_recorder_replay_start: {
            method: 'POST',
            endpoint: '/api/android/recorder/replay/start',
            wait: true
          },
          touch_recorder_replay_stop: { method: 'POST', endpoint: '/api/android/recorder/replay/stop' },
          ios_status: { method: 'GET', endpoint: '/api/ios/status' },
          ios_screen: { method: 'GET', endpoint: '/api/ios/screen' },
          ios_layout: { method: 'GET', endpoint: '/api/ios/layout' },
          ios_tap: { method: 'POST', endpoint: '/api/ios/tap' },
          ios_swipe: { method: 'POST', endpoint: '/api/ios/swipe' },
          ios_text: { method: 'POST', endpoint: '/api/ios/text' },
          ios_key: { method: 'POST', endpoint: '/api/ios/key' },
          ios_launch_snapchat: { method: 'POST', endpoint: '/api/ios/snapchat/launch' },
          ios_wda_start: { method: 'POST', endpoint: '/api/ios/wda/start' },
          ios_wda_stop: { method: 'POST', endpoint: '/api/ios/wda/stop' }
        };
        const spec = map[action];
        const res = await callFbliveApi({
          workspaceId: targetWs,
          method: spec.method,
          endpoint: spec.endpoint,
          query,
          body: payload,
          waitForCompletion: Boolean(spec.wait),
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    fbliveFacebookMessagingControl: tool({
      description:
        'Control Facebook Add Friend + Direct Messaging outreach (from feed_posts, post_url, page_posts, group_members, reactors, commenters; supports add_and_message, add_only, or message_only, plus scheduling) on the target workspace.',
      inputSchema: z.object({
        action: z.enum(['start', 'stop', 'status']).default('start'),
        actionMode: z.enum(['add_and_message', 'add_only', 'message_only']).optional(),
        targetMode: z.enum(['feed_posts', 'post_url', 'page_posts', 'group_members', 'reactors', 'commenters']).optional(),
        templates: z.array(z.string().min(1)).optional(),
        manualUrls: z.array(z.string()).optional(),
        selectedGroupIds: z.array(z.string()).optional(),
        postLimit: z.number().int().min(1).max(200).default(10),
        delayMinSeconds: z.number().optional(),
        delayMaxSeconds: z.number().optional(),
        scheduleMode: z.enum(['once', 'daily', 'interval']).optional(),
        scheduleTime: z.string().optional(),
        scheduleIntervalHours: z.number().optional(),
        scheduleDurationDays: z.number().optional(),
        workspaceId: z.string().optional()
      }),
      execute: async ({
        action,
        actionMode,
        targetMode,
        templates,
        manualUrls,
        selectedGroupIds,
        postLimit,
        delayMinSeconds,
        delayMaxSeconds,
        scheduleMode,
        scheduleTime,
        scheduleIntervalHours,
        scheduleDurationDays,
        workspaceId
      }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (action === 'stop') {
          const r = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/messaging/stop',
            connection: scope.connection
          });
          return r.ok ? r.data : { ok: false, status: r.status, error: r.error };
        }
        if (action === 'status') {
          const st = await getFullFbliveState({ workspaceId: targetWs, connection: scope.connection });
          return st.ok ? { ok: true, workspaceId: targetWs, messaging: (st.data as Record<string, unknown>)?.messaging } : st;
        }
        const res = await startPublisherFacebookMessaging({
          workspaceId: targetWs,
          actionMode,
          targetMode,
          templates,
          manualUrls,
          selectedGroupIds,
          postLimit,
          delayMinSeconds,
          delayMaxSeconds,
          scheduleMode,
          scheduleTime,
          scheduleIntervalHours,
          scheduleDurationDays,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        if (!res.ok) return { ok: false, status: res.status, error: res.error };
        await writeAuditLog({
          actor: ctx.actor,
          action: `${ctx.auditPrefix}_fb_messaging`,
          entity: 'external_publisher',
          entityId: targetWs,
          diff: { actionMode: res.data.actionMode, targetMode: res.data.targetMode, targetsCount: res.data.targetsCount }
        });
        return res.data;
      }
    }),

    fbliveInstagramControl: tool({
      description:
        'Control Instagram automation on the target workspace: publish Story (with optional Instagram + Facebook cross-post), start/stop Instagram Auto Comments (with n8n/schedule), or start/stop Instagram Follow/DM Outreach.',
      inputSchema: z.object({
        action: z.enum([
          'publish_story',
          'comments_start',
          'comments_stop',
          'outreach_start',
          'outreach_stop'
        ]),
        shareToFacebook: z.boolean().default(true),
        mediaUrls: z.array(z.string().url()).optional(),
        dryRun: z.boolean().default(false),
        templates: z.array(z.string().min(1)).optional(),
        manualUrls: z.array(z.string()).optional(),
        targetMode: z.string().optional(),
        actionMode: z.enum(['follow_and_dm', 'follow_only', 'dm_only']).optional(),
        postLimit: z.number().int().min(1).max(200).optional(),
        scheduleMode: z.enum(['once', 'daily', 'interval']).optional(),
        scheduleTime: z.string().optional(),
        scheduleIntervalHours: z.number().optional(),
        scheduleDurationDays: z.number().optional(),
        n8nEnabled: z.boolean().optional(),
        n8nNodes: z.array(z.record(z.string(), z.unknown())).optional(),
        workspaceId: z.string().optional()
      }),
      execute: async (params) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, params.workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (params.action === 'publish_story') {
          const res = await publishInstagramStory({
            workspaceId: targetWs,
            shareToFacebook: params.shareToFacebook,
            mediaUrls: params.mediaUrls,
            dryRun: params.dryRun,
            connection: scope.connection,
            completionContext: ctx.completionContext
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (params.action === 'comments_stop') {
          const r = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/instagram/comments/stop',
            connection: scope.connection
          });
          return r.ok ? r.data : { ok: false, status: r.status, error: r.error };
        }
        if (params.action === 'outreach_stop') {
          const r = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/instagram/outreach/stop',
            connection: scope.connection
          });
          return r.ok ? r.data : { ok: false, status: r.status, error: r.error };
        }
        if (params.action === 'comments_start') {
          const res = await startInstagramComments({
            workspaceId: targetWs,
            templates: params.templates,
            manualUrls: params.manualUrls,
            targetMode: params.targetMode,
            postLimit: params.postLimit,
            scheduleMode: params.scheduleMode,
            scheduleTime: params.scheduleTime,
            scheduleIntervalHours: params.scheduleIntervalHours,
            scheduleDurationDays: params.scheduleDurationDays,
            n8nEnabled: params.n8nEnabled,
            n8nNodes: params.n8nNodes,
            connection: scope.connection,
            completionContext: ctx.completionContext
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        const res = await startInstagramOutreach({
          workspaceId: targetWs,
          templates: params.templates,
          manualUrls: params.manualUrls,
          targetMode: params.targetMode,
          actionMode: params.actionMode,
          postLimit: params.postLimit,
          scheduleMode: params.scheduleMode,
          scheduleTime: params.scheduleTime,
          scheduleIntervalHours: params.scheduleIntervalHours,
          scheduleDurationDays: params.scheduleDurationDays,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    fbliveLinkedInControl: tool({
      description:
        'Control LinkedIn automation on the target workspace: Connect / Connect+Note / Connect+Message / DM (from mynetwork_grow, feed_posts, post_url, profile_posts, people_search), publish a LinkedIn post (photo/video + caption + first comment), import LinkedIn cookies, or stop.',
      inputSchema: z.object({
        action: z.enum(['outreach_start', 'publish', 'stop', 'import_cookies', 'status']),
        actionMode: z.enum(['connect_only', 'connect_with_note', 'connect_and_message', 'message_only']).optional(),
        targetMode: z.enum(['mynetwork_grow', 'feed_posts', 'post_url', 'profile_posts', 'people_search']).optional(),
        manualUrls: z.array(z.string()).optional(),
        searchQuery: z.string().optional(),
        templates: z.array(z.string()).optional(),
        noteTemplates: z.array(z.string()).optional(),
        postLimit: z.number().int().min(1).max(200).optional(),
        delayMinSeconds: z.number().optional(),
        delayMaxSeconds: z.number().optional(),
        caption: z.string().optional(),
        firstComment: z.string().optional(),
        mediaUrls: z.array(z.string().url()).optional(),
        dryRun: z.boolean().default(false),
        cookies: z.array(z.record(z.string(), z.unknown())).optional(),
        workspaceId: z.string().optional()
      }),
      execute: async (params) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, params.workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (params.action === 'stop') {
          const r = await callFbliveApi({
            workspaceId: targetWs,
            method: 'POST',
            endpoint: '/api/linkedin/stop',
            connection: scope.connection
          });
          return r.ok ? r.data : { ok: false, status: r.status, error: r.error };
        }
        if (params.action === 'status') {
          const st = await getFullFbliveState({ workspaceId: targetWs, connection: scope.connection });
          return st.ok ? { ok: true, workspaceId: targetWs, linkedin: (st.data as Record<string, unknown>)?.linkedin } : st;
        }
        if (params.action === 'import_cookies') {
          const res = await importLinkedInCookies({
            workspaceId: targetWs,
            cookies: params.cookies || [],
            connection: scope.connection
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        if (params.action === 'publish') {
          const res = await publishToLinkedIn({
            workspaceId: targetWs,
            caption: params.caption,
            firstComment: params.firstComment,
            mediaUrls: params.mediaUrls,
            dryRun: params.dryRun,
            connection: scope.connection,
            completionContext: ctx.completionContext
          });
          return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
        }
        const res = await startLinkedInOutreach({
          workspaceId: targetWs,
          actionMode: params.actionMode,
          targetMode: params.targetMode,
          manualUrls: params.manualUrls,
          searchQuery: params.searchQuery,
          templates: params.templates,
          noteTemplates: params.noteTemplates,
          postLimit: params.postLimit,
          delayMinSeconds: params.delayMinSeconds,
          delayMaxSeconds: params.delayMaxSeconds,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    }),

    fbliveRawApi: tool({
      description:
        'Unrestricted access to ANY FBLIVE HTTP endpoint (/api/...) strictly inside the bound project workspace, including /api/browser/unlock, /api/browser/launch-native-google, /api/browser/preview, /api/social/open-login, /api/social/browser-login, /api/report/csv, /api/friends/csv, /api/comments/csv, /api/telegram/*, /api/system/power, /api/android/*, /api/ios/*.',
      inputSchema: z.object({
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
        endpoint: z.string().startsWith('/api/'),
        query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        body: z.record(z.string(), z.unknown()).optional(),
        waitForCompletion: z.boolean().default(false),
        workspaceId: z.string().optional()
      }),
      execute: async ({ method, endpoint, query, body, waitForCompletion, workspaceId }) => {
        const ctx = getCtx();
        const scope = resolveScopedWorkspace(ctx, workspaceId);
        if (!scope.ok) return { ok: false, error: scope.error };
        const targetWs = scope.workspaceId;
        if (scope.locked) {
          const cleanEp = endpoint.trim();
          const isWsMutation =
            /^\/api\/workspaces(\/switch|\/create|$)/i.test(cleanEp) && method !== 'GET';
          const otherWs = /^\/api\/workspaces\/([^/?]+)/i.exec(cleanEp);
          const isIntegrationsRoute = /^\/api\/integrations/i.test(cleanEp);
          if (
            isIntegrationsRoute ||
            isWsMutation ||
            (otherWs && decodeURIComponent(otherWs[1]) !== targetWs)
          ) {
            return {
              ok: false,
              error: `Project scope violation: endpoint "${cleanEp}" is blocked because this bot is strictly locked to "${ctx.lockedWorkspaceLabel || targetWs}" (${targetWs}) only.`
            };
          }
        }
        const res = await callFbliveApi({
          workspaceId: targetWs,
          method,
          endpoint,
          query,
          body,
          waitForCompletion,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: scope.connection,
          completionContext: ctx.completionContext
        });
        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      }
    })
  };
}
