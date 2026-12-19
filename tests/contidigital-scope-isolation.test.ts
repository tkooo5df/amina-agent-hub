import { describe, expect, it, vi, beforeEach } from 'vitest';
import { GET as mainWebhookGet } from '@/app/api/telegram/webhook/route';
import { createContidigitalOnlyAgent } from '@/lib/ai/contidigital-agent';
import {
  getDefaultBotProfile,
  handleProactivePublisherCallback
} from '@/lib/telegram/bot-handler';

describe('DIGITMINE Bot (@digitmine_bot) strict CONTIDIGITAL isolation', () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-gemini-key';
    process.env.TELEGRAM_BOT_TOKEN = '123456789:test-digitmine-token';
    process.env.TELEGRAM_ADMIN_CHAT_ID = '99999999';
    delete process.env.GHEXPLORE_TELEGRAM_BOT_TOKEN;
    delete process.env.PUBLISHER_TELEGRAM_BOT_TOKEN;
  });

  it('defaults @digitmine_bot profile strictly to contidigital_only mode', () => {
    const profile = getDefaultBotProfile();
    expect(profile.agentMode).toBe('contidigital_only');
    expect(profile.defaultWorkspaceId).toBe('contidigital');
    expect(profile.workspaceLabel).toBe('CONTIDIGITAL');
    expect(profile.strictWorkspace).toBe(true);
    expect(profile.cloudinaryFolder).toBe('contidigital/telegram');
  });

  it('reports contidigital_only scope from /api/telegram/webhook GET', async () => {
    const res = await mainWebhookGet();
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.ok).toBe(true);
    expect(json.scope).toBe('contidigital_only');
    expect(json.siteUrl).toBe('https://www.contidigital.online');
  });

  it('exposes ONLY CONTIDIGITAL store tools and ZERO GHAEXPLORE/Abride/FBLIVE tools', () => {
    const agent = createContidigitalOnlyAgent();
    const toolNames = Object.keys((agent as unknown as { tools: Record<string, unknown> }).tools);

    // Must include CONTIDIGITAL store tools
    expect(toolNames).toContain('contiGetStoreOverview');
    expect(toolNames).toContain('contiListChats');
    expect(toolNames).toContain('contiReadChat');
    expect(toolNames).toContain('contiReplyToChat');
    expect(toolNames).toContain('contiAnalyzeAndPublishCustomerProofs');
    expect(toolNames).toContain('contiSearchAndCompareSuppliers');
    expect(toolNames).toContain('contiManageProductsAndStock');
    expect(toolNames).toContain('contiGetAccountingAndEmployeeStats');
    expect(toolNames).toContain('contiManageFacebookAdsAndRules');
    expect(toolNames).toContain('contiManageEmployees');
    expect(toolNames).toContain('contiExchangeRate');

    // Must NOT include any GHAEXPLORE tourism, FBLIVE publisher, or cross-project tools
    const forbiddenTools = [
      'getTodaySummary',
      'createAdminListing',
      'updateAdminListing',
      'deleteAdminListing',
      'findListingForAction',
      'searchAdminBookings',
      'confirmBooking',
      'searchPartners',
      'publishToFacebookGroups',
      'publishToSocialMedia',
      'manageFbliveWorkspaceAndCampaign',
      'fbliveMarketplaceControl',
      'fbliveWhatsAppControl',
      'getAllSystemData',
      'delegateToSocialAnalyticsAgent',
      'delegateToSocialPageManagerAgent'
    ];
    for (const forbidden of forbiddenTools) {
      expect(toolNames).not.toContain(forbidden);
    }
  });

  it('blocks non-CONTIDIGITAL FBLIVE/GHAEXPLORE publisher callbacks from routing to @digitmine_bot', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await handleProactivePublisherCallback({
      jobId: 'job-isolated-1',
      workspaceId: 'ws_1795215650945_4666a1',
      botKey: 'default',
      chatId: 99999999
    });
    expect(res.ok).toBe(false);
    expect(res.skipped).toBe('digitmine_isolated_to_contidigital');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
