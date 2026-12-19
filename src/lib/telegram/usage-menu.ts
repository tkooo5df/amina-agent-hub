import 'server-only';
import { getPublisherStatus } from '@/lib/ai/publisher-client';
import { getAiUsageSnapshot, type ModelUsageBucket } from '@/lib/ai/usage-tracker';
import { getElevenLabsApiKey, getGeminiApiKey } from '@/lib/ai/voice-services';

export type UsageTab = 'overview' | 'models' | 'tts' | 'services' | 'live_check';

export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

export function getUsageInlineKeyboard(): { inline_keyboard: TelegramInlineButton[][] } {
  return {
    inline_keyboard: [
      [
        { text: 'نظرة عامة', callback_data: 'usage:overview' },
        { text: 'تفصيل كل نموذج', callback_data: 'usage:models' }
      ],
      [
        { text: 'الأصوات و ElevenLabs', callback_data: 'usage:tts' },
        { text: 'الخدمات (النشر والوسائط)', callback_data: 'usage:services' }
      ],
      [
        { text: 'فحص حصة النماذج الآن', callback_data: 'usage:live_check' },
        { text: 'تحديث', callback_data: 'usage:overview' }
      ]
    ]
  };
}

interface ElevenLabsSubSummary {
  configured: boolean;
  ok: boolean;
  tier?: string;
  used?: number;
  limit?: number;
  remaining?: number;
  voiceId: string;
  modelId: string;
  resetIso?: string;
  error?: string;
}

async function fetchElevenLabsSubscriptionSummary(): Promise<ElevenLabsSubSummary> {
  const key = getElevenLabsApiKey();
  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || 'cgSgspJ2msm6clMCkdW9';
  const modelId = process.env.ELEVENLABS_MODEL_ID?.trim() || 'eleven_v3';

  if (!key) {
    return { configured: false, ok: false, voiceId, modelId, error: 'ELEVENLABS_API_KEY غير مضاف' };
  }

  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      signal: AbortSignal.timeout(8000),
      headers: { 'xi-api-key': key }
    });
    if (!res.ok) {
      return { configured: true, ok: false, voiceId, modelId, error: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      tier?: string;
      character_count?: number;
      character_limit?: number;
      next_character_count_reset_unix?: number;
    };
    const used = Number(data.character_count || 0);
    const limit = Number(data.character_limit || 0);
    const remaining = Math.max(0, limit - used);
    const resetIso = data.next_character_count_reset_unix
      ? new Date(data.next_character_count_reset_unix * 1000).toISOString().split('T')[0]
      : undefined;

    return {
      configured: true,
      ok: true,
      tier: data.tier || 'free',
      used,
      limit,
      remaining,
      voiceId,
      modelId,
      resetIso
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      voiceId,
      modelId,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

function formatNumber(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function formatBytesMb(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function aggregateServiceTotals(buckets: Record<string, ModelUsageBucket>) {
  const byService: Record<string, { ok: number; r429: number; err: number; tokens: number; chars: number; bytes: number }> = {};
  for (const b of Object.values(buckets)) {
    const row = byService[b.service] || { ok: 0, r429: 0, err: 0, tokens: 0, chars: 0, bytes: 0 };
    row.ok += b.callsOk;
    row.r429 += b.calls429;
    row.err += b.callsError;
    row.tokens += b.inputTokens + b.outputTokens;
    row.chars += b.characters;
    row.bytes += b.bytes;
    byService[b.service] = row;
  }
  return byService;
}

async function probeGeminiModelStatus(model: string, mode: 'text' | 'tts'): Promise<string> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return 'غير مهيأ';

  const body =
    mode === 'tts'
      ? {
          contents: [{ parts: [{ text: 'مرحبا' }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } }
          }
        }
      : {
          contents: [{ parts: [{ text: 'hi' }] }],
          generationConfig: { maxOutputTokens: 1 }
        };

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }
    );
    if (res.ok) return 'متاح [OK]';
    if (res.status === 429) return 'نفدت الحصة [429]';
    return `خطأ [HTTP ${res.status}]`;
  } catch {
    return 'مهلة انتهت [TIMEOUT]';
  }
}

export async function buildUsageReportText(tab: UsageTab): Promise<string> {
  const snap = getAiUsageSnapshot();
  const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false });

  if (tab === 'overview') {
    const [el, pub] = await Promise.all([
      fetchElevenLabsSubscriptionSummary(),
      getPublisherStatus().catch(() => null)
    ]);
    const todayByService = aggregateServiceTotals(snap.today);
    const totalCallsToday = Object.values(todayByService).reduce((s, x) => s + x.ok, 0);
    const total429Today = Object.values(todayByService).reduce((s, x) => s + x.r429, 0);
    const totalTokensToday = Object.values(todayByService).reduce((s, x) => s + x.tokens, 0);

    const lines = [
      `📊 <b>تحليل الاستهلاك والخدمات</b>`,
      `🕒 <code>${snap.todayDate} · ${stamp}</code>`,
      '━━━━━━━━━━━━━━',
      `▫️ <b>طلبات اليوم الناجحة:</b> <code>${formatNumber(totalCallsToday)}</code> | <b>حدود الحصة (429):</b> <code>${formatNumber(total429Today)}</code>`,
      `▫️ <b>إجمالي التوكنز اليوم:</b> <code>${formatNumber(totalTokensToday)}</code>`,
      ''
    ];

    if (el.ok && el.limit) {
      const pct = Math.max(0, Math.round((el.remaining! / el.limit) * 100));
      lines.push(
        `🎙️ <b>ElevenLabs</b> (<code>${el.tier}</code> · ${el.modelId})`,
        `▫️ <b>المستهلك:</b> <code>${formatNumber(el.used!)}</code> / <code>${formatNumber(el.limit)}</code> حرف`,
        `▫️ <b>المتبقي:</b> <code>${formatNumber(el.remaining!)}</code> حرف (<b>${pct}%</b>)`
      );
    } else {
      lines.push(`🎙️ <b>ElevenLabs:</b> ${el.error || 'غير متصل'}`);
    }

    lines.push('');
    if (pub && pub.ok) {
      lines.push(
        `🔌 <b>خادم النشر:</b> ✅ متصل`,
        `▫️ المجموعات: <code>${pub.data.counts.selectedGroups}/${pub.data.counts.groups}</code> | الحالة: <code>${pub.data.runtime.status || 'stopped'}</code>`
      );
    } else {
      lines.push(`🔌 <b>خادم النشر:</b> ⚠️ غير متصل`);
    }

    lines.push('━━━━━━━━━━━━━━', '👇 <i>اختر من الأزرار أسفله للتفاصيل الدقيقة:</i>');
    return lines.join('\n');
  }

  if (tab === 'models') {
    const entries = Object.values(snap.today);
    const allEntries = Object.values(snap.allTime);
    const list = entries.length > 0 ? entries : allEntries;
    const scopeLabel = entries.length > 0 ? `اليوم (${snap.todayDate})` : 'الإجمالي الكلي';

    const lines = [
      `🧠 <b>تفصيل استهلاك النماذج</b>`,
      `🕒 <code>${scopeLabel} · ${stamp}</code>`,
      '━━━━━━━━━━━━━━'
    ];
    if (list.length === 0) {
      lines.push('لا توجد طلبات مسجلة بعد في هذه الجلسة. أرسل صوتاً أو نصاً ثم اضغط تحديث.');
      return lines.join('\n');
    }

    list.sort((a, b) => b.callsOk + b.calls429 - (a.callsOk + a.calls429));
    for (const b of list.slice(0, 14)) {
      const totalReqs = b.callsOk + b.calls429 + b.callsError;
      const avgMs = totalReqs > 0 ? Math.round(b.totalLatencyMs / totalReqs) : 0;
      const metric =
        b.inputTokens + b.outputTokens > 0
          ? ` · ${formatNumber(b.inputTokens + b.outputTokens)} tok`
          : b.characters > 0
            ? ` · ${formatNumber(b.characters)} حرف`
            : b.bytes > 0
              ? ` · ${formatBytesMb(b.bytes)}`
              : '';
      lines.push(
        `🔹 <b>[${b.service.toUpperCase()}]</b> <code>${b.provider}/${b.model}</code>`,
        `   ▫️ ناجح: <b>${b.callsOk}</b> · 429: <b>${b.calls429}</b> · خطأ: <b>${b.callsError}</b>${metric} · <code>${avgMs}ms</code>`
      );
    }
    return lines.join('\n');
  }

  if (tab === 'tts') {
    const el = await fetchElevenLabsSubscriptionSummary();
    const ttsToday = Object.values(snap.today).filter((b) => b.service === 'tts');
    const ttsAll = Object.values(snap.allTime).filter((b) => b.service === 'tts');

    const lines = [
      `🎙️ <b>تحليل محركات الصوت والرصيد</b>`,
      `🕒 <code>${stamp}</code>`,
      '━━━━━━━━━━━━━━',
      '<b>الأولوية الحالية:</b>',
      '▫️ <b>1. الأساسي:</b> <code>Gemini 3.8 Flash TTS</code>',
      '▫️ <b>2. الثانوي (429):</b> <code>ElevenLabs Jessica (eleven_v3)</code>',
      '▫️ <b>3. الاحتياط المجاني:</b> <code>Edge Neural (ar-DZ-AminaNeural)</code>',
      '▫️ <b>4. احتياط أخير:</b> <code>Gemini 3.1/2.5 TTS</code>',
      ''
    ];

    if (el.ok && el.limit) {
      lines.push(
        `<b>رصيد ElevenLabs</b> (<code>${el.tier}</code>):`,
        `▫️ <b>المستعمل:</b> <code>${formatNumber(el.used!)}</code> / <code>${formatNumber(el.limit)}</code> حرف`,
        `▫️ <b>المتبقي:</b> <code>${formatNumber(el.remaining!)}</code> حرف`,
        `▫️ <b>التجدد القادم:</b> <code>${el.resetIso || 'شهري'}</code>`
      );
    } else {
      lines.push(`<b>رصيد ElevenLabs:</b> ${el.error || 'غير متاح'}`);
    }

    lines.push('', '<b>إحصائيات التوليد الصوتي:</b>');
    const source = ttsToday.length > 0 ? ttsToday : ttsAll;
    if (source.length === 0) {
      lines.push('▫️ لم يُسجل أي نطق بعد في هذه الجلسة.');
    } else {
      for (const b of source) {
        lines.push(
          `🔹 <code>${b.provider}/${b.model}</code>: ناجح <b>${b.callsOk}</b> · 429: <b>${b.calls429}</b> · ${formatNumber(b.characters)} حرف · ${formatBytesMb(b.bytes)}`
        );
      }
    }
    return lines.join('\n');
  }

  if (tab === 'services') {
    const pub = await getPublisherStatus().catch(() => null);
    const todayServices = aggregateServiceTotals(snap.today);
    const allServices = aggregateServiceTotals(snap.allTime);

    const cldToday = todayServices.cloudinary || { ok: 0, bytes: 0 };
    const cldAll = allServices.cloudinary || { ok: 0, bytes: 0 };
    const pubToday = todayServices.publisher || { ok: 0, r429: 0, err: 0 };
    const trToday = todayServices.translation || { ok: 0, tokens: 0 };

    const lines = [
      `⚙️ <b>حالة واستهلاك الخدمات المرتبطة</b>`,
      `🕒 <code>${stamp}</code>`,
      '━━━━━━━━━━━━━━',
      '<b>1. خادم النشر:</b>'
    ];

    if (pub && pub.ok) {
      const auth = pub.data.runtime.socialAuth;
      lines.push(
        `▫️ <b>الاتصال:</b> ✅ يعمل (<code>${pub.data.workspaceId}</code>)`,
        `▫️ <b>المجموعات:</b> <code>${pub.data.counts.selectedGroups}/${pub.data.counts.groups}</code>`,
        `▫️ <b>الوسائط المصفوفة:</b> <code>${pub.data.counts.socialMedia}</code> · قوالب: <code>${pub.data.counts.commentTemplates}</code>`,
        `▫️ <b>تيك توك:</b> ${auth?.tiktokLoggedIn ? '✅ متصل' : '⚠️ غير مؤكد'} · <b>إنستغرام:</b> ${auth?.instagramLoggedIn ? '✅ متصل' : '⚠️ غير مؤكد'}`,
        `▫️ <b>طلبات اليوم:</b> ناجح <b>${pubToday.ok}</b> · حد <b>${pubToday.r429}</b> · خطأ <b>${pubToday.err}</b>`
      );
    } else {
      lines.push(`▫️ <b>الاتصال:</b> ⚠️ متوقف (${pub && !pub.ok ? pub.error : 'offline'})`);
    }

    lines.push(
      '',
      '<b>2. Cloudinary (رفع الصور والفيديوهات):</b>',
      `▫️ <b>اليوم:</b> <code>${cldToday.ok}</code> ملف (<code>${formatBytesMb(cldToday.bytes)}</code>)`,
      `▫️ <b>الكلي المسجل:</b> <code>${cldAll.ok}</code> ملف (<code>${formatBytesMb(cldAll.bytes)}</code>)`,
      '',
      '<b>3. الترجمة والتحليل:</b>',
      `▫️ <b>عمليات اليوم:</b> <code>${trToday.ok}</code> (<code>${formatNumber(trToday.tokens)}</code> توكن)`
    );

    return lines.join('\n');
  }

  // live_check: lightweight live availability & quota probes
  const [llmStatus, tts38Status, tts38LiteStatus, tts31Status, el] = await Promise.all([
    probeGeminiModelStatus('gemini-3-flash-preview', 'text'),
    probeGeminiModelStatus('gemini-3.8-flash-tts', 'tts'),
    probeGeminiModelStatus('gemini-3.8-flash-lite-tts', 'tts'),
    probeGeminiModelStatus('gemini-3.1-flash-tts-preview', 'tts'),
    fetchElevenLabsSubscriptionSummary()
  ]);

  const lines = [
    `⚡ <b>فحص حصة النماذج والخدمات لحظياً</b>`,
    `🕒 <code>${stamp}</code>`,
    '━━━━━━━━━━━━━━',
    `▫️ <b>المحادثة والمنطق</b> (<code>gemini-3-flash-preview</code>): ${llmStatus}`,
    `▫️ <b>الصوت الأساسي 1</b> (<code>gemini-3.8-flash-tts</code>): ${tts38Status}`,
    `▫️ <b>الصوت الأساسي 2</b> (<code>gemini-3.8-flash-lite-tts</code>): ${tts38LiteStatus}`,
    `▫️ <b>صوت Gemini 3.1</b> (<code>gemini-3.1-flash-tts-preview</code>): ${tts31Status}`,
    `▫️ <b>ElevenLabs</b> (<code>${el.modelId}</code>): ${el.ok ? `✅ متاح (<code>${formatNumber(el.remaining || 0)}</code> حرف متبقي)` : el.error}`,
    `▫️ <b>الصوت الجزائري المحلي</b>: ✅ متاح محلياً (بلا حد يومي)`
  ];

  return lines.join('\n');
}
