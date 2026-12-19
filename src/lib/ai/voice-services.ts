import 'server-only';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  encodeAudioToMp3,
  getDefaultGeminiVoice,
  isAudibleAudioBuffer,
  parsePcmMimeParams,
  stripMarkdownForSpeech,
  wrapPcmL16AsWav
} from '@/lib/ai/speech-utils';
import { recordAiUsage } from '@/lib/ai/usage-tracker';

const execFileAsync = promisify(execFile);

export function getGeminiApiKey(): string | null {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || null;
}

const GEMINI_TRANSCRIBE_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash-preview',
  'gemini-2.5-flash'
] as const;

export async function transcribeAudioWithGemini(params: {
  audioBuffer: Buffer;
  mimeType: string;
  locale?: 'ar' | 'fr' | 'en' | 'auto';
}): Promise<string> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing');
  }

  const locale = params.locale || 'auto';
  const langHint =
    locale === 'fr'
      ? 'French or Algerian Darija mixed with French'
      : locale === 'en'
        ? 'English or Algerian Darija'
        : 'Algerian Darija (often mixed naturally with French loanwords); keep Darija expressions in Arabic script and NEVER translate Darija into French';

  const base64Audio = params.audioBuffer.toString('base64');
  let lastError = 'STT unavailable';

  if (apiKey) {
    for (const model of GEMINI_TRANSCRIBE_MODELS) {
      const t0 = Date.now();
      try {
        const isFlash3 = model === 'gemini-3-flash-preview' || model === 'gemini-3.1-flash-lite-preview';
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: `Transcribe the spoken speech verbatim (${langHint}). If the speaker is speaking Algerian Darija (or Darija mixed with French words like wifi, climatisation, prix, chambre, groupe, facebook, tiktok, instagram, réservation), write all spoken Arabic/Darija words in Arabic script (like "وش راك", "درك", "ننشر", "الفايسبوك") and keep only genuinely spoken French words as spoken — NEVER translate Darija speech into French sentences. Pay EXTRA attention to spoken Algerian prices, numbers, and amounts — NEVER omit or alter numbers or currency words (preserve phrases like "800 ألف", "600 الف", "مليون", "مليون ونص", "مليون وميتين", "8000 دج", "6500 دينار", "العمولة 1500", "الفايدة ميتين ألف", "3 غرف", "6 أشخاص" verbatim). Domain vocabulary: Ghardaia, Beni Isguen, El Atteuf, Melika, GHAEXPLORE, Baridimob, WhatsApp, TikTok, Instagram, Facebook. Output ONLY the clean spoken transcript with no preamble or labels. If silent or noise, return an empty string.`
                    },
                    {
                      inlineData: {
                        mimeType: params.mimeType,
                        data: base64Audio
                      }
                    }
                  ]
                }
              ],
              generationConfig: {
                temperature: 0,
                ...(isFlash3 ? { thinkingConfig: { thinkingLevel: 'low' } } : {})
              }
            })
          }
        );

        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          lastError = `${model} HTTP ${response.status}: ${errText.slice(0, 120)}`;
          recordAiUsage({
            service: 'stt',
            provider: 'gemini',
            model,
            status: response.status === 429 ? 'rate_limited' : 'error',
            bytes: params.audioBuffer.length,
            latencyMs: Date.now() - t0
          });
          continue;
        }

        const payload = (await response.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };

        recordAiUsage({
          service: 'stt',
          provider: 'gemini',
          model,
          status: 'ok',
          inputTokens: payload.usageMetadata?.promptTokenCount,
          outputTokens: payload.usageMetadata?.candidatesTokenCount,
          bytes: params.audioBuffer.length,
          latencyMs: Date.now() - t0
        });

        return (
          payload.candidates?.[0]?.content?.parts
            ?.map((part) => part.text || '')
            .join('') || ''
        ).trim();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        recordAiUsage({
          service: 'stt',
          provider: 'gemini',
          model,
          status: 'error',
          bytes: params.audioBuffer.length,
          latencyMs: Date.now() - t0
        });
      }
    }
  }

  throw new Error(`Gemini transcribe error (${lastError})`);
}

const DEFAULT_ELEVENLABS_VOICE_ID = 'cgSgspJ2msm6clMCkdW9'; // Jessica — chosen best Darija warmth & clarity
const DEFAULT_ELEVENLABS_MODEL_ID = 'eleven_v3';

export function getElevenLabsApiKey(): string | null {
  return process.env.ELEVENLABS_API_KEY?.trim() || null;
}

async function tryElevenLabsTts(
  text: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const apiKey = getElevenLabsApiKey();
  if (!apiKey) return null;

  const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_ELEVENLABS_VOICE_ID;
  const preferredModel = process.env.ELEVENLABS_MODEL_ID?.trim() || DEFAULT_ELEVENLABS_MODEL_ID;
  const modelsToTry = Array.from(
    new Set([preferredModel, 'eleven_multilingual_v2', 'eleven_flash_v2_5'])
  );

  // Clean light diacritics for smooth Darija pronunciation
  const spokenText = text.replace(/البوس(?=\s|$)/g, 'البُوس');

  for (const modelId of modelsToTry) {
    const t0 = Date.now();
    try {
      const response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(28000),
          headers: {
            'xi-api-key': apiKey,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg'
          },
          body: JSON.stringify({
            text: spokenText,
            model_id: modelId
          })
        }
      );

      if (!response.ok) {
        recordAiUsage({
          service: 'tts',
          provider: 'elevenlabs',
          model: modelId,
          status: response.status === 429 || response.status === 402 ? 'rate_limited' : 'error',
          characters: spokenText.length,
          latencyMs: Date.now() - t0
        });
        // Quota/auth errors apply across all models on the same key; fail fast to backup engines
        if (response.status === 401 || response.status === 402 || response.status === 429) {
          return null;
        }
        continue;
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length >= 512) {
        recordAiUsage({
          service: 'tts',
          provider: 'elevenlabs',
          model: modelId,
          status: 'ok',
          characters: spokenText.length,
          bytes: buffer.length,
          latencyMs: Date.now() - t0
        });
        return { buffer, mimeType: 'audio/mpeg' };
      }
    } catch {
      recordAiUsage({
        service: 'tts',
        provider: 'elevenlabs',
        model: modelId,
        status: 'error',
        characters: spokenText.length,
        latencyMs: Date.now() - t0
      });
    }
  }

  return null;
}

const PRIMARY_GEMINI_TTS_MODELS = [
  'gemini-3.8-flash-tts',
  'gemini-2.5-pro-preview-tts'
] as const;

const SECONDARY_GEMINI_TTS_MODELS = [
  'gemini-3.1-flash-tts-preview',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts'
] as const;

async function tryEdgeAlgerianNeuralTts(
  text: string,
  locale: 'ar' | 'fr' | 'en'
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const voice =
    locale === 'fr'
      ? 'fr-FR-DeniseNeural'
      : locale === 'en'
        ? 'en-US-JennyNeural'
        : 'ar-DZ-AminaNeural';

  const spokenText = text.replace(/البوس(?=\s|$)/g, 'البُوس');
  const tmpFile = path.join(os.tmpdir(), `gha-tts-${crypto.randomUUID()}.mp3`);
  const t0 = Date.now();

  try {
    await execFileAsync(
      'python',
      [
        '-m',
        'edge_tts',
        '--voice',
        voice,
        '--rate=+5%',
        '--text',
        spokenText,
        '--write-media',
        tmpFile
      ],
      { timeout: 12000, windowsHide: true }
    );
    const buffer = await fs.readFile(tmpFile);
    if (buffer.length >= 256) {
      recordAiUsage({
        service: 'tts',
        provider: 'edge_tts',
        model: voice,
        status: 'ok',
        characters: spokenText.length,
        bytes: buffer.length,
        latencyMs: Date.now() - t0
      });
      return { buffer, mimeType: 'audio/mpeg' };
    }
    return null;
  } catch {
    recordAiUsage({
      service: 'tts',
      provider: 'edge_tts',
      model: voice,
      status: 'error',
      characters: spokenText.length,
      latencyMs: Date.now() - t0
    });
    return null;
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}

function trimSpeechCleanly(text: string, maxChars: number = 1600): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastStop = Math.max(
    slice.lastIndexOf('!'),
    slice.lastIndexOf('؟'),
    slice.lastIndexOf('?'),
    slice.lastIndexOf('.'),
    slice.lastIndexOf('،')
  );
  return (lastStop > maxChars * 0.45 ? slice.slice(0, lastStop + 1) : slice).trim();
}

function splitTextForTranslateTts(text: string, chunkLimit: number = 185): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= chunkLimit) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = word.length > chunkLimit ? word.slice(0, chunkLimit) : word;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text.slice(0, chunkLimit)];
}

async function fetchGoogleTranslateTtsMp3(
  text: string,
  locale: 'ar' | 'fr' | 'en'
): Promise<{ buffer: Buffer; mimeType: string }> {
  const tl = locale === 'fr' ? 'fr' : locale === 'en' ? 'en' : 'ar';
  const chunks = splitTextForTranslateTts(text, 185);
  const parts: Buffer[] = [];

  for (const snippet of chunks) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${tl}&q=${encodeURIComponent(snippet)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
    if (!res.ok) {
      throw new Error(`Fallback TTS error ${res.status}`);
    }
    parts.push(Buffer.from(await res.arrayBuffer()));
  }

  return { buffer: Buffer.concat(parts), mimeType: 'audio/mpeg' };
}

export async function synthesizeSpeechWithGemini(params: {
  text: string;
  locale?: 'ar' | 'fr' | 'en';
  voiceName?: 'Kore' | 'Aoede' | 'Puck' | 'Charon' | 'Fenrir';
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const apiKey = getGeminiApiKey();
  const locale = params.locale || 'ar';

  const rawClean = stripMarkdownForSpeech(params.text);
  const cleanText = trimSpeechCleanly(rawClean, 1600);
  if (!cleanText) {
    throw new Error('Empty speakable text');
  }

  const voiceName = params.voiceName || getDefaultGeminiVoice(locale);
  let lastError = 'TTS unavailable';

  const tryGeminiModel = async (
    model: string
  ): Promise<{ buffer: Buffer; mimeType: string } | null> => {
    if (!apiKey) return null;
    const is25Tts = model.startsWith('gemini-2.5-');
    const ttsPromptText = is25Tts
      ? `Read aloud with a bright, cheerful, warm, energetic feminine voice at a natural brisk conversational pace. Never repeat words:\n${cleanText}`
      : cleanText;
    const t0 = Date.now();
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(is25Tts ? 30000 : 22000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: ttsPromptText }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName
                  }
                }
              }
            }
          })
        }
      );

      if (!response.ok) {
        lastError = `${model} HTTP ${response.status}`;
        recordAiUsage({
          service: 'tts',
          provider: 'gemini',
          model,
          status: response.status === 429 ? 'rate_limited' : 'error',
          characters: cleanText.length,
          latencyMs: Date.now() - t0
        });
        return null;
      }

      const payload = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
          };
        }>;
      };

      const inline = payload.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!inline?.data) return null;

      const rawBuf = Buffer.from(inline.data, 'base64');
      const rawMime = inline.mimeType || 'audio/wav';

      if (!isAudibleAudioBuffer(rawBuf, rawMime)) {
        lastError = `${model} returned silent or empty audio`;
        recordAiUsage({
          service: 'tts',
          provider: 'gemini',
          model,
          status: 'error',
          characters: cleanText.length,
          latencyMs: Date.now() - t0
        });
        return null;
      }

      try {
        const mp3 = await encodeAudioToMp3(rawBuf, rawMime);
        if (mp3) {
          recordAiUsage({
            service: 'tts',
            provider: 'gemini',
            model,
            status: 'ok',
            characters: cleanText.length,
            bytes: mp3.buffer.length,
            latencyMs: Date.now() - t0
          });
          return mp3;
        }
      } catch {
        // Fall through to valid WAV/native format
      }

      const finalRes = /audio\/l16/i.test(rawMime)
        ? (() => {
            const { sampleRate, channels } = parsePcmMimeParams(rawMime);
            return {
              buffer: wrapPcmL16AsWav(rawBuf, sampleRate, channels),
              mimeType: 'audio/wav'
            };
          })()
        : { buffer: rawBuf, mimeType: rawMime };

      recordAiUsage({
        service: 'tts',
        provider: 'gemini',
        model,
        status: 'ok',
        characters: cleanText.length,
        bytes: finalRes.buffer.length,
        latencyMs: Date.now() - t0
      });
      return finalRes;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      recordAiUsage({
        service: 'tts',
        provider: 'gemini',
        model,
        status: 'error',
        characters: cleanText.length,
        latencyMs: Date.now() - t0
      });
      return null;
    }
  };

  // 1) Primary voice of Amina: strongest Gemini TTS models first
  for (const model of PRIMARY_GEMINI_TTS_MODELS) {
    const res = await tryGeminiModel(model);
    if (res) return res;
  }

  // 2) Secondary voice when strongest Gemini quota runs out: ElevenLabs voices
  const elevenRes = await tryElevenLabsTts(cleanText);
  if (elevenRes) return elevenRes;

  // 3) Lower Gemini TTS models after ElevenLabs quota is exhausted
  for (const model of SECONDARY_GEMINI_TTS_MODELS) {
    const res = await tryGeminiModel(model);
    if (res) return res;
  }

  // 4) Free unlimited Algerian fallback if all Gemini & ElevenLabs tiers fail
  const edgeRes = await tryEdgeAlgerianNeuralTts(cleanText, locale);
  if (edgeRes) return edgeRes;

  // 4) Fallback lightweight MP3 voice if everything else fails
  try {
    return await fetchGoogleTranslateTtsMp3(cleanText, locale);
  } catch {
    throw new Error(`All TTS engines failed (${lastError})`);
  }
}

/**
 * Briefly summarize the visual scene and any spoken words in a Telegram video clip
 * so Amina understands what the forwarded Reel/video is about and can write captions automatically.
 */
export async function describeVideoWithGemini(params: {
  videoBuffer: Buffer;
  mimeType: string;
  domainHint?: string;
}): Promise<string> {
  const apiKey = getGeminiApiKey();
  if (!apiKey || params.videoBuffer.length === 0) return '';
  // Guard inlineData size (~14MB raw fits comfortably under Gemini's 20MB JSON payload ceiling)
  if (params.videoBuffer.length > 14 * 1024 * 1024) return '';

  const base64Video = params.videoBuffer.toString('base64');
  const cleanMime = (params.mimeType || 'video/mp4').split(';')[0].trim().toLowerCase();
  const domainDesc =
    params.domainHint?.trim() ||
    'GHAEXPLORE (Ghardaia tourism, traditional stays, desert tours, local dishes, or promotional reel)';

  const t0 = Date.now();
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Watch and listen to this short video clip for ${domainDesc}. Summarize in 2 concise sentences (Arabic): 1) what visuals/items/products appear, 2) any spoken voiceover or on-screen text/instruction.`
                },
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: base64Video
                  }
                }
              ]
            }
          ],
          generationConfig: {
            temperature: 0.1,
            thinkingConfig: { thinkingLevel: 'low' }
          }
        })
      }
    );

    if (!response.ok) {
      recordAiUsage({
        service: 'vision',
        provider: 'gemini',
        model: 'gemini-3-flash-preview',
        status: response.status === 429 ? 'rate_limited' : 'error',
        bytes: params.videoBuffer.length,
        latencyMs: Date.now() - t0
      });
      return '';
    }
    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    recordAiUsage({
      service: 'vision',
      provider: 'gemini',
      model: 'gemini-3-flash-preview',
      status: 'ok',
      inputTokens: payload.usageMetadata?.promptTokenCount,
      outputTokens: payload.usageMetadata?.candidatesTokenCount,
      bytes: params.videoBuffer.length,
      latencyMs: Date.now() - t0
    });
    return (
      payload.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('') || ''
    ).trim();
  } catch {
    recordAiUsage({
      service: 'vision',
      provider: 'gemini',
      model: 'gemini-3-flash-preview',
      status: 'error',
      bytes: params.videoBuffer.length,
      latencyMs: Date.now() - t0
    });
    return '';
  }
}
