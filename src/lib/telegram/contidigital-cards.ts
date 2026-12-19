import { getContidigitalConfig } from '@/lib/contidigital/contidigital-client';

export type SupplierCardTab = 'best' | 'local' | 'all' | 'bal' | 'bots';
export type ProductCardMode = 'all' | 'low';

export interface SupplierLocalOffer {
  offerId?: string;
  productId?: string;
  productName?: string;
  offerName?: string;
  sellingPriceDzd?: number;
  sellingPriceUsd?: number;
  costUsd?: number | null;
  stock?: number;
  unusedAutoCodesCount?: number;
  deliveryType?: string;
  active?: boolean;
  aiverseServiceId?: string | null;
  prodsellerProductId?: string | null;
}

export interface SupplierExternalOffer {
  supplierId?: string | null;
  supplier?: string;
  supplierBot?: string | null;
  supplierBotUrl?: string | null;
  externalId?: string;
  name?: string;
  costUsd?: number | null;
  liveCostDzd?: number;
  suggestedSellDzd?: number;
  stock?: number | string;
}

export interface SupplierDirectoryEntry {
  id: string;
  name: string;
  botUsername: string | null;
  botUrl: string | null;
  kind: 'api' | 'bot_only' | 'offline_api';
  docUrl?: string | null;
  topUpBotUsername?: string | null;
  note?: string | null;
}

export interface SupplierWalletBalance extends SupplierDirectoryEntry {
  ok: boolean;
  balanceUsd: number | null;
  currency: string;
  rawStatus?: string | null;
}

export interface ContidigitalSupplierSearchOutput {
  ok?: boolean;
  error?: string;
  query?: string;
  exchangeRateDzdPerUsd?: number;
  balances?: {
    aiverseHub?: Record<string, unknown> | null;
    prodSeller?: Record<string, unknown> | null;
    g2gConfigured?: boolean;
    g2gServicesCount?: number;
    wallets?: SupplierWalletBalance[];
  };
  supplierDirectoryCount?: number;
  matchedBots?: SupplierDirectoryEntry[];
  supplierDirectory?: SupplierDirectoryEntry[];
  localMatchingCount?: number;
  localOffers?: SupplierLocalOffer[];
  externalMatchingCount?: number;
  bestSupplierDeals?: SupplierExternalOffer[];
  externalOffers?: SupplierExternalOffer[];
}

export interface ContidigitalProductOfferItem {
  offerId?: string;
  name?: string;
  duration?: string | null;
  priceDzd?: number;
  priceUsd?: number;
  costUsd?: number | null;
  stock?: number;
  unusedAutoCodes?: number;
  active?: boolean;
  deliveryType?: string;
}

export interface ContidigitalProductItem {
  productId?: string;
  name?: string;
  slug?: string;
  category?: string | null;
  visible?: boolean;
  pinned?: boolean;
  salesCount?: number;
  offers?: ContidigitalProductOfferItem[];
}

export interface ContidigitalProductListOutput {
  ok?: boolean;
  error?: string;
  count?: number;
  products?: ContidigitalProductItem[];
}

export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramReplyMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export interface StructuredTelegramCard {
  text: string;
  replyMarkup: TelegramReplyMarkup;
}

interface TableColumnSpec {
  header: string;
  maxWidth: number;
  align?: 'left' | 'right';
}

const MAX_TELEGRAM_HTML_CHARS = 3850;
const MAX_CALLBACK_BYTES = 64;

export function escapeTelegramCardHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Telegram strictly limits inline callback_data to 64 UTF-8 bytes.
 */
export function encodeTelegramCallback(prefix: string, rawQuery: string): string {
  const clean = rawQuery
    .replace(/[\r\n:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const prefixBytes = Buffer.byteLength(prefix, 'utf8');
  if (prefixBytes >= MAX_CALLBACK_BYTES) {
    return prefix.slice(0, MAX_CALLBACK_BYTES);
  }

  let acc = '';
  for (const ch of Array.from(clean)) {
    const next = acc + ch;
    if (prefixBytes + Buffer.byteLength(next, 'utf8') > MAX_CALLBACK_BYTES) {
      break;
    }
    acc = next;
  }
  return `${prefix}${acc.trim()}`;
}

function formatDzd(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return `${Math.round(num).toLocaleString('en-US')} دج`;
}

function formatDzdCompact(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return `${Math.round(num)} DA`;
}

function formatUsd(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return `$${num.toFixed(2)}`;
}

function formatStockCompact(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '-';
  }
  const s = String(value).trim();
  if (/^unlimited$/i.test(s)) return 'Inf';
  if (/^in\s*stock$/i.test(s)) return 'OK';
  return s;
}

/**
 * Removes wide emojis/control characters inside <pre> table cells so monospace columns align cleanly.
 */
function sanitizeTableCell(value: unknown, maxWidth: number): string {
  const cleaned = String(value ?? '')
    .replace(/[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu, '')
    .replace(/[\r\n\t|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= maxWidth) return cleaned;
  if (maxWidth <= 2) return cleaned.slice(0, maxWidth);
  return `${cleaned.slice(0, maxWidth - 2)}..`;
}

function padCell(text: string, width: number, align: 'left' | 'right' = 'left'): string {
  if (text.length >= width) return text.slice(0, width);
  const pad = ' '.repeat(width - text.length);
  return align === 'right' ? `${pad}${text}` : `${text}${pad}`;
}

/**
 * Builds an aligned monospace Markdown-style table inside <pre>...</pre>.
 */
function buildMonospaceTable(
  columns: TableColumnSpec[],
  rawRows: string[][],
  maxPreChars = 2400,
): { html: string; shownCount: number; omittedCount: number } {
  const sanitizedRows = rawRows.map((row) =>
    columns.map((col, idx) => sanitizeTableCell(row[idx] ?? '-', col.maxWidth)),
  );

  const widths = columns.map((col, idx) => {
    const cellMax = sanitizedRows.reduce((max, r) => Math.max(max, r[idx].length), 0);
    return Math.min(col.maxWidth, Math.max(col.header.length, cellMax));
  });

  const formatRow = (cells: string[]) =>
    cells.map((cell, idx) => padCell(cell, widths[idx], columns[idx].align)).join(' | ');

  const headerLine = formatRow(columns.map((c) => c.header));
  const dividerLine = widths.map((w) => '-'.repeat(w)).join('-+-');

  const lines: string[] = [headerLine, dividerLine];
  let totalLen = headerLine.length + dividerLine.length + 14;
  let shownCount = 0;

  for (const row of sanitizedRows) {
    const rowLine = formatRow(row);
    if (totalLen + rowLine.length + 1 > maxPreChars && shownCount > 0) {
      break;
    }
    lines.push(rowLine);
    totalLen += rowLine.length + 1;
    shownCount += 1;
  }

  return {
    html: `<pre>${escapeTelegramCardHtml(lines.join('\n'))}</pre>`,
    shownCount,
    omittedCount: Math.max(0, sanitizedRows.length - shownCount),
  };
}

function extractWalletBalance(wallet: Record<string, unknown> | null | undefined): string {
  if (!wallet || typeof wallet !== 'object') return 'N/A';

  const nestedData =
    wallet.data && typeof wallet.data === 'object'
      ? (wallet.data as Record<string, unknown>)
      : null;

  const candidates = [
    wallet.balance,
    wallet.usd,
    wallet.credit,
    wallet.wallet,
    wallet.amount,
    nestedData?.balance,
    nestedData?.usd,
    nestedData?.credit,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return `$${candidate.toFixed(2)}`;
    }
    if (typeof candidate === 'string' && candidate.trim()) {
      const cleaned = candidate.trim();
      const parsed = Number(cleaned.replace(/[^0-9.-]/g, ''));
      if (Number.isFinite(parsed) && /^\$?\s*[0-9]+(\.[0-9]+)?$/.test(cleaned)) {
        return `$${parsed.toFixed(2)}`;
      }
      return cleaned;
    }
  }

  return 'Active';
}

function resolveSiteUrl(): string {
  const raw = getContidigitalConfig().siteUrl || 'https://www.contidigital.online';
  return raw.replace(/\/+$/, '');
}

function resolveCompactSupplierName(offer: SupplierExternalOffer): string {
  if (offer.supplierBot && offer.supplierBot.trim()) {
    return offer.supplierBot.trim();
  }
  return String(offer.supplier || 'Supplier').replace(/\s*\(@[^)]+\)/g, '').trim();
}

function assembleCardSafely(parts: string[], footerLine: string): string {
  const out: string[] = [];
  let len = footerLine.length + 4;
  for (const part of parts) {
    if (!part) continue;
    const addition = out.length === 0 ? part : `\n\n${part}`;
    if (len + addition.length > MAX_TELEGRAM_HTML_CHARS && out.length > 0) {
      break;
    }
    out.push(addition);
    len += addition.length;
  }
  if (footerLine) {
    out.push(`\n\n${footerLine}`);
  }
  return out.join('').trim();
}

export function buildContidigitalSupplierCard(
  data: ContidigitalSupplierSearchOutput,
  tab: SupplierCardTab = 'best',
  fallbackQuery = '',
): StructuredTelegramCard {
  const query = (data.query || fallbackQuery || '').trim();
  const siteUrl = resolveSiteUrl();
  const rate = Number(data.exchangeRateDzdPerUsd || 0);
  const localOffers = Array.isArray(data.localOffers) ? data.localOffers : [];
  const bestDeals = Array.isArray(data.bestSupplierDeals) ? data.bestSupplierDeals : [];
  const externalOffers = Array.isArray(data.externalOffers) ? data.externalOffers : [];
  const matchedBots = Array.isArray(data.matchedBots) ? data.matchedBots : [];
  const directoryBots = Array.isArray(data.supplierDirectory) ? data.supplierDirectory : [];
  const wallets = Array.isArray(data.balances?.wallets) ? data.balances.wallets : [];
  const localCount = Number(data.localMatchingCount ?? localOffers.length);
  const extCount = Number(data.externalMatchingCount ?? externalOffers.length);

  const headerPart = [
    '🏪 <b>جدول مقارنة الموردين — CONTIDIGITAL</b>',
    [
      query && query !== '(all)'
        ? `🔍 <b>البحث:</b> <code>${escapeTelegramCardHtml(query)}</code>`
        : '🔍 <b>العرض:</b> الكل',
      `💱 <code>${rate > 0 ? `${Math.round(rate).toLocaleString('en-US')} دج/$` : '-'}</code>`,
      `📦 المتجر: <code>${localCount}</code>`,
      `🌐 الموردين: <code>${extCount}</code>`,
    ].join('  |  '),
  ].join('\n');

  const bodyParts: string[] = [headerPart];

  if (tab === 'best') {
    const sourceDeals = bestDeals.length > 0 ? bestDeals : externalOffers.slice(0, 10);
    if (sourceDeals.length === 0 && matchedBots.length > 0) {
      const botRows = matchedBots.slice(0, 12).map((b, i) => [
        String(i + 1),
        b.kind === 'bot_only' ? 'Manual' : b.kind === 'offline_api' ? '404' : 'API',
        b.botUsername || '-',
        b.name,
      ]);
      const tbl = buildMonospaceTable(
        [
          { header: '#', maxWidth: 2, align: 'right' },
          { header: 'Type', maxWidth: 6 },
          { header: 'Bot', maxWidth: 22 },
          { header: 'Store', maxWidth: 22 },
        ],
        botRows,
      );
      bodyParts.push(tbl.html);
      const links = matchedBots.slice(0, 5).map((b) => {
        const link =
          b.botUsername && b.botUrl
            ? `<a href="${escapeTelegramCardHtml(b.botUrl)}">${escapeTelegramCardHtml(b.botUsername)}</a>`
            : escapeTelegramCardHtml(b.botUsername || b.name);
        return `▫️ ${link} — <b>${escapeTelegramCardHtml(b.name)}</b>`;
      });
      bodyParts.push(`🔗 <b>روابط البوتات:</b>\n${links.join('\n')}`);
    } else if (sourceDeals.length === 0) {
      bodyParts.push(
        '⚠️ <b>لا توجد نتائج مطابقة من الموردين الخارجيين حالياً.</b>\nجرّب تبويب <b>🤖 بوتات الموردين</b> أو <b>📦 عروض المتجر</b>.',
      );
    } else {
      const rows = sourceDeals.slice(0, 10).map((deal, idx) => [
        String(idx + 1),
        formatUsd(deal.costUsd),
        formatDzdCompact(deal.liveCostDzd),
        formatStockCompact(deal.stock),
        resolveCompactSupplierName(deal),
        deal.name || '-',
      ]);

      const tbl = buildMonospaceTable(
        [
          { header: '#', maxWidth: 2, align: 'right' },
          { header: 'USD', maxWidth: 7, align: 'right' },
          { header: 'DZD', maxWidth: 8, align: 'right' },
          { header: 'Stk', maxWidth: 4, align: 'right' },
          { header: 'Supplier / Bot', maxWidth: 20 },
          { header: 'Product', maxWidth: 28 },
        ],
        rows,
      );
      bodyParts.push(tbl.html);

      const topLinks = sourceDeals.slice(0, 5).map((deal, idx) => {
        const extId = escapeTelegramCardHtml(deal.externalId || '-');
        const botPart =
          deal.supplierBot && deal.supplierBotUrl && /^https:\/\//i.test(deal.supplierBotUrl)
            ? `<a href="${escapeTelegramCardHtml(deal.supplierBotUrl)}">${escapeTelegramCardHtml(deal.supplierBot)}</a>`
            : escapeTelegramCardHtml(resolveCompactSupplierName(deal));
        return `▫️ <b>#${idx + 1}</b> ${botPart} · ID: <code>${extId}</code> · بيع مقترح: <b>${formatDzd(deal.suggestedSellDzd)}</b>`;
      });
      bodyParts.push(`🔗 <b>معرّفات النسخ وروابط البوتات:</b>\n${topLinks.join('\n')}`);

      if (localOffers.length > 0) {
        const localMini = localOffers.slice(0, 2).map((o) => {
          const stk = Number(o.stock ?? 0) + Number(o.unusedAutoCodesCount ?? 0);
          return `   ${o.active ? '✅' : '⏸️'} <b>${escapeTelegramCardHtml(o.productName || '')}</b> (${escapeTelegramCardHtml(o.offerName || '')}) — <b>${formatDzd(o.sellingPriceDzd)}</b> · مخزون: <code>${stk}</code>`;
        });
        bodyParts.push(`📦 <b>المتوفر في متجرك (${localOffers.length}):</b>\n${localMini.join('\n')}`);
      }
    }
  } else if (tab === 'local') {
    if (localOffers.length === 0) {
      bodyParts.push('📦 <b>لا توجد عروض مطابقة داخل متجر CONTIDIGITAL لهذه الكلمة.</b>');
    } else {
      const rows = localOffers.slice(0, 15).map((offer, idx) => [
        String(idx + 1),
        formatDzdCompact(offer.sellingPriceDzd),
        formatUsd(offer.costUsd),
        String(offer.stock ?? 0),
        String(offer.unusedAutoCodesCount ?? 0),
        `${offer.productName || ''} - ${offer.offerName || ''}`,
      ]);
      const tbl = buildMonospaceTable(
        [
          { header: '#', maxWidth: 2, align: 'right' },
          { header: 'Sell', maxWidth: 8, align: 'right' },
          { header: 'Cost', maxWidth: 6, align: 'right' },
          { header: 'Stk', maxWidth: 4, align: 'right' },
          { header: 'Code', maxWidth: 4, align: 'right' },
          { header: 'Product - Offer', maxWidth: 28 },
        ],
        rows,
        2800,
      );
      bodyParts.push(tbl.html);
      if (tbl.omittedCount > 0) {
        bodyParts.push(`<i>… وهناك ${tbl.omittedCount} عروض أخرى داخل إدارة المنتجات.</i>`);
      }
    }
  } else if (tab === 'all') {
    if (externalOffers.length === 0) {
      bodyParts.push('🌐 <b>لا توجد عروض خارجية مطابقة حالياً.</b>');
    } else {
      const rows = externalOffers.slice(0, 18).map((offer, idx) => [
        String(idx + 1),
        formatUsd(offer.costUsd),
        formatDzdCompact(offer.liveCostDzd),
        formatStockCompact(offer.stock),
        resolveCompactSupplierName(offer),
        offer.name || '-',
      ]);
      const tbl = buildMonospaceTable(
        [
          { header: '#', maxWidth: 2, align: 'right' },
          { header: 'USD', maxWidth: 7, align: 'right' },
          { header: 'DZD', maxWidth: 8, align: 'right' },
          { header: 'Stk', maxWidth: 4, align: 'right' },
          { header: 'Supplier / Bot', maxWidth: 20 },
          { header: 'Product', maxWidth: 28 },
        ],
        rows,
        3000,
      );
      bodyParts.push(tbl.html);
      if (tbl.omittedCount > 0) {
        bodyParts.push(`<i>… وهناك ${tbl.omittedCount} عروض إضافية في البحث الشامل بالموقع.</i>`);
      }
    }
  } else if (tab === 'bots') {
    const listToShow = directoryBots.length > 0 ? directoryBots : matchedBots;
    if (listToShow.length === 0) {
      bodyParts.push('🤖 <b>لا توجد بوتات موردين مسجلة في الرد الحالي.</b>');
    } else {
      const rows = listToShow.slice(0, 22).map((b, i) => [
        String(i + 1),
        b.kind === 'bot_only' ? 'Manual' : b.kind === 'offline_api' ? '404' : 'API',
        b.botUsername || '-',
        b.name,
      ]);
      const tbl = buildMonospaceTable(
        [
          { header: '#', maxWidth: 2, align: 'right' },
          { header: 'Type', maxWidth: 6 },
          { header: 'Telegram Bot', maxWidth: 22 },
          { header: 'Store', maxWidth: 20 },
        ],
        rows,
        2400,
      );
      bodyParts.push(tbl.html);

      const quickLinks = listToShow
        .filter((b) => b.botUsername && b.botUrl)
        .slice(0, 12)
        .map(
          (b) =>
            `<a href="${escapeTelegramCardHtml(b.botUrl!)}">${escapeTelegramCardHtml(b.botUsername!)}</a>`,
        );
      if (quickLinks.length > 0) {
        bodyParts.push(`🔗 <b>فتح مباشر:</b> ${quickLinks.join('  •  ')}`);
      }
    }
  } else {
    const g2gText = data.balances?.g2gConfigured
      ? `OK (${Number(data.balances?.g2gServicesCount ?? 0)})`
      : 'OFF';

    if (wallets.length > 0) {
      const sorted = [...wallets].sort((a, b) => (b.balanceUsd ?? -1) - (a.balanceUsd ?? -1));
      const rows = sorted.map((w) => [
        w.botUsername || w.name,
        w.ok && w.balanceUsd !== null ? `$${w.balanceUsd.toFixed(2)} ${w.currency || 'USD'}` : 'N/A',
        w.ok ? 'OK' : w.rawStatus || 'Err',
      ]);
      rows.push(['G2G Marketplace', '-', g2gText]);
      const tbl = buildMonospaceTable(
        [
          { header: 'Supplier / Bot', maxWidth: 22 },
          { header: 'Balance', maxWidth: 12, align: 'right' },
          { header: 'Status', maxWidth: 8 },
        ],
        rows,
        3000,
      );
      bodyParts.push(tbl.html);
    } else {
      const aiverse = extractWalletBalance(data.balances?.aiverseHub);
      const prodSeller = extractWalletBalance(data.balances?.prodSeller);
      const tbl = buildMonospaceTable(
        [
          { header: 'Supplier', maxWidth: 22 },
          { header: 'Balance', maxWidth: 12, align: 'right' },
        ],
        [
          ['AiverseHub', aiverse],
          ['@ProdSellerBot', prodSeller],
          ['G2G', g2gText],
        ],
      );
      bodyParts.push(tbl.html);
    }
  }

  const tabTitles: Record<SupplierCardTab, string> = {
    best: '🏆 أفضل الموردين',
    local: '📦 عروض المتجر',
    all: '📋 كل النتائج',
    bal: '💰 أرصدة الموردين',
    bots: '🤖 بوتات الموردين',
  };

  const footerLine = `<i>التبويب: ${tabTitles[tab]} — استخدم أزرار البوت بالأسفل للتبديل أو فتح بوت المورد مباشرة.</i>`;
  const text = assembleCardSafely(bodyParts, footerLine);

  const botShortcutButtons: TelegramInlineButton[] = [];
  const seenBotUrls = new Set<string>();
  for (const deal of [...bestDeals, ...externalOffers]) {
    if (
      deal.supplierBot &&
      deal.supplierBotUrl &&
      /^https:\/\/t\.me\//i.test(deal.supplierBotUrl) &&
      !seenBotUrls.has(deal.supplierBotUrl)
    ) {
      seenBotUrls.add(deal.supplierBotUrl);
      botShortcutButtons.push({
        text: `🤖 ${deal.supplierBot}`,
        url: deal.supplierBotUrl,
      });
      if (botShortcutButtons.length >= 2) break;
    }
  }
  if (botShortcutButtons.length === 0) {
    for (const b of matchedBots) {
      if (b.botUsername && b.botUrl && /^https:\/\/t\.me\//i.test(b.botUrl) && !seenBotUrls.has(b.botUrl)) {
        seenBotUrls.add(b.botUrl);
        botShortcutButtons.push({ text: `🤖 ${b.botUsername}`, url: b.botUrl });
        if (botShortcutButtons.length >= 2) break;
      }
    }
  }

  const cleanQuery = query === '(all)' ? '' : query;

  const inline_keyboard: TelegramInlineButton[][] = [
    [
      {
        text: tab === 'best' ? '• 🏆 أفضل الموردين •' : '🏆 أفضل الموردين',
        callback_data: encodeTelegramCallback('cd_sup:best:', cleanQuery),
      },
      {
        text: tab === 'bots' ? '• 🤖 بوتات الموردين •' : '🤖 بوتات الموردين',
        callback_data: encodeTelegramCallback('cd_sup:bots:', cleanQuery),
      },
    ],
    [
      {
        text: tab === 'local' ? '• 📦 عروض المتجر •' : '📦 عروض المتجر',
        callback_data: encodeTelegramCallback('cd_sup:local:', cleanQuery),
      },
      {
        text: tab === 'all' ? '• 📋 كل النتائج •' : '📋 كل النتائج',
        callback_data: encodeTelegramCallback('cd_sup:all:', cleanQuery),
      },
      {
        text: tab === 'bal' ? '• 💰 الأرصدة •' : '💰 الأرصدة',
        callback_data: encodeTelegramCallback('cd_sup:bal:', cleanQuery),
      },
    ],
    ...(botShortcutButtons.length > 0 ? [botShortcutButtons] : []),
    [
      {
        text: '🔄 تحديث مباشر',
        callback_data: encodeTelegramCallback(`cd_sup:${tab}:`, cleanQuery),
      },
      {
        text: '📦 منتجات المتجر',
        callback_data: encodeTelegramCallback('cd_prod:all:', cleanQuery),
      },
    ],
    [
      {
        text: '🔍 البحث الشامل',
        url: `${siteUrl}/idara/multisearch`,
      },
      {
        text: '🏪 صفحة الموردين',
        url: `${siteUrl}/idara/suppliers`,
      },
    ],
  ];

  return {
    text,
    replyMarkup: { inline_keyboard },
  };
}

export function buildContidigitalProductCard(
  data: ContidigitalProductListOutput,
  mode: ProductCardMode = 'all',
  fallbackQuery = '',
): StructuredTelegramCard {
  const query = (fallbackQuery || '').trim();
  const siteUrl = resolveSiteUrl();
  const products = Array.isArray(data.products) ? data.products : [];
  const totalCount = Number(data.count ?? products.length);

  const headerPart = [
    '📦 <b>جدول منتجات ومخزون متجر CONTIDIGITAL</b>',
    [
      query ? `🔍 <b>التصفية:</b> <code>${escapeTelegramCardHtml(query)}</code>` : '🔍 <b>العرض:</b> الكل',
      `📊 ${mode === 'low' ? '⚠️ نقص المخزون' : '📋 الكل'}`,
      `🔢 <b>العدد:</b> <code>${totalCount}</code>`,
    ].join('  |  '),
  ].join('\n');

  const bodyParts: string[] = [headerPart];

  if (products.length === 0) {
    bodyParts.push(
      mode === 'low'
        ? '✅ <b>لا توجد منتجات بنقص مخزون ضمن هذا البحث حالياً.</b>'
        : '⚠️ <b>لم يتم العثور على منتجات مطابقة في المتجر.</b>\nاضغط على <b>🏪 قارن في الموردين</b> للبحث عند الموردين الخارجيين.',
    );
  } else {
    const tableRows: string[][] = [];
    for (const product of products.slice(0, 15)) {
      const offers = Array.isArray(product.offers) ? product.offers : [];
      if (offers.length === 0) {
        tableRows.push([
          product.name || '-',
          '-',
          '-',
          '-',
          '-',
          '-',
        ]);
      } else {
        for (const offer of offers.slice(0, 5)) {
          tableRows.push([
            product.name || '-',
            offer.name || '-',
            formatDzdCompact(offer.priceDzd),
            formatUsd(offer.costUsd),
            String(offer.stock ?? 0),
            String(offer.unusedAutoCodes ?? 0),
          ]);
        }
      }
    }

    const tbl = buildMonospaceTable(
      [
        { header: 'Product', maxWidth: 16 },
        { header: 'Offer', maxWidth: 18 },
        { header: 'Sell', maxWidth: 8, align: 'right' },
        { header: 'Cost', maxWidth: 6, align: 'right' },
        { header: 'Stk', maxWidth: 3, align: 'right' },
        { header: 'Cod', maxWidth: 3, align: 'right' },
      ],
      tableRows,
      2600,
    );
    bodyParts.push(tbl.html);

    const statusLines = products.slice(0, 6).map((p) => {
      const pin = p.pinned ? '📌' : '🔹';
      const vis = p.visible ? '👁️ ظاهر' : '🙈 مخفي';
      return `${pin} <b>${escapeTelegramCardHtml(p.name || 'منتج')}</b> — ${vis} · مبيعات: <code>${Number(p.salesCount ?? 0)}</code>`;
    });
    bodyParts.push(`📊 <b>حالة المنتجات:</b>\n${statusLines.join('\n')}`);
  }

  const compareQuery =
    query || (products.length === 1 && products[0]?.name ? products[0].name : '');

  const topVisibleSlug =
    products.find((p) => p.visible && typeof p.slug === 'string' && p.slug.trim())?.slug?.trim() ||
    products.find((p) => typeof p.slug === 'string' && p.slug.trim())?.slug?.trim();

  const storeUrl =
    products.length <= 2 && topVisibleSlug
      ? `${siteUrl}/product/${encodeURIComponent(topVisibleSlug)}`
      : `${siteUrl}/shop`;

  const footerLine = `<i>عرض: ${mode === 'low' ? '⚠️ نقص المخزون' : '📦 كل المنتجات'} — اضغط أي زر بالأسفل للتصفية أو مقارنة الأسعار.</i>`;
  const text = assembleCardSafely(bodyParts, footerLine);

  const inline_keyboard: TelegramInlineButton[][] = [
    [
      {
        text: mode === 'all' ? '• 📦 كل المنتجات •' : '📦 كل المنتجات',
        callback_data: encodeTelegramCallback('cd_prod:all:', query),
      },
      {
        text: mode === 'low' ? '• ⚠️ نقص المخزون •' : '⚠️ نقص المخزون',
        callback_data: encodeTelegramCallback('cd_prod:low:', query),
      },
    ],
    [
      {
        text: '🏪 قارن في الموردين',
        callback_data: encodeTelegramCallback('cd_sup:best:', compareQuery),
      },
      {
        text: '🔄 تحديث المخزون',
        callback_data: encodeTelegramCallback(`cd_prod:${mode}:`, query),
      },
    ],
    [
      {
        text: products.length <= 2 && topVisibleSlug ? '🛍️ فتح المنتج في المتجر' : '🛍️ فتح المتجر',
        url: storeUrl,
      },
      {
        text: '⚙️ إدارة المنتجات',
        url: `${siteUrl}/idara/products`,
      },
    ],
  ];

  return {
    text,
    replyMarkup: { inline_keyboard },
  };
}
