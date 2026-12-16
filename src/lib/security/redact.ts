import 'server-only';

const ENV_SECRET_NAMES = [
  'AGENT_HUB_COOKIE_SECRET',
  'AGENT_HUB_PASSCODE',
  'TELEGRAM_WEBHOOK_SECRET',
  'TELEGRAM_BOT_TOKEN',
  'PUBLISHER_TELEGRAM_BOT_TOKEN',
  'GEMINI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'ELEVENLABS_API_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'PUBLISHER_API_KEY',
  'TOURISM_AGENT_API_KEY',
  'CLOUDINARY_API_SECRET',
  'CLOUDINARY_URL',
  'DATABASE_URL',
  'DIRECT_URL',
  'APP_ENCRYPTION_KEY'
] as const;

const SENSITIVE_KEY_PATTERN =
  /^(?:authorization|cookie|set-cookie|x-api-key|x-telegram-bot-api-secret-token|x-publisher-callback-secret|.*(?:token|secret|password|passcode|api[_-]?key|credential|private[_-]?key).*)$/i;

export function redactSecrets(input: string): string {
  if (!input) return '';
  let out = input;

  // Telegram bot URLs & tokens
  out = out.replace(/\/bot\d{6,14}:[A-Za-z0-9_-]{20,}/g, '/bot[REDACTED_TELEGRAM_TOKEN]');
  out = out.replace(/\b\d{6,14}:[A-Za-z0-9_-]{25,}\b/g, '[REDACTED_TELEGRAM_TOKEN]');

  // Authorization headers & Bearer tokens
  out = out.replace(/(Authorization\s*:\s*Bearer\s+)[^\s"',;]+/gi, '$1[REDACTED]');
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]');

  // Known token prefixes & JWTs
  out = out.replace(/\bfb[p|t]_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_API_KEY]');
  out = out.replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_GOOGLE_KEY]');
  out = out.replace(/\bsk[_-][A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]');
  out = out.replace(/\bgha_[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_API_KEY]');
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    '[REDACTED_JWT]'
  );

  // Query string / key=value secrets
  out = out.replace(
    /([?&](?:api_?key|key|token|secret|password|passcode|access_token|secret_token)=)[^&\s]+/gi,
    '$1[REDACTED]'
  );

  // Connection strings with embedded credentials (postgres://user:pass@host, cloudinary://key:secret@cloud)
  out = out.replace(/((?:postgres(?:ql)?|cloudinary|https?):\/\/[^:/\s]+:)[^@\s/]+@/gi, '$1[REDACTED]@');

  // Literal values from runtime env secrets
  for (const name of ENV_SECRET_NAMES) {
    const val = process.env[name]?.trim();
    if (val && val.length >= 8 && out.includes(val)) {
      out = out.split(val).join(`[REDACTED_${name}]`);
    }
  }

  return out;
}

export function redactObject<T>(value: T, depth: number = 0): T {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactSecrets(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactObject(v, depth + 1);
      }
    }
    return out as T;
  }
  return value;
}

export function safeErrorMessage(err: unknown, maxLen: number = 400): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? 'Unknown error');
  return redactSecrets(String(raw || 'Unknown error')).slice(0, maxLen);
}
