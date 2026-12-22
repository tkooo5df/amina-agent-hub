import 'server-only';
import { tool } from 'ai';
import { z } from 'zod';
import {
  deleteContidigitalProof,
  fetchContidigitalAccounting,
  fetchContidigitalAds,
  fetchContidigitalAiManager,
  fetchContidigitalExchangeRate,
  fetchContidigitalOverview,
  listContidigitalChats,
  listContidigitalCoupons,
  listContidigitalEmployees,
  listContidigitalOrders,
  listContidigitalProducts,
  listContidigitalProofs,
  mutateContidigitalAds,
  mutateContidigitalAiManager,
  mutateContidigitalCoupon,
  mutateContidigitalEmployee,
  mutateContidigitalOrder,
  mutateContidigitalProduct,
  readContidigitalChat,
  recordContidigitalOfflineSale,
  replyContidigitalChat,
  saveContidigitalProofs,
  searchContidigitalCustomers,
  searchContidigitalSuppliers,
  updateContidigitalExchangeRate
} from '@/lib/contidigital/contidigital-client';
import { recordAiUsage } from '@/lib/ai/usage-tracker';
import {
  expandStagedImageUrls,
  resolveListingPriceDzd
} from '@/lib/tourism/listing-preflight';

export interface ContidigitalToolContext {
  getStagedMedia: () => string[];
  clearStagedMedia: () => void;
}

const SCREENSHOT_VISION_MODELS = [
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview'
] as const;

async function analyzeImageUrlLocallyWithGemini(params: {
  imageUrl: string;
  questionOrContext?: string;
}): Promise<{
  ok: boolean;
  customerName?: string | null;
  productName?: string | null;
  priceDzd?: number | null;
  platform?: string | null;
  caption?: string;
  analysis?: string;
  error?: string;
}> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY is missing' };
  }

  try {
    const imgRes = await fetch(params.imageUrl, { signal: AbortSignal.timeout(12000) });
    if (!imgRes.ok) {
      return { ok: false, error: `Failed to download image (${imgRes.status})` };
    }
    const ct = imgRes.headers.get('content-type') || 'image/jpeg';
    const mimeType = ct.startsWith('image/') ? ct.split(';')[0].trim() : 'image/jpeg';
    const buffer = Buffer.from(await imgRes.arrayBuffer());
    const base64Data = buffer.toString('base64');

    const promptText = params.questionOrContext?.trim()
      ? `${params.questionOrContext}\nExtract in JSON: { customerName, productName, priceDzd, platform, caption (in Arabic ending with ✅), analysis (detailed Arabic summary) }.`
      : `Analyze this customer purchase / chat / payment receipt screenshot for CONTIDIGITAL (Algerian digital products store).
Extract carefully in JSON:
- customerName: visible customer name, chat contact header name, WhatsApp/Messenger/Telegram/Instagram name, or null if not visible
- productName: visible digital product/subscription name (e.g. ChatGPT Plus, Netflix, Gemini, Canva, CapCut, IPTV, Office 365, Spotify, Steam), or null
- priceDzd: numeric price in Algerian Dinars if visible (convert Algerian centimes properly: 150 ألف = 1500 DZD), or null
- platform: WhatsApp, Messenger, Instagram, Telegram, Baridimob, CCP, Binance, Website, or null
- caption: short clean Arabic proof caption ending with ✅
- analysis: concise Arabic summary of what is visible (amount, transaction ref, delivery confirmation, date, notes).`;

    for (const model of SCREENSHOT_VISION_MODELS) {
      const t0 = Date.now();
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            signal: AbortSignal.timeout(15000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: promptText },
                    { inlineData: { mimeType, data: base64Data } }
                  ]
                }
              ],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json'
              }
            })
          }
        );

        if (!res.ok) {
          recordAiUsage({
            service: 'vision',
            provider: 'gemini',
            model,
            status: res.status === 429 ? 'rate_limited' : 'error',
            bytes: buffer.length,
            latencyMs: Date.now() - t0
          });
          continue;
        }

        const payload = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };
        recordAiUsage({
          service: 'vision',
          provider: 'gemini',
          model,
          status: 'ok',
          inputTokens: payload.usageMetadata?.promptTokenCount,
          outputTokens: payload.usageMetadata?.candidatesTokenCount,
          bytes: buffer.length,
          latencyMs: Date.now() - t0
        });

        const rawText = payload.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        const parsed = JSON.parse(rawText) as {
          customerName?: string | null;
          productName?: string | null;
          priceDzd?: number | null;
          platform?: string | null;
          caption?: string;
          analysis?: string;
        };
        return {
          ok: true,
          customerName: parsed.customerName?.trim() || null,
          productName: parsed.productName?.trim() || null,
          priceDzd:
            typeof parsed.priceDzd === 'number' && parsed.priceDzd > 0
              ? Math.round(parsed.priceDzd)
              : null,
          platform: parsed.platform?.trim() || null,
          caption: parsed.caption?.trim() || 'تم التسليم والتفعيل بنجاح ✅',
          analysis: parsed.analysis?.trim() || ''
        };
      } catch {
        // try next fallback model
      }
    }
    return { ok: false, error: 'All vision models failed on this screenshot' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function createContidigitalToolSet(getCtx: () => ContidigitalToolContext) {
  return {
    contiGetStoreOverview: tool({
      description:
        'Get live operational briefing for CONTIDIGITAL (contidigital.online): today & month DZD/USD revenue, unread customer chats count, pending payment receipts count, low-stock alerts, active products, exchange rate, and employee sales summary.',
      inputSchema: z.object({}),
      execute: async () => fetchContidigitalOverview()
    }),

    contiListChats: tool({
      description:
        'List customer conversations/chats on CONTIDIGITAL (contidigital.online). Filter by unreadOnly (customers awaiting admin reply), search query (customer name, phone, order number, product), or limit.',
      inputSchema: z.object({
        unreadOnly: z.boolean().optional().default(false),
        query: z.string().optional().describe('Search by customer name, phone, order number, or product'),
        limit: z.number().int().min(5).max(80).optional().default(25),
        includeUnpaid: z.boolean().optional().default(false)
      }),
      execute: async (params) => listContidigitalChats(params)
    }),

    contiReadChat: tool({
      description:
        'Read the full message history, order details, delivered account payload, and payment receipt URLs for a specific CONTIDIGITAL customer order/chat (pass orderId UUID or orderNumber like DM-... / DM-OFFLINE-...).',
      inputSchema: z.object({
        orderIdOrNumber: z.string().min(3)
      }),
      execute: async ({ orderIdOrNumber }) => readContidigitalChat(orderIdOrNumber)
    }),

    contiReplyToChat: tool({
      description:
        'Send a reply to a customer conversation on CONTIDIGITAL (or add an internal staff note), with optional attachment image URL, payment approval, or instant account delivery.',
      inputSchema: z.object({
        orderIdOrNumber: z.string().min(3),
        message: z.string().min(1),
        internalNote: z.boolean().optional().default(false),
        attachmentUrl: z.string().url().optional(),
        approvePayment: z.boolean().optional().default(false),
        triggerAutoDeliver: z.boolean().optional().default(false),
        deliveredPayload: z.string().optional().describe('Manual account credentials/details to deliver to customer')
      }),
      execute: async (params) => replyContidigitalChat(params)
    }),

    contiInspectScreenshotOrReceipt: tool({
      description:
        'Inspect one or more image URLs (customer chat screenshot, Baridimob/CCP receipt, or staged uploaded photos) using Gemini Vision to read customer name, amount, transaction ID, product, and full visual details.',
      inputSchema: z.object({
        imageUrls: z
          .array(z.string().url())
          .optional()
          .describe('Image URLs to inspect; omit to inspect all currently uploaded staged photos'),
        questionOrContext: z
          .string()
          .optional()
          .describe('Specific question or hint (e.g. expected DZD amount or product name)')
      }),
      execute: async ({ imageUrls, questionOrContext }) => {
        const ctx = getCtx();
        const expanded = expandStagedImageUrls(imageUrls, ctx.getStagedMedia());
        if (expanded.urls.length === 0) {
          return {
            ok: false,
            error: 'No image URLs provided or staged. Ask Boss Amine to upload the screenshot(s) first.'
          };
        }
        const results = await Promise.all(
          expanded.urls.slice(0, 6).map(async (url) => ({
            url,
            ...(await analyzeImageUrlLocallyWithGemini({ imageUrl: url, questionOrContext }))
          }))
        );
        return { ok: true, count: results.length, results };
      }
    }),

    contiAnalyzeAndPublishCustomerProofs: tool({
      description:
        'Analyze customer purchase/chat screenshots with AI Vision to extract each customer name, attach the exact selling price given by Boss Amine (DZD, supporting Darija like "150 ألف" = 1500 DA) and product name, publish them to CONTIDIGITAL Customer Proofs (/proofs & storefront carousel), optionally post to Telegram channel, and optionally record them as paid offline sales in accounting!',
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              url: z.string().url().optional(),
              customerName: z.string().optional().nullable(),
              productName: z.string().optional().nullable(),
              priceDzd: z.number().positive().optional().nullable(),
              priceText: z.string().optional().describe('Darija/Arabic price e.g. "150 ألف" or "2000 دج"'),
              caption: z.string().optional().nullable()
            })
          )
          .optional()
          .describe('Optional per-image overrides; if omitted, uses all staged photos + shared defaults'),
        defaultProductName: z.string().optional().describe('Shared product name e.g. "ChatGPT Plus"'),
        defaultPriceDzd: z.number().positive().optional(),
        defaultPriceText: z.string().optional().describe('Shared Darija/Arabic price e.g. "150 ألف" or "2000 دج"'),
        defaultCaption: z.string().optional(),
        postToTelegramChannel: z.boolean().optional().default(false),
        alsoRecordOfflineSales: z
          .boolean()
          .optional()
          .default(false)
          .describe('If true, also logs each analyzed customer purchase as a paid DM-OFFLINE order in store accounting')
      }),
      execute: async (params) => {
        const ctx = getCtx();
        const staged = ctx.getStagedMedia();
        const explicitUrls = (params.items || [])
          .map((i) => i.url)
          .filter((u): u is string => Boolean(u));
        const expanded = expandStagedImageUrls(explicitUrls, staged);

        if (expanded.urls.length === 0) {
          return {
            ok: false,
            needsClarification: true,
            error: 'No screenshots are currently uploaded or staged. Ask Boss Amine to send the customer screenshot(s).'
          };
        }

        const sharedPriceResolved = resolveListingPriceDzd(
          params.defaultPriceDzd,
          params.defaultPriceText
        );
        const sharedPriceDzd = sharedPriceResolved.dzd ?? null;

        const preparedItems = await Promise.all(
          expanded.urls.map(async (url, idx) => {
            const override = params.items?.find((i) => i.url === url) || params.items?.[idx];
            const itemPriceResolved = resolveListingPriceDzd(
              override?.priceDzd ?? sharedPriceDzd ?? undefined,
              override?.priceText
            );
            const finalPriceDzd = itemPriceResolved.dzd ?? sharedPriceDzd;
            const hintProduct = override?.productName?.trim() || params.defaultProductName?.trim() || null;

            let customerName = override?.customerName?.trim() || null;
            let productName = hintProduct;
            let caption = override?.caption?.trim() || params.defaultCaption?.trim() || null;
            let visionAnalysis = '';

            if (!customerName || !productName || !caption) {
              const vision = await analyzeImageUrlLocallyWithGemini({
                imageUrl: url,
                questionOrContext: [
                  hintProduct ? `Product sold: ${hintProduct}` : '',
                  finalPriceDzd ? `Confirmed selling price: ${finalPriceDzd} DZD` : ''
                ]
                  .filter(Boolean)
                  .join('. ')
              });
              if (vision.ok) {
                customerName = customerName || vision.customerName || null;
                productName = productName || vision.productName || null;
                caption = caption || vision.caption || null;
                visionAnalysis = vision.analysis || '';
              }
            }

            if (!caption) {
              const prodPart = productName ? `${productName} ` : '';
              const pricePart = finalPriceDzd ? `— ${finalPriceDzd.toLocaleString()} دج ` : '';
              caption = `تم التسليم والتفعيل بنجاح ${prodPart}${pricePart}✅`.trim();
            }

            return {
              url,
              customerName,
              productName,
              priceDzd: finalPriceDzd,
              caption,
              visionAnalysis,
              autoAnalyze: !customerName || !productName
            };
          })
        );

        const saveRes = await saveContidigitalProofs({
          items: preparedItems.map(({ url, customerName, productName, priceDzd, caption, autoAnalyze }) => ({
            url,
            customerName,
            productName,
            priceDzd,
            caption,
            autoAnalyze
          })),
          postToTelegramChannel: params.postToTelegramChannel
        });

        let offlineOrders: unknown[] = [];
        if (params.alsoRecordOfflineSales && saveRes.ok) {
          const itemsForOrders = Array.isArray((saveRes as { items?: unknown[] }).items)
            ? ((saveRes as { items?: Array<{
                url: string;
                customerName?: string | null;
                productName?: string | null;
                priceDzd?: number | null;
                caption?: string | null;
              }> }).items || preparedItems)
            : preparedItems;

          offlineOrders = await Promise.all(
            itemsForOrders.map(async (it, i) => {
              const pName = it.productName || params.defaultProductName || '';
              if (!pName) {
                return { ok: false, skipped: true, url: it.url, reason: 'No productName matched' };
              }
              return recordContidigitalOfflineSale({
                customerName: it.customerName || `عميل #${i + 1}`,
                productQuery: pName,
                priceDzd: it.priceDzd ?? sharedPriceDzd ?? null,
                screenshotUrl: it.url,
                caption: it.caption || null,
                addToProofs: false,
                postToTelegramChannel: false
              });
            })
          );
        }

        if (saveRes.ok) {
          ctx.clearStagedMedia();
        }

        return {
          ...saveRes,
          analyzedItems: preparedItems,
          ...(offlineOrders.length > 0 ? { offlineOrders } : {})
        };
      }
    }),

    contiListOrDeleteProofs: tool({
      description: 'List current customer proofs published on CONTIDIGITAL /proofs or delete a specific proof by ID.',
      inputSchema: z.object({
        action: z.enum(['list', 'delete']).default('list'),
        id: z.string().optional().describe('Proof ID to delete when action="delete"')
      }),
      execute: async ({ action, id }) => {
        if (action === 'delete') {
          if (!id) return { ok: false, error: 'id is required to delete a proof' };
          return deleteContidigitalProof(id);
        }
        return listContidigitalProofs();
      }
    }),

    contiRecordOfflineSale: tool({
      description:
        'Record a paid external/offline sale (DM-OFFLINE-...) on CONTIDIGITAL with customer name, product/offer match, quantity, exact DZD price (supports Darija priceText like "150 ألف"), optional screenshot proof URL, and automatic Telegram/proof gallery sync.',
      inputSchema: z.object({
        customerName: z.string().min(1),
        customerPhone: z.string().optional(),
        productQuery: z.string().optional().describe('Product or offer name e.g. "ChatGPT Plus" or "Netflix"'),
        productId: z.string().uuid().optional(),
        offerId: z.string().uuid().optional(),
        quantity: z.number().int().min(1).default(1),
        priceDzd: z.number().positive().optional(),
        priceText: z.string().optional().describe('Darija price phrase e.g. "150 ألف" or "2500 دج"'),
        screenshotUrl: z.string().url().optional(),
        caption: z.string().optional(),
        addToProofs: z.boolean().optional().default(true),
        postToTelegramChannel: z.boolean().optional().default(true)
      }),
      execute: async (params) => {
        const ctx = getCtx();
        const staged = ctx.getStagedMedia();
        const priceResolved = resolveListingPriceDzd(params.priceDzd, params.priceText);
        const screenshotUrl = params.screenshotUrl || staged[0] || null;
        const res = await recordContidigitalOfflineSale({
          customerName: params.customerName,
          customerPhone: params.customerPhone,
          productQuery: params.productQuery,
          productId: params.productId,
          offerId: params.offerId,
          quantity: params.quantity,
          priceDzd: priceResolved.dzd ?? null,
          screenshotUrl,
          caption: params.caption,
          addToProofs: params.addToProofs,
          postToTelegramChannel: params.postToTelegramChannel
        });
        if (res.ok && screenshotUrl && staged.includes(screenshotUrl)) {
          ctx.clearStagedMedia();
        }
        return res;
      }
    }),

    contiListOrdersAndManage: tool({
      description:
        'List recent or pending CONTIDIGITAL orders & payment receipts, OR approve/reject a payment receipt, trigger auto-delivery (API / stock), send manual account payload, or cancel an order.',
      inputSchema: z.object({
        mode: z.enum(['list', 'action']).default('list'),
        status: z.string().optional(),
        paymentStatus: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().int().min(5).max(80).optional(),
        action: z
          .enum(['approve_payment', 'reject_payment', 'auto_deliver', 'manual_deliver', 'cancel'])
          .optional(),
        orderIdOrNumber: z.string().optional(),
        reason: z.string().optional(),
        deliveredPayload: z.string().optional()
      }),
      execute: async (params) => {
        if (params.mode === 'action') {
          if (!params.action || !params.orderIdOrNumber) {
            return { ok: false, error: 'action and orderIdOrNumber are required for mode="action".' };
          }
          return mutateContidigitalOrder({
            action: params.action,
            orderIdOrNumber: params.orderIdOrNumber,
            reason: params.reason,
            deliveredPayload: params.deliveredPayload
          });
        }
        return listContidigitalOrders({
          status: params.status,
          paymentStatus: params.paymentStatus,
          query: params.query,
          limit: params.limit
        });
      }
    }),

    contiSearchAndCompareSuppliers: tool({
      description:
        'Search ALL connected CONTIDIGITAL suppliers & Telegram supplier bots simultaneously (Jaha @shopmarketall_bot, ProdSeller @ProdSellerBot, Canboso @yakult88_bot/@shop_cron191_en_bot/@mitashop98i_bot + stores 1..10, Zoomstore255 @ZoomStoore255_bot, TodGifts @Todgifts_bot, Tesla Tools @tesladigishop_bot, LaraStock @STOCK_lara_bot, HMK @HMKSTORE_BOT, AI Toolify @aitoolify_bot, R1X3ZYY @auto_gemini_links_bot, PrimeLabs @ShopeeLabs_bot, ShamekhStock @Shamekhstock_bot, Routeis cmpdr.dev, AiverseHub, ShopDigital, TeleShopBot, plus bot-only @AI_corn_bot, @MoraxStore_bot, @MaxOTTifyBot, @AS_STORE_9BOT, @Samayraopbot). Also returns all live wallet balances and each supplier Telegram @bot handle/URL.',
      inputSchema: z.object({
        query: z.string().describe('Product keyword e.g. "Netflix", "ChatGPT", "Gemini", OR supplier bot handle e.g. "@yakult88_bot", OR "" for full supplier bots & deals list')
      }),
      execute: async ({ query }) => searchContidigitalSuppliers(query)
    }),

    contiManageProductsAndStock: tool({
      description:
        'Search CONTIDIGITAL local products & offers (including lowStockOnly alerts and unused auto-delivery codes), update an offer DZD/USD price (auto-rounded cleanly to 50 DZD), update cost_usd or stock, toggle active/visible/pinned, or add preloaded auto-delivery account codes.',
      inputSchema: z.object({
        mode: z.enum(['list', 'update_offer', 'add_auto_codes', 'toggle_product_pin', 'toggle_product_visible']).default('list'),
        query: z.string().optional(),
        lowStockOnly: z.boolean().optional(),
        limit: z.number().int().min(5).max(80).optional(),
        offerId: z.string().uuid().optional(),
        productId: z.string().uuid().optional(),
        priceDzd: z.number().positive().optional(),
        priceText: z.string().optional().describe('Darija/Arabic price phrase e.g. "150 ألف"'),
        priceUsd: z.number().positive().optional(),
        costUsd: z.number().nonnegative().optional(),
        stock: z.number().int().nonnegative().optional(),
        active: z.boolean().optional(),
        pinned: z.boolean().optional(),
        visible: z.boolean().optional(),
        codes: z.array(z.string()).optional()
      }),
      execute: async (params) => {
        if (params.mode === 'list') {
          return listContidigitalProducts({
            query: params.query,
            lowStockOnly: params.lowStockOnly,
            limit: params.limit
          });
        }
        const priceResolved = resolveListingPriceDzd(params.priceDzd, params.priceText);
        return mutateContidigitalProduct({
          action: params.mode,
          offerId: params.offerId,
          productId: params.productId,
          ...(priceResolved.dzd ? { priceDzd: priceResolved.dzd } : {}),
          ...(params.priceUsd !== undefined ? { priceUsd: params.priceUsd } : {}),
          ...(params.costUsd !== undefined ? { costUsd: params.costUsd } : {}),
          ...(params.stock !== undefined ? { stock: params.stock } : {}),
          ...(params.active !== undefined ? { active: params.active } : {}),
          ...(params.pinned !== undefined ? { pinned: params.pinned } : {}),
          ...(params.visible !== undefined ? { visible: params.visible } : {}),
          ...(params.codes ? { codes: params.codes } : {})
        });
      }
    }),

    contiGetAccountingAndEmployeeStats: tool({
      description:
        'Fetch CONTIDIGITAL full Accounting & Employee Sales Analytics for a date range: total revenue (DZD & USD), product cost (COGS), Facebook ad spend, net profit, ROI%, per-product performance, and per-employee sales & accounts sold breakdown (excluding unpaid/cancelled orders).',
      inputSchema: z.object({
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Start date YYYY-MM-DD (defaults 30 days ago)'),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('End date YYYY-MM-DD (defaults today)')
      }),
      execute: async (params) => fetchContidigitalAccounting(params)
    }),

    contiManageFacebookAdsAndRules: tool({
      description:
        'Inspect CONTIDIGITAL Facebook Ads campaigns, spend/impressions/clicks/CTR insights, product links, and Auto-Rules logs — OR pause/activate a campaign, update campaign daily budget (USD), create/toggle an Auto-Rule, or link a product to a campaign.',
      inputSchema: z.object({
        mode: z.enum(['overview', 'toggle_campaign', 'update_budget', 'create_rule', 'toggle_rule', 'link_campaign']).default('overview'),
        since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        campaignId: z.string().optional(),
        status: z.enum(['ACTIVE', 'PAUSED']).optional(),
        dailyBudgetUsd: z.number().positive().optional(),
        productId: z.string().uuid().optional(),
        ruleId: z.string().uuid().optional(),
        isActive: z.boolean().optional(),
        rule: z
          .object({
            name: z.string(),
            timeframe_days: z.number().int().min(1).max(30).optional(),
            min_spend: z.number().nonnegative().optional(),
            condition_metric: z.enum(['ROI', 'SPEND', 'REVENUE']),
            condition_operator: z.enum(['<', '>', '<=', '>=']),
            condition_value: z.number(),
            action: z.enum(['PAUSE', 'INCREASE_BUDGET', 'DECREASE_BUDGET'])
          })
          .optional()
      }),
      execute: async (params) => {
        if (params.mode === 'overview') {
          return fetchContidigitalAds({ since: params.since, until: params.until });
        }
        return mutateContidigitalAds({
          action: params.mode,
          campaignId: params.campaignId,
          status: params.status,
          dailyBudgetUsd: params.dailyBudgetUsd,
          productId: params.productId,
          ruleId: params.ruleId,
          isActive: params.isActive,
          rule: params.rule
        });
      }
    }),

    contiManageEmployees: tool({
      description:
        'List all CONTIDIGITAL employees (with permissions, assigned products, and sales totals), create a new employee account (email, password, fullName, permissions, assigned products by ID or name), update employee permissions/products, or remove an employee.',
      inputSchema: z.object({
        action: z.enum(['list', 'create', 'update_permissions', 'remove']).default('list'),
        employeeId: z.string().uuid().optional(),
        email: z.string().email().optional(),
        password: z.string().min(6).optional(),
        fullName: z.string().min(2).optional(),
        permissions: z
          .object({
            can_manage_stock: z.boolean().optional(),
            can_verify_payments: z.boolean().optional(),
            can_chat: z.boolean().optional()
          })
          .optional(),
        productIdsOrNames: z
          .array(z.string())
          .optional()
          .describe('Product UUIDs or product names like ["Netflix", "ChatGPT", "Gemini"]')
      }),
      execute: async (params) => {
        if (params.action === 'list') {
          return listContidigitalEmployees();
        }
        return mutateContidigitalEmployee({
          action: params.action,
          employeeId: params.employeeId,
          email: params.email,
          password: params.password,
          fullName: params.fullName,
          permissions: params.permissions,
          productIdsOrNames: params.productIdsOrNames
        });
      }
    }),

    contiExchangeRate: tool({
      description:
        'Get the current USD -> DZD exchange rate and history on CONTIDIGITAL, OR update the exchange rate (with optional recalculation of USD-priced offers).',
      inputSchema: z.object({
        action: z.enum(['get', 'update']).default('get'),
        rate: z.number().min(100).max(1000).optional(),
        recalculateOffersFromUsd: z.boolean().optional().default(true)
      }),
      execute: async ({ action, rate, recalculateOffersFromUsd }) => {
        if (action === 'update') {
          if (!rate) return { ok: false, error: 'rate is required when action="update".' };
          return updateContidigitalExchangeRate({ rate, recalculateOffersFromUsd });
        }
        return fetchContidigitalExchangeRate();
      }
    }),

    contiCustomersAndCoupons: tool({
      description:
        'Search CONTIDIGITAL customer CRM profiles (total spent, paid orders count, phone) OR list/create/toggle discount coupon codes.',
      inputSchema: z.object({
        action: z.enum(['search_customers', 'list_coupons', 'create_coupon', 'toggle_coupon']).default('search_customers'),
        query: z.string().optional(),
        limit: z.number().int().min(5).max(50).optional(),
        code: z.string().optional(),
        type: z.enum(['percent', 'fixed']).optional(),
        value: z.number().positive().optional(),
        maxUses: z.number().int().positive().nullable().optional(),
        expiresAt: z.string().nullable().optional(),
        couponId: z.string().uuid().optional(),
        active: z.boolean().optional()
      }),
      execute: async (params) => {
        if (params.action === 'search_customers') {
          return searchContidigitalCustomers({ query: params.query, limit: params.limit });
        }
        if (params.action === 'list_coupons') {
          return listContidigitalCoupons();
        }
        return mutateContidigitalCoupon({
          action: params.action === 'toggle_coupon' ? 'toggle' : 'create',
          code: params.code,
          type: params.type,
          value: params.value,
          maxUses: params.maxUses,
          expiresAt: params.expiresAt,
          couponId: params.couponId,
          active: params.active
        });
      }
    }),

    contiAiProductManager: tool({
      description:
        'Manage CONTIDIGITAL AI Product Manager: check auto-sync status/schedule (every 5h), compare supplier prices for a family (e.g. Netflix, ChatGPT, Gemini), run automatic price/stock sync (+60% default profit margin, cheapest supplier binding, auto-discover & auto-create missing supplier families matching filter, explicit warranty duration, AR/FR/EN descriptions, Private/Shared/Family account types & durations, offer ordering by duration and Private/Shared, and AI product image guessing via the official prompt), or update settings / apply margin to all site prices.',
      inputSchema: z.object({
        action: z
          .enum(['status', 'preview_family', 'run', 'update_config', 'apply_margin', 'generate_image', 'organize_store'])
          .default('status'),
        family: z.string().optional().describe('Optional target family name like Netflix, ChatGPT, Gemini, Canva Pro'),
        onlyMissing: z.boolean().optional().default(false),
        dryRun: z.boolean().optional().default(false),
        forceDescriptions: z.boolean().optional().default(false),
        forceImages: z.boolean().optional().default(false),
        batchOffset: z.number().int().min(0).optional(),
        batchLimit: z.number().int().min(1).max(60).optional(),
        marginPercent: z.number().min(0).max(500).optional(),
        productId: z.string().uuid().optional(),
        productName: z.string().optional(),
        brand: z.string().optional(),
        configPatch: z
          .object({
            enabled: z.boolean().optional(),
            intervalHours: z.number().min(1).max(168).optional(),
            profitMarginPercent: z.number().min(0).max(500).optional(),
            autoUpdatePrices: z.boolean().optional(),
            autoCreateMissingOffers: z.boolean().optional(),
            autoCreateMissingProducts: z.boolean().optional(),
            discoverNewSupplierFamilies: z.boolean().optional(),
            newProductMinPriceUsd: z.number().min(0).max(1000).optional(),
            maxNewProductsPerRun: z.number().min(1).max(500).optional(),
            newProductExcludeKeywords: z.array(z.string()).optional(),
            autoWriteDescriptions: z.boolean().optional(),
            autoGenerateImages: z.boolean().optional(),
            notifyTelegram: z.boolean().optional()
          })
          .optional()
      }),
      execute: async (params) => {
        if (params.action === 'status') {
          return fetchContidigitalAiManager();
        }
        return mutateContidigitalAiManager({
          action: params.action,
          family: params.family,
          onlyMissing: params.onlyMissing,
          dryRun: params.dryRun,
          forceDescriptions: params.forceDescriptions,
          forceImages: params.forceImages,
          batchOffset: params.batchOffset,
          batchLimit: params.batchLimit,
          marginPercent: params.marginPercent,
          productId: params.productId,
          productName: params.productName,
          brand: params.brand,
          configPatch: params.configPatch
        });
      }
    })
  };
}
