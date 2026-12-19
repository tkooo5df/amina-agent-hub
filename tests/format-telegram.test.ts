import { describe, expect, it } from 'vitest';
import {
  formatTelegramHtml,
  formatTelegramLinkList,
  splitTelegramHtmlSafely,
  stripTelegramHtml
} from '@/lib/telegram/format-telegram';
import { buildUsageReportText } from '@/lib/telegram/usage-menu';

describe('formatTelegramHtml', () => {
  it('converts markdown bold, bullets, headings, and strips all raw asterisks', () => {
    const input = [
      '### تقرير مبيعات CONTIDIGITAL',
      '---',
      '**الإيرادات اليوم:** 12,500 DA',
      '* الطلبات: `15` طلب',
      '* ROI < 0% & Profit > 0',
      '  * عميل: *أحمد*',
      'نص عادي * غير مغلق'
    ].join('\n');

    const out = formatTelegramHtml(input);
    expect(out).not.toContain('*');
    expect(out).not.toContain('###');
    expect(out).toContain('📌 <b>تقرير مبيعات CONTIDIGITAL</b>');
    expect(out).toContain('━━━━━━━━━━━━━━');
    expect(out).toContain('<b>الإيرادات اليوم:</b> 12,500 DA');
    expect(out).toContain('▫️ الطلبات: <code>15</code> طلب');
    expect(out).toContain('ROI &lt; 0% &amp; Profit &gt; 0');
    expect(out).toContain('◦ عميل: <i>أحمد</i>');
  });

  it('converts markdown pipe tables into mobile-friendly structured cards', () => {
    const input = [
      '| المنتج | السعر | المخزون |',
      '|---|---|---|',
      '| Netflix 4K | 650 DA | 12 |',
      '| ChatGPT Plus | 1500 DA | 8 |'
    ].join('\n');

    const out = formatTelegramHtml(input);
    expect(out).not.toContain('|');
    expect(out).toContain('📋 <b>المنتج · السعر · المخزون</b>');
    expect(out).toContain('▫️ Netflix 4K — 650 DA — 12');
    expect(out).toContain('▫️ ChatGPT Plus — 1500 DA — 8');
  });

  it('preserves explicit <pre> aligned monospace tables intact', () => {
    const table = '<pre>#  | USD   | Bot\n---+-------+--------\n1  | $0.30 | @test_bot</pre>';
    const out = formatTelegramHtml(table);
    expect(out).toBe(table);
  });

  it('preserves valid Telegram HTML tags and strips cleanly for plain fallback', () => {
    const input = '<b>ملخص</b> <code>DM-100</code> <blockquote>ملاحظة مهمة</blockquote>';
    const out = formatTelegramHtml(input);
    expect(out).toBe(input);
    expect(stripTelegramHtml(out)).toBe('ملخص DM-100 ملاحظة مهمة');
  });

  it('formats numbered lists, strikethrough, link cards, and splits safely without cutting HTML tags', () => {
    const numbered = formatTelegramHtml('1. **الخطوة الأولى** ~~قديم~~\n2. تفعيل النشر');
    expect(numbered).not.toContain('*');
    expect(numbered).toContain('🔹 <b>1.</b> <b>الخطوة الأولى</b> <s>قديم</s>');
    expect(numbered).toContain('🔹 <b>2.</b> تفعيل النشر');

    const linkCard = formatTelegramLinkList([
      'معاينة العرض: https://ghaexplore.vercel.app/ar/stays/oasis-1',
      'https://example.com/proof'
    ]);
    expect(linkCard).toContain('🔗 <b>روابط المعاينة والدليل</b>');
    expect(linkCard).toContain('<a href="https://ghaexplore.vercel.app/ar/stays/oasis-1">فتح الرابط</a>');
    expect(linkCard).toContain('<a href="https://example.com/proof">فتح الرابط المباشر</a>');

    const longInput = Array.from({ length: 120 }, (_, i) => `- **عنصر ${i + 1}:** تفاصيل مهمة جداً`).join('\n');
    const chunks = splitTelegramHtmlSafely(longInput, 1200);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk).not.toContain('*');
      expect((chunk.match(/<b>/g) || []).length).toBe((chunk.match(/<\/b>/g) || []).length);
    }
  });

  it('builds star-free Telegram HTML usage reports for all tabs', async () => {
    for (const tab of ['overview', 'models', 'tts', 'services'] as const) {
      const report = await buildUsageReportText(tab);
      expect(report).not.toContain('*');
      expect(report).toContain('━━━━━━━━━━━━━━');
      expect(report).toContain('<b>');
    }
  });
});
