/**
 * Parses Algerian Darija, Arabic, French, and numeric price expressions into Algerian Dinars (DZD).
 * Examples:
 * - "8000" / "8000 دج" / "8000 DA" -> 8000
 * - "800 ألف" / "800 الف" / "ثمانمية ألف" -> 8000 (centimes shorthand in Algeria)
 * - "6 آلاف" / "ستة آلاف دينار" -> 6000
 * - "مليون" -> 10000
 * - "مليون ونص" -> 15000
 * - "مليون وميتين" / "مليون و 200" -> 12000
 * - "مليونين" / "زوج ملاين" -> 20000
 */

const ARABIC_WORD_NUMBERS: Array<[RegExp, number]> = [
  [/ثمانم[ية]ة|تمنم[ية]ة|ثمنم[ية]ة/g, 800],
  [/سبعم[ية]ة/g, 700],
  [/ستم[ية]ة/g, 600],
  [/خمسم[ية]ة/g, 500],
  [/ربعم[ية]ة|أربعم[ية]ة/g, 400],
  [/ثلاثم[ية]ة|تلت ?م[ية]ة/g, 300],
  [/م[ية]تين|مئتين/g, 200],
  [/م[ية]ة|مائة/g, 100],
  [/عشرة|عشر/g, 10],
  [/تسعة|تسع/g, 9],
  [/ثمان[ية]ة|تمن[ية]ة|ثمن/g, 8],
  [/سبعة|سبع/g, 7],
  [/ستة|ست/g, 6],
  [/خمسة|خمس/g, 5],
  [/ربعة|أربعة|ربع|أربع/g, 4],
  [/ثلاثة|تلاتة|ثلاث|تلات/g, 3],
  [/زوج|اثنين|زوز/g, 2]
];

function normalizeArabicDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,،\s]+(?=\d{3}\b)/g, '');
}

export interface ParsedPriceResult {
  dzd: number | null;
  unitDetected: 'dzd' | 'centimes_alf' | 'centimes_million' | 'numeric';
  note?: string;
}

export function parseAlgerianDzdPrice(input: number | string | undefined | null): ParsedPriceResult {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) {
      return { dzd: null, unitDetected: 'numeric' };
    }
    return { dzd: Math.round(input), unitDetected: 'numeric' };
  }

  const raw = normalizeArabicDigits(String(input || '').trim());
  if (!raw) return { dzd: null, unitDetected: 'numeric' };

  const lower = raw.toLowerCase();

  // 1. Algerian "مليون / ملاين" (centimes: 1 million = 10,000 DZD)
  if (/(مليون|ملاين|ملايين|million)/i.test(lower)) {
    let baseMillions = 1;
    if (/نص\s*مليون|نصف\s*مليون/i.test(lower)) {
      return { dzd: 5000, unitDetected: 'centimes_million', note: 'نص مليون = 5000 دج' };
    }
    if (/مليونين|زوج\s*ملاين|زوز\s*ملاين/i.test(lower)) {
      baseMillions = 2;
    } else {
      const numMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:مليون|ملاين|ملايين|million)/i);
      if (numMatch) {
        baseMillions = Number(numMatch[1].replace(',', '.'));
      } else {
        for (const [re, val] of ARABIC_WORD_NUMBERS) {
          if (val <= 20 && new RegExp(`${re.source}\\s*(?:ملاين|ملايين|مليون)`, 'i').test(lower)) {
            baseMillions = val;
            break;
          }
        }
      }
    }

    let extraDzd = 0;
    if (/ونص|ونصف/i.test(lower)) {
      extraDzd = 5000;
    } else {
      const afterMillion = lower.split(/مليونين|ملاين|ملايين|مليون|million/i)[1] || '';
      const numExtra = afterMillion.match(/(\d{2,3})/);
      if (numExtra) {
        const val = Number(numExtra[1]);
        // "مليون و 200" = 10,000 + 2,000 = 12,000 DZD
        extraDzd = val >= 100 ? val * 10 : val * 100;
      } else {
        for (const [re, val] of ARABIC_WORD_NUMBERS) {
          if (val >= 100 && re.test(afterMillion)) {
            extraDzd = val * 10;
            break;
          }
        }
      }
    }

    return {
      dzd: Math.round(baseMillions * 10000 + extraDzd),
      unitDetected: 'centimes_million',
      note: `Algerian million centimes converted to ${Math.round(baseMillions * 10000 + extraDzd)} DZD`
    };
  }

  // 2. Explicit DZD / DA currency unit (e.g. "8000 دج", "6500 دينار", "9000 DA")
  const directDzd = lower.match(/(\d{3,7})\s*(?:دج|د\.ج|دينار|dzd|da)\b/i);
  if (directDzd && !/ألف|الف|آلاف|الاف/.test(lower)) {
    return { dzd: Number(directDzd[1]), unitDetected: 'dzd' };
  }

  // 3. Centimes "ألف / الف" vs Arabic thousands "آلاف"
  if (/(ألف|الف|آلاف|الاف)/i.test(lower)) {
    const numMatches = lower.match(/\d+/g);
    let n = numMatches ? Number(numMatches[0]) : 0;
    if (!n) {
      for (const [re, val] of ARABIC_WORD_NUMBERS) {
        if (re.test(lower)) {
          n = val;
          break;
        }
      }
    }
    if (n > 0) {
      // Explicit "آلاف" or <= 99 (e.g. "6 آلاف", "10 آلاف", "8 آلاف دينار") -> N * 1000 DZD
      if (/آلاف|الاف|دينار|دج|da/i.test(lower) && n < 100) {
        return { dzd: n * 1000, unitDetected: 'dzd' };
      }
      // Standard Algerian centimes shorthand: 100..999 ألف -> N * 10 DZD (e.g. "800 ألف" -> 8,000 DZD)
      if (n >= 100 && n <= 999) {
        return {
          dzd: n * 10,
          unitDetected: 'centimes_alf',
          note: `${n} ألف سنتيم = ${n * 10} دج`
        };
      }
      if (n < 100) {
        return { dzd: n * 1000, unitDetected: 'dzd' };
      }
      return { dzd: n, unitDetected: 'numeric' };
    }
  }

  // 4. Plain number fallback
  const plain = lower.match(/\b(\d{3,7})\b/);
  if (plain) {
    return { dzd: Number(plain[1]), unitDetected: 'numeric' };
  }

  return { dzd: null, unitDetected: 'numeric' };
}
