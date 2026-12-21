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
  accessFormat?: string;
  accessFormatLabel?: string;
  accountType?: string;
  offerType?: string;
  duration?: string;
  warranty?: string;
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
  if (!Number.isFinite(num)) return '—';
  return `${Math.round(num).toLocaleString('en-US')} دج`;
}

function formatUsd(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return `$${num.toFixed(2)}`;
}

function formatStockAr(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
  }
  const s = String(value).trim();
  if (/^unlimited$/i.test(s)) return 'غير محدود';
  if (/^in\s*stock$/i.test(s)) return 'متوفر';
  return escapeTelegramCardHtml(s);
}

function resolveRankBadge(index: number): string {
  if (index === 0) return '🥇';
  if (index === 1) return '🥈';
  if (index === 2) return '🥉';
  return `${index + 1}.`;
}

function resolveDeliveryLabel(deliveryType: string | undefined): string {
  switch ((deliveryType || '').toLowerCase()) {
    case 'auto':
    case 'auto_code':
    case 'instant':
      return '⚡ تلقائي';
    case 'aiverse':
      return '🌐 Aiverse';
    case 'prodseller':
      return '🌐 ProdSeller';
    default:
      return '📩 يدوي';
  }
}

function formatSupplierBadge(offer: SupplierExternalOffer): string {
  const storeName = escapeTelegramCardHtml(
    String(offer.supplier || 'مورد').replace(/\s*\(@[^)]+\)/g, '').trim(),
  );
  if (offer.supplierBot && offer.supplierBotUrl && /^https:\/\//i.test(offer.supplierBotUrl)) {
    return `🤖 <a href="${escapeTelegramCardHtml(offer.supplierBotUrl)}">${escapeTelegramCardHtml(offer.supplierBot)}</a> (${storeName})`;
  }
  if (offer.supplierBot) {
    return `🤖 <code>${escapeTelegramCardHtml(offer.supplierBot)}</code> (${storeName})`;
  }
  return `🏪 <b>${storeName}</b>`;
}

function extractWalletBalance(wallet: Record<string, unknown> | null | undefined): string {
  if (!wallet || typeof wallet !== 'object') return 'غير متاح';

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
      return escapeTelegramCardHtml(cleaned);
    }
  }

  return 'متصل';
}

function resolveSiteUrl(): string {
  const raw = getContidigitalConfig().siteUrl || 'https://www.contidigital.online';
  return raw.replace(/\/+$/, '');
}

function assembleCardSafely(header: string, blocks: string[], footerLine: string): string {
  const out: string[] = [header];
  let len = header.length + footerLine.length + 4;
  let omitted = 0;

  for (const block of blocks) {
    if (!block) continue;
    const addition = `\n\n${block}`;
    if (len + addition.length > MAX_TELEGRAM_HTML_CHARS) {
      omitted += 1;
      continue;
    }
    out.push(addition);
    len += addition.length;
  }

  if (omitted > 0) {
    out.push(`\n\n<i>… و${omitted} بطاقات إضافية عبر الأزرار أو البحث الشامل.</i>`);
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

  const header = [
    '🏪 <b>عروض الموردين — CONTIDIGITAL</b>',
    [
      query && query !== '(all)'
        ? `🔍 <b>البحث:</b> <code>${escapeTelegramCardHtml(query)}</code>`
        : '🔍 <b>العرض:</b> الكل',
      `💱 <code>${rate > 0 ? `${Math.round(rate).toLocaleString('en-US')} دج/$` : '—'}</code>`,
    ].join('  ·  '),
    `📦 عروض المتجر: <code>${localCount}</code>  ·  🌐 عروض الموردين: <code>${extCount}</code>`,
    '━━━━━━━━━━━━━━',
  ].join('\n');

  const blocks: string[] = [];

  if (tab === 'best') {
    const sourceDeals = bestDeals.length > 0 ? bestDeals : externalOffers.slice(0, 8);
    if (sourceDeals.length === 0 && matchedBots.length > 0) {
      for (const b of matchedBots.slice(0, 8)) {
        const icon = b.kind === 'bot_only' ? '📩' : b.kind === 'offline_api' ? '⚠️' : '🤖';
        const botLink =
          b.botUsername && b.botUrl
            ? `<a href="${escapeTelegramCardHtml(b.botUrl)}">${escapeTelegramCardHtml(b.botUsername)}</a>`
            : `<code>${escapeTelegramCardHtml(b.botUsername || b.id)}</code>`;
        blocks.push(
          [
            `<blockquote>${icon} <b>${escapeTelegramCardHtml(b.name)}</b>`,
            `🔗 البوت: ${botLink}`,
            b.note ? `ℹ️ <i>${escapeTelegramCardHtml(b.note)}</i>` : '✅ مسجّل في دليل الموردين',
          ].join('\n') + '</blockquote>',
        );
      }
    } else if (sourceDeals.length === 0) {
      blocks.push(
        '<blockquote>⚠️ <b>لا توجد نتائج مطابقة من الموردين حالياً.</b>\nجرّب تبويب <b>🤖 بوتات الموردين</b> أو <b>📦 عروض المتجر</b>.</blockquote>',
      );
    } else {
      for (const [idx, deal] of sourceDeals.slice(0, 10).entries()) {
        const badge = resolveRankBadge(idx);
        const name = escapeTelegramCardHtml(deal.name || 'عرض بدون اسم');
        const extId = escapeTelegramCardHtml(deal.externalId || '—');
        const metaParts = [deal.offerType, deal.accessFormatLabel, deal.duration]
          .filter(Boolean)
          .map((x) => escapeTelegramCardHtml(String(x)));
        const metaLine = metaParts.length > 0 ? `📂 ${metaParts.join(' · ')}` : '';
        blocks.push(
          [
            `<blockquote>${badge} <b>${name}</b>`,
            metaLine,
            `💵 <b>${formatDzd(deal.liveCostDzd)}</b> (<code>${formatUsd(deal.costUsd)}</code>)  ·  بيع: <b>${formatDzd(deal.suggestedSellDzd)}</b>  ·  📦 <code>${formatStockAr(deal.stock)}</code>`,
            `${formatSupplierBadge(deal)}  ·  🆔 <code>${extId}</code></blockquote>`,
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }

      if (localOffers.length > 0) {
        const localLines = localOffers.slice(0, 3).map((offer) => {
          const stk = Number(offer.stock ?? 0) + Number(offer.unusedAutoCodesCount ?? 0);
          return `${offer.active ? '✅' : '⏸️'} <b>${escapeTelegramCardHtml(offer.productName || '')}</b> (${escapeTelegramCardHtml(offer.offerName || '')}) — <b>${formatDzd(offer.sellingPriceDzd)}</b> · مخزون: <code>${stk}</code>`;
        });
        blocks.push(
          `<blockquote>📦 <b>المتوفر في متجرك (${localOffers.length}):</b>\n${localLines.join('\n')}</blockquote>`,
        );
      }
    }
  } else if (tab === 'local') {
    if (localOffers.length === 0) {
      blocks.push('<blockquote>📦 <b>لا توجد عروض مطابقة داخل متجر CONTIDIGITAL لهذه الكلمة.</b></blockquote>');
    } else {
      for (const [idx, offer] of localOffers.slice(0, 8).entries()) {
        const pName = escapeTelegramCardHtml(offer.productName || 'منتج');
        const oName = escapeTelegramCardHtml(offer.offerName || 'عرض');
        const status = offer.active ? '✅ نشط' : '⏸️ متوقف';
        blocks.push(
          [
            `<blockquote>🔹 <b>${idx + 1}. ${pName}</b> — ${oName}`,
            `💰 البيع: <b>${formatDzd(offer.sellingPriceDzd)}</b> (<code>${formatUsd(offer.sellingPriceUsd)}</code>)  ·  التكلفة: <code>${formatUsd(offer.costUsd)}</code>`,
            `📦 مخزون: <code>${Number(offer.stock ?? 0)}</code>  ·  🔑 أكواد: <code>${Number(offer.unusedAutoCodesCount ?? 0)}</code>  ·  ${resolveDeliveryLabel(offer.deliveryType)} · ${status}</blockquote>`,
          ].join('\n'),
        );
      }
    }
  } else if (tab === 'all') {
    if (externalOffers.length === 0) {
      blocks.push('<blockquote>🌐 <b>لا توجد عروض خارجية مطابقة حالياً.</b></blockquote>');
    } else {
      for (const [idx, offer] of externalOffers.slice(0, 10).entries()) {
        const name = escapeTelegramCardHtml(offer.name || 'عرض');
        const extId = escapeTelegramCardHtml(offer.externalId || '—');
        blocks.push(
          [
            `<blockquote><b>${idx + 1}. ${name}</b>`,
            `💵 <b>${formatDzd(offer.liveCostDzd)}</b> (<code>${formatUsd(offer.costUsd)}</code>) · بيع: <b>${formatDzd(offer.suggestedSellDzd)}</b> · 📦 <code>${formatStockAr(offer.stock)}</code>`,
            `${formatSupplierBadge(offer)} · 🆔 <code>${extId}</code></blockquote>`,
          ].join('\n'),
        );
      }
    }
  } else if (tab === 'bots') {
    const listToShow = directoryBots.length > 0 ? directoryBots : matchedBots;
    if (listToShow.length === 0) {
      blocks.push('<blockquote>🤖 <b>لا توجد بوتات موردين مسجلة في الرد الحالي.</b></blockquote>');
    } else {
      const apiWithBot = listToShow.filter((b) => b.kind === 'api' && b.botUsername);
      const botOnly = listToShow.filter((b) => b.kind === 'bot_only');
      const offline = listToShow.filter((b) => b.kind === 'offline_api');

      const formatLink = (b: SupplierDirectoryEntry) =>
        b.botUsername && b.botUrl
          ? `<a href="${escapeTelegramCardHtml(b.botUrl)}">${escapeTelegramCardHtml(b.botUsername)}</a>`
          : `<code>${escapeTelegramCardHtml(b.botUsername || b.id)}</code>`;

      if (apiWithBot.length > 0) {
        const rows = apiWithBot.map((b) => `▫️ ${formatLink(b)} — ${escapeTelegramCardHtml(b.name)}`);
        blocks.push(`<blockquote>🟢 <b>بوتات API المباشرة (${apiWithBot.length}):</b>\n${rows.join('\n')}</blockquote>`);
      }
      if (botOnly.length > 0) {
        const rows = botOnly.map((b) => `▫️ ${formatLink(b)} — ${escapeTelegramCardHtml(b.name)}`);
        blocks.push(`<blockquote>📩 <b>بوتات يدوية بدون API (${botOnly.length}):</b>\n${rows.join('\n')}</blockquote>`);
      }
      if (offline.length > 0) {
        const rows = offline.map(
          (b) => `▫️ ${formatLink(b)} — ${escapeTelegramCardHtml(b.name)}${b.note ? ` (${escapeTelegramCardHtml(b.note)})` : ''}`,
        );
        blocks.push(`<blockquote>⚠️ <b>بانتظار تحديث الرابط (${offline.length}):</b>\n${rows.join('\n')}</blockquote>`);
      }
    }
  } else {
    if (wallets.length > 0) {
      const funded = wallets
        .filter((w) => w.ok && (w.balanceUsd ?? 0) > 0)
        .sort((a, b) => (b.balanceUsd ?? 0) - (a.balanceUsd ?? 0));
      const zeroOk = wallets.filter((w) => w.ok && (w.balanceUsd ?? 0) <= 0);
      const errored = wallets.filter((w) => !w.ok);

      if (funded.length > 0) {
        const fundedRows = funded.map((w) => {
          const handle =
            w.botUsername && w.botUrl
              ? `<a href="${escapeTelegramCardHtml(w.botUrl)}">${escapeTelegramCardHtml(w.botUsername)}</a> (${escapeTelegramCardHtml(w.name)})`
              : `<b>${escapeTelegramCardHtml(w.name)}</b>`;
          return `💵 ${handle} — <b>$${Number(w.balanceUsd).toFixed(2)} ${escapeTelegramCardHtml(w.currency || 'USD')}</b>`;
        });
        blocks.push(`<blockquote>💰 <b>محافظ مشحونة جاهزة للشراء (${funded.length}):</b>\n${fundedRows.join('\n')}</blockquote>`);
      }

      if (zeroOk.length > 0) {
        const names = zeroOk.map((w) => escapeTelegramCardHtml(w.botUsername || w.name));
        blocks.push(`<blockquote>⚪ <b>محافظ متصلة برصيد $0 (${zeroOk.length}):</b>\n${names.join(' · ')}</blockquote>`);
      }

      if (errored.length > 0) {
        blocks.push(
          `<blockquote>⚠️ <b>تعذر فحص (${errored.length}):</b> ${errored.map((w) => escapeTelegramCardHtml(w.botUsername || w.name)).join(' · ')}</blockquote>`,
        );
      }
    } else {
      const aiverse = extractWalletBalance(data.balances?.aiverseHub);
      const prodSeller = extractWalletBalance(data.balances?.prodSeller);
      blocks.push(
        [
          '<blockquote>💰 <b>أرصدة الموردين:</b>',
          `🔹 <b>AiverseHub:</b> <code>${aiverse}</code>`,
          `🔹 <b>@ProdSellerBot:</b> <code>${prodSeller}</code></blockquote>`,
        ].join('\n'),
      );
    }
  }

  const tabTitles: Record<SupplierCardTab, string> = {
    best: '🏆 أفضل الموردين',
    local: '📦 عروض المتجر',
    all: '📋 كل النتائج',
    bal: '💰 الأرصدة',
    bots: '🤖 بوتات الموردين',
  };

  const footerLine = `<i>التبويب النشط: ${tabTitles[tab]} — بدّل العرض أو افتح البوت مباشرة من الأزرار بالأسفل.</i>`;
  const text = assembleCardSafely(header, blocks, footerLine);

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

  const header = [
    '📦 <b>منتجات ومخزون متجر CONTIDIGITAL</b>',
    [
      query ? `🔍 <b>التصفية:</b> <code>${escapeTelegramCardHtml(query)}</code>` : '🔍 <b>العرض:</b> كافة المنتجات',
      mode === 'low' ? '⚠️ نقص المخزون فقط' : '📋 الكل',
      `🔢 <code>${totalCount}</code>`,
    ].join('  ·  '),
    '━━━━━━━━━━━━━━',
  ].join('\n');

  const blocks: string[] = [];

  if (products.length === 0) {
    blocks.push(
      mode === 'low'
        ? '<blockquote>✅ <b>لا توجد منتجات بنقص مخزون ضمن هذا البحث حالياً.</b></blockquote>'
        : '<blockquote>⚠️ <b>لم يتم العثور على منتجات مطابقة في المتجر.</b>\nاضغط على <b>🏪 قارن في الموردين</b> للبحث عند الموردين الخارجيين.</blockquote>',
    );
  } else {
    for (const product of products.slice(0, 8)) {
      const pin = product.pinned ? '📌' : '🔹';
      const vis = product.visible ? '👁️ ظاهر' : '🙈 مخفي';
      const cat = product.category ? ` · 🏷️ ${escapeTelegramCardHtml(product.category)}` : '';
      const offers = Array.isArray(product.offers) ? product.offers : [];

      const offerLines =
        offers.length === 0
          ? ['<i>لا توجد عروض مسجلة لهذا المنتج.</i>']
          : offers.slice(0, 5).map((offer) => {
              const status = offer.active ? '✅' : '⏸️';
              const dur = offer.duration ? ` (${escapeTelegramCardHtml(offer.duration)})` : '';
              const cost =
                offer.costUsd !== null && offer.costUsd !== undefined
                  ? ` · تكلفة: <code>${formatUsd(offer.costUsd)}</code>`
                  : '';
              return [
                `${status} <b>${escapeTelegramCardHtml(offer.name || 'عرض')}</b>${dur}`,
                `   💰 <b>${formatDzd(offer.priceDzd)}</b> (<code>${formatUsd(offer.priceUsd)}</code>)${cost}`,
                `   📦 مخزون: <code>${Number(offer.stock ?? 0)}</code> · 🔑 أكواد: <code>${Number(offer.unusedAutoCodes ?? 0)}</code> · ${resolveDeliveryLabel(offer.deliveryType)}`,
              ].join('\n');
            });

      blocks.push(
        [
          `<blockquote>${pin} <b>${escapeTelegramCardHtml(product.name || 'منتج')}</b>`,
          `${vis}${cat} · 🛒 <code>${Number(product.salesCount ?? 0)}</code> مبيعة`,
          ...offerLines,
        ].join('\n') + '</blockquote>',
      );
    }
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
  const text = assembleCardSafely(header, blocks, footerLine);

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
