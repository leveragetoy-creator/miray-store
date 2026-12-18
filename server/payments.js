import crypto from 'node:crypto';
import { signDownloadToken, verifySignedToken } from './commerce.js';

/**
 * Extensible Payment Provider Registry (Stripe, YooKassa, PayPal, Sandbox Test, Manual DM).
 * Secrets stay strictly on the server; public endpoints expose only availability flags.
 */
export function getConfiguredPaymentProviders(store) {
  const stripeReady = Boolean(
    process.env.STRIPE_SECRET_KEY && String(process.env.STRIPE_SECRET_KEY).trim().startsWith('sk_')
  );
  const yookassaReady = Boolean(
    process.env.YOOKASSA_SHOP_ID && process.env.YOOKASSA_SECRET_KEY
  );
  const paypalReady = Boolean(
    process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET
  );
  const sandboxReady =
    String(process.env.PAYMENT_SANDBOX_ENABLED || '').toLowerCase() === 'true' ||
    Boolean(store?.settings?.paymentSandboxEnabled);

  const providers = [];
  if (stripeReady) {
    providers.push({
      id: 'stripe',
      name: 'Card / Apple Pay (Stripe)',
      mode: process.env.STRIPE_SECRET_KEY.startsWith('sk_test_') ? 'test' : 'live',
      available: true,
    });
  }
  if (yookassaReady) {
    providers.push({
      id: 'yookassa',
      name: 'Карта РФ / СБП (ЮKassa)',
      mode: String(process.env.YOOKASSA_SECRET_KEY).startsWith('test_') ? 'test' : 'live',
      available: true,
    });
  }
  if (paypalReady) {
    providers.push({
      id: 'paypal',
      name: 'PayPal Checkout',
      mode: String(process.env.PAYPAL_MODE || 'sandbox') === 'live' ? 'live' : 'test',
      available: true,
    });
  }
  if (sandboxReady) {
    providers.push({
      id: 'sandbox',
      name: 'Online Checkout (Sandbox Test)',
      mode: 'test',
      available: true,
    });
  }
  // Existing manual DM/PayPal.me flow is always available
  providers.push({
    id: 'manual',
    name: 'Direct DM / Manual Payment',
    mode: 'live',
    available: true,
  });

  return {
    providers,
    onlineAvailable: providers.some((p) => p.id !== 'manual'),
    stripeReady,
    yookassaReady,
    paypalReady,
    sandboxReady,
  };
}

export function signSandboxWebhook(rawBody, secret) {
  return signDownloadToken(`sandbox-webhook:${rawBody}`, secret);
}

export function verifySandboxWebhook(rawBody, sig, secret) {
  return verifySignedToken(`sandbox-webhook:${rawBody}`, sig, secret);
}

export function verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret) {
  if (!sigHeader || !webhookSecret) return false;
  const parts = Object.fromEntries(
    String(sigHeader)
      .split(',')
      .map((kv) => kv.split('='))
      .filter((pair) => pair.length === 2)
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(ageSec) || ageSec > 300) return false;

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  const a = Buffer.from(v1, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Creates a checkout session for the selected online payment provider.
 * Stripe & YooKassa use their official REST APIs via fetch (zero extra bloated deps).
 */
export async function createProviderCheckoutSession({
  provider,
  order,
  siteUrl,
  guestAccessToken,
  storeSecret,
}) {
  const successUrl = `${siteUrl}/checkout/success?orderId=${encodeURIComponent(order.id)}&guestToken=${encodeURIComponent(guestAccessToken || '')}`;
  const cancelUrl = `${siteUrl}/checkout/cancel?orderId=${encodeURIComponent(order.id)}&guestToken=${encodeURIComponent(guestAccessToken || '')}`;

  if (provider === 'sandbox') {
    const sessionId = `sbx_${crypto.randomBytes(10).toString('hex')}`;
    const sandboxToken = signDownloadToken(`sandbox-session:${order.id}:${sessionId}`, storeSecret);
    const checkoutUrl = `/checkout/sandbox?orderId=${encodeURIComponent(order.id)}&sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(sandboxToken)}&guestToken=${encodeURIComponent(guestAccessToken || '')}`;
    return { ok: true, provider: 'sandbox', sessionId, checkoutUrl };
  }

  if (provider === 'stripe') {
    const key = String(process.env.STRIPE_SECRET_KEY || '').trim();
    if (!key) return { ok: false, error: 'Stripe is not configured on the server.' };

    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('success_url', successUrl);
    form.set('cancel_url', cancelUrl);
    form.set('customer_email', order.email);
    form.set('client_reference_id', order.id);
    form.set('metadata[orderId]', order.id);
    form.set('metadata[orderCode]', order.orderCode);
    form.set('line_items[0][price_data][currency]', 'usd');
    form.set('line_items[0][price_data][unit_amount]', String(Math.round(order.total * 100)));
    form.set(
      'line_items[0][price_data][product_data][name]',
      `MIRAY STORE Order #${order.orderCode} (${order.items.length} beat${order.items.length === 1 ? '' : 's'})`
    );
    form.set('line_items[0][quantity]', '1');

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (!res.ok || !data.url) {
      return { ok: false, error: data?.error?.message || 'Failed to create Stripe Checkout session.' };
    }
    return { ok: true, provider: 'stripe', sessionId: data.id, checkoutUrl: data.url };
  }

  if (provider === 'yookassa') {
    const shopId = String(process.env.YOOKASSA_SHOP_ID || '').trim();
    const secret = String(process.env.YOOKASSA_SECRET_KEY || '').trim();
    if (!shopId || !secret) return { ok: false, error: 'YooKassa is not configured on the server.' };

    const usdToRub = Number(process.env.YOOKASSA_USD_RATE) || 95;
    const rubAmount = (order.total * usdToRub).toFixed(2);
    const auth = Buffer.from(`${shopId}:${secret}`).toString('base64');
    const res = await fetch('https://api.yookassa.ru/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Idempotence-Key': `miray-${order.id}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: { value: rubAmount, currency: 'RUB' },
        capture: true,
        confirmation: { type: 'redirect', return_url: successUrl },
        description: `MIRAY STORE Order #${order.orderCode}`,
        metadata: { orderId: order.id, orderCode: order.orderCode },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json();
    if (!res.ok || !data?.confirmation?.confirmation_url) {
      return { ok: false, error: data?.description || 'Failed to create YooKassa payment.' };
    }
    return {
      ok: true,
      provider: 'yookassa',
      sessionId: data.id,
      checkoutUrl: data.confirmation.confirmation_url,
    };
  }

  return { ok: false, error: `Unsupported payment provider: ${provider}` };
}
