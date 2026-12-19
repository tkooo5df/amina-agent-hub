import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import { upsertMemory } from '@/lib/ai/agent-memory';
import { isAgentEnabledForProject } from '@/lib/ai/project-knowledge';
import {
  actPublisherBrowser,
  getFullFbliveState,
  inspectPublisherBrowser,
  navigatePublisherBrowser,
  type PublisherConnectionOverride
} from '@/lib/ai/publisher-client';
import { normalizeWorkspaceAlias, toBrowserModelOutput } from '@/lib/ai/publisher-tools';

export type ManagedSocialPlatform = 'facebook' | 'instagram' | 'tiktok';

export const PLATFORM_NOTIFICATION_URLS: Record<
  ManagedSocialPlatform | 'meta_business',
  string
> = {
  facebook: 'https://www.facebook.com/notifications',
  instagram: 'https://www.instagram.com/notifications/',
  tiktok: 'https://www.tiktok.com/notifications',
  meta_business: 'https://business.facebook.com/latest/inbox/all'
};

export const PLATFORM_BIO_EDIT_URLS: Record<ManagedSocialPlatform, string> = {
  facebook: 'https://www.facebook.com/me',
  instagram: 'https://www.instagram.com/accounts/edit/',
  tiktok: 'https://www.tiktok.com/profile'
};

export const PLATFORM_BIO_MAX_LENGTH: Record<ManagedSocialPlatform, number> = {
  facebook: 101,
  instagram: 150,
  tiktok: 80
};

export function validateBioForPlatform(
  platform: ManagedSocialPlatform,
  bio: string
): { valid: boolean; length: number; maxLength: number; warning?: string } {
  const maxLength = PLATFORM_BIO_MAX_LENGTH[platform];
  const length = bio.trim().length;
  if (length === 0) {
    return {
      valid: false,
      length,
      maxLength,
      warning: 'Bio text is empty.'
    };
  }
  if (length > maxLength) {
    return {
      valid: false,
      length,
      maxLength,
      warning: `${platform} bio limit is ${maxLength} characters (received ${length}). Shorten it first.`
    };
  }
  return { valid: true, length, maxLength };
}

export async function openPlatformSweepInBrowser(input: {
  workspaceId?: string;
  platforms?: ManagedSocialPlatform[];
  mode?: 'notifications' | 'bio_edit';
  cloudinaryFolder?: string;
  connection?: PublisherConnectionOverride;
}) {
  const targetWs =
    normalizeWorkspaceAlias(input.workspaceId) || input.workspaceId?.trim() || 'default';
  if (!(await isAgentEnabledForProject('social_page_manager', targetWs))) {
    return {
      ok: false,
      blockedByProjectSettings: true,
      workspaceId: targetWs,
      mode: input.mode || 'notifications',
      platformsChecked: [] as ManagedSocialPlatform[],
      screenshots: [] as string[],
      snapshots: [],
      error: `Social Page Manager Agent is removed/disabled for project "${targetWs}". Enable it in Project Settings first.`
    };
  }
  const platforms = (
    input.platforms?.length ? input.platforms : ['facebook', 'instagram', 'tiktok']
  ) as ManagedSocialPlatform[];
  const mode = input.mode || 'notifications';
  const urlMap = mode === 'bio_edit' ? PLATFORM_BIO_EDIT_URLS : PLATFORM_NOTIFICATION_URLS;

  const snapshots: Array<{
    platform: ManagedSocialPlatform;
    ok: boolean;
    url: string;
    tabIndex?: number;
    title?: string;
    textExcerpt?: string;
    screenshotUrl?: string;
    interactiveElementsCount?: number;
    error?: string;
  }> = [];

  for (const platform of platforms) {
    const url = urlMap[platform];
    const navRes = await navigatePublisherBrowser({
      workspaceId: targetWs,
      url,
      newTab: true,
      waitUntil: 'domcontentloaded',
      connection: input.connection
    });
    if (!navRes.ok) {
      snapshots.push({
        platform,
        ok: false,
        url,
        error: navRes.error
      });
      continue;
    }

    await new Promise((r) => setTimeout(r, 1800));

    const inspectRes = await inspectPublisherBrowser({
      workspaceId: targetWs,
      tabIndex: navRes.data.tabIndex,
      includeScreenshot: true,
      fullPage: false,
      scanFullPage: true,
      maxElements: 140,
      maxTextLength: 8000,
      cloudinaryFolder: input.cloudinaryFolder || 'amina-hub/page-manager-proofs',
      connection: input.connection
    });

    if (!inspectRes.ok) {
      snapshots.push({
        platform,
        ok: false,
        url: navRes.data.url || url,
        tabIndex: navRes.data.tabIndex,
        error: inspectRes.error
      });
      continue;
    }

    const data = inspectRes.data as Record<string, unknown>;
    const interactive = Array.isArray(data.interactiveElements) ? data.interactiveElements : [];
    snapshots.push({
      platform,
      ok: true,
      url: String(data.url || navRes.data.url || url),
      tabIndex: navRes.data.tabIndex,
      title: typeof data.title === 'string' ? data.title : undefined,
      textExcerpt: typeof data.textExcerpt === 'string' ? data.textExcerpt : undefined,
      screenshotUrl: typeof data.screenshotUrl === 'string' ? data.screenshotUrl : undefined,
      interactiveElementsCount: interactive.length
    });
  }

  return {
    ok: snapshots.some((s) => s.ok),
    workspaceId: targetWs,
    mode,
    platformsChecked: platforms,
    screenshots: snapshots.map((s) => s.screenshotUrl).filter((u): u is string => Boolean(u)),
    snapshots
  };
}

export function createSocialPageManagerToolSet(
  getCtx: () => {
    source: 'web' | 'telegram' | 'cron';
    defaultWorkspaceId?: string;
    lockedWorkspaceId?: string;
    connection?: PublisherConnectionOverride;
    cloudinaryFolder?: string;
  }
) {
  function resolveTargetWorkspace(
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
      workspaceId:
        normalizeWorkspaceAlias(requested) ||
        requested?.trim() ||
        ctx.defaultWorkspaceId ||
        'default'
    };
  }

  return {
    openAllPlatformsForMonitoring: tool({
      description:
        'Open Facebook, Instagram, and TikTok tabs inside the project Chrome browser and inspect each platform (notifications or profile bio editor), capturing text excerpts and screenshot proofs for all selected platforms.',
      inputSchema: z.object({
        workspaceId: z.string().optional(),
        platforms: z
          .array(z.enum(['facebook', 'instagram', 'tiktok']))
          .optional()
          .describe('Defaults to all three platforms: facebook, instagram, tiktok'),
        mode: z.enum(['notifications', 'bio_edit']).default('notifications')
      }),
      execute: async ({ workspaceId, platforms, mode }) => {
        const ctx = getCtx();
        const resolved = resolveTargetWorkspace(ctx, workspaceId);
        if (!resolved.ok) return resolved;
        return openPlatformSweepInBrowser({
          workspaceId: resolved.workspaceId,
          platforms,
          mode,
          cloudinaryFolder: ctx.cloudinaryFolder,
          connection: ctx.connection
        });
      }
    }),

    checkPlatformNotificationsAndComments: tool({
      description:
        'Navigate directly to a specific platform notifications/comments view (facebook, instagram, tiktok, or meta_business), scan interactive buttons & comment/notification items across the page, and also read FBLIVE recent posts/comments state.',
      inputSchema: z.object({
        platform: z.enum(['facebook', 'instagram', 'tiktok', 'meta_business']),
        workspaceId: z.string().optional(),
        customUrl: z.string().url().optional(),
        newTab: z.boolean().default(true)
      }),
      execute: async ({ platform, workspaceId, customUrl, newTab }) => {
        const ctx = getCtx();
        const resolved = resolveTargetWorkspace(ctx, workspaceId);
        if (!resolved.ok) return { ...resolved, platform };
        const targetWs = resolved.workspaceId;
        if (!(await isAgentEnabledForProject('social_page_manager', targetWs))) {
          return {
            ok: false,
            blockedByProjectSettings: true,
            workspaceId: targetWs,
            platform,
            error: `Social Page Manager Agent is removed/disabled for project "${targetWs}". Enable it in Project Settings first.`
          };
        }
        const url = customUrl?.trim() || PLATFORM_NOTIFICATION_URLS[platform];

        const [navRes, fbliveState] = await Promise.all([
          navigatePublisherBrowser({
            workspaceId: targetWs,
            url,
            newTab,
            waitUntil: 'domcontentloaded',
            connection: ctx.connection
          }),
          getFullFbliveState({
            workspaceId: targetWs,
            includeTargets: false,
            connection: ctx.connection
          }).catch(() => null)
        ]);

        if (!navRes.ok) {
          return { ok: false, workspaceId: targetWs, platform, url, error: navRes.error };
        }

        await new Promise((r) => setTimeout(r, 2000));

        const inspectRes = await inspectPublisherBrowser({
          workspaceId: targetWs,
          tabIndex: navRes.data.tabIndex,
          includeScreenshot: true,
          fullPage: false,
          scanFullPage: true,
          maxElements: 200,
          maxTextLength: 10000,
          cloudinaryFolder: ctx.cloudinaryFolder || 'amina-hub/page-manager-proofs',
          connection: ctx.connection
        });

        if (!inspectRes.ok) {
          return {
            ok: false,
            workspaceId: targetWs,
            platform,
            url: navRes.data.url || url,
            error: inspectRes.error
          };
        }

        const stateData = fbliveState?.ok ? (fbliveState.data as Record<string, unknown>) : undefined;
        const commentsObj = (stateData?.comments || {}) as Record<string, unknown>;
        const socialObj = (stateData?.social || {}) as Record<string, unknown>;

        return {
          ok: true,
          workspaceId: targetWs,
          platform,
          ...inspectRes.data,
          fbliveContext: {
            recentSocialPosts: Array.isArray(socialObj.recentHistory)
              ? socialObj.recentHistory.slice(0, 6)
              : [],
            commentTemplates:
              (commentsObj.settings as { templates?: unknown[] } | undefined)?.templates || []
          }
        };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    replyToSocialCommentInBrowser: tool({
      description:
        'Execute a comment reply inside the currently inspected platform tab (clicks the reply trigger or comment input, types the reply text, optionally presses Enter or clicks Send/Post, waits, and returns an updated screenshot + DOM inspection to verify the reply was posted).',
      inputSchema: z.object({
        workspaceId: z.string().optional(),
        tabIndex: z.number().int().min(0),
        replyTriggerElementIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Optional Reply button elementIndex from browser inspect'),
        inputElementIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Input/textarea elementIndex for typing the reply'),
        inputSelector: z.string().optional(),
        replyText: z.string().min(1),
        submitButtonElementIndex: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Optional Send/Post button elementIndex; if omitted, presses Enter'),
        pressEnterToSubmit: z.boolean().default(true)
      }),
      execute: async ({
        workspaceId,
        tabIndex,
        replyTriggerElementIndex,
        inputElementIndex,
        inputSelector,
        replyText,
        submitButtonElementIndex,
        pressEnterToSubmit
      }) => {
        const ctx = getCtx();
        const resolved = resolveTargetWorkspace(ctx, workspaceId);
        if (!resolved.ok) return resolved;
        const targetWs = resolved.workspaceId;
        if (!(await isAgentEnabledForProject('social_page_manager', targetWs))) {
          return {
            ok: false,
            blockedByProjectSettings: true,
            workspaceId: targetWs,
            error: `Social Page Manager Agent is removed/disabled for project "${targetWs}". Enable it in Project Settings first.`
          };
        }

        const actions: Array<Record<string, unknown>> = [];
        if (replyTriggerElementIndex !== undefined) {
          actions.push({ action: 'click', elementIndex: replyTriggerElementIndex, force: true });
          actions.push({ action: 'wait', timeout: 800 });
        }
        if (inputElementIndex !== undefined) {
          actions.push({ action: 'click', elementIndex: inputElementIndex, force: true });
          actions.push({
            action: 'keyboard_type',
            elementIndex: inputElementIndex,
            text: replyText,
            delayMs: 25
          });
        } else if (inputSelector?.trim()) {
          actions.push({ action: 'click', selector: inputSelector.trim(), force: true });
          actions.push({
            action: 'keyboard_type',
            selector: inputSelector.trim(),
            text: replyText,
            delayMs: 25
          });
        } else {
          actions.push({ action: 'keyboard_type', text: replyText, delayMs: 25 });
        }

        if (submitButtonElementIndex !== undefined) {
          actions.push({ action: 'wait', timeout: 400 });
          actions.push({ action: 'click', elementIndex: submitButtonElementIndex, force: true });
        } else if (pressEnterToSubmit) {
          actions.push({ action: 'press', key: 'Enter' });
        }
        actions.push({ action: 'wait', timeout: 2000 });

        const res = await actPublisherBrowser({
          workspaceId: targetWs,
          tabIndex,
          actions,
          returnInspect: true,
          returnScreenshot: true,
          scanFullPage: true,
          cloudinaryFolder: ctx.cloudinaryFolder || 'amina-hub/page-manager-proofs',
          connection: ctx.connection
        });

        return res.ok ? res.data : { ok: false, status: res.status, error: res.error };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    prepareOrEditPlatformBio: tool({
      description:
        'Open the Bio / Profile Edit screen on Facebook, Instagram, or TikTok, validate bio character limits (Facebook <= 101, Instagram <= 150, TikTok <= 80), inspect the current bio & Edit Bio controls, and if bioElementIndex + confirmSave=true are passed, fill and save the new bio with screenshot proof!',
      inputSchema: z.object({
        platform: z.enum(['facebook', 'instagram', 'tiktok']),
        newBio: z.string().min(1),
        workspaceId: z.string().optional(),
        confirmSave: z
          .boolean()
          .default(false)
          .describe('If false, opens & inspects the bio editor first; if true with bioElementIndex, applies the bio edit'),
        tabIndex: z.number().int().min(0).optional(),
        bioElementIndex: z.number().int().min(0).optional(),
        saveButtonElementIndex: z.number().int().min(0).optional()
      }),
      execute: async ({
        platform,
        newBio,
        workspaceId,
        confirmSave,
        tabIndex,
        bioElementIndex,
        saveButtonElementIndex
      }) => {
        const ctx = getCtx();
        const resolved = resolveTargetWorkspace(ctx, workspaceId);
        if (!resolved.ok) return { ...resolved, platform };
        const targetWs = resolved.workspaceId;
        if (!(await isAgentEnabledForProject('social_page_manager', targetWs))) {
          return {
            ok: false,
            blockedByProjectSettings: true,
            workspaceId: targetWs,
            platform,
            error: `Social Page Manager Agent is removed/disabled for project "${targetWs}". Enable it in Project Settings first.`
          };
        }

        const check = validateBioForPlatform(platform, newBio);
        if (!check.valid) {
          return {
            ok: false,
            workspaceId: targetWs,
            platform,
            validation: check,
            error: check.warning
          };
        }

        if (confirmSave && tabIndex !== undefined && bioElementIndex !== undefined) {
          const actions: Array<Record<string, unknown>> = [
            { action: 'click', elementIndex: bioElementIndex, force: true },
            { action: 'fill', elementIndex: bioElementIndex, value: newBio.trim() },
            { action: 'wait', timeout: 500 }
          ];
          if (saveButtonElementIndex !== undefined) {
            actions.push({ action: 'click', elementIndex: saveButtonElementIndex, force: true });
            actions.push({ action: 'wait', timeout: 2000 });
          }
          const actRes = await actPublisherBrowser({
            workspaceId: targetWs,
            tabIndex,
            actions,
            returnInspect: true,
            returnScreenshot: true,
            scanFullPage: true,
            cloudinaryFolder: ctx.cloudinaryFolder || 'amina-hub/page-manager-proofs',
            connection: ctx.connection
          });
          return actRes.ok
            ? { ok: true, savedAttempted: Boolean(saveButtonElementIndex !== undefined), validation: check, ...actRes.data }
            : { ok: false, validation: check, error: actRes.error };
        }

        const url = PLATFORM_BIO_EDIT_URLS[platform];
        const navRes = await navigatePublisherBrowser({
          workspaceId: targetWs,
          url,
          newTab: true,
          waitUntil: 'domcontentloaded',
          connection: ctx.connection
        });
        if (!navRes.ok) {
          return { ok: false, workspaceId: targetWs, platform, url, validation: check, error: navRes.error };
        }

        await new Promise((r) => setTimeout(r, 1800));

        const inspectRes = await inspectPublisherBrowser({
          workspaceId: targetWs,
          tabIndex: navRes.data.tabIndex,
          includeScreenshot: true,
          fullPage: false,
          scanFullPage: true,
          maxElements: 180,
          maxTextLength: 8000,
          cloudinaryFolder: ctx.cloudinaryFolder || 'amina-hub/page-manager-proofs',
          connection: ctx.connection
        });

        if (!inspectRes.ok) {
          return { ok: false, workspaceId: targetWs, platform, url, validation: check, error: inspectRes.error };
        }

        return {
          ok: true,
          readyToEdit: true,
          workspaceId: targetWs,
          platform,
          proposedBio: newBio.trim(),
          validation: check,
          ...inspectRes.data
        };
      },
      toModelOutput: ({ output }) => toBrowserModelOutput(output)
    }),

    savePageManagerNote: tool({
      description:
        'Save FAQ answers, comment moderation rules, approved platform bios, or helpful community management suggestions to long-term project memory.',
      inputSchema: z.object({
        workspaceId: z.string().min(1),
        title: z.string().min(2),
        content: z.string().min(5),
        category: z.enum(['rule', 'strategy', 'fact', 'contact']).default('rule'),
        importance: z.enum(['high', 'normal']).default('normal')
      }),
      execute: async ({ workspaceId, title, content, category, importance }) => {
        const ctx = getCtx();
        const resolved = resolveTargetWorkspace(ctx, workspaceId);
        const targetWs = resolved.ok ? resolved.workspaceId : ctx.lockedWorkspaceId || workspaceId;
        const entry = await upsertMemory({
          key: `pagemgr_${targetWs.toLowerCase()}_${title
            .toLowerCase()
            .replace(/\s+/g, '_')
            .slice(0, 32)}`,
          title: `[PageManager] ${title}`,
          content,
          category,
          workspaceId: targetWs,
          tags: ['page-manager', 'social'],
          importance,
          source: ctx.source === 'cron' ? 'web' : ctx.source
        });
        return { ok: true, saved: true, memory: entry };
      }
    })
  };
}
