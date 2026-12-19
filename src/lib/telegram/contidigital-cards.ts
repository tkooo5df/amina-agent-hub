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
 * Arabic text uses 2 bytes per character, so we trim by UTF-8 byte budget.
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

function formatStock(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
  }
  return escapeTelegramCardHtml(String(value));
}

function extractWalletBalance(wallet: Record<string, unknown> | null | undefined): string {
  if (!wallet || typeof wallet !== 'object') return 'غير متصل / غير متاح';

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

function buildTruncatedSection(
  headerLines: string[],
  itemBlocks: string[],
  footerLine: string,
): string {
  const header = headerLines.join('\n');
  const lines: string[] = [header];
  let currentLength = header.length + footerLine.length + 2;
  let omitted = 0;

  for (const block of itemBlocks) {
    const addition = `\n\n${block}`;
    if (currentLength + addition.length > MAX_TELEGRAM_HTML_CHARS) {
      omitted += 1;
      continue;
    }
    lines.push(addition);
    currentLength += addition.length;
  }

  if (omitted > 0) {
    lines.push(`\n\n<i>… وهناك ${omitted} نتائج إضافية (اضغط الأزرار بالأسفل للتصفح أو افتح البحث الشامل).</i>`);
  }

  if (footerLine) {
    lines.push(`\n\n${footerLine}`);
  }

  return lines.join('').trim();
}

function resolveRankBadge(index: number): string {
  if (index === 0) return '🥇';
  if (index === 1) return '🥈';
  if (index === 2) return '🥉';
  return `▫️ <b>#${index + 1}</b>`;
}

function resolveDeliveryLabel(deliveryType: string | undefined): string {
  switch ((deliveryType || '').toLowerCase()) {
    case 'auto':
    case 'auto_code':
    case 'instant':
      return '⚡ تسليم تلقائي';
    case 'aiverse':
      return '🌐 Aiverse';
    case 'prodseller':
      return '🌐 ProdSeller';
    default:
      return '📩 تسليم يدوي';
  }
}

function resolveSiteUrl(): string {
  const raw = getContidigitalConfig().siteUrl || 'https://www.contidigital.online';
  return raw.replace(/\/+$/, '');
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

  const formatSupplierLine = (offer: SupplierExternalOffer) => {
    const supplier = escapeTelegramCardHtml(offer.supplier || 'مورد');
    const bot = offer.supplierBot ? escapeTelegramCardHtml(offer.supplierBot) : '';
    const botHtml =
      bot && offer.supplierBotUrl && /^https:\/\//i.test(offer.supplierBotUrl)
        ? ` • 🤖 <a href="${escapeTelegramCardHtml(offer.supplierBotUrl)}">${bot}</a>`
        : bot
          ? ` • 🤖 <code>${bot}</code>`
          : '';
    return `${supplier}${botHtml}`;
  };

  const headerLines = [
    '🏪 <b>مركز الموردين ومقارنة الأسعار — CONTIDIGITAL</b>',
    query && query !== '(all)'
      ? `🔍 <b>كلمة البحث:</b> <code>${escapeTelegramCardHtml(query)}</code>`
      : '🔍 <b>عرض عام لأفضل العروض وبوتات الموردين</b>',
    `💱 <b>سعر الصرف:</b> <code>${rate > 0 ? `${Math.round(rate).toLocaleString('en-US')} دج / 1$` : 'غير محدد'}</code>  |  📦 المتجر: <code>${localCount}</code>  |  🌐 الموردين: <code>${extCount}</code>`,
  ];

  let itemBlocks: string[] = [];

  if (tab === 'best') {
    const sourceDeals = bestDeals.length > 0 ? bestDeals : externalOffers.slice(0, 10);
    if (sourceDeals.length === 0 && matchedBots.length > 0) {
      itemBlocks = matchedBots.slice(0, 12).map((b) => {
        const icon = b.kind === 'bot_only' ? '📩' : b.kind === 'offline_api' ? '⚠️' : '🤖';
        const botLink =
          b.botUsername && b.botUrl
            ? `<a href="${escapeTelegramCardHtml(b.botUrl)}">${escapeTelegramCardHtml(b.botUsername)}</a>`
            : b.botUsername
              ? `<code>${escapeTelegramCardHtml(b.botUsername)}</code>`
              : 'بدون معرف تيليغرام';
        return [
          `${icon} <b>${escapeTelegramCardHtml(b.name)}</b>`,
          `   🔗 البوت: ${botLink}${b.note ? `\n   ℹ️ <i>${escapeTelegramCardHtml(b.note)}</i>` : ''}`,
        ].join('\n');
      });
    } else if (sourceDeals.length === 0) {
      itemBlocks = [
        '⚠️ <b>لا توجد نتائج مطابقة من الموردين الخارجيين حالياً.</b>\nجرّب تبويب <b>🤖 بوتات الموردين</b> أو <b>📦 عروض المتجر</b>.',
      ];
    } else {
      itemBlocks = sourceDeals.slice(0, 10).map((deal, idx) => {
        const badge = resolveRankBadge(idx);
        const extId = escapeTelegramCardHtml(deal.externalId || '—');
        const name = escapeTelegramCardHtml(deal.name || 'عرض بدون اسم');
        return [
          `${badge} <b>${name}</b>`,
          `   🏷️ المورد: <b>${formatSupplierLine(deal)}</b>  •  ID: <code>${extId}</code>`,
          `   💵 التكلفة: <code>${formatUsd(deal.costUsd)}</code> (<code>${formatDzd(deal.liveCostDzd)}</code>)`,
          `   💰 بيع مقترح: <b>${formatDzd(deal.suggestedSellDzd)}</b>  •  📦 المخزون: <code>${formatStock(deal.stock)}</code>`,
        ].join('\n');
      });

      if (localOffers.length > 0) {
        const previewLocal = localOffers.slice(0, 3).map((offer) => {
          const pName = escapeTelegramCardHtml(offer.productName || '');
          const oName = escapeTelegramCardHtml(offer.offerName || '');
          const status = offer.active ? '✅' : '⏸️';
          return `   ${status} <b>${pName}</b> (${oName}) — <b>${formatDzd(offer.sellingPriceDzd)}</b> | مخزون: <code>${Number(offer.stock ?? 0) + Number(offer.unusedAutoCodesCount ?? 0)}</code>`;
        });
        itemBlocks.push(
          `📦 <b>أقرب عروض المتجر الحالية (${localOffers.length}):</b>\n${previewLocal.join('\n')}`,
        );
      }
    }
  } else if (tab === 'local') {
    if (localOffers.length === 0) {
      itemBlocks = [
        '📦 <b>لا توجد عروض مطابقة داخل متجر CONTIDIGITAL لهذه الكلمة.</b>',
      ];
    } else {
      itemBlocks = localOffers.slice(0, 12).map((offer, idx) => {
        const pName = escapeTelegramCardHtml(offer.productName || 'منتج');
        const oName = escapeTelegramCardHtml(offer.offerName || 'عرض');
        const status = offer.active ? '✅ نشط' : '⏸️ متوقف';
        const links = [
          offer.aiverseServiceId ? `Aiverse: <code>${escapeTelegramCardHtml(offer.aiverseServiceId)}</code>` : '',
          offer.prodsellerProductId ? `ProdSeller: <code>${escapeTelegramCardHtml(offer.prodsellerProductId)}</code>` : '',
        ].filter(Boolean);

        return [
          `▫️ <b>#${idx + 1} ${pName}</b> — ${oName}`,
          `   💰 البيع: <b>${formatDzd(offer.sellingPriceDzd)}</b> (<code>${formatUsd(offer.sellingPriceUsd)}</code>)  •  التكلفة: <code>${formatUsd(offer.costUsd)}</code>`,
          `   📦 المخزون: <code>${Number(offer.stock ?? 0)}</code>  •  🔑 أكواد تلقائية: <code>${Number(offer.unusedAutoCodesCount ?? 0)}</code>`,
          `   ${resolveDeliveryLabel(offer.deliveryType)}  •  ${status}${links.length ? `\n   🔗 ${links.join(' | ')}` : ''}`,
        ].join('\n');
      });
    }
  } else if (tab === 'all') {
    if (externalOffers.length === 0) {
      itemBlocks = ['🌐 <b>لا توجد عروض خارجية مطابقة حالياً.</b>'];
    } else {
      itemBlocks = externalOffers.slice(0, 14).map((offer, idx) => {
        const extId = escapeTelegramCardHtml(offer.externalId || '—');
        const name = escapeTelegramCardHtml(offer.name || 'عرض');
        return [
          `▫️ <b>#${idx + 1} ${name}</b>`,
          `   🏷️ ${formatSupplierLine(offer)} (<code>${extId}</code>)  •  💵 <code>${formatUsd(offer.costUsd)}</code> (<code>${formatDzd(offer.liveCostDzd)}</code>)  •  💰 مقترح: <b>${formatDzd(offer.suggestedSellDzd)}</b>  •  📦 <code>${formatStock(offer.stock)}</code>`,
        ].join('\n');
      });
    }
  } else if (tab === 'bots') {
    const listToShow = directoryBots.length > 0 ? directoryBots : matchedBots;
    if (listToShow.length === 0) {
      itemBlocks = ['🤖 <b>لا توجد بوتات موردين مسجلة في الرد الحالي.</b>'];
    } else {
      const apiWithBot = listToShow.filter((b) => b.kind === 'api' && b.botUsername);
      const botOnly = listToShow.filter((b) => b.kind === 'bot_only');
      const offline = listToShow.filter((b) => b.kind === 'offline_api');

      const formatBotRow = (b: SupplierDirectoryEntry) => {
        const tag =
          b.botUsername && b.botUrl
            ? `<a href="${escapeTelegramCardHtml(b.botUrl)}">${escapeTelegramCardHtml(b.botUsername)}</a>`
            : `<code>${escapeTelegramCardHtml(b.botUsername || b.id)}</code>`;
        return `   ▫️ ${tag} — <b>${escapeTelegramCardHtml(b.name)}</b>`;
      };

      if (apiWithBot.length > 0) {
        itemBlocks.push(`🟢 <b>بوتات الموردين بـ API مباشر (${apiWithBot.length}):</b>\n${apiWithBot.map(formatBotRow).join('\n')}`);
      }
      if (botOnly.length > 0) {
        itemBlocks.push(`📩 <b>بوتات بدون API — شراء يدوي (${botOnly.length}):</b>\n${botOnly.map(formatBotRow).join('\n')}`);
      }
      if (offline.length > 0) {
        itemBlocks.push(
          `⚠️ <b>تحتاج رابط سيرفر محدث (${offline.length}):</b>\n${offline
            .map((b) => `${formatBotRow(b)}${b.note ? ` <i>(${escapeTelegramCardHtml(b.note)})</i>` : ''}`)
            .join('\n')}`,
        );
      }
    }
  } else {
    const g2gText = data.balances?.g2gConfigured
      ? `✅ متصل (${Number(data.balances?.g2gServicesCount ?? 0)} خدمة)`
      : '⚪ غير مفعّل';

    if (wallets.length > 0) {
      const sorted = [...wallets].sort((a, b) => (b.balanceUsd ?? -1) - (a.balanceUsd ?? -1));
      const lines = sorted.map((w) => {
        const balStr =
          w.ok && w.balanceUsd !== null
            ? `$${w.balanceUsd.toFixed(2)} ${escapeTelegramCardHtml(w.currency || 'USD')}`
            : w.ok
              ? 'متصل'
              : `⚠️ ${escapeTelegramCardHtml(w.rawStatus || 'تعذر الفحص')}`;
        const badge = w.ok && (w.balanceUsd ?? 0) > 0 ? '💵' : w.ok ? '🔹' : '⚠️';
        const label = w.botUsername
          ? `${escapeTelegramCardHtml(w.name)} (${escapeTelegramCardHtml(w.botUsername)})`
          : escapeTelegramCardHtml(w.name);
        return `   ${badge} <b>${label}:</b> <code>${balStr}</code>`;
      });
      lines.push(`   🔹 <b>G2G:</b> ${g2gText}`);
      itemBlocks = [`💰 <b>أرصدة محافظ الموردين الحية (${wallets.length})</b>\n${lines.join('\n')}`];
    } else {
      const aiverse = extractWalletBalance(data.balances?.aiverseHub);
      const prodSeller = extractWalletBalance(data.balances?.prodSeller);
      itemBlocks = [
        [
          '💰 <b>أرصدة محافظ الموردين وحالة الربط</b>',
          `   🔹 <b>AiverseHub:</b> <code>${aiverse}</code>`,
          `   🔹 <b>ProdSeller (@ProdSellerBot):</b> <code>${prodSeller}</code>`,
          `   🔹 <b>G2G:</b> ${g2gText}`,
        ].join('\n'),
      ];
    }
  }

  const tabTitles: Record<SupplierCardTab, string> = {
    best: '🏆 أفضل الموردين',
    local: '📦 عروض المتجر',
    all: '📋 كل النتائج',
    bal: '💰 أرصدة الموردين',
    bots: '🤖 بوتات الموردين',
  };

  const footerLine = `<i>التبويب النشط: ${tabTitles[tab]} — اضغط الأزرار بالأسفل للتبديل أو فتح بوت المورد مباشرة.</i>`;
  const text = buildTruncatedSection(headerLines, itemBlocks, footerLine);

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

  const headerLines = [
    '📦 <b>كتالوج ومخزون متجر CONTIDIGITAL</b>',
    [
      query ? `🔍 <b>التصفية:</b> <code>${escapeTelegramCardHtml(query)}</code>` : '🔍 <b>العرض:</b> كافة المنتجات',
      `📊 <b>الحالة:</b> ${mode === 'low' ? '⚠️ نقص المخزون فقط' : '📋 الكل'}`,
      `🔢 <b>العدد:</b> <code>${totalCount}</code>`,
    ].join('  |  '),
  ];

  let itemBlocks: string[] = [];

  if (products.length === 0) {
    itemBlocks = [
      mode === 'low'
        ? '✅ <b>لا توجد منتجات بنقص مخزون ضمن هذا البحث حالياً.</b>'
        : '⚠️ <b>لم يتم العثور على منتجات مطابقة في المتجر.</b>\nاضغط على <b>🏪 قارن في الموردين</b> للبحث عند الموردين الخارجيين.',
    ];
  } else {
    itemBlocks = products.slice(0, 12).map((product) => {
      const pinBadge = product.pinned ? '📌 ' : '🔹 ';
      const visBadge = product.visible ? '👁️ ظاهر' : '🙈 مخفي';
      const catText = product.category ? `🏷️ ${escapeTelegramCardHtml(product.category)}` : '';
      const metaParts = [
        visBadge,
        catText,
        `🛒 المبيعات: <code>${Number(product.salesCount ?? 0)}</code>`,
      ].filter(Boolean);

      const offers = Array.isArray(product.offers) ? product.offers : [];
      const offerLines =
        offers.length === 0
          ? ['   <i>لا توجد عروض مسجلة لهذا المنتج.</i>']
          : offers.slice(0, 6).map((offer) => {
              const status = offer.active ? '✅' : '⏸️';
              const duration = offer.duration ? ` (${escapeTelegramCardHtml(offer.duration)})` : '';
              const costPart =
                offer.costUsd !== null && offer.costUsd !== undefined
                  ? ` • التكلفة: <code>${formatUsd(offer.costUsd)}</code>`
                  : '';
              return [
                `   ${status} <b>${escapeTelegramCardHtml(offer.name || 'عرض')}</b>${duration}`,
                `      💰 <b>${formatDzd(offer.priceDzd)}</b> (<code>${formatUsd(offer.priceUsd)}</code>)${costPart}`,
                `      📦 مخزون: <code>${Number(offer.stock ?? 0)}</code> • 🔑 أكواد: <code>${Number(offer.unusedAutoCodes ?? 0)}</code> • ${resolveDeliveryLabel(offer.deliveryType)}`,
              ].join('\n');
            });

      if (offers.length > 6) {
        offerLines.push(`   <i>… و ${offers.length - 6} عروض أخرى داخل لوحة المنتجات.</i>`);
      }

      return [
        `${pinBadge}<b>${escapeTelegramCardHtml(product.name || 'منتج')}</b>`,
        `   ${metaParts.join('  •  ')}`,
        ...offerLines,
      ].join('\n');
    });
  }

  const compareQuery =
    query || (products.length === 1 && products[0]?.name ? products[0].name : '');

  const topVisibleSlug = products.find((p) => p.visible && typeof p.slug === 'string' && p.slug.trim())?.slug?.trim()
    || products.find((p) => typeof p.slug === 'string' && p.slug.trim())?.slug?.trim();

  const storeUrl =
    products.length <= 2 && topVisibleSlug
      ? `${siteUrl}/product/${encodeURIComponent(topVisibleSlug)}`
      : `${siteUrl}/shop`;

  const footerLine = `<i>عرض: ${mode === 'low' ? '⚠️ نقص المخزون' : '📦 كل المنتجات'} — اضغط أي زر بالأسفل للتصفية أو مقارنة الأسعار.</i>`;
  const text = buildTruncatedSection(headerLines, itemBlocks, footerLine);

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
