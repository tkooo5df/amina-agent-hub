import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import {
  assertHubAuthStartup,
  createHubSessionToken,
  isPasscodeConfigured,
  verifyHubPasscode,
  verifyHubSessionToken
} from '@/lib/auth/hub-auth';
import {
  decryptSecret,
  encryptSecret,
  hashSecretSha256,
  timingSafeEqualStr
} from '@/lib/security/crypto';
import { redactObject, redactSecrets, safeErrorMessage } from '@/lib/security/redact';
import { createPublisherOnlyAgent } from '@/lib/ai/publisher-agent';
import { handleTelegramUpdate, isTelegramAdminAuthorized } from '@/lib/telegram/bot-handler';
import { POST as mainWebhookPost } from '@/app/api/telegram/webhook/route';
import { POST as pubWebhookPost } from '@/app/api/telegram/publisher-webhook/route';
import { POST as pubCallbackPost } from '@/app/api/telegram/publisher-callback/route';

describe('Phase 0 Hard Security Requirements', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    delete process.env.AGENT_HUB_COOKIE_SECRET;
    delete process.env.AGENT_HUB_PASSCODE;
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    delete process.env.APP_ENCRYPTION_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('1. Hub Auth Fail-Closed & Passcode >= 12', () => {
    it('fails closed at startup and rejects tokens when AGENT_HUB_COOKIE_SECRET is missing', () => {
      expect(() => assertHubAuthStartup()).toThrow(/AGENT_HUB_COOKIE_SECRET/);
      expect(() => createHubSessionToken()).toThrow(/AGENT_HUB_COOKIE_SECRET/);
      expect(verifyHubSessionToken('admin:9999999999.deadbeef')).toBe(false);
    });

    it('rejects AGENT_HUB_COOKIE_SECRET equal to passcode or webhook secret, or too short', () => {
      process.env.AGENT_HUB_PASSCODE = 'super-strong-passcode-123';
      process.env.TELEGRAM_WEBHOOK_SECRET = 'webhook-secret-xyz-123456';

      process.env.AGENT_HUB_COOKIE_SECRET = 'short-secret';
      expect(() => assertHubAuthStartup()).toThrow(/at least 16/);

      process.env.AGENT_HUB_COOKIE_SECRET = process.env.AGENT_HUB_PASSCODE;
      expect(() => assertHubAuthStartup()).toThrow(/independent/);

      process.env.AGENT_HUB_COOKIE_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
      expect(() => assertHubAuthStartup()).toThrow(/independent/);
    });

    it('rejects passcodes shorter than 12 chars and never accepts hardcoded fallback secrets', () => {
      process.env.AGENT_HUB_COOKIE_SECRET = 'independent-cookie-secret-64-chars-ok-123456';
      process.env.AGENT_HUB_PASSCODE = 'short11char';
      expect(isPasscodeConfigured()).toBe(false);
      expect(verifyHubPasscode('short11char')).toBe(false);

      process.env.AGENT_HUB_PASSCODE = 'valid-passcode-12';
      expect(isPasscodeConfigured()).toBe(true);
      expect(verifyHubPasscode('valid-passcode-12')).toBe(true);
      expect(verifyHubPasscode('wrong-passcode-12')).toBe(false);

      const token = createHubSessionToken();
      expect(verifyHubSessionToken(token)).toBe(true);

      // Token signed with old hardcoded fallback must be rejected
      const payload = 'admin:9999999999';
      const oldFallbackSig = crypto
        .createHmac('sha256', 'amina-agent-hub-fallback-secret')
        .update(payload)
        .digest('hex');
      expect(verifyHubSessionToken(`${payload}.${oldFallbackSig}`)).toBe(false);
    });
  });

  describe('2. Mandatory TELEGRAM_WEBHOOK_SECRET on all webhook routes', () => {
    it('rejects all webhook routes with 401 when TELEGRAM_WEBHOOK_SECRET is unset or mismatched', async () => {
      process.env.PUBLISHER_TELEGRAM_BOT_TOKEN = '12345678:ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';
      const makeReq = (secret?: string, headerName = 'x-telegram-bot-api-secret-token') =>
        new Request('http://localhost:3001/api/telegram/webhook', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(secret ? { [headerName]: secret } : {})
          },
          body: JSON.stringify({ update_id: 1 })
        });

      // Unset secret -> 401 on all 3 routes
      expect((await mainWebhookPost(makeReq('anything'))).status).toBe(401);
      expect((await pubWebhookPost(makeReq('anything'))).status).toBe(401);
      expect((await pubCallbackPost(makeReq('anything', 'x-publisher-callback-secret'))).status).toBe(401);

      // Set secret -> missing or mismatched header still 401
      process.env.TELEGRAM_WEBHOOK_SECRET = 'correct-webhook-secret-999';
      expect((await mainWebhookPost(makeReq())).status).toBe(401);
      expect((await mainWebhookPost(makeReq('wrong-secret'))).status).toBe(401);
      expect((await pubWebhookPost(makeReq('wrong-secret'))).status).toBe(401);
      expect(
        (await pubCallbackPost(makeReq('wrong-secret', 'x-publisher-callback-secret'))).status
      ).toBe(401);
    });
  });

  describe('3. Telegram Allowlist & Private-Chat-Only Enforcement', () => {
    it('rejects group/supergroup/channel chats and forged userIds even when chatId is in allowlist', async () => {
      process.env.TELEGRAM_ADMIN_CHAT_ID = '555000111';
      process.env.TELEGRAM_BOT_TOKEN = '12345678:ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';

      expect(isTelegramAdminAuthorized(555000111, 555000111, 'private')).toBe(true);
      expect(isTelegramAdminAuthorized(555000111, 555000111, 'group')).toBe(false);
      expect(isTelegramAdminAuthorized(555000111, 555000111, 'supergroup')).toBe(false);
      expect(isTelegramAdminAuthorized(555000111, 555000111, 'channel')).toBe(false);
      // Forged sender ID inside chat
      expect(isTelegramAdminAuthorized(555000111, 999888777, 'private')).toBe(false);

      const groupRes = await handleTelegramUpdate({
        update_id: 100,
        message: {
          message_id: 1,
          from: { id: 555000111, is_bot: false },
          chat: { id: 555000111, type: 'group' },
          text: 'hello'
        }
      });
      expect(groupRes.handled).toBe(false);
      expect(groupRes.reason).toBe('non_private_chat_rejected');

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 })
      );
      vi.stubGlobal('fetch', fetchMock);

      const forgedRes = await handleTelegramUpdate({
        update_id: 101,
        message: {
          message_id: 2,
          from: { id: 999888777, is_bot: false },
          chat: { id: 555000111, type: 'private' },
          text: 'status'
        }
      });
      expect(forgedRes.handled).toBe(false);
      expect(forgedRes.reason).toBe('unauthorized');
    });
  });

  describe('4. Crypto & Redaction Utilities', () => {
    it('encrypts and decrypts secrets with AES-256-GCM and rejects tampering', () => {
      const key = crypto.randomBytes(32).toString('hex');
      const secret = '12345678:AAFakeBotTokenForTestingPurposesOnly99';
      const encrypted = encryptSecret(secret, key);
      expect(encrypted.startsWith('v1:')).toBe(true);
      expect(encrypted).not.toContain(secret);
      expect(decryptSecret(encrypted, key)).toBe(secret);

      const tampered = encrypted.slice(0, -2) + 'xx';
      expect(() => decryptSecret(tampered, key)).toThrow();
      expect(timingSafeEqualStr('abc', 'abc')).toBe(true);
      expect(timingSafeEqualStr('abc', 'abcd')).toBe(false);
    });

    it('redacts Telegram tokens, API keys, Bearer tokens, JWTs, and sensitive object keys', () => {
      process.env.TELEGRAM_WEBHOOK_SECRET = 'my-ultra-secret-webhook-val';
      const raw =
        'POST https://api.telegram.org/bot123456789:ABCdefGHIjklMNOpqrsTUVwxyz12345678/sendMessage Authorization: Bearer fbp_1234567890abcdef123456 key=AIzaSyDummyKeyValue123456789012345 secret=my-ultra-secret-webhook-val';
      const clean = redactSecrets(raw);
      expect(clean).not.toContain('123456789:ABCdefGHIjklMNOpqrsTUVwxyz12345678');
      expect(clean).not.toContain('fbp_1234567890abcdef123456');
      expect(clean).not.toContain('AIzaSyDummyKeyValue123456789012345');
      expect(clean).not.toContain('my-ultra-secret-webhook-val');

      const obj = redactObject({
        botToken: '123456789:ABCdefGHIjklMNOpqrsTUVwxyz12345678',
        nested: { apiKey: 'fbp_1234567890abcdef123456', note: 'hello' }
      });
      expect(obj.botToken).toBe('[REDACTED]');
      expect(obj.nested.apiKey).toBe('[REDACTED]');
      expect(obj.nested.note).toBe('hello');
      expect(safeErrorMessage(new Error('Bearer secret_token_123456789'))).not.toContain(
        'secret_token_123456789'
      );
    });
  });

  describe('5. Brand bots never receive computer-control tools', () => {
    it('ensures publisher/brand agent exposes zero computer-control tools', () => {
      process.env.GEMINI_API_KEY = 'AIzaSyDummyTestKeyForAgentInit12345678';
      const brandAgent = createPublisherOnlyAgent({
        defaultWorkspaceId: 'default',
        workspaceLabel: 'abride'
      });
      const toolNames = Object.keys((brandAgent as unknown as { tools: Record<string, unknown> }).tools || {});
      const forbiddenComputerTools = [
        'runShell',
        'readFile',
        'writeFile',
        'createFile',
        'deleteFile',
        'moveFile',
        'listDir',
        'takeScreenshot',
        'getSystemInfo',
        'listRunningApps',
        'openApp',
        'openUrl',
        'getClipboard',
        'setClipboard',
        'installPackage',
        'killProcess',
        'runAllowlistedScript'
      ];
      for (const name of forbiddenComputerTools) {
        expect(toolNames).not.toContain(name);
      }
    });
  });
});
