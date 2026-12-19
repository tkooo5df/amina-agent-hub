import { describe, expect, it } from 'vitest';
import {
  buildContidigitalProductCard,
  buildContidigitalSupplierCard,
  encodeTelegramCallback,
  type ContidigitalProductListOutput,
  type ContidigitalSupplierSearchOutput
} from '@/lib/telegram/contidigital-cards';

const sampleSupplierData: ContidigitalSupplierSearchOutput = {
  ok: true,
  query: 'Netflix 4K',
  exchangeRateDzdPerUsd: 245,
  balances: {
    aiverseHub: { balance: 42.5 },
    prodSeller: { balance: '18.75' },
    g2gConfigured: true,
    g2gServicesCount: 14,
    wallets: [
      {
        id: 'zoomstore255',
        name: 'Zoomstore255',
        botUsername: '@ZoomStoore255_bot',
        botUrl: 'https://t.me/ZoomStoore255_bot',
        kind: 'api',
        ok: true,
        balanceUsd: 2.0,
        currency: 'USDT',
      },
      {
        id: 'prodseller',
        name: 'ProdSeller',
        botUsername: '@ProdSellerBot',
        botUrl: 'https://t.me/ProdSellerBot',
        kind: 'api',
        ok: true,
        balanceUsd: 0.18,
        currency: 'USD',
      },
    ],
  },
  supplierDirectory: [
    {
      id: 'canboso_5',
      name: 'Canboso (@yakult88_bot)',
      botUsername: '@yakult88_bot',
      botUrl: 'https://t.me/yakult88_bot',
      kind: 'api',
    },
    {
      id: 'ai_corn_bot',
      name: 'AI Corn Bot',
      botUsername: '@AI_corn_bot',
      botUrl: 'https://t.me/AI_corn_bot',
      kind: 'bot_only',
      note: 'بوت تيليغرام بدون API',
    },
    {
      id: 'samayraop',
      name: 'Samayra Store',
      botUsername: '@Samayraopbot',
      botUrl: 'https://t.me/Samayraopbot',
      kind: 'offline_api',
      note: '404 offline',
    },
  ],
  localMatchingCount: 1,
  localOffers: [
    {
      offerId: 'off_1',
      productId: 'prod_1',
      productName: 'Netflix Premium & 4K',
      offerName: 'شهر خاص (بروفايل)',
      sellingPriceDzd: 950,
      sellingPriceUsd: 3.88,
      costUsd: 2.1,
      stock: 4,
      unusedAutoCodesCount: 3,
      deliveryType: 'auto',
      active: true,
      aiverseServiceId: 'AIV-900',
      prodsellerProductId: null
    }
  ],
  externalMatchingCount: 2,
  bestSupplierDeals: [
    {
      supplierId: 'canboso_5',
      supplier: 'Canboso (@yakult88_bot)',
      supplierBot: '@yakult88_bot',
      supplierBotUrl: 'https://t.me/yakult88_bot',
      externalId: 'AIV-900',
      name: 'Netflix 4K Private 30d <VIP>',
      costUsd: 2.1,
      liveCostDzd: 514.5,
      suggestedSellDzd: 950,
      stock: 25
    },
    {
      supplierId: 'prodseller',
      supplier: 'ProdSeller (@ProdSellerBot)',
      supplierBot: '@ProdSellerBot',
      supplierBotUrl: 'https://t.me/ProdSellerBot',
      externalId: 'PS-442',
      name: 'Netflix UHD Shared',
      costUsd: 1.85,
      liveCostDzd: 453.25,
      suggestedSellDzd: 850,
      stock: 12
    }
  ],
  externalOffers: [
    {
      supplierId: 'canboso_5',
      supplier: 'Canboso (@yakult88_bot)',
      supplierBot: '@yakult88_bot',
      supplierBotUrl: 'https://t.me/yakult88_bot',
      externalId: 'AIV-900',
      name: 'Netflix 4K Private 30d <VIP>',
      costUsd: 2.1,
      liveCostDzd: 514.5,
      suggestedSellDzd: 950,
      stock: 25
    },
    {
      supplierId: 'prodseller',
      supplier: 'ProdSeller (@ProdSellerBot)',
      supplierBot: '@ProdSellerBot',
      supplierBotUrl: 'https://t.me/ProdSellerBot',
      externalId: 'PS-442',
      name: 'Netflix UHD Shared',
      costUsd: 1.85,
      liveCostDzd: 453.25,
      suggestedSellDzd: 850,
      stock: 12
    }
  ]
};

const sampleProductData: ContidigitalProductListOutput = {
  ok: true,
  count: 1,
  products: [
    {
      productId: 'prod_1',
      name: 'ChatGPT Plus',
      slug: 'chatgpt-plus',
      category: 'ذكاء اصطناعي',
      visible: true,
      pinned: true,
      salesCount: 64,
      offers: [
        {
          offerId: 'off_a',
          name: 'حساب مشترك شهر',
          duration: '30 يوم',
          priceDzd: 1400,
          priceUsd: 5.71,
          costUsd: 2.8,
          stock: 6,
          unusedAutoCodes: 4,
          active: true,
          deliveryType: 'auto'
        }
      ]
    }
  ]
};

describe('contidigital Telegram structured cards & bot buttons', () => {
  it('enforces Telegram strict 64-byte UTF-8 limit on callback_data for long Arabic queries', () => {
    const longArabic =
      'اشتراك نتفلكس وشاهد وسبوتيفاي وشات جي بي تي برو لمدة سنة كاملة مضمونة بدون انقطاع';
    const encoded = encodeTelegramCallback('cd_sup:best:', longArabic);
    expect(Buffer.byteLength(encoded, 'utf8')).toBeLessThanOrEqual(64);
    expect(encoded.startsWith('cd_sup:best:')).toBe(true);
    expect(encoded.includes('\n')).toBe(false);
  });

  it('builds organized supplier HTML cards with inline buttons and zero asterisks across all tabs', () => {
    for (const tab of ['best', 'local', 'all', 'bal', 'bots'] as const) {
      const card = buildContidigitalSupplierCard(sampleSupplierData, tab);
      expect(card.text).not.toContain('*');
      expect(card.text).toContain('<b>');
      expect(card.text).toContain('245 دج/$');
      expect(card.replyMarkup.inline_keyboard.length).toBeGreaterThanOrEqual(4);

      for (const row of card.replyMarkup.inline_keyboard) {
        for (const btn of row) {
          if (btn.callback_data) {
            expect(Buffer.byteLength(btn.callback_data, 'utf8')).toBeLessThanOrEqual(64);
          }
          if (btn.url) {
            expect(btn.url.startsWith('https://')).toBe(true);
          }
        }
      }
    }

    const bestCard = buildContidigitalSupplierCard(sampleSupplierData, 'best');
    expect(bestCard.text).toContain('<pre>');
    expect(bestCard.text).toContain('USD');
    expect(bestCard.text).toContain('DZD');
    expect(bestCard.text).toContain('Netflix 4K Private 30d &lt;VIP&gt;');
    expect(bestCard.text).toContain('<code>AIV-900</code>');
    expect(bestCard.text).toContain('@yakult88_bot');
    expect(bestCard.text).toContain('$2.10');
    const flatBestButtons = bestCard.replyMarkup.inline_keyboard.flat();
    expect(flatBestButtons.some((b) => b.url === 'https://t.me/yakult88_bot')).toBe(true);
    expect(flatBestButtons.some((b) => b.callback_data?.startsWith('cd_sup:bots:'))).toBe(true);

    const balCard = buildContidigitalSupplierCard(sampleSupplierData, 'bal');
    expect(balCard.text).toContain('<pre>');
    expect(balCard.text).toContain('@ZoomStoore255_bot');
    expect(balCard.text).toContain('$2.00 USDT');
    expect(balCard.text).toContain('$0.18 USD');

    const botsCard = buildContidigitalSupplierCard(sampleSupplierData, 'bots');
    expect(botsCard.text).toContain('<pre>');
    expect(botsCard.text).toContain('@AI_corn_bot');
    expect(botsCard.text).toContain('@Samayraopbot');
  });

  it('builds organized product inventory HTML cards with direct store/admin URL and callback buttons', () => {
    const card = buildContidigitalProductCard(sampleProductData, 'all', 'ChatGPT');
    expect(card.text).not.toContain('*');
    expect(card.text).toContain('<pre>');
    expect(card.text).toContain('📌 <b>ChatGPT Plus</b>');
    expect(card.text).toContain('1400 DA');
    expect(card.text).toContain('$2.80');
    expect(card.text).toContain('ChatGPT Plus');

    const flatButtons = card.replyMarkup.inline_keyboard.flat();
    expect(flatButtons.some((b) => b.callback_data === 'cd_prod:low:ChatGPT')).toBe(true);
    expect(flatButtons.some((b) => b.callback_data === 'cd_sup:best:ChatGPT')).toBe(true);
    expect(flatButtons.some((b) => b.url?.endsWith('/product/chatgpt-plus'))).toBe(true);
    expect(flatButtons.some((b) => b.url?.endsWith('/idara/products'))).toBe(true);
  });
});
