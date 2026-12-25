import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import {
  computeFinanceOverview,
  evaluateExchangeReadiness,
  formatExchangerCopyText,
  sanitizePublicExchangeMethods,
  validateAndSanitizeReceiptImage,
  validateExchangerBotUrl,
  validatePaymentMethodUrl,
} from './exchange.js';
import {
  acceptPriceOfferToOrder,
  computeAdminFunnelAnalytics,
  createPersonalDiscount,
  createPriceOffer,
  listVerifiedBuyerOrders,
  requestGuestHistoryCode,
  respondToPriceOffer,
  revokePersonalDiscount,
  verifyGuestHistoryCode,
  verifyGuestHistorySessionToken,
  verifyOfferAccess,
} from './growthEngine.js';
import {
  assignOrderPaymentLink,
  cleanupExpiredExclusiveReserves,
  computeOrderReceiptVersion,
  confirmOrderPaymentByOwner,
  createExchangeOrder,
  dispatchDeliveryEmail,
  findAmbiguousOrdersForPayout,
  hasSuspiciousStoreCodeVerification,
  inspectExclusiveKitReadiness,
  inspectOrderItemsReadiness,
  listOrdersPendingManualFulfillment,
  markOrderManualFulfillmentSent,
  markOrderWaitingPayout,
  processDeliveryJob,
  recordOrderNetPayout,
  remediateLegacyOrderVerification,
  requestGuestOrderAccessRecovery,
  revokePaymentLink,
  serializeOrderForBuyer,
  submitBuyerPaymentProof,
  transitionOrderByOwner,
  verifyOrderGuestAccess,
} from './orderEngine.js';
import { buildAdminCatalogReadinessReport, inspectBeatsReadinessBatched } from './assetReadiness.js';
import { clampText } from './security.js';
import {
  PRIVATE_DIR,
  deletePrivateObject,
  isSupabaseEnabled,
  mutateStore,
  readPrivateObject,
  readStore,
  resolveAuthConfig,
  resolveTelegramOrdersConfig,
} from './storage.js';
import {
  flushTelegramOutbox,
  handleTelegramWebhookUpdate,
  refreshManualSendCardMessage,
  verifyTelegramWebhookSecret,
} from './telegramBot.js';

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024, // 8MB per image
    files: 3,
  },
});

export function createExchangeRouter({
  requireAdmin,
  extractAuthenticatedUser,
  isValidAdminToken,
  getRequestOrigin,
  orderLimiter,
  recoveryLimiter,
}) {
  const router = express.Router();

  function authorizeOrderAccess(req, order, store) {
    if (!order) return false;
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearer && isValidAdminToken(bearer)) return true;

    const authedUser = extractAuthenticatedUser(req, store);
    if (
      authedUser &&
      (order.userId === authedUser.id ||
        (authedUser.email &&
          order.email &&
          authedUser.email.toLowerCase() === order.email.toLowerCase()))
    ) {
      return true;
    }

    const rawGuestToken = String(
      req.headers['x-order-access'] || req.query.access || req.body?.accessToken || ''
    ).trim();
    if (rawGuestToken && verifyOrderGuestAccess(order, rawGuestToken)) {
      return true;
    }
    return false;
  }

  function findOrderByCodeOrId(store, codeOrId) {
    const clean = String(codeOrId || '').trim();
    const upper = clean.toUpperCase();
    return (store.orders || []).find(
      (o) => o.id === clean || String(o.orderCode || '').toUpperCase() === upper
    );
  }

  // ==================== PUBLIC / BUYER EXCHANGE ROUTES ====================

  router.get('/exchange/methods', (_req, res) => {
    const store = readStore();
    return res.json(sanitizePublicExchangeMethods(store));
  });

  router.post('/exchange/orders', orderLimiter, async (req, res) => {
    const store = readStore();
    const authedUser = extractAuthenticatedUser(req, store);
    const body = req.body || {};

    if (String(body.website || '').trim()) {
      return res.status(400).json({ error: 'Spam check failed.' });
    }

    const result = await createExchangeOrder({
      authedUser,
      artistName: body.artistName,
      email: body.email,
      socialHandle: body.socialHandle,
      contactChannel: body.contactChannel || 'email',
      notes: body.notes,
      items: body.items || [],
      packs: body.packs || [],
      promoCode: body.promoCode || '',
      paymentMethod: body.paymentMethod,
      locale: body.locale,
      type: body.type || 'order',
      idempotencyKey: body.idempotencyKey || '',
      siteUrl: getRequestOrigin(req),
      // Server ALWAYS enforces complete asset readiness regardless of client flags
      requireCompleteAssets: true,
      validateExclusiveKit: true,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json({
        error: result.error,
        code: result.code || undefined,
        missingFiles: result.missingFiles || undefined,
        unavailableItems: result.unavailableItems || undefined,
        ownerWarning: result.ownerWarning || undefined,
      });
    }

    const freshStore = readStore();
    return res.status(result.deduplicated ? 200 : 201).json({
      order: serializeOrderForBuyer(result.order, freshStore),
      guestAccessToken: result.guestAccessToken,
      orderUrl: result.orderUrl || null,
      deduplicated: Boolean(result.deduplicated),
    });
  });

  router.post('/exchange/orders/recover', recoveryLimiter, async (req, res) => {
    const { email = '', orderCode = '' } = req.body || {};
    await requestGuestOrderAccessRecovery({
      email,
      locale: req.body?.locale,
      orderCode,
      siteUrl: getRequestOrigin(req),
    }).catch(() => {});

    // Always identical external response regardless of whether email matched!
    return res.json({
      ok: true,
      message:
        'Если по указанному email найдены заказы, мы отправили защищённую ссылку доступа на вашу почту.',
    });
  });

  // ==================== GUEST ORDER HISTORY (ONE-TIME CODE + VERIFIED SESSION) ====================

  router.post('/exchange/guest-history/request-code', recoveryLimiter, async (req, res) => {
    const { email = '' } = req.body || {};
    await requestGuestHistoryCode({
      email,
      locale: req.body?.locale,
      siteUrl: getRequestOrigin(req),
    }).catch(() => {});

    // Always identical external response!
    return res.json({
      ok: true,
      message:
        'Если по указанному email найдены покупки, мы отправили одноразовый 6-значный код на почту.',
    });
  });

  router.post('/exchange/guest-history/verify', recoveryLimiter, async (req, res) => {
    const { email = '', code = '' } = req.body || {};
    const result = await verifyGuestHistoryCode({ email, code });
    if (!result.ok) {
      return res.status(401).json({ error: result.error });
    }
    return res.json({
      ok: true,
      email: result.email,
      sessionToken: result.sessionToken,
    });
  });

  router.get('/exchange/guest-history/orders', async (req, res) => {
    const store = readStore();
    let verifiedEmail = '';

    // Allow either verified logged-in account OR verified guest-history session token
    const authedUser = extractAuthenticatedUser(req, store);
    if (authedUser?.email && authedUser.emailVerified !== false) {
      verifiedEmail = authedUser.email;
    } else {
      const ghToken = String(req.headers['x-guest-history-token'] || req.query.session || '').trim();
      verifiedEmail = verifyGuestHistorySessionToken(ghToken, store.authSecret) || '';
    }

    if (!verifiedEmail) {
      return res.status(401).json({ error: 'Подтвердите владение email одноразовым кодом.' });
    }
    const data = await listVerifiedBuyerOrders(verifiedEmail);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ email: verifiedEmail, ...data });
  });

  // ==================== PRICE OFFERS («ПРЕДЛОЖИТЬ СВОЮ ЦЕНУ») ====================

  router.post('/exchange/offers', orderLimiter, async (req, res) => {
    const body = req.body || {};
    if (String(body.website || '').trim()) {
      return res.status(400).json({ error: 'Spam check failed.' });
    }
    const result = await createPriceOffer({
      beatId: body.beatId,
      licenseKey: body.licenseKey || 'exclusive',
      offeredCents:
        body.offeredCents !== undefined
          ? Number(body.offeredCents)
          : Math.round(Number(body.offeredPrice || 0) * 100),
      currency: body.currency || 'USD',
      artistName: body.artistName,
      email: body.email,
      contact: body.contact || '',
      comment: body.comment || '',
      idempotencyKey: body.idempotencyKey || '',
      siteUrl: getRequestOrigin(req),
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    const { accessTokenHash: _omit, ...safeOffer } = result.offer;
    return res.status(result.deduplicated ? 200 : 201).json({
      offer: safeOffer,
      accessToken: result.accessToken,
      offerUrl: result.offerUrl,
      deduplicated: Boolean(result.deduplicated),
    });
  });

  router.get('/exchange/offers/:offerCode', (req, res) => {
    const store = readStore();
    const cleanCode = String(req.params.offerCode || '').trim().toUpperCase();
    const offer = (store.priceOffers || []).find(
      (o) => String(o.offerCode || '').toUpperCase() === cleanCode
    );
    const token = String(req.headers['x-offer-access'] || req.query.access || '').trim();
    if (!offer || !verifyOfferAccess(offer, token)) {
      return res.status(401).json({ error: 'Нет доступа к этому предложению.' });
    }
    const { accessTokenHash: _omit, ...safeOffer } = offer;
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ offer: safeOffer });
  });

  router.post('/exchange/offers/:offerCode/accept', orderLimiter, async (req, res) => {
    const token = String(req.headers['x-offer-access'] || req.body?.accessToken || '').trim();
    const result = await acceptPriceOfferToOrder({
      offerCode: req.params.offerCode,
      accessToken: token,
      paymentMethod: req.body?.paymentMethod || 'stripe',
      siteUrl: getRequestOrigin(req),
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.status(result.deduplicated ? 200 : 201).json({
      order: serializeOrderForBuyer(result.order, readStore()),
      guestAccessToken: result.guestAccessToken,
      orderUrl: result.orderUrl || null,
      deduplicated: Boolean(result.deduplicated),
    });
  });

  router.get('/exchange/orders/:orderCode', async (req, res) => {
    const store = readStore();
    const order = findOrderByCodeOrId(store, req.params.orderCode);
    if (!order || !authorizeOrderAccess(req, order, store)) {
      return res.status(401).json({
        error: 'Для доступа к заказу нужна защищённая ссылка из письма или вход в аккаунт.',
      });
    }
    let prePaymentReadiness = null;
    if (['awaiting_payment', 'awaiting_link', 'needs_info'].includes(order.paymentState)) {
      prePaymentReadiness = await inspectOrderItemsReadiness(order.items || [], store, { fresh: true });
    }
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.json({ order: serializeOrderForBuyer(order, store, { prePaymentReadiness }) });
  });

  router.post(
    '/exchange/orders/:orderCode/proof',
    orderLimiter,
    (req, res, next) => {
      receiptUpload.array('receipts', 3)(req, res, (err) => {
        if (err) {
          return res.status(400).json({
            error:
              err.code === 'LIMIT_FILE_SIZE'
                ? 'Размер изображения чека превышает 8 МБ.'
                : err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT'
                ? 'Можно прикрепить не более 3 изображений чека.'
                : err.message || 'Ошибка загрузки изображения.',
          });
        }
        return next();
      });
    },
    async (req, res) => {
      const store = readStore();
      const order = findOrderByCodeOrId(store, req.params.orderCode);
      if (!order || !authorizeOrderAccess(req, order, store)) {
        return res.status(401).json({ error: 'Нет доступа к этому заказу.' });
      }

      const files = Array.isArray(req.files) ? req.files : [];
      const sanitizedReceipts = [];
      for (const f of files) {
        const check = validateAndSanitizeReceiptImage(f.buffer);
        if (!check.ok) {
          return res.status(400).json({ error: check.error });
        }
        sanitizedReceipts.push(check);
      }

      const body = req.body || {};
      const result = await submitBuyerPaymentProof({
        orderId: order.id,
        payerEmail: body.payerEmail || '',
        paidAt: body.paidAt || '',
        timezone: body.timezone || '',
        claimedTxId: body.claimedTxId || '',
        payerName: body.payerName || '',
        comment: body.comment || '',
        sanitizedReceipts,
      });

      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      const freshStore = readStore();
      return res.json({
        ok: true,
        order: serializeOrderForBuyer(result.order, freshStore),
      });
    }
  );

  router.post('/exchange/orders/:orderCode/cancel', async (req, res) => {
    const store = readStore();
    const order = findOrderByCodeOrId(store, req.params.orderCode);
    if (!order || !authorizeOrderAccess(req, order, store)) {
      return res.status(401).json({ error: 'Нет доступа к этому заказу.' });
    }

    const result = await transitionOrderByOwner({
      orderId: order.id,
      action: 'cancel',
      actor: order.userId || 'guest',
      channel: 'web_order_page',
      reason: 'Отменено покупателем до подтверждения оплаты',
    });
    if (!result.ok) {
      return res.status(result.status || 409).json({ error: result.error });
    }
    return res.json({ ok: true, order: serializeOrderForBuyer(result.order, readStore()) });
  });

  // ==================== PERSONAL MIRAY TELEGRAM BOT WEBHOOK ====================

  router.post('/telegram/miray-webhook', async (req, res) => {
    const startedAt = Date.now();
    const store = readStore();
    const hasSecretHeader = Boolean(req.headers['x-telegram-bot-api-secret-token']);
    if (!verifyTelegramWebhookSecret(req, store)) {
      console.warn(
        `[MIRAY TG WEBHOOK] stage=secret_rejected status=401 hasHeader=${hasSecretHeader} ms=${Date.now() - startedAt}`
      );
      return res.status(401).json({ ok: false });
    }
    const body = req.body || {};
    const updateType = body.callback_query
      ? 'callback_query'
      : body.message
      ? 'message'
      : 'other';
    const updateId = Number.isInteger(Number(body.update_id)) ? Number(body.update_id) : 'invalid';
    try {
      const outcome = await handleTelegramWebhookUpdate(body, {
        siteUrl: getRequestOrigin(req),
      });
      const label = outcome?.deduplicated
        ? 'deduplicated'
        : outcome?.unauthorized
        ? 'unauthorized'
        : outcome?.stale
        ? `stale:${outcome.reason || 'version'}`
        : outcome?.retryable
        ? `retryable:${outcome.action || 'unknown'}`
        : outcome?.action || outcome?.mode || outcome?.command || (outcome?.ignored ? `ignored:${outcome.reason || 'other'}` : 'ok');
      console.log(
        `[MIRAY TG WEBHOOK] stage=completed type=${updateType} updateId=${updateId} outcome=${label} ms=${Date.now() - startedAt}`
      );
      if (outcome?.retryable) {
        // Return 500 so Telegram retries transient send failure instead of silently losing the event
        return res.status(500).json({ ok: false });
      }
      return res.status(200).json({ ok: true });
    } catch (err) {
      // Never leak stack traces, tokens, or PII in webhook responses or logs
      console.error(
        `[MIRAY TG WEBHOOK] stage=exception type=${updateType} updateId=${updateId} errName=${err?.name || 'Error'} ms=${Date.now() - startedAt}`
      );
      return res.status(500).json({ ok: false });
    }
  });

  // ==================== ADMIN PAYMENTS, ORDERS, RECEIPTS & FINANCE ====================

  router.get('/admin/exchange/settings', requireAdmin, (_req, res) => {
    const store = readStore();
    const tgCfg = resolveTelegramOrdersConfig(store);
    const authCfg = resolveAuthConfig(store);
    const emailConfigured = Boolean(
      authCfg.emailWebhookUrl ||
        authCfg.brevoApiKey ||
        (authCfg.smtpHost && authCfg.smtpUser && authCfg.smtpPass)
    );
    const readiness = evaluateExchangeReadiness(store, tgCfg, emailConfigured, {
      privateStorageReady: Boolean(PRIVATE_DIR),
      supabasePrivate: isSupabaseEnabled(),
    });

    return res.json({
      exchangeSettings: store.exchangeSettings,
      readiness,
      telegramBotStatus: {
        enabled: tgCfg.enabled,
        botTokenSet: Boolean(tgCfg.botToken),
        ownerIdSet: Boolean(tgCfg.ownerId),
        ownerChatIdSet: Boolean(tgCfg.ownerChatId),
        webhookSecretSet: Boolean(tgCfg.webhookSecret),
        outboxCount: (store.telegramState?.outbox || []).length,
      },
      storageStatus: {
        mode: isSupabaseEnabled() ? 'supabase_private_and_local' : 'local_disk',
        dataRootConfigured: Boolean(process.env.DATA_ROOT),
      },
    });
  });

  router.put('/admin/exchange/settings', requireAdmin, async (req, res) => {
    const body = req.body || {};
    const storeSnap = readStore();
    const current = storeSnap.exchangeSettings;

    // Validate exchangerBotUrl if provided
    if (body.exchangerBotUrl !== undefined) {
      const botCheck = validateExchangerBotUrl(body.exchangerBotUrl);
      if (!botCheck.ok) {
        return res.status(400).json({ error: botCheck.error });
      }
      body.exchangerBotUrl = botCheck.normalizedUrl;
    }

    // Validate each payment method strictly on the server
    const nextMethods = {
      stripe: { ...current.methods.stripe },
      paypal: { ...current.methods.paypal },
    };
    const auditEntries = [];
    const nowIso = new Date().toISOString();

    for (const id of ['stripe', 'paypal']) {
      const patch = body.methods?.[id];
      if (!patch || typeof patch !== 'object') continue;
      const prev = current.methods[id];
      const next = { ...prev };

      if (patch.url !== undefined) {
        const raw = String(patch.url || '').trim();
        if (raw) {
          const check = validatePaymentMethodUrl(id, raw);
          if (!check.ok) {
            return res.status(400).json({ error: `[${id.toUpperCase()}] ${check.error}` });
          }
          if (check.normalizedUrl !== prev.url) {
            next.url = check.normalizedUrl;
            next.urlVersion = (Number(prev.urlVersion) || 0) + 1;
            auditEntries.push({
              id: crypto.randomUUID(),
              at: nowIso,
              actor: 'owner_admin',
              action: 'url_updated',
              method: id,
              summary: `Обновлена ссылка (${check.host}), версия v${next.urlVersion}`,
              previousVersion: Number(prev.urlVersion) || 0,
              newVersion: next.urlVersion,
            });
          }
        } else {
          next.url = '';
          next.enabled = false;
        }
      }

      if (patch.paypalEmail !== undefined && id === 'paypal') {
        next.paypalEmail = clampText(patch.paypalEmail, 160).toLowerCase();
      }
      if (patch.amountMode !== undefined && ['manual', 'fixed', 'unknown'].includes(patch.amountMode)) {
        next.amountMode = patch.amountMode;
      }
      if (patch.fixedAmountCents !== undefined) {
        const cents = patch.fixedAmountCents === null || patch.fixedAmountCents === ''
          ? null
          : Math.round(Number(patch.fixedAmountCents));
        next.fixedAmountCents = Number.isInteger(cents) && cents > 0 ? cents : null;
      }
      if (patch.currency !== undefined) {
        next.currency = String(patch.currency || 'USD').toUpperCase().slice(0, 3) || 'USD';
      }
      if (patch.recipientName !== undefined) {
        next.recipientName = clampText(patch.recipientName, 120);
      }
      if (patch.requireReceipt !== undefined) {
        next.requireReceipt = Boolean(patch.requireReceipt);
      }
      if (patch.instructions !== undefined) {
        next.instructions = clampText(patch.instructions, 600);
      }
      if (patch.instructionsRu !== undefined) {
        next.instructionsRu = clampText(patch.instructionsRu, 600);
      }
      if (patch.feeEstimate && typeof patch.feeEstimate === 'object') {
        const fe = patch.feeEstimate;
        next.feeEstimate = {
          percent:
            fe.percent === null || fe.percent === '' || fe.percent === undefined
              ? null
              : Math.max(0, Math.min(99, Number(fe.percent))),
          fixedCents:
            fe.fixedCents === null || fe.fixedCents === '' || fe.fixedCents === undefined
              ? null
              : Math.max(0, Math.round(Number(fe.fixedCents))),
          scope: fe.scope === 'per_payout' ? 'per_payout' : 'per_payment',
          effectiveFrom: fe.effectiveFrom ? clampText(fe.effectiveFrom, 32) : null,
          note: clampText(fe.note, 200),
        };
      }
      if (patch.enabled !== undefined) {
        const wantEnable = Boolean(patch.enabled);
        if (wantEnable) {
          const urlCheck = validatePaymentMethodUrl(id, next.url);
          if (!urlCheck.ok) {
            return res.status(400).json({
              error: `Нельзя включить ${id.toUpperCase()}: ${urlCheck.error}`,
            });
          }
          if (next.amountMode === 'fixed' && !(Number.isInteger(next.fixedAmountCents) && next.fixedAmountCents > 0)) {
            return res.status(400).json({
              error: `Нельзя включить ${id.toUpperCase()} в фиксированном режиме без указания точной суммы.`,
            });
          }
        }
        if (wantEnable !== prev.enabled) {
          auditEntries.push({
            id: crypto.randomUUID(),
            at: nowIso,
            actor: 'owner_admin',
            action: wantEnable ? 'method_enabled' : 'method_disabled',
            method: id,
            summary: wantEnable ? `Метод ${id} включён` : `Метод ${id} отключён`,
            previousVersion: Number(prev.urlVersion) || 0,
            newVersion: Number(next.urlVersion) || 0,
          });
        }
        next.enabled = wantEnable;
      }

      next.updatedAt = nowIso;
      nextMethods[id] = next;
    }

    let savedSettings = null;
    await mutateStore((store) => {
      const ex = store.exchangeSettings;
      if (body.currency !== undefined) {
        ex.currency = String(body.currency || 'USD').toUpperCase().slice(0, 3) || 'USD';
      }
      if (body.exchangerBotUrl !== undefined) {
        ex.exchangerBotUrl = body.exchangerBotUrl;
      }
      if (body.supportContact !== undefined) {
        ex.supportContact = clampText(body.supportContact, 160);
      }
      if (body.allowManualLinkRequest !== undefined) {
        ex.allowManualLinkRequest = Boolean(body.allowManualLinkRequest);
      }
      if (body.exclusiveReserveMinutes !== undefined) {
        ex.exclusiveReserveMinutes = Math.max(
          5,
          Math.min(1440, Math.round(Number(body.exclusiveReserveMinutes) || 30))
        );
      }
      if (body.receiptRetentionDays !== undefined) {
        ex.receiptRetentionDays = Math.max(
          7,
          Math.min(365, Math.round(Number(body.receiptRetentionDays) || 90))
        );
      }
      ex.methods = nextMethods;
      if (auditEntries.length > 0) {
        ex.auditLog = [...auditEntries, ...(ex.auditLog || [])].slice(0, 300);
      }
      savedSettings = ex;
      return store;
    });

    return res.json({ ok: true, exchangeSettings: savedSettings });
  });

  router.get('/admin/telegram/diagnostics', requireAdmin, async (_req, res) => {
    const store = readStore();
    const tg = resolveTelegramOrdersConfig(store);
    const out = {
      botTokenConfigured: Boolean(tg.botToken),
      ownerIdConfigured: Boolean(tg.ownerId),
      ownerChatIdConfigured: Boolean(tg.ownerChatId),
      webhookSecretConfigured: Boolean(tg.webhookSecret),
      outboxCount: (store.telegramState?.outbox || []).length,
      getMe: null,
      webhookInfo: null,
      error: null,
    };
    if (!tg.botToken) {
      return res.json(out);
    }
    try {
      const [meRes, whRes] = await Promise.all([
        fetch(`https://api.telegram.org/bot${tg.botToken}/getMe`, { signal: AbortSignal.timeout(8000) }),
        fetch(`https://api.telegram.org/bot${tg.botToken}/getWebhookInfo`, { signal: AbortSignal.timeout(8000) }),
      ]);
      const meJson = await meRes.json().catch(() => ({}));
      const whJson = await whRes.json().catch(() => ({}));
      if (meJson?.ok && meJson.result) {
        out.getMe = {
          id: meJson.result.id,
          username: meJson.result.username || '',
          firstName: meJson.result.first_name || '',
        };
      }
      if (whJson?.ok && whJson.result) {
        let webhookHost = '';
        let webhookPath = '';
        if (whJson.result.url) {
          try {
            const u = new URL(whJson.result.url);
            webhookHost = u.hostname;
            webhookPath = u.pathname;
          } catch {
            webhookHost = 'invalid';
          }
        }
        const allowedUpdates = Array.isArray(whJson.result.allowed_updates)
          ? whJson.result.allowed_updates
          : null;
        out.webhookInfo = {
          isSet: Boolean(whJson.result.url),
          host: webhookHost,
          path: webhookPath,
          pendingUpdateCount: Number(whJson.result.pending_update_count) || 0,
          allowedUpdates,
          includesMessage: allowedUpdates === null || allowedUpdates.includes('message'),
          includesCallbackQuery: allowedUpdates === null || allowedUpdates.includes('callback_query'),
          lastErrorDate: whJson.result.last_error_date || null,
          lastErrorMessage: whJson.result.last_error_message || null,
        };
      }
    } catch (err) {
      out.error = err instanceof Error ? err.message : 'Telegram diagnostic request failed.';
    }
    return res.json(out);
  });

  router.post('/admin/telegram/sync-webhook', requireAdmin, async (req, res) => {
    const store = readStore();
    const tg = resolveTelegramOrdersConfig(store);
    if (!tg.botToken) {
      return res.status(400).json({ error: 'TELEGRAM_BOT_TOKEN / TELEGRAM_ORDERS_BOT_TOKEN не задан на сервере.' });
    }
    if (!tg.webhookSecret) {
      return res.status(400).json({ error: 'TELEGRAM_WEBHOOK_SECRET не задан на сервере.' });
    }
    const baseUrl = String(
      process.env.SITE_URL || process.env.APP_BASE_URL || getRequestOrigin(req) || ''
    )
      .trim()
      .replace(/\/+$/, '');
    if (!/^https:\/\//i.test(baseUrl)) {
      return res.status(400).json({ error: 'Для Telegram webhook требуется HTTPS URL (задайте SITE_URL=https://...).' });
    }
    const webhookUrl = `${baseUrl}/api/telegram/miray-webhook`;
    try {
      const setRes = await fetch(`https://api.telegram.org/bot${tg.botToken}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: tg.webhookSecret,
          allowed_updates: ['message', 'callback_query'],
          drop_pending_updates: false,
        }),
        signal: AbortSignal.timeout(10000),
      });
      const setJson = await setRes.json().catch(() => ({}));
      if (!setRes.ok || !setJson?.ok) {
        return res.status(502).json({
          error: setJson?.description || `Telegram setWebhook вернул HTTP ${setRes.status}.`,
        });
      }
      const infoRes = await fetch(`https://api.telegram.org/bot${tg.botToken}/getWebhookInfo`, {
        signal: AbortSignal.timeout(8000),
      });
      const infoJson = await infoRes.json().catch(() => ({}));
      const wh = infoJson?.ok ? infoJson.result : null;
      return res.json({
        ok: true,
        webhookHost: new URL(webhookUrl).hostname,
        webhookPath: '/api/telegram/miray-webhook',
        pendingUpdateCount: Number(wh?.pending_update_count) || 0,
        allowedUpdates: Array.isArray(wh?.allowed_updates) ? wh.allowed_updates : ['message', 'callback_query'],
        lastErrorMessage: wh?.last_error_message || null,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Ошибка запроса к Telegram API.',
      });
    }
  });

  router.post('/admin/exchange/revoke-links', requireAdmin, async (req, res) => {
    const { orderId = null, methodId = null, reason = '' } = req.body || {};
    const result = await revokePaymentLink({
      orderId,
      methodId,
      reason,
      actor: 'owner_admin',
      channel: 'owner_admin',
    });
    return res.json(result);
  });

  router.get('/admin/exchange/orders', requireAdmin, (req, res) => {
    const store = readStore();
    cleanupExpiredExclusiveReserves(store);

    const q = String(req.query.q || '').trim().toLowerCase();
    const stateFilter = String(req.query.state || '').trim();
    const methodFilter = String(req.query.method || '').trim();

    const filtered = (store.orders || [])
      .filter((o) => {
        if (stateFilter === 'pending_manual') {
          if (
            o.isTestOrder ||
            o.paymentState !== 'paid' ||
            (o.manualFulfillmentState !== 'pending' && o.manualFulfillmentState !== 'partial')
          ) {
            return false;
          }
        } else if (stateFilter && stateFilter !== 'all' && o.paymentState !== stateFilter) {
          return false;
        }
        if (methodFilter && methodFilter !== 'all' && o.paymentMethod !== methodFilter) return false;
        if (q) {
          const hay = [
            o.orderCode,
            o.artistName,
            o.email,
            o.payerSubmission?.payerEmail,
            o.payerSubmission?.claimedTxId,
            o.verification?.verifiedPaymentId,
            ...(o.items || []).map((i) => i.beatTitle),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((o) => {
        const job = (store.deliveryJobs || []).find((j) => j.orderId === o.id) || null;
        const reserve =
          (store.exclusiveReserves || []).find(
            (r) => r.orderId === o.id && (r.status === 'active' || r.status === 'under_review')
          ) || null;
        const { guestTokenHash: _omit, ...safeOrder } = o;
        return {
          ...safeOrder,
          exchangerCopyText: formatExchangerCopyText(o),
          deliveryJob: job,
          exclusiveReserve: reserve,
          receiptVersion: computeOrderReceiptVersion(o),
          suspiciousVerification: hasSuspiciousStoreCodeVerification(o),
          ambiguousOrders: findAmbiguousOrdersForPayout(o, store),
        };
      });

    return res.json({
      orders: filtered,
      pendingManualCount: listOrdersPendingManualFulfillment(store).length,
      finance: computeFinanceOverview(store),
      payoutBatches: store.payoutBatches || [],
      exclusiveReserves: (store.exclusiveReserves || []).filter(
        (r) => r.status === 'active' || r.status === 'under_review'
      ),
    });
  });

  router.get('/admin/exchange/orders/pending-manual', requireAdmin, (_req, res) => {
    const store = readStore();
    const pending = listOrdersPendingManualFulfillment(store).map((o) => {
      const { guestTokenHash: _omit, ...safeOrder } = o;
      return safeOrder;
    });
    return res.json({
      count: pending.length,
      orders: pending,
    });
  });

  router.post('/admin/exchange/orders/:id/manual-fulfillment', requireAdmin, async (req, res) => {
    const {
      target = 'all',
      lineId = null,
      format = null,
      expectedVersion = null,
      note = '',
    } = req.body || {};
    const result = await markOrderManualFulfillmentSent({
      orderId: req.params.id,
      expectedVersion,
      target,
      lineId,
      format,
      actor: 'owner_admin',
      channel: 'owner_admin',
      note,
    });
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    if (result.order) {
      await refreshManualSendCardMessage(result.order, getRequestOrigin(req)).catch(() => {});
    }
    return res.json({
      ...result,
      pendingManualCount: listOrdersPendingManualFulfillment(readStore()).length,
    });
  });

  // Private receipt image viewer — NEVER exposed as public static URL!
  router.get('/admin/exchange/receipts/:orderId/:receiptId', requireAdmin, async (req, res) => {
    const store = readStore();
    const order = (store.orders || []).find((o) => o.id === req.params.orderId);
    const receipt = (order?.payerSubmission?.receipts || []).find(
      (r) => r.id === req.params.receiptId
    );
    if (!receipt || !receipt.key) {
      return res.status(404).json({ error: 'Чек не найден.' });
    }
    const buf = await readPrivateObject(receipt.key);
    if (!buf) {
      return res.status(404).json({ error: 'Файл чека удалён или недоступен.' });
    }
    res.setHeader('Content-Type', receipt.mime || 'image/png');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${receipt.id}"`);
    return res.send(buf);
  });

  router.post('/admin/exchange/orders/:id/assign-link', requireAdmin, async (req, res) => {
    const { methodId, url, recipientName = '', paypalEmail = '', amountMode, expectedVersion = null } = req.body || {};
    const result = await assignOrderPaymentLink({
      orderId: req.params.id,
      methodId,
      rawUrl: url,
      recipientName,
      paypalEmail,
      amountMode: amountMode ?? 'unknown',
      expectedVersion,
      actor: 'owner_admin',
      channel: 'owner_admin',
      siteUrl: getRequestOrigin(req),
    });
    if (!result.ok) {
      return res.status(result.status || 400).json({ error: result.error });
    }
    return res.json(result);
  });

  router.post('/admin/exchange/orders/:id/transition', requireAdmin, async (req, res) => {
    const { action, expectedVersion = null, reason = '' } = req.body || {};
    const result = await transitionOrderByOwner({
      orderId: req.params.id,
      action,
      expectedVersion,
      reason,
      actor: 'owner_admin',
      channel: 'owner_admin',
    });
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  });

  router.post('/admin/exchange/orders/:id/confirm', requireAdmin, async (req, res) => {
    const {
      expectedVersion = null,
      expectedReceiptVersion = null,
      source = '',
      verificationMode = '',
      ownerConfirmedPayout = false,
      verifiedPaymentId = '',
      grossCents = null,
      currency = null,
      ownerNotes = '',
      corrections = null,
      confirmWithoutDelivery = false,
      allowDuplicateReceiptOverride = false,
    } = req.body || {};

    const result = await confirmOrderPaymentByOwner({
      orderId: req.params.id,
      expectedVersion,
      expectedReceiptVersion,
      channel: 'owner_admin',
      actorId: 'owner_admin',
      source,
      verificationMode,
      ownerConfirmedPayout: Boolean(ownerConfirmedPayout),
      verifiedPaymentId,
      grossCents,
      currency,
      ownerNotes,
      corrections,
      autoRunDelivery: !confirmWithoutDelivery,
      confirmWithoutDelivery: Boolean(confirmWithoutDelivery),
      allowDuplicateReceiptOverride: Boolean(allowDuplicateReceiptOverride),
      siteUrl: getRequestOrigin(req),
    });
    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }
    return res.json(result);
  });

  router.post('/admin/exchange/orders/:id/waiting-payout', requireAdmin, async (req, res) => {
    const result = await markOrderWaitingPayout({
      orderId: req.params.id,
      expectedVersion: req.body?.expectedVersion ?? null,
      actor: 'owner_admin',
      channel: 'owner_admin',
    });
    if (!result.ok) return res.status(result.status || 400).json(result);
    return res.json(result);
  });

  router.post('/admin/exchange/orders/:id/record-payout', requireAdmin, async (req, res) => {
    const { netPayoutCents, netPayoutCurrency = 'USD', note = '' } = req.body || {};
    const result = await recordOrderNetPayout({
      orderId: req.params.id,
      netPayoutCents,
      netPayoutCurrency,
      note,
      actor: 'owner_admin',
      channel: 'owner_admin',
    });
    if (!result.ok) return res.status(result.status || 400).json(result);
    return res.json({ ok: true, order: result.order, finance: computeFinanceOverview(readStore()) });
  });

  router.post('/admin/exchange/orders/:id/remediate-verification', requireAdmin, async (req, res) => {
    const { mode, verifiedPaymentId = '', source = '', ownerNotes = '' } = req.body || {};
    const result = await remediateLegacyOrderVerification({
      orderId: req.params.id,
      mode,
      verifiedPaymentId,
      source,
      ownerNotes,
      actor: 'owner_admin',
      channel: 'owner_admin',
    });
    if (!result.ok) return res.status(result.status || 400).json(result);
    return res.json({ ok: true, order: result.order, finance: computeFinanceOverview(readStore()) });
  });

  router.get('/admin/exchange/orders/:id/readiness', requireAdmin, async (req, res) => {
    const store = readStore();
    const order = (store.orders || []).find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Заказ не найден.' });
    const readiness = await inspectOrderItemsReadiness(order.items || [], store, { fresh: true });
    return res.json(readiness);
  });

  router.get('/admin/exchange/catalog-readiness', requireAdmin, async (req, res) => {
    const store = readStore();
    const filter = String(req.query.filter || 'all');
    const tier = String(req.query.tier || 'all').toLowerCase();
    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const allBeats = store.beats || [];
    const reports = await inspectBeatsReadinessBatched(allBeats, { fresh });
    const report = buildAdminCatalogReadinessReport(allBeats, reports, {
      filter,
      tier,
      storageMode: isSupabaseEnabled() ? 'supabase' : 'local',
    });
    return res.json(report);
  });

  router.post('/admin/exchange/orders/:id/retry-delivery', requireAdmin, async (req, res) => {
    const store = readStore();
    const job = (store.deliveryJobs || []).find((j) => j.orderId === req.params.id);
    if (!job) {
      return res.status(404).json({ error: 'Задание на выдачу не найдено (заказ ещё не подтверждён).' });
    }
    const result = await processDeliveryJob(job.id, {
      siteUrl: getRequestOrigin(req),
    });
    if (result?.blocked) {
      return res.status(result.status || 409).json(result);
    }
    return res.json(result);
  });

  router.post('/admin/exchange/orders/:id/resend-email', requireAdmin, async (req, res) => {
    const result = await dispatchDeliveryEmail(req.params.id, {
      siteUrl: getRequestOrigin(req),
      isResend: true,
      actor: 'owner_admin',
    });
    if (!result.ok && !result.emailSent) {
      return res.status(400).json(result);
    }
    return res.json(result);
  });

  router.post('/admin/exchange/payouts', requireAdmin, async (req, res) => {
    const {
      source = 'stripe',
      payoutRef = '',
      netReceivedCents,
      currency = 'USD',
      paidOutAt = '',
      orderIds = [],
      note = '',
    } = req.body || {};

    const cleanNet = Math.round(Number(netReceivedCents));
    if (!Number.isInteger(cleanNet) || cleanNet <= 0) {
      return res.status(400).json({ error: 'Укажите фактическую полученную сумму выплаты в центах.' });
    }
    const cleanRef = clampText(payoutRef, 120);
    if (!cleanRef) {
      return res.status(400).json({ error: 'Укажите номер/референс вывода обменника.' });
    }

    let createdBatch = null;
    await mutateStore((store) => {
      const validIds = Array.isArray(orderIds)
        ? orderIds.filter((id) =>
            store.orders.some(
              (o) => o.id === id && (o.paymentState === 'paid' || o.status === 'paid' || o.status === 'delivered')
            )
          )
        : [];
      let grossSum = 0;
      for (const oid of validIds) {
        const o = store.orders.find((x) => x.id === oid);
        if (o) grossSum += Number(o.verification?.grossCents || o.totalCents) || 0;
      }
      const withheldCents = grossSum > 0 ? Math.max(0, grossSum - cleanNet) : 0;
      createdBatch = {
        id: crypto.randomUUID(),
        source: clampText(source, 32) || 'stripe',
        payoutRef: cleanRef,
        grossOrdersCents: grossSum,
        netReceivedCents: cleanNet,
        withheldCents,
        currency: String(currency || 'USD').toUpperCase().slice(0, 3),
        paidOutAt: clampText(paidOutAt, 40) || new Date().toISOString(),
        orderIds: validIds,
        note: clampText(note, 300),
        createdAt: new Date().toISOString(),
      };
      store.payoutBatches.unshift(createdBatch);
      return store;
    });

    return res.status(201).json({
      ok: true,
      batch: createdBatch,
      finance: computeFinanceOverview(readStore()),
    });
  });

  router.post('/admin/exchange/telegram/flush-outbox', requireAdmin, async (_req, res) => {
    const result = await flushTelegramOutbox();
    return res.json({ ok: true, ...result });
  });

  router.post('/admin/exchange/cleanup-receipts', requireAdmin, async (_req, res) => {
    const now = Date.now();
    const expiredKeys = [];
    await mutateStore((store) => {
      for (const ord of store.orders || []) {
        if (!Array.isArray(ord.payerSubmission?.receipts)) continue;
        const keep = [];
        for (const r of ord.payerSubmission.receipts) {
          const exp = r.expiresAt ? new Date(r.expiresAt).getTime() : Infinity;
          if (Number.isFinite(exp) && now > exp) {
            if (r.key) expiredKeys.push(r.key);
          } else {
            keep.push(r);
          }
        }
        ord.payerSubmission.receipts = keep;
      }
      return store;
    });
    for (const key of expiredKeys) {
      await deletePrivateObject(key).catch(() => {});
    }
    return res.json({ ok: true, purgedCount: expiredKeys.length });
  });

  // ==================== ADMIN PERSONAL DISCOUNTS, PRICE OFFERS & FUNNEL ANALYTICS ====================

  router.get('/admin/exchange/personal-discounts', requireAdmin, (_req, res) => {
    const store = readStore();
    return res.json({ discounts: store.personalDiscounts || [] });
  });

  router.post('/admin/exchange/personal-discounts', requireAdmin, async (req, res) => {
    const result = await createPersonalDiscount(req.body || {});
    if (!result.ok) return res.status(400).json({ error: result.error });
    return res.status(201).json(result);
  });

  router.post('/admin/exchange/personal-discounts/:id/revoke', requireAdmin, async (req, res) => {
    const result = await revokePersonalDiscount(req.params.id);
    if (!result.ok) return res.status(404).json({ error: result.error });
    return res.json(result);
  });

  router.get('/admin/exchange/offers', requireAdmin, (_req, res) => {
    const store = readStore();
    const offers = (store.priceOffers || []).map(({ accessTokenHash: _omit, ...rest }) => rest);
    return res.json({
      offers,
      offerEnabledLicenses: store.exchangeSettings?.offerEnabledLicenses || ['exclusive'],
    });
  });

  router.put('/admin/exchange/offers/config', requireAdmin, async (req, res) => {
    const allowed = Array.isArray(req.body?.offerEnabledLicenses)
      ? req.body.offerEnabledLicenses.filter((k) => ['mp3', 'wav', 'stems', 'unlimited', 'exclusive'].includes(k))
      : ['exclusive'];
    await mutateStore((store) => {
      store.exchangeSettings.offerEnabledLicenses = allowed;
      return store;
    });
    return res.json({ ok: true, offerEnabledLicenses: allowed });
  });

  router.post('/admin/exchange/offers/:id/respond', requireAdmin, async (req, res) => {
    const body = req.body || {};
    const result = await respondToPriceOffer({
      offerId: req.params.id,
      decision: body.decision,
      counterCents:
        body.counterCents !== undefined
          ? Number(body.counterCents)
          : body.counterPrice !== undefined
          ? Math.round(Number(body.counterPrice) * 100)
          : null,
      expiresInHours: body.expiresInHours || 48,
      ownerNote: body.ownerNote || '',
      siteUrl: getRequestOrigin(req),
    });
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    const { accessTokenHash: _omit, ...safeOffer } = result.offer;
    return res.json({ ok: true, offer: safeOffer });
  });

  router.get('/admin/exchange/exclusive-readiness', requireAdmin, async (_req, res) => {
    const store = readStore();
    const activeBeats = (store.beats || []).filter((b) => b.status === 'active');
    const items = [];
    for (const beat of activeBeats) {
      items.push(await inspectExclusiveKitReadiness(beat));
    }
    const incompleteCount = items.filter((x) => !x.ready).length;
    return res.json({
      totalActive: activeBeats.length,
      readyCount: items.length - incompleteCount,
      incompleteCount,
      items,
    });
  });

  router.get('/admin/exchange/funnel', requireAdmin, (req, res) => {
    const store = readStore();
    const range = String(req.query.range || '30d');
    const beatId = String(req.query.beatId || '').trim();
    const licenseKey = String(req.query.licenseKey || '').trim();
    return res.json(computeAdminFunnelAnalytics(store, { range, beatId, licenseKey }));
  });

  return router;
}
