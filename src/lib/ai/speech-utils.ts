export type AppLocale = 'ar' | 'fr' | 'en';

export function getSpeechRecognitionLang(locale: string): string {
  if (locale === 'fr') return 'fr-FR';
  if (locale === 'en') return 'en-US';
  return 'ar-DZ';
}

export function getSpeechSynthesisLangs(locale: string): string[] {
  if (locale === 'fr') return ['fr-FR', 'fr-CA', 'fr'];
  if (locale === 'en') return ['en-US', 'en-GB', 'en'];
  return ['ar-DZ', 'ar-SA', 'ar-EG', 'ar'];
}

export function getDefaultGeminiVoice(locale: string): 'Aoede' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir' {
  void locale;
  return 'Aoede';
}

/**
 * Clean Markdown links, formatting tokens, and decorative symbols so TTS reads naturally.
 */
export function stripMarkdownForSpeech(raw: string): string {
  if (!raw) return '';
  return raw
    // Convert [Title](url) -> Title
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    // Strip any bare HTTP/HTTPS/www URLs so TTS never reads URL characters aloud
    .replace(/https?:\/\/[^\s)\]]+/gi, '')
    .replace(/\bwww\.[^\s)\]]+/gi, '')
    // Strip internal locale paths (/ar/..., /fr/..., /en/...) and UUIDs
    .replace(/(?:^|\s)\/(?:ar|fr|en)\/[^\s،.)\]]+/gi, ' ')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '')
    // Remove code blocks and inline backticks
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    // Remove headings, bold, italic, blockquote markers
    .replace(/^[#>*\-\u2022]+\s+/gm, '')
    .replace(/[*_~]+/g, '')
    // Clean dangling colons left behind after URL removal
    .replace(/(?:الرابط(?:\s+هذا)?|المعاينة|Lien)\s*:\s*(?=[،.\n]|$)/gi, '$1 ')
    // Replace slashes/pipes that read awkwardly aloud
    .replace(/\s*\|\s*/g, '، ')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePcmMimeParams(mimeType: string): { sampleRate: number; channels: number } {
  const rateMatch = mimeType.match(/rate=(\d+)/i);
  const chanMatch = mimeType.match(/channels=(\d+)/i);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]) || 24000)) : 24000;
  const channels = chanMatch ? Math.max(1, Math.min(2, Number(chanMatch[1]) || 1)) : 1;
  return { sampleRate, channels };
}

/**
 * Wrap raw little-endian 16-bit signed PCM (audio/l16) with a standard 44-byte RIFF/WAVE header.
 */
export function wrapPcmL16AsWav(
  pcmBuffer: Buffer,
  sampleRate: number = 24000,
  channels: number = 1
): Buffer {
  const bitsPerSample = 16;
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const dataSize = pcmBuffer.length - (pcmBuffer.length % blockAlign);

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer.subarray(0, dataSize)]);
}

/**
 * Extract signed 16-bit LE PCM samples from a WAV (RIFF) buffer or raw audio/l16 payload.
 */
export function extractPcmL16Samples(
  buffer: Buffer,
  mimeType: string
): { samples: Int16Array; sampleRate: number; channels: number } | null {
  if (!buffer || buffer.length < 4) return null;

  if (buffer.length >= 44 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') {
    let offset = 12;
    let channels = 1;
    let sampleRate = 24000;
    let bitsPerSample = 16;
    let dataStart = -1;
    let dataSize = 0;

    while (offset + 8 <= buffer.length) {
      const chunkId = buffer.toString('ascii', offset, offset + 4);
      const chunkSize = buffer.readUInt32LE(offset + 4);
      const bodyStart = offset + 8;

      if (chunkId === 'fmt ' && bodyStart + 16 <= buffer.length) {
        channels = buffer.readUInt16LE(bodyStart + 2) || 1;
        sampleRate = buffer.readUInt32LE(bodyStart + 4) || 24000;
        bitsPerSample = buffer.readUInt16LE(bodyStart + 14) || 16;
      } else if (chunkId === 'data') {
        dataStart = bodyStart;
        dataSize = Math.min(chunkSize, buffer.length - bodyStart);
        break;
      }

      offset = bodyStart + chunkSize + (chunkSize % 2);
    }

    if (dataStart < 0 || dataSize < 2 || bitsPerSample !== 16) return null;
    const sampleCount = Math.floor(dataSize / 2);
    const samples = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = buffer.readInt16LE(dataStart + i * 2);
    }
    return { samples, sampleRate, channels };
  }

  if (/audio\/l16/i.test(mimeType)) {
    const { sampleRate, channels } = parsePcmMimeParams(mimeType);
    const sampleCount = Math.floor(buffer.length / 2);
    if (sampleCount === 0) return null;
    const samples = new Int16Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = buffer.readInt16LE(i * 2);
    }
    return { samples, sampleRate, channels };
  }

  return null;
}

export function isAudibleAudioBuffer(buffer: Buffer, mimeType: string): boolean {
  if (!buffer || buffer.length < 256) return false;
  const pcm = extractPcmL16Samples(buffer, mimeType);
  if (!pcm) {
    // Non-PCM encoded format (e.g. MP3/OGG) with reasonable non-empty size
    return buffer.length >= 512;
  }
  const { samples } = pcm;
  if (samples.length < 400) return false;
  let peak = 0;
  const step = Math.max(1, Math.floor(samples.length / 4000));
  for (let i = 0; i < samples.length; i += step) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
    if (peak >= 80) return true;
  }
  return false;
}

/**
 * Transcode WAV / raw audio/l16 PCM into genuine MP3 (audio/mpeg) in pure JS
 * so Telegram `sendVoice` and web `<audio>` play reliably across all clients.
 */
export async function encodeAudioToMp3(
  buffer: Buffer,
  mimeType: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const extracted = extractPcmL16Samples(buffer, mimeType);
  if (!extracted) return null;

  const { samples, sampleRate, channels } = extracted;
  const lame = await import('@breezystack/lamejs');
  const Mp3Encoder = lame.Mp3Encoder || lame.default?.Mp3Encoder;
  if (typeof Mp3Encoder !== 'function') {
    return null;
  }

  const encoder = new Mp3Encoder(channels, sampleRate, 96);
  const chunks: Buffer[] = [];
  const blockSize = 1152;

  if (channels === 2) {
    const half = Math.floor(samples.length / 2);
    const left = new Int16Array(half);
    const right = new Int16Array(half);
    for (let i = 0; i < half; i++) {
      left[i] = samples[i * 2];
      right[i] = samples[i * 2 + 1];
    }
    for (let i = 0; i < half; i += blockSize) {
      const encoded = encoder.encodeBuffer(
        left.subarray(i, i + blockSize),
        right.subarray(i, i + blockSize)
      );
      if (encoded.length > 0) chunks.push(Buffer.from(encoded));
    }
  } else {
    for (let i = 0; i < samples.length; i += blockSize) {
      const encoded = encoder.encodeBuffer(samples.subarray(i, i + blockSize));
      if (encoded.length > 0) chunks.push(Buffer.from(encoded));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(Buffer.from(tail));

  const mp3Buffer = Buffer.concat(chunks);
  if (mp3Buffer.length < 256) return null;
  return { buffer: mp3Buffer, mimeType: 'audio/mpeg' };
}
