import 'server-only';
import type { ModelMessage } from 'ai';
import { ADMIN_VOICE_LLM_FALLBACKS, createAdminVoiceAgent } from '@/lib/ai/admin-voice';
import { createContidigitalOnlyAgent } from '@/lib/ai/contidigital-agent';
import { createPublisherOnlyAgent } from '@/lib/ai/publisher-agent';
import { getResolvedGhexploreBotConfig } from '@/lib/telegram/ghexplore-config';
import { isPublisherJobAcked, markPublisherJobAcked } from '@/lib/ai/publisher-client';
import { redactSecrets, safeErrorMessage } from '@/lib/security/redact';
import { runWithSelfHealingRecovery, type AgentResultLike } from '@/lib/ai/resilient-runner';
import type { AdminCreatableKind, Json } from '@/types/shared';
import {
  describeVideoWithGemini,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini
} from '@/lib/ai/voice-services';
import {
  uploadBufferToCloudinary,
  uploadMediaBufferToCloudinary
} from '@/lib/cloudinary/server';
import { recordAiUsage, hydrateAiUsageFromDb, flushAiUsageToDb } from '@/lib/ai/usage-tracker';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  flushTelegramSessionToDb,
  getTelegramSession,
  hydrateTelegramSessionFromDb,
  recordFreshUploadedPhotoBatch,
  recordUploadedMediaHistory,
  resetTelegramSession,
  saveTelegramSession,
  type FocusedListingSummary
} from '@/lib/telegram/session-store';
import {
  buildUsageReportText,
  getUsageInlineKeyboard,
  type UsageTab
} from '@/lib/telegram/usage-menu';
import {
  formatTelegramHtml,
  formatTelegramLinkList,
  splitTelegramHtmlSafely,
  stripTelegramHtml
} from '@/lib/telegram/format-telegram';
import {
  fetchContidigitalAiManager,
  getContidigitalConfig,
  listContidigitalProducts,
  mutateContidigitalAiManager,
  mutateContidigitalOrder,
  readContidigitalChat,
  searchContidigitalSuppliers,
  searchContidigitalZeroAi
} from '@/lib/contidigital/contidigital-client';
import {
  buildContidigitalProductCard,
  buildContidigitalSupplierCard,
  escapeTelegramCardHtml,
  type ContidigitalProductListOutput,
  type ContidigitalSupplierSearchOutput,
  type ProductCardMode,
  type StructuredTelegramCard,
  type SupplierCardTab
} from '@/lib/telegram/contidigital-cards';

export interface TelegramVoiceFile {
  file_id: string;
  file_unique_id?: string;
  duration?: number;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id?: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    username?: string;
    language_code?: string;
  };
  chat: {
    id: number;
    type: string;
  };
  media_group_id?: string;
  text?: string;
  caption?: string;
  voice?: TelegramVoiceFile;
  audio?: TelegramVoiceFile;
  video?: {
    file_id: string;
    mime_type?: string;
    file_size?: number;
    duration?: number;
  };
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
}

export interface TelegramCallbackQuery {
  id: string;
  from: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    username?: string;
  };
  message?: {
    message_id: number;
    chat: {
      id: number;
      type: string;
    };
  };
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramBotProfile {
  botKey: string;
  botToken?: string;
  agentMode: 'full' | 'publisher_only' | 'contidigital_only';
  defaultWorkspaceId?: string;
  workspaceLabel?: string;
  strictWorkspace?: boolean;
  cloudinaryFolder?: string;
  welcomeText?: string;
}

export function getDefaultBotProfile(): TelegramBotProfile {
  return {
    botKey: 'default',
    botToken: getTelegramBotToken() || undefined,
    agentMode: 'contidigital_only',
    defaultWorkspaceId: 'contidigital',
    workspaceLabel: 'CONTIDIGITAL',
    strictWorkspace: true,
    cloudinaryFolder: 'contidigital/telegram',
    welcomeText: [
      '💎 <b>أمينة — المساعد التنفيذي لمتجر CONTIDIGITAL</b>',
      '━━━━━━━━━━━━━━',
      'أهلاً <b>البوس أمين</b>، وش راك؟',
      'هذا البوت (<code>@digitmine_bot</code>) مخصص حصرياً لمتجر المنتجات الرقمية <b>CONTIDIGITAL</b> فقط.',
      '',
      '<b>المهام المتاحة مباشرة:</b>',
      '💬 <b>الرسائل والطلبات:</b> قراءة محادثات الزبائن، الرد عليها، وقبول الإيصالات',
      '📸 <b>لقطات الشاشة:</b> تحليل صور الدفع والشراء وإضافة الأسماء والأسعار والمنتج',
      '🏪 <b>الموردون والمخزون:</b> مقارنة أسعار 19+ مورد والبحث وتعديل الأسعار والمخزون',
      '📊 <b>المحاسبة والإعلانات:</b> تقارير الأرباح، أداء الموظفين، وحملات فيسبوك',
      '👥 <b>الموظفون وسعر الصرف:</b> إضافة موظفين وصلاحياتهم وتحديث سعر الصرف',
      '',
      '⚙️ <b>الأوامر السريعة:</b> <code>/search</code> بحث الموردين (بدون AI) · <code>/usage</code> الاستهلاك · <code>/voice</code> الصوت/النص · <code>/reset</code> جلسة جديدة'
    ].join('\n')
  };
}

interface PhotoBatchBucket {
  profile: TelegramBotProfile;
  chatId: number;
  userId?: number;
  firstMessageId: number;
  captions: string[];
  urls: string[];
  inflight: number;
  waiters: Array<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
}

const MAX_TELEGRAM_MEDIA_BYTES = 19 * 1024 * 1024;
const ALBUM_SETTLE_MS = 1400;

const photoBatchBuckets = new Map<string, PhotoBatchBucket>();
const chatTurnLocks = new Map<string, Promise<void>>();
const processedUpdateIds = new Set<string>();

function isServerlessWebhookRuntime(): boolean {
  return Boolean(
    (process.env.VERCEL === '1' || process.env.VERCEL_ENV) &&
      process.env.VITEST !== 'true' &&
      process.env.NODE_ENV !== 'test'
  );
}

function trackUpdateIdOnce(updateId: number, botKey: string = 'default'): boolean {
  if (!Number.isFinite(updateId) || updateId <= 0) return true;
  const scoped = `${botKey}:${updateId}`;
  if (processedUpdateIds.has(scoped)) return false;
  processedUpdateIds.add(scoped);
  if (processedUpdateIds.size > 300) {
    const first = processedUpdateIds.values().next().value;
    if (first !== undefined) processedUpdateIds.delete(first);
  }
  return true;
}

export async function handleDistributedServerlessPhotoBatch(params: {
  profile?: TelegramBotProfile;
  chatId: number;
  userId?: number;
  messageId: number;
  mediaGroupId?: string;
  caption?: string;
  uploadPhoto: () => Promise<string>;
}): Promise<{ handled: boolean; reason?: string }> {
  const profile = params.profile || getDefaultBotProfile();
  const botKey = profile.botKey || 'default';
  const admin = createAdminClient();
  const batchId = params.mediaGroupId ? `album:${params.mediaGroupId}` : 'rapid-burst';
  const scopePrefix = botKey === 'default' ? `${params.chatId}` : `${botKey}:${params.chatId}`;
  const itemKey = `telegram_batch_item:${scopePrefix}:${batchId}:${params.messageId}`;
  const leaderKey = `telegram_batch_leader:${scopePrefix}:${batchId}`;
  const clockKey = `telegram_batch_clock:${scopePrefix}:${batchId}`;
  const prefixPattern = `telegram_batch_item:${scopePrefix}:${batchId}:%`;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const cleanCaption = (params.caption || '').trim();

  // 1. Register pending slot AND claim leadership BEFORE slow Telegram/Cloudinary network I/O
  await Promise.all([
    admin.from('site_settings').upsert({
      key: itemKey,
      value: {
        status: 'uploading',
        caption: cleanCaption,
        messageId: params.messageId,
        createdAtMs: nowMs
      } as Json,
      is_public: false,
      updated_at: nowIso
    }),
    admin.from('site_settings').upsert({
      key: clockKey,
      value: { lastActivityMs: nowMs } as Json,
      is_public: false,
      updated_at: nowIso
    })
  ]);

  const { error: leaderErr } = await admin.from('site_settings').insert({
    key: leaderKey,
    value: { messageId: params.messageId, createdAtMs: nowMs } as Json,
    is_public: false,
    updated_at: nowIso
  });

  // Safety recovery if a stale crashed leader lock > 45s old exists
  let isLeader = !leaderErr;
  if (leaderErr) {
    const { data: existingLeader } = await admin
      .from('site_settings')
      .select('value')
      .eq('key', leaderKey)
      .maybeSingle();
    const createdAtMs = Number((existingLeader?.value as { createdAtMs?: number } | null)?.createdAtMs || 0);
    if (createdAtMs > 0 && Date.now() - createdAtMs > 45000) {
      await admin.from('site_settings').delete().eq('key', leaderKey);
      const retry = await admin.from('site_settings').insert({
        key: leaderKey,
        value: { messageId: params.messageId, createdAtMs: Date.now() } as Json,
        is_public: false,
        updated_at: new Date().toISOString()
      });
      isLeader = !retry.error;
    }
  }

  // 2. Upload this photo to Cloudinary and mark its slot ready
  let uploadedUrl = '';
  try {
    uploadedUrl = await params.uploadPhoto();
    const readyMs = Date.now();
    await Promise.all([
      admin.from('site_settings').upsert({
        key: itemKey,
        value: {
          status: 'ready',
          url: uploadedUrl,
          caption: cleanCaption,
          messageId: params.messageId,
          createdAtMs: nowMs
        } as Json,
        is_public: false,
        updated_at: new Date(readyMs).toISOString()
      }),
      admin.from('site_settings').upsert({
        key: clockKey,
        value: { lastActivityMs: readyMs } as Json,
        is_public: false,
        updated_at: new Date(readyMs).toISOString()
      })
    ]);
  } catch (err) {
    await admin.from('site_settings').delete().eq('key', itemKey);
    if (!isLeader) throw err;
  }

  if (!isLeader) {
    return { handled: true, reason: 'album_item_uploaded' };
  }

  // 3. Leader waits until ALL sibling uploads finish AND quiet settle window passes
  const settleQuietMs = params.mediaGroupId ? 2800 : 3000;
  const pollIntervalMs = 550;
  const maxWaitMs = 22000;
  const waitStartMs = Date.now();

  let readyRows: Array<{ key: string; url: string; caption: string; messageId: number }> = [];

  while (Date.now() - waitStartMs < maxWaitMs) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));

    const [{ data: rows }, { data: clockRow }] = await Promise.all([
      admin.from('site_settings').select('key, value').like('key', prefixPattern),
      admin.from('site_settings').select('value').eq('key', clockKey).maybeSingle()
    ]);

    const currentNow = Date.now();
    let anyActiveUpload = false;
    const collectedReady: Array<{ key: string; url: string; caption: string; messageId: number }> = [];

    for (const r of rows || []) {
      const val = (r.value || {}) as {
        status?: string;
        url?: string;
        caption?: string;
        messageId?: number;
        createdAtMs?: number;
      };
      if (val.status === 'uploading') {
        if (currentNow - Number(val.createdAtMs || 0) < 20000) {
          anyActiveUpload = true;
        }
      } else if (val.status === 'ready' && val.url) {
        collectedReady.push({
          key: r.key,
          url: String(val.url),
          caption: String(val.caption || ''),
          messageId: Number(val.messageId || 0)
        });
      }
    }

    readyRows = collectedReady.sort((a, b) => a.messageId - b.messageId);
    const lastActivityMs = Number(
      (clockRow?.value as { lastActivityMs?: number } | null)?.lastActivityMs || waitStartMs
    );

    if (!anyActiveUpload && currentNow - lastActivityMs >= settleQuietMs) {
      break;
    }
  }

  // Delete ONLY consumed keys + leader/clock locks so new arrivals right after never get dropped
  const consumedKeys = readyRows.map((x) => x.key);
  await Promise.all([
    admin.from('site_settings').delete().eq('key', leaderKey),
    admin.from('site_settings').delete().eq('key', clockKey),
    consumedKeys.length > 0 ? admin.from('site_settings').delete().in('key', consumedKeys) : Promise.resolve()
  ]);

  if (readyRows.length === 0 && uploadedUrl) {
    readyRows = [
      {
        key: itemKey,
        url: uploadedUrl,
        caption: cleanCaption,
        messageId: params.messageId
      }
    ];
  }

  if (readyRows.length === 0) {
    return { handled: false, reason: 'photo_error' };
  }

  const urls = readyRows.map((x) => x.url);
  const captions = readyRows.map((x) => x.caption).filter(Boolean);
  await hydrateTelegramSessionFromDb(params.chatId, botKey);
  const activePhotos = recordFreshUploadedPhotoBatch(params.chatId, urls, {
    botKey,
    replaceStale: Boolean(params.mediaGroupId) || urls.length >= 2
  });
  await flushTelegramSessionToDb(params.chatId, botKey);

  const captionText = captions.join('\n').trim();
  const locale = captionText ? detectLanguageFromText(captionText) : 'ar';
  const promptText = captionText
    ? `${captionText}\n[New photos uploaded (${urls.length}); active staged batch (${activePhotos.length}): ${activePhotos.join(', ')}]`
    : profile.agentMode === 'contidigital_only'
      ? `تم استلام ${urls.length} صورة جديدة لمتجر CONTIDIGITAL (العدد الإجمالي للدفعة: ${activePhotos.length} صور) بدون تفاصيل إضافية بعد — أكّد استلام جميع الصور واسأل البوس أمين ما إذا كان يريد تحليلها كإثباتات عملاء (مع اسم العميل والسعر والمنتج) أو ربطها بطلب.\n[Active staged photos (${activePhotos.length}): ${activePhotos.join(', ')}]`
      : `تم إرسال ${urls.length} صورة جديدة (العدد الإجمالي للدفعة الحالية: ${activePhotos.length} صور). DO NOT publish or create a listing yet unless details are complete — confirm receipt of ALL ${activePhotos.length} photos and ask Boss Amine warmly for the missing details/description/price!\n[Active staged photos (${activePhotos.length}): ${activePhotos.join(', ')}]`;

  return executeAdminTurn({
    profile,
    chatId: params.chatId,
    userId: params.userId,
    replyToMessageId: readyRows[0]?.messageId || params.messageId,
    promptText,
    locale,
    imageUrls: activePhotos
  });
}

export function getTelegramBotToken(): string | null {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
}

export function getPublisherTelegramBotToken(): string | null {
  return process.env.PUBLISHER_TELEGRAM_BOT_TOKEN?.trim() || null;
}

export function getGhexploreTelegramBotToken(): string | null {
  return process.env.GHEXPLORE_TELEGRAM_BOT_TOKEN?.trim() || null;
}

export function getAllowedTelegramAdminIds(): Set<string> {
  const raw = process.env.TELEGRAM_ADMIN_CHAT_ID || '';
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
}

export function isTelegramAdminAuthorized(
  chatId: number,
  userId?: number,
  chatType?: string
): boolean {
  if (chatType !== undefined && chatType !== 'private') {
    return false;
  }
  const allowed = getAllowedTelegramAdminIds();
  if (allowed.size === 0) return false;
  if (!allowed.has(String(chatId))) return false;
  if (userId !== undefined && !allowed.has(String(userId))) return false;
  return true;
}

export function detectLanguageFromText(text: string): 'ar' | 'fr' | 'en' {
  const clean = text.trim();
  if (!clean) return 'ar';

  // Arabic script (includes Algerian Darija mixed with French words)
  if (/[\u0600-\u06FF]/.test(clean)) {
    return 'ar';
  }

  // Algerian Darija / Arabizi spoken words transcribed in Latin script
  if (/\b(wach|wash|kifach|kifesh|wela|walla|mazal|kmelti|kmalt|chouf|shouf|darija|darja|yakho|sahit|barka|rabi|khoya)\b/i.test(clean)) {
    return 'ar';
  }

  // French accents or common French admin/hospitality vocabulary
  if (
    /[éèêëàâäîïôöùûüçœ]/i.test(clean) ||
    /\b(bonjour|bonsoir|salut|merci|combien|réservation|reservation|ajouter|maison|chambre|prix|statut|aujourd|avec|pour|dans|les|des|une|est|sont|quel|quelle|confirmer|annuler|refuser|publier)\b/i.test(
      clean
    )
  ) {
    return 'fr';
  }

  // ASCII English check
  if (/[a-zA-Z]/.test(clean)) {
    return 'en';
  }

  return 'ar';
}

function formatReplyForTelegram(text: string): string {
  return formatTelegramHtml(text);
}

function enqueueChatTurn<T>(chatId: number, botKey: string, fn: () => Promise<T>): Promise<T> {
  const lockKey = `${botKey}:${chatId}`;
  const previous = chatTurnLocks.get(lockKey) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  const tail = next.then(
    () => undefined,
    () => undefined
  );
  chatTurnLocks.set(lockKey, tail);
  return next;
}

export async function callTelegramApi<T = unknown>(
  method: string,
  body: Record<string, unknown> | FormData,
  tokenOverride?: string,
  timeoutMs: number = 30000
): Promise<T> {
  const token = tokenOverride || getTelegramBotToken();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is missing');
  }

  const isFormData = body instanceof FormData;
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: isFormData ? undefined : { 'Content-Type': 'application/json' },
    body: isFormData ? body : JSON.stringify(body)
  });

  const data = (await response.json()) as { ok: boolean; result?: T; description?: string };
  if (!response.ok || !data.ok) {
    throw new Error(
      redactSecrets(`Telegram ${method} failed: ${data.description || response.status}`)
    );
  }
  return data.result as T;
}

async function sendTelegramText(
  chatId: number,
  text: string,
  replyToMessageId?: number,
  replyMarkup?: Record<string, unknown>,
  tokenOverride?: string
): Promise<number | undefined> {
  const formatted = formatTelegramHtml(text).slice(0, 4000);
  try {
    const res = await callTelegramApi<{ message_id?: number }>(
      'sendMessage',
      {
        chat_id: chatId,
        text: formatted,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {})
      },
      tokenOverride
    );
    return res?.message_id;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/parse entities|can't find end|byte offset|tag/i.test(msg)) {
      const plain = stripTelegramHtml(text).slice(0, 4000);
      const res = await callTelegramApi<{ message_id?: number }>(
        'sendMessage',
        {
          chat_id: chatId,
          text: plain,
          disable_web_page_preview: true,
          ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
          ...(replyMarkup ? { reply_markup: replyMarkup } : {})
        },
        tokenOverride
      );
      return res?.message_id;
    }
    throw err;
  }
}

async function sendTelegramPhotoPreview(
  chatId: number,
  imageUrls: string[],
  caption?: string,
  replyToMessageId?: number,
  tokenOverride?: string
): Promise<void> {
  const valid = Array.from(new Set(imageUrls.filter((u) => /^https?:\/\//i.test(u)))).slice(0, 4);
  if (valid.length === 0) return;
  const formattedCaption = caption ? formatTelegramHtml(caption).slice(0, 1000) : undefined;
  try {
    if (valid.length === 1) {
      await callTelegramApi(
        'sendPhoto',
        {
          chat_id: chatId,
          photo: valid[0],
          ...(formattedCaption ? { caption: formattedCaption, parse_mode: 'HTML' } : {}),
          ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {})
        },
        tokenOverride
      );
      return;
    }
    await callTelegramApi(
      'sendMediaGroup',
      {
        chat_id: chatId,
        media: valid.map((url, idx) => ({
          type: 'photo',
          media: url,
          ...(idx === 0 && formattedCaption ? { caption: formattedCaption, parse_mode: 'HTML' } : {})
        })),
        ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {})
      },
      tokenOverride
    );
  } catch (err) {
    console.warn('[telegram] photo preview send warning:', safeErrorMessage(err));
  }
}

function isActionExecutionPrompt(promptText: string): boolean {
  const text = promptText.trim();
  if (text.length < 8) return false;
  return /(عدل|عدلي|بدل|بدلي|جيب|جيبي|ابحث|حوس|حط|حطي|ارفع|ارفعي|اضف|أضف|زيد|زيدي|انشر|انشري|انشئ|أنشئ|اصنع|اصنعي|احذف|امسح|صور|صورة|تصاور|مقال|ارتيكل|كتبيه|اكتب|أطول|طول|تعديل|تحديث|سعر|قصر|موقع|غرداية|يزقن|photo|image|google|article|blog|modifier|changer|ajouter|publier|créer|update|edit|create|search|generate)/i.test(
    text
  );
}

const quickVoiceAckCache = new Map<'ar' | 'fr' | 'en', { buffer: Buffer; mimeType: string }>();

async function sendQuickVoiceAck(
  chatId: number,
  locale: 'ar' | 'fr' | 'en',
  replyToMessageId?: number,
  tokenOverride?: string
): Promise<void> {
  const ackPhrase =
    locale === 'fr'
      ? "Bien reçu Boss Amine, je m'en occupe tout de suite."
      : locale === 'en'
        ? 'Got it Boss Amine, working on it now.'
        : 'حاضر البوس أمين، راني نخدمها لك دوك.';

  try {
    let audio = quickVoiceAckCache.get(locale);
    if (!audio) {
      await callTelegramApi(
        'sendChatAction',
        {
          chat_id: chatId,
          action: 'record_voice'
        },
        tokenOverride
      ).catch(() => {});
      audio = await synthesizeSpeechWithGemini({
        text: ackPhrase,
        locale
      });
      if (audio?.buffer?.length) {
        quickVoiceAckCache.set(locale, audio);
      }
    }
    if (audio?.buffer?.length) {
      await sendTelegramAudio(chatId, audio.buffer, audio.mimeType, replyToMessageId, tokenOverride);
    }
  } catch (err) {
    console.warn('[telegram] quick voice ack skipped:', safeErrorMessage(err));
  }
}

async function sendTelegramAudio(
  chatId: number,
  audioBuffer: Buffer,
  mimeType: string,
  replyToMessageId?: number,
  tokenOverride?: string
): Promise<void> {
  if (!audioBuffer || audioBuffer.length === 0) {
    throw new Error('Generated audio buffer is empty');
  }
  const isOgg = mimeType.includes('ogg');
  const isMp3 = mimeType.includes('mp3') || mimeType.includes('mpeg');
  const ext = isOgg ? 'ogg' : isMp3 ? 'mp3' : 'wav';
  const useVoiceEndpoint = isOgg || isMp3;

  const formData = new FormData();
  formData.append('chat_id', String(chatId));
  if (replyToMessageId) {
    formData.append('reply_to_message_id', String(replyToMessageId));
  }

  const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
  if (useVoiceEndpoint) {
    formData.append('voice', blob, `amina-reply.${ext}`);
    await callTelegramApi('sendVoice', formData, tokenOverride);
    return;
  }

  formData.append('title', 'Amina Agent Reply');
  formData.append('performer', 'Amina Copilot');
  formData.append('audio', blob, `amina-reply.${ext}`);
  await callTelegramApi('sendAudio', formData, tokenOverride);
}

async function sendTelegramDocument(
  chatId: number,
  filename: string,
  content: string,
  caption?: string,
  replyToMessageId?: number,
  tokenOverride?: string
): Promise<void> {
  const formData = new FormData();
  formData.append('chat_id', String(chatId));
  if (replyToMessageId) {
    formData.append('reply_to_message_id', String(replyToMessageId));
  }
  if (caption) {
    formData.append('caption', caption.slice(0, 1000));
  }
  const cleanName = filename.replace(/[^a-zA-Z0-9._-]/g, '_') || 'output.txt';
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  formData.append('document', blob, cleanName);
  await callTelegramApi('sendDocument', formData, tokenOverride);
}

async function downloadTelegramFileById(
  fileId: string,
  fileSize?: number,
  fallbackMime: string = 'application/octet-stream',
  tokenOverride?: string
): Promise<{
  buffer: Buffer;
  mimeType: string;
}> {
  const token = tokenOverride || getTelegramBotToken();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is missing');
  }

  if (fileSize && fileSize > MAX_TELEGRAM_MEDIA_BYTES) {
    throw new Error('Telegram file exceeds 19MB limit');
  }

  const fileInfo = await callTelegramApi<{ file_path?: string; file_size?: number }>(
    'getFile',
    {
      file_id: fileId
    },
    token
  );

  if (!fileInfo.file_path) {
    throw new Error('Telegram file_path missing');
  }
  if (fileInfo.file_size && fileInfo.file_size > MAX_TELEGRAM_MEDIA_BYTES) {
    throw new Error('Telegram file exceeds 19MB limit');
  }

  const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;
  const res = await fetch(fileUrl, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) {
    throw new Error(`Failed to download Telegram file: ${res.status}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  return { buffer, mimeType: fallbackMime };
}

async function consumeActivePhotoBucketsForChat(
  chatId: number,
  botKey: string = 'default'
): Promise<{
  captions: string[];
  urls: string[];
}> {
  const prefix = `${botKey}:${chatId}:`;
  const matchingKeys = Array.from(photoBatchBuckets.keys()).filter((key) =>
    key.startsWith(prefix)
  );
  const captions: string[] = [];
  const urls: string[] = [];

  for (const key of matchingKeys) {
    const bucket = photoBatchBuckets.get(key);
    if (!bucket) continue;

    if (bucket.timer) {
      clearTimeout(bucket.timer);
      bucket.timer = null;
    }

    if (bucket.inflight > 0) {
      await new Promise<void>((resolve) => {
        bucket.waiters.push(resolve);
      });
    }

    captions.push(...bucket.captions);
    urls.push(...bucket.urls);
    photoBatchBuckets.delete(key);
  }

  // On serverless (Vercel), also wait for any in-flight distributed photo album uploads in Supabase
  if (isServerlessWebhookRuntime()) {
    try {
      const admin = createAdminClient();
      const scopePrefix = botKey === 'default' ? `${chatId}` : `${botKey}:${chatId}`;
      const itemPrefix = `telegram_batch_item:${scopePrefix}:%`;
      const waitStart = Date.now();

      while (Date.now() - waitStart < 12000) {
        const { data: pendingRows } = await admin
          .from('site_settings')
          .select('key, value')
          .like('key', itemPrefix);

        if (!pendingRows || pendingRows.length === 0) break;

        const nowMs = Date.now();
        const stillUploading = pendingRows.some((r) => {
          const val = (r.value || {}) as { status?: string; createdAtMs?: number };
          return val.status === 'uploading' && nowMs - Number(val.createdAtMs || 0) < 20000;
        });

        if (!stillUploading) {
          const ready = pendingRows
            .map((r) => ({
              key: r.key,
              val: (r.value || {}) as {
                status?: string;
                url?: string;
                caption?: string;
                messageId?: number;
              }
            }))
            .filter((x) => x.val.status === 'ready' && x.val.url)
            .sort((a, b) => Number(a.val.messageId || 0) - Number(b.val.messageId || 0));

          if (ready.length > 0) {
            const batchUrls = ready.map((x) => String(x.val.url));
            const batchCaps = ready.map((x) => String(x.val.caption || '').trim()).filter(Boolean);
            urls.push(...batchUrls);
            captions.push(...batchCaps);
            recordFreshUploadedPhotoBatch(chatId, batchUrls, {
              botKey,
              replaceStale: batchUrls.length >= 2
            });
            await Promise.all([
              admin.from('site_settings').delete().in('key', ready.map((x) => x.key)),
              flushTelegramSessionToDb(chatId, botKey)
            ]);
          }
          break;
        }

        await new Promise((r) => setTimeout(r, 600));
      }
    } catch {
      // non-fatal
    }
  }

  return { captions, urls };
}

async function executeAdminTurn(params: {
  profile?: TelegramBotProfile;
  chatId: number;
  userId?: number;
  replyToMessageId?: number;
  promptText: string;
  locale: 'ar' | 'fr' | 'en';
  imageUrls?: string[];
}): Promise<{ handled: boolean; reason?: string }> {
  const profile = params.profile || getDefaultBotProfile();
  const botKey = profile.botKey || 'default';
  const token = profile.botToken || getTelegramBotToken() || undefined;
  const isPublisherOnly = profile.agentMode === 'publisher_only';
  const isContidigitalOnly = profile.agentMode === 'contidigital_only';

  return enqueueChatTurn(params.chatId, botKey, async () => {
    try {
      const session = isServerlessWebhookRuntime()
        ? await hydrateTelegramSessionFromDb(params.chatId, botKey)
        : getTelegramSession(params.chatId, botKey);
      const userMsg: ModelMessage = { role: 'user', content: params.promptText };
      const nextMessages: ModelMessage[] = [...session.history, userMsg];
      const liveTurnImages = (params.imageUrls || []).filter((u) => /^https?:\/\//i.test(u)).slice(0, 6);
      const liveNextMessages: ModelMessage[] =
        liveTurnImages.length > 0
          ? [
              ...session.history,
              {
                role: 'user',
                content: [
                  { type: 'text', text: params.promptText },
                  ...liveTurnImages.map((u) => ({ type: 'image' as const, image: new URL(u) }))
                ]
              }
            ]
          : nextMessages;

      const noteParts: string[] = [];
      if (session.history.length === 0) {
        noteParts.push(
          'First turn of session: true (greet Boss Amine warmly by name "البوس أمين" / "Boss Amine" and ask how he is doing today)'
        );
      }
      if (session.summary) {
        noteParts.push(`Earlier conversation summary: ${session.summary}`);
      }
      if (session.uploadedPhotos.length > 0) {
        noteParts.push(
          `ACTIVE STAGED MEDIA (${session.uploadedPhotos.length} photos — when creating or updating a listing with these photos, attach ALL ${session.uploadedPhotos.length} URLs, NOT just one and NEVER pull older photos from history!): ${session.uploadedPhotos.join(', ')}`
        );
      }
      if (!isPublisherOnly && !isContidigitalOnly && session.lastItem) {
        noteParts.push(
          `Last created/focused item in memory: ${session.lastItem.kind} "${session.lastItem.title}" (id: ${session.lastItem.id}, slug: ${session.lastItem.slug})`
        );
      }

      const isTest = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
      if (!isTest && session.voiceOnly && isActionExecutionPrompt(params.promptText)) {
        await sendQuickVoiceAck(params.chatId, params.locale, params.replyToMessageId, token);
      }

      const actor = `telegram:${botKey}:${params.userId ?? params.chatId}`;
      const llmCandidates =
        Array.isArray(ADMIN_VOICE_LLM_FALLBACKS) && ADMIN_VOICE_LLM_FALLBACKS.length > 0
          ? ADMIN_VOICE_LLM_FALLBACKS
          : (['gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview', 'gemini-3.5-flash-lite'] as const);

      type TelegramAgentResult =
        | Awaited<ReturnType<ReturnType<typeof createAdminVoiceAgent>['generate']>>
        | Awaited<ReturnType<ReturnType<typeof createContidigitalOnlyAgent>['generate']>>
        | Awaited<ReturnType<ReturnType<typeof createPublisherOnlyAgent>['generate']>>;

      const resilient = await runWithSelfHealingRecovery<AgentResultLike>({
        models: llmCandidates,
        maxRecoveryAttempts: 2,
        runModelAttempt: async ({ modelId, attempt, recoveryInstruction }) => {
          const messagesForAttempt = recoveryInstruction
            ? [...liveNextMessages, { role: 'user' as const, content: recoveryInstruction }]
            : liveNextMessages;

          if (isContidigitalOnly) {
            const agent = createContidigitalOnlyAgent({
              defaultActor: actor,
              modelId
            });
            return (await agent.generate({
              messages: messagesForAttempt,
              options: {
                locale: params.locale,
                actor,
                chatId: params.chatId,
                stagedMediaUrls: session.uploadedPhotos,
                sessionNote: noteParts.join(' | ') || undefined
              }
            })) as unknown as AgentResultLike;
          }

          if (isPublisherOnly) {
            const agent = createPublisherOnlyAgent({
              defaultActor: actor,
              modelId,
              defaultWorkspaceId: profile.defaultWorkspaceId,
              workspaceLabel: profile.workspaceLabel,
              botKey,
              cloudinaryFolder: profile.cloudinaryFolder
            });
            return (await agent.generate({
              messages: messagesForAttempt,
              options: {
                locale: params.locale,
                actor,
                chatId: params.chatId,
                sessionNote: noteParts.join(' | ') || undefined,
                defaultWorkspaceId: profile.defaultWorkspaceId,
                workspaceLabel: profile.workspaceLabel
              }
            })) as unknown as AgentResultLike;
          }

          const agent =
            attempt === 1 && modelId === llmCandidates[0]
              ? createAdminVoiceAgent({
                  defaultActor: actor,
                  botKey,
                  defaultWorkspaceId: profile.defaultWorkspaceId,
                  workspaceLabel: profile.workspaceLabel,
                  strictWorkspace: profile.strictWorkspace
                })
              : createAdminVoiceAgent({
                  defaultActor: actor,
                  modelId,
                  botKey,
                  defaultWorkspaceId: profile.defaultWorkspaceId,
                  workspaceLabel: profile.workspaceLabel,
                  strictWorkspace: profile.strictWorkspace
                });

          return (await agent.generate({
            messages: messagesForAttempt,
            options: {
              locale: params.locale,
              actor,
              chatId: params.chatId,
              defaultWorkspaceId: profile.defaultWorkspaceId,
              stagedMediaUrls: session.uploadedPhotos,
              sessionNote: noteParts.join(' | ') || undefined
            }
          })) as unknown as AgentResultLike;
        },
        onModelUsage: ({ modelId, status, latencyMs, usage }) => {
          recordAiUsage({
            service: 'llm',
            provider: 'gemini',
            model: modelId,
            status,
            inputTokens: usage?.inputTokens,
            outputTokens: usage?.outputTokens,
            latencyMs
          });
        }
      });

      const result = resilient.result as unknown as TelegramAgentResult;

      const rawReply = (result.text || '').trim() || 'تم تنفيذ الطلب.';
      const telegramText = formatReplyForTelegram(rawReply);

      let updatedPhotos = session.uploadedPhotos;
      let updatedLastItem: FocusedListingSummary | null = session.lastItem;
      const previewLinkLines: string[] = [];
      const previewButtons: Array<Array<{ text: string; url: string }>> = [];
      const resultPhotoUrls: string[] = [];
      const deliverableTexts: Array<{ title?: string; text: string }> = [];
      const deliverableDocs: Array<{ filename: string; text: string; title?: string }> = [];
      const structuredCardsMap = new Map<string, StructuredTelegramCard>();
      let deliverableReplyMode: 'auto' | 'voice_and_text' | 'text_only' | 'voice_only' = 'auto';
      let requestedUsageTab: UsageTab | null = null;

      // Update persistent memory based on executed tool outputs
      for (const step of result.steps || []) {
        for (const tr of step.toolResults || []) {
          const output = tr.output as Record<string, unknown> | undefined;
          if (!output || output.ok !== true) continue;

          if (tr.toolName === 'showUsageDashboard' && output.showUsageMenu === true) {
            requestedUsageTab = (output.tab as UsageTab) || 'overview';
          } else if (tr.toolName === 'deliverOutput' && output.deliverable === true) {
            const rm = output.replyMode;
            if (rm === 'text_only' || rm === 'voice_and_text' || rm === 'voice_only') {
              deliverableReplyMode = rm;
            }
            if (Array.isArray(output.items)) {
              for (const rawItem of output.items) {
                if (!rawItem || typeof rawItem !== 'object') continue;
                const item = rawItem as {
                  kind?: string;
                  title?: string;
                  text?: string;
                  imageUrls?: string[];
                  filename?: string;
                };
                if (item.kind === 'image' && Array.isArray(item.imageUrls)) {
                  for (const u of item.imageUrls) {
                    if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
                      resultPhotoUrls.push(u);
                    }
                  }
                } else if (item.kind === 'text' && typeof item.text === 'string' && item.text.trim()) {
                  deliverableTexts.push({ title: item.title, text: item.text.trim() });
                } else if (item.kind === 'document' && typeof item.text === 'string' && item.text.trim()) {
                  deliverableDocs.push({
                    filename: item.filename || 'deliverable.md',
                    text: item.text,
                    title: item.title
                  });
                }
              }
            }
          } else if (tr.toolName === 'createAdminListing' || tr.toolName === 'updateAdminListing') {
            if (tr.toolName === 'createAdminListing') {
              updatedPhotos = [];
            } else if (updatedPhotos.length > 0 && Array.isArray(output.imageUrls)) {
              const attached = new Set((output.imageUrls as unknown[]).map(String));
              if (updatedPhotos.some((u) => attached.has(u))) {
                updatedPhotos = [];
              }
            }
            updatedLastItem = {
              kind: output.kind as AdminCreatableKind,
              id: String(output.id || ''),
              slug: String(output.slug || ''),
              title: String(output.title || '')
            };
            if (Array.isArray(output.imageUrls)) {
              for (const u of output.imageUrls) {
                if (typeof u === 'string' && /^https?:\/\//i.test(u)) resultPhotoUrls.push(u);
              }
            }
            const pubLink = output.publicPreviewUrl || output.publicUrl;
            const admLink = output.adminPreviewUrl || output.adminUrl;
            if (pubLink) previewLinkLines.push(`معاينة العرض: ${String(pubLink)}`);
            if (admLink) previewLinkLines.push(`تعديل في الإدارة: ${String(admLink)}`);
            const btnRow: Array<{ text: string; url: string }> = [];
            if (typeof pubLink === 'string' && /^https:\/\//i.test(pubLink)) {
              btnRow.push({ text: 'معاينة الصفحة الحية', url: pubLink });
            }
            if (typeof admLink === 'string' && /^https:\/\//i.test(admLink)) {
              btnRow.push({ text: 'تعديل في الإدارة', url: admLink });
            }
            if (btnRow.length > 0) previewButtons.push(btnRow);
          } else if (tr.toolName === 'searchWebImages' || tr.toolName === 'generateAiImages') {
            if (Array.isArray(output.imageUrls)) {
              const urls = (output.imageUrls as unknown[]).filter(
                (u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u)
              );
              resultPhotoUrls.push(...urls);
              updatedPhotos = Array.from(new Set([...updatedPhotos, ...urls]));
            }
          } else if (tr.toolName === 'getListingDetails') {
            updatedLastItem = {
              kind: output.kind as AdminCreatableKind,
              id: String(output.id || ''),
              slug: String(output.slug || ''),
              title: String(output.titleLocalized || '')
            };
          } else if (tr.toolName === 'deleteAdminListing') {
            if (updatedLastItem && updatedLastItem.id === String(output.id || '')) {
              updatedLastItem = null;
            }
          } else if (tr.toolName === 'addPhotosToListing') {
            updatedPhotos = [];
            if (Array.isArray(output.imageUrls)) {
              for (const u of output.imageUrls) {
                if (typeof u === 'string' && /^https?:\/\//i.test(u)) resultPhotoUrls.push(u);
              }
            }
          } else if (
            tr.toolName === 'contiAnalyzeAndPublishCustomerProofs' ||
            tr.toolName === 'contiRecordOfflineSale'
          ) {
            updatedPhotos = [];
            if (typeof output.proofsPageUrl === 'string' && /^https:\/\//i.test(output.proofsPageUrl)) {
              previewLinkLines.push(`معرض الإثباتات: ${output.proofsPageUrl}`);
              previewButtons.push([{ text: 'معاينة معرض الإثباتات', url: output.proofsPageUrl }]);
            }
            if (typeof output.adminProofsUrl === 'string' && /^https:\/\//i.test(output.adminProofsUrl)) {
              previewLinkLines.push(`إدارة الإثباتات: ${output.adminProofsUrl}`);
            }
          } else if (tr.toolName === 'contiSearchAndCompareSuppliers') {
            const toolInput = (tr as { input?: Record<string, unknown> }).input;
            const query =
              typeof output.query === 'string'
                ? output.query
                : typeof toolInput?.query === 'string'
                  ? toolInput.query
                  : '';
            structuredCardsMap.set(
              `sup:${query.toLowerCase()}`,
              buildContidigitalSupplierCard(
                output as unknown as ContidigitalSupplierSearchOutput,
                'best',
                query
              )
            );
          } else if (
            tr.toolName === 'contiManageProductsAndStock' &&
            Array.isArray(output.products)
          ) {
            const toolInput = (tr as { input?: Record<string, unknown> }).input;
            const query = typeof toolInput?.query === 'string' ? toolInput.query : '';
            const mode: ProductCardMode = toolInput?.lowStockOnly === true ? 'low' : 'all';
            structuredCardsMap.set(
              `prod:${mode}:${query.toLowerCase()}`,
              buildContidigitalProductCard(
                output as unknown as ContidigitalProductListOutput,
                mode,
                query
              )
            );
          } else if (
            tr.toolName === 'publishToFacebookGroups' ||
            tr.toolName === 'publishToSocialMedia' ||
            tr.toolName === 'startPublisherAutoComments' ||
            tr.toolName === 'waitForPublisherResult' ||
            tr.toolName === 'addOrImportFacebookGroups' ||
            tr.toolName === 'browserScreenshot' ||
            tr.toolName === 'browserInspectAndAct' ||
            tr.toolName === 'browserTabsAndNavigate' ||
            tr.toolName === 'manageFbliveWorkspaceAndCampaign' ||
            tr.toolName === 'fbliveMarketplaceControl' ||
            tr.toolName === 'fbliveGoogleFlowAndMontage' ||
            tr.toolName === 'fbliveWhatsAppControl' ||
            tr.toolName === 'fbliveMobileDeviceControl' ||
            tr.toolName === 'fbliveRawApi' ||
            tr.toolName === 'openPlatformAnalyticsDashboard' ||
            tr.toolName === 'delegateToSocialAnalyticsAgent' ||
            tr.toolName === 'openAllPlatformsForMonitoring' ||
            tr.toolName === 'checkPlatformNotificationsAndComments' ||
            tr.toolName === 'replyToSocialCommentInBrowser' ||
            tr.toolName === 'prepareOrEditPlatformBio' ||
            tr.toolName === 'delegateToSocialPageManagerAgent'
          ) {
            if (
              tr.toolName === 'publishToFacebookGroups' ||
              tr.toolName === 'publishToSocialMedia'
            ) {
              updatedPhotos = [];
            }
            const shot = output.proofScreenshotUrl || output.screenshotUrl;
            if (typeof shot === 'string' && /^https?:\/\//i.test(shot)) {
              resultPhotoUrls.push(shot);
            }
            if (Array.isArray(output.screenshots)) {
              for (const s of output.screenshots) {
                if (typeof s === 'string' && /^https?:\/\//i.test(s)) {
                  resultPhotoUrls.push(s);
                }
              }
            }
            if (Array.isArray(output.deliverables)) {
              for (const rawDel of output.deliverables) {
                if (!rawDel || typeof rawDel !== 'object') continue;
                const d = rawDel as {
                  kind?: string;
                  title?: string;
                  text?: string;
                  imageUrls?: string[];
                  filename?: string;
                };
                if (d.kind === 'image' && Array.isArray(d.imageUrls)) {
                  for (const u of d.imageUrls) {
                    if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
                      resultPhotoUrls.push(u);
                    }
                  }
                } else if (d.kind === 'text' && typeof d.text === 'string' && d.text.trim()) {
                  deliverableTexts.push({ title: d.title, text: d.text.trim() });
                } else if (d.kind === 'document' && typeof d.text === 'string' && d.text.trim()) {
                  deliverableDocs.push({
                    filename: d.filename || 'analytics-report.md',
                    text: d.text,
                    title: d.title
                  });
                }
              }
            }
            if (Array.isArray(output.proofUrls)) {
              for (const u of output.proofUrls) {
                if (typeof u === 'string' && /^https?:\/\//i.test(u)) {
                  previewLinkLines.push(`رابط الدليل: ${u}`);
                  if (/^https:\/\//i.test(u) && previewButtons.length < 3) {
                    previewButtons.push([{ text: 'معاينة المنشور / الدليل', url: u }]);
                  }
                }
              }
            }
            if (
              typeof output.url === 'string' &&
              /^https?:\/\//i.test(output.url) &&
              !/about:blank/i.test(output.url)
            ) {
              previewLinkLines.push(`صفحة المتصفح: ${output.url}`);
              if (/^https:\/\//i.test(output.url) && previewButtons.length === 0) {
                previewButtons.push([{ text: 'فتح الصفحة', url: output.url }]);
              }
            }
          }
        }
      }

      // Also extract any direct URLs the LLM accidentally wrote in rawReply so they are sent
      // purely as direct clickable links/buttons and NEVER read aloud by TTS.
      const seenDirectLinks = new Set(
        previewLinkLines.flatMap((line) => line.match(/https?:\/\/[^\s)\]]+/gi) || [])
      );
      const replyUrls = rawReply.match(/https?:\/\/[^\s)\]]+/gi) || [];
      for (const rawUrl of replyUrls) {
        const cleanUrl = rawUrl.replace(/[.,!?،]+$/, '');
        if (!seenDirectLinks.has(cleanUrl)) {
          seenDirectLinks.add(cleanUrl);
          previewLinkLines.push(cleanUrl);
          if (/^https:\/\//i.test(cleanUrl) && previewButtons.length === 0) {
            previewButtons.push([{ text: 'فتح الرابط المباشر', url: cleanUrl }]);
          }
        }
      }

      const uniqueLinkLines = Array.from(new Set(previewLinkLines));
      const uniquePreviewPhotos = Array.from(new Set(resultPhotoUrls)).slice(0, 4);
      const previewReplyMarkup =
        previewButtons.length > 0 ? { inline_keyboard: previewButtons.slice(-2) } : undefined;

      const assistantMsg: ModelMessage = { role: 'assistant', content: rawReply };
      saveTelegramSession(
        params.chatId,
        {
          history: [...nextMessages, assistantMsg],
          uploadedPhotos: updatedPhotos,
          ...(updatedPhotos.length === 0 ? { latestPhotoBatch: [] } : {}),
          lastItem: updatedLastItem
        },
        botKey
      );
      await Promise.all([
        flushTelegramSessionToDb(params.chatId, botKey),
        flushAiUsageToDb()
      ]);

      const structuredCards = Array.from(structuredCardsMap.values());
      const sendStructuredCardsHelper = async () => {
        for (const card of structuredCards) {
          await sendTelegramText(
            params.chatId,
            card.text,
            params.replyToMessageId,
            card.replyMarkup as unknown as Record<string, unknown>,
            token
          );
        }
      };

      const wantsVoice =
        deliverableReplyMode === 'text_only'
          ? false
          : deliverableReplyMode === 'voice_only' || deliverableReplyMode === 'voice_and_text'
            ? true
            : session.voiceOnly;

      const sendDeliverablesHelper = async () => {
        if (uniquePreviewPhotos.length > 0) {
          await sendTelegramPhotoPreview(
            params.chatId,
            uniquePreviewPhotos,
            updatedLastItem?.title
              ? `معاينة الصور المحدثة: ${updatedLastItem.title}`
              : undefined,
            params.replyToMessageId,
            token
          );
        }
        for (const item of deliverableTexts) {
          const fullText = item.title
            ? `📌 <b>${item.title}</b>\n━━━━━━━━━━━━━━\n${item.text}`
            : item.text;
          const chunks = splitTelegramHtmlSafely(fullText, 3800);
          for (const chunk of chunks) {
            await sendTelegramText(
              params.chatId,
              chunk,
              params.replyToMessageId,
              undefined,
              token
            );
          }
        }
        for (const doc of deliverableDocs) {
          await sendTelegramDocument(
            params.chatId,
            doc.filename,
            doc.text,
            doc.title,
            params.replyToMessageId,
            token
          ).catch((err) => console.warn('[telegram] document send warning:', safeErrorMessage(err)));
        }
      };

      if (wantsVoice) {
        await callTelegramApi(
          'sendChatAction',
          {
            chat_id: params.chatId,
            action: 'record_voice'
          },
          token
        ).catch(() => {});

        const replyLocale = detectLanguageFromText(rawReply);
        try {
          const spokenInput =
            rawReply.length > 420 && deliverableTexts.length === 0
              ? `${rawReply.slice(0, 260)}... النص الكامل راهو لتحت البوس أمين.`
              : rawReply;
          const { buffer, mimeType } = await synthesizeSpeechWithGemini({
            text: spokenInput,
            locale: replyLocale
          });
          await sendTelegramAudio(params.chatId, buffer, mimeType, params.replyToMessageId, token);
          console.log(
            `[telegram:${botKey}] tx chat=${params.chatId} mode=voice mime=${mimeType} bytes=${buffer.length} locale=${replyLocale}`
          );
          await sendDeliverablesHelper();
          if (rawReply.length > 420 && deliverableTexts.length === 0) {
            await sendTelegramText(params.chatId, telegramText, params.replyToMessageId, undefined, token);
          }
          await sendStructuredCardsHelper();
          if (uniqueLinkLines.length > 0) {
            await sendTelegramText(
              params.chatId,
              formatTelegramLinkList(uniqueLinkLines),
              params.replyToMessageId,
              previewReplyMarkup,
              token
            );
          }
          if (requestedUsageTab) {
            const report = await buildUsageReportText(requestedUsageTab);
            await sendTelegramText(
              params.chatId,
              report,
              params.replyToMessageId,
              getUsageInlineKeyboard(),
              token
            );
          }
        } catch (ttsErr) {
          console.warn('[telegram] TTS fallback to text:', safeErrorMessage(ttsErr));
          await sendDeliverablesHelper();
          const fallbackMsg =
            uniqueLinkLines.length > 0
              ? `${telegramText}\n\n${formatTelegramLinkList(uniqueLinkLines)}`
              : telegramText;
          await sendTelegramText(params.chatId, fallbackMsg, params.replyToMessageId, previewReplyMarkup, token);
          await sendStructuredCardsHelper();
          if (requestedUsageTab) {
            const report = await buildUsageReportText(requestedUsageTab);
            await sendTelegramText(
              params.chatId,
              report,
              params.replyToMessageId,
              getUsageInlineKeyboard(),
              token
            );
          }
        }
      } else {
        await sendDeliverablesHelper();
        const msg =
          uniqueLinkLines.length > 0
            ? `${telegramText}\n\n${formatTelegramLinkList(uniqueLinkLines)}`
            : telegramText;
        await sendTelegramText(
          params.chatId,
          msg,
          params.replyToMessageId,
          requestedUsageTab ? getUsageInlineKeyboard() : previewReplyMarkup,
          token
        );
        await sendStructuredCardsHelper();
        console.log(`[telegram:${botKey}] tx chat=${params.chatId} mode=textOnly`);
      }

      return { handled: true };
    } catch (err) {
      console.error(`[telegram:${botKey}] agent execution error:`, safeErrorMessage(err));
      await sendTelegramText(
        params.chatId,
        'حدث خطأ أثناء تنفيذ الأمر، يرجى المحاولة لاحقاً.',
        params.replyToMessageId,
        undefined,
        token
      );
      return { handled: false, reason: 'agent_error' };
    }
  });
}

async function flushPhotoBucket(bucketKey: string): Promise<void> {
  const bucket = photoBatchBuckets.get(bucketKey);
  if (!bucket || bucket.inflight > 0) return;

  photoBatchBuckets.delete(bucketKey);
  if (bucket.urls.length === 0) return;

  const botKey = bucket.profile.botKey || 'default';
  const captionText = bucket.captions.join('\n').trim();
  const allPhotos = recordFreshUploadedPhotoBatch(bucket.chatId, bucket.urls, {
    botKey,
    replaceStale: bucket.urls.length >= 2
  });
  const locale = captionText ? detectLanguageFromText(captionText) : 'ar';

  const promptText = captionText
    ? `${captionText}\n[Uploaded ${bucket.urls.length} photo(s) now; total active batch (${allPhotos.length}): ${allPhotos.join(', ')}]`
    : bucket.profile.agentMode === 'contidigital_only'
      ? `تم إرسال ${bucket.urls.length} صور جديدة لمتجر CONTIDIGITAL (العدد الإجمالي: ${allPhotos.length}) بدون تفاصيل بعد — أكّد الاستلام واسأل البوس أمين عن اسم المنتج والسعر لتسجيلها أو تحليلها كإثباتات عملاء.\n[Active batch (${allPhotos.length}): ${allPhotos.join(', ')}]`
      : `تم إرسال ${bucket.urls.length} صور جديدة (العدد الإجمالي: ${allPhotos.length}) بدون وصف أو تفاصيل بعد (DO NOT publish or create a listing yet — confirm receipt of ALL ${allPhotos.length} photos and ask Boss Amine warmly for the missing details!).\n[Active batch (${allPhotos.length}): ${allPhotos.join(', ')}]`;

  await executeAdminTurn({
    profile: bucket.profile,
    chatId: bucket.chatId,
    userId: bucket.userId,
    replyToMessageId: bucket.firstMessageId,
    promptText,
    locale,
    imageUrls: bucket.urls
  });
}

export async function handleTelegramUpdate(
  update: TelegramUpdate,
  profileArg?: TelegramBotProfile
): Promise<{ handled: boolean; reason?: string }> {
  const profile = profileArg || getDefaultBotProfile();
  const botKey = profile.botKey || 'default';
  const token = profile.botToken || getTelegramBotToken() || undefined;
  const cloudinaryImageFolder = profile.cloudinaryFolder || 'ghaexplore/telegram';
  const cloudinaryVideoFolder = `${cloudinaryImageFolder}-videos`;

  if (isServerlessWebhookRuntime() && !trackUpdateIdOnce(update.update_id, botKey)) {
    return { handled: true, reason: 'duplicate_update_ignored' };
  }

  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat.id;
    const chatType = cq.message?.chat.type;
    const userId = cq.from?.id;

    if (
      !chatId ||
      userId === undefined ||
      chatType !== 'private' ||
      !isTelegramAdminAuthorized(chatId, userId, chatType)
    ) {
      await callTelegramApi(
        'answerCallbackQuery',
        {
          callback_query_id: cq.id,
          text: 'غير مصرح لك بهذا الإجراء.',
          show_alert: true
        },
        token
      ).catch(() => {});
      return {
        handled: false,
        reason: chatType !== 'private' ? 'non_private_chat_rejected' : 'unauthorized_callback'
      };
    }

    await hydrateAiUsageFromDb();

    const data = (cq.data || '').trim();
    if (data === 'noop') {
      await callTelegramApi('answerCallbackQuery', { callback_query_id: cq.id }, token).catch(() => {});
      return { handled: true, reason: 'noop' };
    }

    if (data.startsWith('gsearch:')) {
      if (profile.agentMode !== 'contidigital_only') {
        await callTelegramApi(
          'answerCallbackQuery',
          { callback_query_id: cq.id, text: 'مخصص لمتجر CONTIDIGITAL فقط.' },
          token
        ).catch(() => {});
        return { handled: false, reason: 'gsearch_wrong_bot' };
      }

      await callTelegramApi(
        'answerCallbackQuery',
        {
          callback_query_id: cq.id,
          text: data === 'gsearch:panel' ? 'لوحة البحث السريع...' : '🔍 جاري البحث في الموردين (بدون AI)...'
        },
        token
      ).catch(() => {});

      const res = await searchContidigitalZeroAi({ callbackData: data });
      if (!res.ok || !res.text) {
        await sendTelegramText(
          chatId,
          `❌ تعذر إتمام البحث الشامل: ${escapeTelegramCardHtml(res.error || 'خطأ غير معروف')}`,
          undefined,
          undefined,
          token
        );
        return { handled: true, reason: 'gsearch_error' };
      }

      const replyMarkup = res.reply_markup as unknown as Record<string, unknown> | undefined;
      if (cq.message?.message_id && data !== 'gsearch:panel') {
        await callTelegramApi(
          'editMessageText',
          {
            chat_id: chatId,
            message_id: cq.message.message_id,
            text: res.text.slice(0, 4000),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            ...(replyMarkup ? { reply_markup: replyMarkup } : {})
          },
          token
        ).catch(async (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/message is not modified/i.test(msg)) {
            await sendTelegramText(chatId, res.text!, undefined, replyMarkup, token);
          }
        });
      } else {
        await sendTelegramText(chatId, res.text, undefined, replyMarkup, token);
      }
      return { handled: true, reason: 'gsearch_ok' };
    }

    if (data.startsWith('usage:')) {
      const tabRaw = data.slice('usage:'.length);
      const validTabs: UsageTab[] = ['overview', 'models', 'tts', 'services', 'live_check'];
      const tab: UsageTab = validTabs.includes(tabRaw as UsageTab)
        ? (tabRaw as UsageTab)
        : 'overview';

      await callTelegramApi(
        'answerCallbackQuery',
        {
          callback_query_id: cq.id,
          text: tab === 'live_check' ? 'جار فحص الحصة الحية...' : 'تم التحديث'
        },
        token
      ).catch(() => {});

      const report = await buildUsageReportText(tab);
      if (cq.message?.message_id) {
        await callTelegramApi(
          'editMessageText',
          {
            chat_id: chatId,
            message_id: cq.message.message_id,
            text: formatTelegramHtml(report).slice(0, 4000),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: getUsageInlineKeyboard()
          },
          token
        ).catch(async (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/message is not modified/i.test(msg)) {
            await sendTelegramText(chatId, report, undefined, getUsageInlineKeyboard(), token);
          }
        });
      } else {
        await sendTelegramText(chatId, report, undefined, getUsageInlineKeyboard(), token);
      }
      await flushAiUsageToDb();
      return { handled: true, reason: `usage_tab:${tab}` };
    }

    if (data.startsWith('cd_sup:') || data.startsWith('cd_prod:')) {
      const parts = data.split(':');
      const kind = parts[0];
      const subMode = parts[1] || '';
      const query = parts.slice(2).join(':').trim();

      const updateCardMessage = async (card: StructuredTelegramCard) => {
        const replyMarkup = card.replyMarkup as unknown as Record<string, unknown>;
        if (cq.message?.message_id) {
          await callTelegramApi(
            'editMessageText',
            {
              chat_id: chatId,
              message_id: cq.message.message_id,
              text: formatTelegramHtml(card.text).slice(0, 4000),
              parse_mode: 'HTML',
              disable_web_page_preview: true,
              reply_markup: replyMarkup
            },
            token
          ).catch(async (err) => {
            const errMsg = err instanceof Error ? err.message : String(err);
            if (!/message is not modified/i.test(errMsg)) {
              await sendTelegramText(chatId, card.text, undefined, replyMarkup, token);
            }
          });
        } else {
          await sendTelegramText(chatId, card.text, undefined, replyMarkup, token);
        }
      };

      if (kind === 'cd_sup') {
        const validTabs: SupplierCardTab[] = ['best', 'local', 'all', 'bal', 'bots'];
        const tab: SupplierCardTab = validTabs.includes(subMode as SupplierCardTab)
          ? (subMode as SupplierCardTab)
          : 'best';

        await callTelegramApi(
          'answerCallbackQuery',
          { callback_query_id: cq.id, text: 'جارِ تحديث بيانات الموردين...' },
          token
        ).catch(() => {});

        const res = await searchContidigitalSuppliers(query);
        if (!res.ok) {
          await sendTelegramText(
            chatId,
            `⚠️ تعذر تحديث بيانات الموردين: ${res.error || 'خطأ غير معروف'}`,
            undefined,
            undefined,
            token
          );
          return { handled: true, reason: 'cd_sup_error' };
        }

        const card = buildContidigitalSupplierCard(
          res as unknown as ContidigitalSupplierSearchOutput,
          tab,
          query
        );
        await updateCardMessage(card);
        return { handled: true, reason: `cd_sup:${tab}` };
      }

      const mode: ProductCardMode = subMode === 'low' ? 'low' : 'all';
      await callTelegramApi(
        'answerCallbackQuery',
        { callback_query_id: cq.id, text: 'جارِ تحديث منتجات المتجر...' },
        token
      ).catch(() => {});

      const res = await listContidigitalProducts({
        query: query || undefined,
        lowStockOnly: mode === 'low',
        limit: 25
      });
      if (!res.ok) {
        await sendTelegramText(
          chatId,
          `⚠️ تعذر تحديث المنتجات: ${res.error || 'خطأ غير معروف'}`,
          undefined,
          undefined,
          token
        );
        return { handled: true, reason: 'cd_prod_error' };
      }

      const card = buildContidigitalProductCard(
        res as unknown as ContidigitalProductListOutput,
        mode,
        query
      );
      await updateCardMessage(card);
      return { handled: true, reason: `cd_prod:${mode}` };
    }

    if (
      data.startsWith('approve:') ||
      data.startsWith('reject:') ||
      data.startsWith('deliver:')
    ) {
      const colonIdx = data.indexOf(':');
      const verb = data.slice(0, colonIdx);
      const targetId = data.slice(colonIdx + 1).trim();

      const action =
        verb === 'approve'
          ? 'approve_payment'
          : verb === 'reject'
            ? 'reject_payment'
            : 'auto_deliver';

      await callTelegramApi(
        'answerCallbackQuery',
        {
          callback_query_id: cq.id,
          text:
            action === 'approve_payment'
              ? 'جارِ قبول الدفع...'
              : action === 'reject_payment'
                ? 'جارِ رفض الدفع...'
                : 'جارِ تنفيذ التسليم التلقائي...'
        },
        token
      ).catch(() => {});

      const res = (await mutateContidigitalOrder({
        action,
        orderIdOrNumber: targetId
      })) as { ok?: boolean; error?: string; orderNumber?: string; message?: string };

      const siteUrl = (getContidigitalConfig().siteUrl || 'https://www.contidigital.online').replace(/\/+$/, '');
      if (!res?.ok) {
        await sendTelegramText(
          chatId,
          `⚠️ تعذر تنفيذ الإجراء على <code>${escapeTelegramCardHtml(targetId)}</code>:\n${escapeTelegramCardHtml(res?.error || res?.message || 'خطأ غير معروف')}`,
          undefined,
          { inline_keyboard: [[{ text: '🌐 فتح الطلب بالموقع', url: `${siteUrl}/idara/orders` }]] },
          token
        );
        return { handled: true, reason: `order_cb_error:${verb}` };
      }

      const label =
        action === 'approve_payment'
          ? '✅ <b>تم قبول الدفع بنجاح</b>'
          : action === 'reject_payment'
            ? '❌ <b>تم رفض إثبات الدفع</b>'
            : '📦 <b>تمت محاولة/تنفيذ التسليم التلقائي</b>';
      const detail = res.message ? `\n<blockquote>${escapeTelegramCardHtml(res.message)}</blockquote>` : '';

      await sendTelegramText(
        chatId,
        `${label}\n🆔 الطلب: <code>${escapeTelegramCardHtml(res.orderNumber || targetId)}</code>${detail}`,
        undefined,
        { inline_keyboard: [[{ text: '🌐 فتح المحادثات', url: `${siteUrl}/idara/chats` }]] },
        token
      );
      return { handled: true, reason: `order_cb:${verb}` };
    }

    if (data.startsWith('cd_chat:')) {
      const parts = data.split(':');
      const sub = parts[1] || 'read';
      const orderId = parts.slice(2).join(':').trim();

      await callTelegramApi(
        'answerCallbackQuery',
        { callback_query_id: cq.id, text: 'جارِ جلب تفاصيل المحادثة...' },
        token
      ).catch(() => {});

      const res = (await readContidigitalChat(orderId)) as {
        ok?: boolean;
        error?: string;
        order?: {
          orderNumber?: string;
          product?: string;
          offer?: string;
          customerName?: string;
          customerPhone?: string;
          totalDzd?: number;
          status?: string;
          paymentStatus?: string;
          deliveredPayload?: string | null;
        };
        messages?: Array<{ sender?: string; body?: string; createdAt?: string }>;
      };

      if (!res?.ok || !res.order) {
        await sendTelegramText(
          chatId,
          `⚠️ تعذر قراءة المحادثة: ${escapeTelegramCardHtml(res?.error || 'الطلب غير موجود')}`,
          undefined,
          undefined,
          token
        );
        return { handled: true, reason: 'cd_chat_error' };
      }

      const o = res.order;
      const siteUrl = (getContidigitalConfig().siteUrl || 'https://www.contidigital.online').replace(/\/+$/, '');
      const msgs = Array.isArray(res.messages) ? res.messages.slice(-8) : [];
      const historyLines = msgs.map((m) => {
        const isStaff = m.sender === 'admin' || m.sender === 'admin_internal_note';
        const who = isStaff ? '🛡️ <b>الإدارة</b>' : '👤 <b>الزبون</b>';
        return `${who}: ${escapeTelegramCardHtml((m.body || '').slice(0, 260))}`;
      });

      const header = [
        sub === 'order' ? '📦 <b>تفاصيل الطلب</b>' : '💬 <b>محادثة الطلب الكاملة</b>',
        '━━━━━━━━━━━━━━',
        `🆔 <b>الطلب:</b> <code>${escapeTelegramCardHtml(o.orderNumber || orderId)}</code>`,
        `📦 <b>المنتج:</b> ${escapeTelegramCardHtml(o.product || '—')} (${escapeTelegramCardHtml(o.offer || '')})`,
        `👤 <b>الزبون:</b> ${escapeTelegramCardHtml(o.customerName || 'زبون')}${o.customerPhone ? ` · <code>${escapeTelegramCardHtml(o.customerPhone)}</code>` : ''}`,
        `💰 <b>المبلغ:</b> <code>${Number(o.totalDzd ?? 0).toLocaleString()} DA</code> · الحالة: <code>${escapeTelegramCardHtml(o.status || '')}</code> / <code>${escapeTelegramCardHtml(o.paymentStatus || '')}</code>`,
      ].join('\n');

      const lastCustomerMsg =
        [...msgs].reverse().find((m) => m.sender !== 'admin' && m.sender !== 'admin_internal_note')?.body || '';
      const bodyBlock =
        sub === 'ai'
          ? `${lastCustomerMsg ? `\n\n👤 <b>آخر رسالة للزبون:</b>\n<blockquote>${escapeTelegramCardHtml(lastCustomerMsg.slice(0, 300))}</blockquote>` : ''}\n\n🤖 <b>للرد عبر أمينة اكتب أو انقر للنسخ:</b>\n<code>رد على ${escapeTelegramCardHtml(o.orderNumber || orderId)} وقل له: </code>`
          : `\n\n<blockquote>${historyLines.length > 0 ? historyLines.join('\n\n') : 'لا توجد رسائل بعد.'}</blockquote>\n\n<i>للرد على الزبون اكتب:</i> <code>رد على ${escapeTelegramCardHtml(o.orderNumber || orderId)} ...</code>`;

      await sendTelegramText(
        chatId,
        `${header}${bodyBlock}`,
        undefined,
        {
          inline_keyboard: [
            [
              { text: '📦 تسليم تلقائي', callback_data: `deliver:${orderId}` },
              { text: '🔄 تحديث المحادثة', callback_data: `cd_chat:read:${orderId}` }
            ],
            [{ text: '🌐 فتح بالموقع', url: `${siteUrl}/idara/chats` }]
          ]
        },
        token
      );
      return { handled: true, reason: `cd_chat:${sub}` };
    }

    if (data.startsWith('ai_mgr:')) {
      const action = data.split(':')[1] || 'status';
      const siteUrl = (getContidigitalConfig().siteUrl || 'https://www.contidigital.online').replace(/\/+$/, '');
      if (action === 'run') {
        await callTelegramApi(
          'answerCallbackQuery',
          { callback_query_id: cq.id, text: '🤖 جاري تشغيل مسير المنتجات الذكي...' },
          token
        ).catch(() => {});
        const res = (await mutateContidigitalAiManager({ action: 'run', dryRun: false })) as {
          ok?: boolean;
          error?: string;
          run?: {
            familiesScanned?: number;
            offersUpdated?: number;
            offersCreated?: number;
            descriptionsUpdated?: number;
            imagesGenerated?: number;
          };
        };
        if (!res.ok) {
          await sendTelegramText(
            chatId,
            `❌ تعذر تشغيل مسير المنتجات: ${escapeTelegramCardHtml(res.error || 'خطأ غير معروف')}`,
            undefined,
            undefined,
            token
          );
          return { handled: true, reason: 'ai_mgr_run_error' };
        }
        const r = res.run || {};
        await sendTelegramText(
          chatId,
          [
            '✅ <b>تم تشغيل مسير المنتجات الذكي بنجاح</b>',
            '━━━━━━━━━━━━━━',
            `🧩 <b>العائلات:</b> ${r.familiesScanned ?? 0}`,
            `💰 <b>عروض محدثة:</b> ${r.offersUpdated ?? 0} | <b>عروض مضافة:</b> ${r.offersCreated ?? 0}`,
            `📝 <b>أوصاف 3 لغات:</b> ${r.descriptionsUpdated ?? 0} | 🖼 <b>صور AI:</b> ${r.imagesGenerated ?? 0}`,
          ].join('\n'),
          undefined,
          {
            inline_keyboard: [
              [
                { text: '🔄 تشغيل مجدداً', callback_data: 'ai_mgr:run' },
                { text: '📊 الحالة', callback_data: 'ai_mgr:status' }
              ],
              [{ text: '🌐 فتح لوحة المسير', url: `${siteUrl}/idara/ai-manager` }]
            ]
          },
          token
        );
        return { handled: true, reason: 'ai_mgr_run' };
      }

      await callTelegramApi(
        'answerCallbackQuery',
        { callback_query_id: cq.id, text: '📊 جاري جلب حالة مسير المنتجات...' },
        token
      ).catch(() => {});
      const st = (await fetchContidigitalAiManager()) as {
        ok?: boolean;
        error?: string;
        config?: { enabled?: boolean; intervalHours?: number; profitMarginPercent?: number };
        lastRun?: {
          finishedAt?: string;
          familiesScanned?: number;
          offersUpdated?: number;
          offersCreated?: number;
          descriptionsUpdated?: number;
          imagesGenerated?: number;
        } | null;
      };
      if (!st.ok) {
        await sendTelegramText(
          chatId,
          `❌ تعذر جلب الحالة: ${escapeTelegramCardHtml(st.error || 'خطأ')}`,
          undefined,
          undefined,
          token
        );
        return { handled: true, reason: 'ai_mgr_status_error' };
      }
      const cfg = st.config || {};
      const last = st.lastRun;
      await sendTelegramText(
        chatId,
        [
          '🤖 <b>حالة مسير المنتجات بالذكاء الاصطناعي</b>',
          '━━━━━━━━━━━━━━',
          `⏱ <b>التحديث التلقائي:</b> ${cfg.enabled ? `كل ${cfg.intervalHours ?? 5} ساعات` : 'متوقف'}`,
          `💹 <b>هامش الربح:</b> +${cfg.profitMarginPercent ?? 40}%`,
          last
            ? `📊 <b>آخر تشغيل:</b> ${last.offersUpdated ?? 0} محدث · ${last.offersCreated ?? 0} جديد · ${last.descriptionsUpdated ?? 0} وصف · ${last.imagesGenerated ?? 0} صورة`
            : '📊 لم يتم التشغيل بعد.',
        ].join('\n'),
        undefined,
        {
          inline_keyboard: [
            [{ text: '🔄 تشغيل التحديث الآن', callback_data: 'ai_mgr:run' }],
            [{ text: '🌐 فتح لوحة مسير المنتجات AI', url: `${siteUrl}/idara/ai-manager` }]
          ]
        },
        token
      );
      return { handled: true, reason: 'ai_mgr_status' };
    }

    await callTelegramApi('answerCallbackQuery', { callback_query_id: cq.id }, token).catch(() => {});
    return { handled: true, reason: 'callback_noop' };
  }

  const message = update.message;
  if (!message || message.from?.is_bot) {
    return { handled: false, reason: 'no_user_message' };
  }

  const chatId = message.chat.id;
  const chatType = message.chat.type;
  const userId = message.from?.id;
  const rawText = (message.text || '').trim();

  if (chatType !== 'private') {
    return { handled: false, reason: 'non_private_chat_rejected' };
  }

  if (userId === undefined || !isTelegramAdminAuthorized(chatId, userId, chatType)) {
    if (rawText === '/myid' || rawText === '/id') {
      await sendTelegramText(
        chatId,
        `معرف محادثتك على تيليغرام (Chat ID): ${chatId}`,
        message.message_id,
        undefined,
        token
      );
      return { handled: true, reason: 'myid' };
    }
    await sendTelegramText(
      chatId,
      'غير مصرح لك بالوصول لهذا الوكيل.',
      message.message_id,
      undefined,
      token
    );
    return { handled: false, reason: 'unauthorized' };
  }

  if (rawText === '/myid' || rawText === '/id') {
    await sendTelegramText(
      chatId,
      `معرف محادثتك على تيليغرام (Chat ID): ${chatId}`,
      message.message_id,
      undefined,
      token
    );
    return { handled: true, reason: 'myid' };
  }

  await Promise.all([hydrateTelegramSessionFromDb(chatId, botKey), hydrateAiUsageFromDb()]);

  if (rawText === '/start' || rawText === '/menu') {
    const startMsg =
      profile.welcomeText ||
      (profile.agentMode === 'publisher_only'
        ? [
            `📣 <b>وكيل النشر المستقل — ${profile.workspaceLabel || 'abride'}</b>`,
            '━━━━━━━━━━━━━━',
            'أهلاً <b>البوس أمين</b>، وش راك؟',
            `مخصص حصرياً لمشروع <b>${profile.workspaceLabel || 'abride'}</b> فقط:`,
            '▫️ النشر في مجموعات فيسبوك والتعليقات التلقائية',
            '▫️ نشر الريلز والمنشورات على تيك توك وإنستغرام وفيسبوك',
            '▫️ التحكم الكامل في متصفح المشروع وتحليلات الصفحات',
            '',
            '<blockquote>أرسل صورك أو فيديوهاتك أو أوامرك بالصوت أو النص · الأوامر: <code>/usage</code> · <code>/voice</code> · <code>/reset</code></blockquote>'
          ].join('\n')
        : [
            '🌴 <b>مساعدة GHAEXPLORE والنشر — أمينة</b>',
            '━━━━━━━━━━━━━━',
            'أهلاً <b>البوس أمين</b>، وش راك؟',
            'أسمع صوتك بالدارجة أو العربية أو الفرنسية وأنفذ طلباتك بالصوت والنص.',
            '<blockquote>الأوامر السريعة: <code>/usage</code> · <code>/voice</code> · <code>/reset</code></blockquote>'
          ].join('\n'));
    const startMarkup =
      profile.agentMode === 'contidigital_only'
        ? {
            inline_keyboard: [
              [{ text: '🔍 بحث شامل في الموردين (بدون AI)', callback_data: 'gsearch:panel' }],
              ...getUsageInlineKeyboard().inline_keyboard
            ]
          }
        : getUsageInlineKeyboard();
    await sendTelegramText(
      chatId,
      startMsg,
      message.message_id,
      startMarkup,
      token
    );
    return { handled: true, reason: 'start' };
  }

  if (rawText === '/usage' || rawText === '/stats' || rawText === '/quota') {
    const report = await buildUsageReportText('overview');
    await sendTelegramText(chatId, report, message.message_id, getUsageInlineKeyboard(), token);
    await flushAiUsageToDb();
    return { handled: true, reason: 'usage_menu' };
  }

  if (rawText === '/reset' || rawText === '/clear') {
    await consumeActivePhotoBucketsForChat(chatId, botKey);
    resetTelegramSession(chatId, botKey);
    await flushTelegramSessionToDb(chatId, botKey);
    await sendTelegramText(
      chatId,
      'تم بدء محادثة جديدة ومسح السياق والوسائط المؤقتة.',
      message.message_id,
      undefined,
      token
    );
    return { handled: true, reason: 'reset' };
  }

  if (
    profile.agentMode === 'contidigital_only' &&
    (/^\/(?:search|find|بحث)(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText) ||
      /^\/s(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(rawText))
  ) {
    const queryArg = rawText.replace(/^\/(?:search|s|find|بحث)(?:@[a-zA-Z0-9_]+)?\s*/i, '').trim();
    const loadingMsgId = queryArg
      ? await sendTelegramText(
          chatId,
          '🔍 <i>جاري استخراج الكلمة والبحث الشامل في جميع الموردين (بدون AI)...</i>',
          message.message_id,
          undefined,
          token
        )
      : undefined;

    const res = await searchContidigitalZeroAi({
      ...(queryArg ? { query: rawText, page: 0 } : { callbackData: 'panel' })
    });

    if (!res.ok || !res.text) {
      const errText = `❌ حدث خطأ أثناء البحث الشامل: ${escapeTelegramCardHtml(res.error || 'خطأ غير معروف')}`;
      if (loadingMsgId) {
        await callTelegramApi(
          'editMessageText',
          { chat_id: chatId, message_id: loadingMsgId, text: errText, parse_mode: 'HTML' },
          token
        ).catch(() => sendTelegramText(chatId, errText, message.message_id, undefined, token));
      } else {
        await sendTelegramText(chatId, errText, message.message_id, undefined, token);
      }
      return { handled: true, reason: 'zero_ai_search_error' };
    }

    const replyMarkup = res.reply_markup as unknown as Record<string, unknown> | undefined;
    if (loadingMsgId) {
      await callTelegramApi(
        'editMessageText',
        {
          chat_id: chatId,
          message_id: loadingMsgId,
          text: res.text.slice(0, 4000),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {})
        },
        token
      ).catch(async () => {
        await sendTelegramText(chatId, res.text!, undefined, replyMarkup, token);
      });
    } else {
      await sendTelegramText(chatId, res.text, message.message_id, replyMarkup, token);
    }
    return { handled: true, reason: queryArg ? 'zero_ai_search' : 'zero_ai_search_panel' };
  }

  if (rawText === '/voice') {
    const current = getTelegramSession(chatId, botKey);
    const nextVoiceOnly = !current.voiceOnly;
    saveTelegramSession(chatId, { voiceOnly: nextVoiceOnly }, botKey);
    await flushTelegramSessionToDb(chatId, botKey);
    await sendTelegramText(
      chatId,
      nextVoiceOnly ? 'تم تفعيل الرد الصوتي فقط.' : 'تم التبديل إلى الرد النصي فقط.',
      message.message_id,
      undefined,
      token
    );
    return { handled: true, reason: 'voice_toggle' };
  }

  const highestPhoto =
    message.photo && message.photo.length > 0 ? message.photo[message.photo.length - 1] : null;
  const imageDocument =
    message.document && message.document.mime_type?.startsWith('image/') ? message.document : null;
  const videoAttachment =
    message.video ||
    (message.document && message.document.mime_type?.startsWith('video/') ? message.document : null);
  const voiceAttachment = message.voice || message.audio;

  if ((highestPhoto || imageDocument) && !voiceAttachment && isServerlessWebhookRuntime()) {
    void callTelegramApi('sendChatAction', { chat_id: chatId, action: 'typing' }, token).catch(() => {});
    try {
      const targetId = highestPhoto ? highestPhoto.file_id : imageDocument!.file_id;
      const targetSize = highestPhoto ? highestPhoto.file_size : imageDocument!.file_size;
      return await handleDistributedServerlessPhotoBatch({
        profile,
        chatId,
        userId,
        messageId: message.message_id,
        mediaGroupId: message.media_group_id,
        caption: message.caption,
        uploadPhoto: async () => {
          const { buffer } = await downloadTelegramFileById(targetId, targetSize, 'image/jpeg', token);
          const uploaded = await uploadBufferToCloudinary(buffer, cloudinaryImageFolder);
          recordAiUsage({
            service: 'cloudinary',
            provider: 'cloudinary',
            model: 'image',
            status: 'ok',
            bytes: buffer.length
          });
          recordUploadedMediaHistory(
            chatId,
            [{ url: uploaded.url, kind: 'image', caption: message.caption?.trim() }],
            botKey
          );
          return uploaded.url;
        }
      });
    } catch (photoErr) {
      console.error('[telegram] serverless photo batch upload error:', safeErrorMessage(photoErr));
      await sendTelegramText(
        chatId,
        'تعذر رفع إحدى الصور إلى Cloudinary حالياً، يرجى إعادة المحاولة.',
        message.message_id,
        undefined,
        token
      );
      return { handled: false, reason: 'photo_error' };
    }
  } else if ((highestPhoto || imageDocument) && !voiceAttachment) {
    const isAlbumOrBurst = Boolean(message.media_group_id) || !(message.caption || '').trim();
    const bucketKey = message.media_group_id
      ? `${botKey}:${chatId}:album:${message.media_group_id}`
      : isAlbumOrBurst
        ? `${botKey}:${chatId}:rapid-photos`
        : null;

    if (bucketKey) {
      let bucket = photoBatchBuckets.get(bucketKey);
      if (!bucket) {
        bucket = {
          profile,
          chatId,
          userId,
          firstMessageId: message.message_id,
          captions: [],
          urls: [],
          inflight: 0,
          waiters: [],
          timer: null
        };
        photoBatchBuckets.set(bucketKey, bucket);
      }

      if (bucket.timer) {
        clearTimeout(bucket.timer);
        bucket.timer = null;
      }
      if (message.caption?.trim()) {
        bucket.captions.push(message.caption.trim());
      }

      bucket.inflight += 1;
      void callTelegramApi('sendChatAction', { chat_id: chatId, action: 'typing' }, token).catch(() => {});

      try {
        const targetId = highestPhoto ? highestPhoto.file_id : imageDocument!.file_id;
        const targetSize = highestPhoto ? highestPhoto.file_size : imageDocument!.file_size;
        const { buffer } = await downloadTelegramFileById(targetId, targetSize, 'image/jpeg', token);
        const uploaded = await uploadBufferToCloudinary(buffer, cloudinaryImageFolder);
        recordAiUsage({
          service: 'cloudinary',
          provider: 'cloudinary',
          model: 'image',
          status: 'ok',
          bytes: buffer.length
        });

        bucket.urls.push(uploaded.url);
        recordUploadedMediaHistory(
          chatId,
          [{ url: uploaded.url, kind: 'image', caption: message.caption?.trim() }],
          botKey
        );
        recordFreshUploadedPhotoBatch(chatId, [uploaded.url], {
          botKey,
          replaceStale: false
        });
      } catch (photoErr) {
        console.error('[telegram] photo batch upload error:', safeErrorMessage(photoErr));
      } finally {
        bucket.inflight -= 1;
        if (bucket.inflight === 0) {
          const waiters = bucket.waiters.splice(0);
          waiters.forEach((resolve) => resolve());
          if (photoBatchBuckets.has(bucketKey)) {
            bucket.timer = setTimeout(() => {
              void flushPhotoBucket(bucketKey);
            }, ALBUM_SETTLE_MS);
          }
        }
      }

      return { handled: true, reason: 'album_buffered' };
    }
  }

  await callTelegramApi('sendChatAction', { chat_id: chatId, action: 'typing' }, token).catch(() => {});

  const buffered = await consumeActivePhotoBucketsForChat(chatId, botKey);
  const turnImageUrls: string[] = [...buffered.urls];
  let promptText = [message.text, message.caption, ...buffered.captions]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join('\n');
  if (buffered.urls.length > 0) {
    const batchLine = `[Newly uploaded photo batch (${buffered.urls.length} photos): ${buffered.urls.join(', ')}]`;
    promptText = promptText ? `${promptText}\n${batchLine}` : batchLine;
  }

  if (videoAttachment) {
    try {
      const { buffer, mimeType } = await downloadTelegramFileById(
        videoAttachment.file_id,
        videoAttachment.file_size,
        videoAttachment.mime_type || 'video/mp4',
        token
      );
      const [uploaded, videoSummary] = await Promise.all([
        uploadMediaBufferToCloudinary(buffer, cloudinaryVideoFolder, 'video'),
        describeVideoWithGemini({
          videoBuffer: buffer,
          mimeType,
          domainHint:
            profile.agentMode === 'contidigital_only'
              ? 'CONTIDIGITAL (digital subscriptions, AI tools, gaming accounts, receipts or proofs)'
              : undefined
        })
      ]);
      recordAiUsage({
        service: 'cloudinary',
        provider: 'cloudinary',
        model: 'video',
        status: 'ok',
        bytes: buffer.length
      });
      recordUploadedMediaHistory(
        chatId,
        [{ url: uploaded.url, kind: 'video', caption: promptText || undefined }],
        botKey
      );
      const session = getTelegramSession(chatId, botKey);
      const updated = [...session.uploadedPhotos, uploaded.url];
      saveTelegramSession(chatId, { uploadedPhotos: updated }, botKey);
      const summaryLine = videoSummary ? `\n[Video visual & audio analysis: ${videoSummary}]` : '';
      promptText = promptText
        ? `${promptText}\n[Uploaded video URL ready: ${uploaded.url}]${summaryLine}`
        : `بعثلك فيديو جديد بدون وصف أو كابشن بعد (DO NOT publish yet — confirm receipt, briefly mention what is in the video if clear, and ask Boss Amine for the description/caption before publishing!).${summaryLine}\n[Uploaded video URL ready: ${uploaded.url}]`;
    } catch (videoErr) {
      console.error('[telegram] video upload error:', safeErrorMessage(videoErr));
      await sendTelegramText(
        chatId,
        'تعذر رفع الفيديو (تأكد أنه أقل من 20 ميغا) أو أعد الإرسال.',
        message.message_id,
        undefined,
        token
      );
      return { handled: false, reason: 'video_error' };
    }
  }

  if ((highestPhoto || imageDocument) && !promptText.includes('res.cloudinary.com')) {
    try {
      const targetId = highestPhoto ? highestPhoto.file_id : imageDocument!.file_id;
      const targetSize = highestPhoto ? highestPhoto.file_size : imageDocument!.file_size;
      const { buffer } = await downloadTelegramFileById(targetId, targetSize, 'image/jpeg', token);
      const uploaded = await uploadBufferToCloudinary(buffer, cloudinaryImageFolder);
      recordAiUsage({
        service: 'cloudinary',
        provider: 'cloudinary',
        model: 'image',
        status: 'ok',
        bytes: buffer.length
      });
      recordUploadedMediaHistory(
        chatId,
        [{ url: uploaded.url, kind: 'image', caption: promptText || undefined }],
        botKey
      );
      const updated = recordFreshUploadedPhotoBatch(chatId, [uploaded.url], {
        botKey,
        replaceStale: false
      });
      turnImageUrls.push(uploaded.url);
      promptText = promptText
        ? `${promptText}\n[Uploaded photos ready (${updated.length}): ${updated.join(', ')}]`
        : profile.agentMode === 'contidigital_only'
          ? `تم إرفاق صورة جديدة لمتجر CONTIDIGITAL بدون تفاصيل بعد — اسأل البوس أمين هل يريد تحليلها وإضافتها في إثباتات العملاء (مع السعر والمنتج) أم معاينة إيصال/رسالة عميل.\n[Uploaded photos ready (${updated.length}): ${updated.join(', ')}]`
          : `تم إرفاق صورة جديدة بدون وصف أو كابشن بعد (DO NOT publish yet — ask Boss Amine for the description/caption!).\n[Uploaded photos ready (${updated.length}): ${updated.join(', ')}]`;
    } catch (photoErr) {
      console.error('[telegram] single photo upload error:', safeErrorMessage(photoErr));
      await sendTelegramText(
        chatId,
        'تعذر رفع الصورة إلى Cloudinary حالياً، يرجى إعادة المحاولة.',
        message.message_id,
        undefined,
        token
      );
      return { handled: false, reason: 'photo_error' };
    }
  }

  if (voiceAttachment) {
    try {
      const fallbackMime = (voiceAttachment.mime_type || 'audio/ogg').split(';')[0].trim().toLowerCase();
      const { buffer, mimeType } = await downloadTelegramFileById(
        voiceAttachment.file_id,
        voiceAttachment.file_size,
        fallbackMime,
        token
      );
      const transcript = await transcribeAudioWithGemini({
        audioBuffer: buffer,
        mimeType,
        locale: 'auto'
      });

      if (!transcript) {
        await sendTelegramText(
          chatId,
          'لم أتمكن من سماع كلام واضح في الرسالة الصوتية، يرجى إعادة الإرسال.',
          message.message_id,
          undefined,
          token
        );
        return { handled: true, reason: 'empty_voice' };
      }

      promptText = promptText ? `${transcript}\n${promptText}` : transcript;
    } catch (err) {
      console.error('[telegram] voice transcription error:', safeErrorMessage(err));
      await sendTelegramText(
        chatId,
        'تعذر معالجة الرسالة الصوتية حالياً، حاول مرة أخرى أو أرسلها نصاً.',
        message.message_id,
        undefined,
        token
      );
      return { handled: false, reason: 'voice_error' };
    }
  }

  if (!promptText) {
    return { handled: false, reason: 'empty_content' };
  }

  const locale = detectLanguageFromText(promptText);
  return executeAdminTurn({
    profile,
    chatId,
    userId,
    replyToMessageId: message.message_id,
    promptText,
    locale,
    imageUrls: turnImageUrls
  });
}

export interface ProactivePublisherCallbackPayload {
  jobId?: string;
  workspaceId?: string;
  jobType?: 'groups' | 'social' | 'comments' | 'import' | string;
  chatId?: number | string;
  botKey?: string;
  locale?: 'ar' | 'fr' | 'en';
  runtimeStatus?: string;
  summary?: {
    posted?: number;
    pendingApproval?: number;
    skipped?: number;
    remaining?: number;
  };
  newSocialPosts?: Array<{
    platform?: string;
    status?: string;
    postUrl?: string | null;
    note?: string;
    timestamp?: string | null;
  }>;
  newGroupPosts?: Array<{
    groupName?: string;
    groupUrl?: string;
    postUrl?: string;
    status?: string;
    message?: string;
  }>;
  proofUrls?: string[];
  failureReasons?: string[];
  screenshotBase64?: string | null;
}

/**
 * Proactively sends a voice update, Cloudinary screenshot proof, and clickable post links
 * back to Boss Amine on Telegram as soon as a long-running background Publisher job finishes.
 */
export async function handleProactivePublisherCallback(
  payload: ProactivePublisherCallbackPayload
): Promise<{ ok: boolean; skipped?: string; sentTo?: number }> {
  const jobId = String(payload.jobId || '').trim();
  if (jobId && (await isPublisherJobAcked(jobId))) {
    return { ok: true, skipped: 'already_reported' };
  }

  const botKey = String(payload.botKey || 'default').trim() || 'default';
  const wsId = String(payload.workspaceId || '').trim();
  const isGhexploreWs =
    botKey === 'ghexplore' ||
    wsId === 'ws_1795215650945_4666a1' ||
    wsId.toLowerCase() === 'ghexplore';
  const isContiWs = wsId.toLowerCase() === 'contidigital';

  if (botKey === 'default' && !isContiWs) {
    // Isolate @digitmine_bot (default): never deliver GHAEXPLORE or Abride/FBLIVE publisher callbacks to it
    const ghexCfg = isGhexploreWs ? await getResolvedGhexploreBotConfig().catch(() => null) : null;
    const fallbackToken = isGhexploreWs
      ? getGhexploreTelegramBotToken() || ghexCfg?.botToken || undefined
      : getPublisherTelegramBotToken() || undefined;
    if (!fallbackToken) {
      return { ok: false, skipped: 'digitmine_isolated_to_contidigital' };
    }
  }

  const ghexCfgForToken =
    botKey === 'ghexplore' || isGhexploreWs
      ? await getResolvedGhexploreBotConfig().catch(() => null)
      : null;

  const token =
    botKey === 'abride_publisher'
      ? getPublisherTelegramBotToken() || undefined
      : botKey === 'ghexplore'
        ? getGhexploreTelegramBotToken() || ghexCfgForToken?.botToken || undefined
        : isContiWs
          ? getTelegramBotToken() || undefined
          : isGhexploreWs
            ? getGhexploreTelegramBotToken() || ghexCfgForToken?.botToken || undefined
            : getPublisherTelegramBotToken() || undefined;
  if (!token) {
    return { ok: false, skipped: 'bot_token_missing' };
  }

  let targetChatId = Number(payload.chatId);
  if (!Number.isFinite(targetChatId) || targetChatId <= 0) {
    const firstAllowed = Array.from(getAllowedTelegramAdminIds())[0];
    targetChatId = firstAllowed ? Number(firstAllowed) : NaN;
  }
  if (!Number.isFinite(targetChatId) || !isTelegramAdminAuthorized(targetChatId)) {
    return { ok: false, skipped: 'unauthorized_chat' };
  }

  if (jobId) {
    await markPublisherJobAcked(jobId);
  }

  const locale: 'ar' | 'fr' | 'en' =
    payload.locale === 'fr' || payload.locale === 'en' ? payload.locale : 'ar';
  const wsLabel = payload.workspaceId === 'default' ? 'abride' : payload.workspaceId || 'Publisher';
  const jobType = String(payload.jobType || 'groups');
  const failures = (payload.failureReasons || []).filter(Boolean);
  const socialPosts = payload.newSocialPosts || [];
  const groupPosts = payload.newGroupPosts || [];
  const postedCount = Number(payload.summary?.posted || 0);
  const pendingCount = Number(payload.summary?.pendingApproval || 0);
  const skippedCount = Number(payload.summary?.skipped || 0);

  let spokenSummary = '';
  if (jobType === 'social') {
    const okPlatforms = socialPosts
      .filter((s) => s.status === 'published' || s.status === 'dry_run')
      .map((s) => s.platform)
      .filter(Boolean);
    const badPlatforms = socialPosts.filter((s) => s.status === 'failed' || s.status === 'error');
    if (failures.length === 0 && okPlatforms.length > 0) {
      spokenSummary =
        locale === 'fr'
          ? `Boss Amine, la publication ${wsLabel} est terminée avec succès sur ${okPlatforms.join(', ')}. Vous trouverez la capture et le lien juste en dessous.`
          : locale === 'en'
            ? `Boss Amine, publishing on ${wsLabel} finished cleanly on ${okPlatforms.join(', ')}. Screenshot and link proof are attached right below.`
            : `البوس أمين، كملت مهمة النشر في ${wsLabel} على ${okPlatforms.join(' و')} بنجاح، وهاي لقطة الشاشة والرابط لتحت كدليل.`;
    } else if (badPlatforms.length > 0 || failures.length > 0) {
      const reason = failures[0] || badPlatforms[0]?.note || 'فشل التنفيذ';
      spokenSummary =
        locale === 'fr'
          ? `Boss Amine, la tâche ${wsLabel} s'est terminée avec un blocage : ${reason}. La capture d'écran est juste en dessous.`
          : locale === 'en'
            ? `Boss Amine, the ${wsLabel} task ended with an issue: ${reason}. The screenshot is right below.`
            : `البوس أمين، مهمة النشر في ${wsLabel} وقفت بسبب مشكلة: ${reason}. راني بعثتلك لقطة الشاشة لتحت باش تشوف الحالة.`;
    } else {
      spokenSummary = `البوس أمين، كملت عملية النشر في ${wsLabel} وتقدر تشوف التفاصيل والرابط لتحت.`;
    }
  } else if (jobType === 'groups') {
    const totalDone = postedCount + pendingCount || groupPosts.length;
    if (totalDone > 0 && failures.length === 0) {
      spokenSummary =
        locale === 'fr'
          ? `Boss Amine, la campagne Facebook pour ${wsLabel} est terminée : ${postedCount} publiés et ${pendingCount} en attente d'approbation. Les liens et la capture sont en dessous.`
          : locale === 'en'
            ? `Boss Amine, the ${wsLabel} Facebook campaign finished: ${postedCount} posted and ${pendingCount} pending admin approval. Proof links and screenshot are below.`
            : `البوس أمين، كملت حملة فيسبوك في ${wsLabel}: تم النشر في ${postedCount} مجموعة و${pendingCount} بانتظار موافقة الأدمن، وهاي الروابط ولقطة الشاشة لتحت كدليل.`;
    } else {
      spokenSummary =
        locale === 'fr'
          ? `Boss Amine, la campagne ${wsLabel} est terminée (${postedCount} publiés, ${skippedCount} ignorés).`
          : locale === 'en'
            ? `Boss Amine, the ${wsLabel} campaign finished (${postedCount} posted, ${skippedCount} skipped).`
            : `البوس أمين، كملت حملة ${wsLabel}: تنشر في ${postedCount} وتخطى ${skippedCount}${failures[0] ? `، السبب: ${failures[0]}` : ''}. التفاصيل لتحت.`;
    }
  } else {
    spokenSummary =
      failures.length > 0
        ? `البوس أمين، المهمة في ${wsLabel} كملت مع ملاحظة: ${failures[0]}. لقطة الشاشة راهي لتحت.`
        : `البوس أمين، كملت المهمة في ${wsLabel} بنجاح، وتقدر تشوف التفاصيل لتحت.`;
  }

  let screenshotUrl: string | undefined;
  if (payload.screenshotBase64) {
    try {
      const cleanB64 = payload.screenshotBase64.replace(/^data:[^;]+;base64,/, '');
      if (cleanB64) {
        const folder = botKey === 'abride_publisher' ? 'abride/telegram' : 'ghaexplore/publisher-proofs';
        const uploaded = await uploadBufferToCloudinary(Buffer.from(cleanB64, 'base64'), folder);
        screenshotUrl = uploaded.url;
      }
    } catch (err) {
      console.warn('[telegram/callback] screenshot upload warning:', safeErrorMessage(err));
    }
  }

  const proofLinks = Array.from(
    new Set(
      (payload.proofUrls || [])
        .map((u) => String(u || '').trim())
        .filter((u) => /^https?:\/\//i.test(u))
    )
  ).slice(0, 6);

  await hydrateTelegramSessionFromDb(targetChatId, botKey);
  const session = getTelegramSession(targetChatId, botKey);

  try {
    if (session.voiceOnly) {
      const { buffer, mimeType } = await synthesizeSpeechWithGemini({
        text: spokenSummary,
        locale
      });
      await sendTelegramAudio(targetChatId, buffer, mimeType, undefined, token);
    } else {
      await sendTelegramText(targetChatId, spokenSummary, undefined, undefined, token);
    }
  } catch (ttsErr) {
    console.warn('[telegram/callback] voice fallback to text:', safeErrorMessage(ttsErr));
    await sendTelegramText(targetChatId, spokenSummary, undefined, undefined, token);
  }

  if (screenshotUrl) {
    await sendTelegramPhotoPreview(
      targetChatId,
      [screenshotUrl],
      `لقطة إثبات إتمام المهمة (${wsLabel})`,
      undefined,
      token
    );
  }

  if (proofLinks.length > 0) {
    const firstHttps = proofLinks.find((u) => /^https:\/\//i.test(u));
    const replyMarkup = firstHttps
      ? { inline_keyboard: [[{ text: 'معاينة رابط الدليل', url: firstHttps }]] }
      : undefined;
    const textLines = formatTelegramLinkList(
      proofLinks.map((u) => `رابط الدليل: ${u}`),
      `إثبات إتمام المهمة (${wsLabel})`
    );
    await sendTelegramText(targetChatId, textLines, undefined, replyMarkup, token);
  } else if (failures.length > 0 && !session.voiceOnly) {
    await sendTelegramText(
      targetChatId,
      `<blockquote>⚠️ <b>تفاصيل:</b> ${failures.join(' · ')}</blockquote>`,
      undefined,
      undefined,
      token
    );
  }

  saveTelegramSession(
    targetChatId,
    {
      history: [
        ...session.history,
        {
          role: 'assistant',
          content: `${spokenSummary}${proofLinks.length ? `\nLinks: ${proofLinks.join(', ')}` : ''}`
        }
      ]
    },
    botKey
  );
  await flushTelegramSessionToDb(targetChatId, botKey);

  return { ok: true, sentTo: targetChatId };
}
