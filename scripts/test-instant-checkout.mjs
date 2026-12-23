// Run with node scripts/test-instant-checkout.mjs. No HTTP server, browser or live credentials.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isolateStore } from './test-local-store.mjs';

isolateStore('miray-instant-checkout-');
const siteUrl = 'https://store.example.test';
process.env.SITE_URL = process.env.APP_BASE_URL = siteUrl;
process.env.SUPABASE_SECRET_KEY = '';
let networkAttempts = 0;
globalThis.fetch = async () => {
  networkAttempts++;
  throw new Error('Network disabled for checkout tests');
};

const { initStorage, mutateStore, readStore, savePrivateObject } = await import('../server/storage.js');
const { sanitizePublicExchangeMethods, formatExchangerCopyText, validateAndSanitizeReceiptImage } = await import('../server/exchange.js');
const {
  assignOrderPaymentLink, createExchangeOrder, submitBuyerPaymentProof, serializeOrderForBuyer, setOrderEngineAdapters, verifyOrderGuestAccess,
} = await import('../server/orderEngine.js');

const paypalUrl = 'https://www.paypal.com/ncp/payment/TESTMIRAYMANUAL';
const inbox = [];
const events = [];
setOrderEngineAdapters({
  emailSender: async (_store, message) => {
    inbox.push(message);
    return { deliveryMode: 'email', accepted: true, messageId: 'mock-' + inbox.length };
  },
  telegramNotifier: async (event, order) => {
    events.push({ event, orderId: order.id });
  },
});

assert.equal((await initStorage()).mode, 'local');
const beats = ['test-one', 'test-two'].map((id) => ({
  id, slug: id, title: id.toUpperCase(), status: 'published', prices: { mp3: 29.99 },
  privateMasters: { mp3: 'masters/' + id + '.mp3' }, assetVersion: 'v1',
}));
for (const beat of beats) {
  await savePrivateObject(beat.privateMasters.mp3, Buffer.from('mock private audio'), 'audio/mpeg');
}
await mutateStore((store) => {
  store.beats = beats;
  store.exchangeSettings.allowManualLinkRequest = true;
  store.exchangeSettings.methods.stripe.enabled = false;
  Object.assign(store.exchangeSettings.methods.paypal, {
    enabled: true, url: paypalUrl, urlVersion: 1, currency: 'USD', amountMode: 'manual',
    fixedAmountCents: null, recipientName: 'Test merchant', paypalEmail: 'seller@example.test', requireReceipt: true,
  });
  return store;
});

function request(locale, paymentMethod, count = 1) {
  const key = [locale, paymentMethod, count].join('-');
  return {
    locale, paymentMethod, siteUrl, idempotencyKey: key,
    artistName: 'Test Artist', email: key + '@example.test', requireCompleteAssets: true,
    items: beats.slice(0, count).map((beat) => ({ beatId: beat.id, licenseKey: 'mp3', price: 0.01 })),
  };
}

function lockedBuyerView(created) {
  const store = readStore();
  const order = store.orders.find((o) => o.id === created.order.id);
  assert.ok(verifyOrderGuestAccess(order, created.guestAccessToken), 'Original guest access remains valid');
  const buyer = serializeOrderForBuyer(order, store);
  assert.equal(buyer.filesReady, false);
  assert.equal(buyer.deliveryState, 'not_started');
  assert.ok(buyer.items.every((item) => item.downloads == null));
  assert.equal(store.deliveryJobs.length, 0);
  assert.equal(store.verifiedPayments.length, 0);
  return buyer;
}

function checkMessage(mail, order, target) {
  assert.equal(mail.to, order.email);
  assert.equal(mail.orderId, order.id);
  const links = Array.from(mail.html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi), (m) => m[1].replaceAll('&amp;', '&'));
  assert.ok(links.includes(target), 'HTML CTA must go to the storefront');
  assert.ok(mail.text.includes(target), 'Plain text must include the same destination');
  assert.ok(!/#b9ff38/i.test(mail.html), 'Old green email theme has been removed');
  for (const body of [mail.html, mail.text]) {
    assert.ok(body.includes(order.orderCode));
    assert.ok(!body.includes(paypalUrl), 'Mail must not bypass the protected order page');
  }
}

for (const [locale, count] of [['ru', 1], ['en', 1], ['en', 2]]) {
  await test('Instant PayPal Goods & Services, ' + locale + ', tracks: ' + count, async () => {
    const config = sanitizePublicExchangeMethods(readStore());
    assert.deepEqual(config.methods.map((m) => m.id), ['paypal']);
    assert.equal(config.methods[0].amountMode, 'manual');
    const input = request(locale, 'paypal', count);
    const mailStart = inbox.length;
    const before = readStore().orders.length;
    const created = await createExchangeOrder(input);
    assert.ok(created.ok, created.error);
    const buyer = lockedBuyerView(created);
    assert.equal(buyer.paymentState, 'awaiting_payment');
    assert.equal(buyer.paymentMethod, 'paypal');
    assert.equal(buyer.paymentLink.url, paypalUrl);
    assert.equal(buyer.paymentLink.amountMode, 'manual');
    assert.equal(buyer.currency, 'USD');
    assert.equal(buyer.totalCents, 2999 * count);
    assert.equal(buyer.items.length, count);
    const destination = new URL(created.orderUrl);
    assert.equal(destination.origin, siteUrl);
    assert.equal(destination.pathname, '/order/' + buyer.orderCode);
    assert.ok(destination.searchParams.get('access') === created.guestAccessToken);
    assert.deepEqual(inbox.slice(mailStart).map((m) => m.kind), ['order_created']);

    const replay = await createExchangeOrder(input);
    assert.equal(replay.deduplicated, true);
    assert.equal(replay.order.id, buyer.id);
    assert.equal(readStore().orders.length, before + 1);
    assert.equal(lockedBuyerView(created).paymentLink.url, paypalUrl);
    assert.ok(!events.some((e) => e.orderId === buyer.id && e.event === 'link_requested'));
    const messages = inbox.slice(mailStart);
    assert.deepEqual(messages.map((m) => m.kind), ['order_created']);
    checkMessage(messages[0], buyer, created.orderUrl);
    assert.ok((locale === 'ru' ? /Открыть заказ/i : /Open order/i).test(messages[0].html), 'Localized order CTA');
    for (const body of [messages[0].html, messages[0].text]) {
      assert.ok(body.replaceAll(',', '.').includes((buyer.totalCents / 100).toFixed(2)), 'Server-calculated amount');
      assert.ok(body.includes('USD'));
    }
    assert.equal(networkAttempts, 0);
  });
}

await mutateStore((store) => {
  store.exchangeSettings.methods.paypal.enabled = false;
  return store;
});
for (const locale of ['ru', 'en']) {
  await test('No direct methods, manual link assigned separately, ' + locale, async () => {
    assert.equal(sanitizePublicExchangeMethods(readStore()).methods.length, 0);
    const mailStart = inbox.length;
    const eventStart = events.length;
    const created = await createExchangeOrder(request(locale, 'manual_request'));
    assert.ok(created.ok, created.error);
    const waiting = lockedBuyerView(created);
    assert.equal(waiting.paymentState, 'awaiting_link');
    assert.ok(!waiting.paymentLink?.url);
    assert.deepEqual(events.slice(eventStart), [{ event: 'link_requested', orderId: waiting.id }]);
    assert.deepEqual(inbox.slice(mailStart).map((m) => m.kind), ['order_created']);
    checkMessage(inbox[mailStart], waiting, created.orderUrl);

    const assigned = await assignOrderPaymentLink({
      orderId: waiting.id, methodId: 'paypal', rawUrl: paypalUrl,
      amountMode: 'manual', channel: 'owner_telegram', siteUrl,
    });
    assert.ok(assigned.ok, assigned.error);
    const buyer = lockedBuyerView(created);
    assert.equal(buyer.paymentState, 'awaiting_payment');
    assert.equal(buyer.paymentLink.url, paypalUrl);
    assert.equal(buyer.paymentLink.amountMode, 'manual');
    assert.deepEqual(inbox.slice(mailStart).map((m) => m.kind), ['order_created', 'link_assigned']);
    checkMessage(inbox[mailStart + 1], buyer, siteUrl + '/my-orders');
    const repeat = await assignOrderPaymentLink({
      orderId: waiting.id, methodId: 'paypal', rawUrl: paypalUrl, amountMode: 'manual', siteUrl,
    });
    assert.equal(repeat.deduplicated, true);
    assert.equal(inbox.length, mailStart + 2);
    const stale = await assignOrderPaymentLink({
      orderId: waiting.id, methodId: 'paypal', rawUrl: paypalUrl, amountMode: 'fixed', siteUrl,
      expectedVersion: waiting.version,
    });
    assert.equal(stale.status, 409);
    assert.equal(lockedBuyerView(created).paymentLink.amountMode, 'manual');
    assert.equal(networkAttempts, 0);
  });
}

await test('Two simultaneous clicks create one order, one notice and no payment approval', async () => {
  await mutateStore((store) => {
    store.exchangeSettings.methods.paypal.enabled = true;
    return store;
  });
  const mailStart = inbox.length;
  const eventStart = events.length;
  const before = readStore().orders.length;
  const input = { ...request('ru', 'paypal', 2), idempotencyKey: 'checkout-parallel-test' };
  const pair = await Promise.all([createExchangeOrder(input), createExchangeOrder(input)]);
  assert.equal(pair[0].order.id, pair[1].order.id);
  assert.equal(pair.filter((r) => r.deduplicated).length, 1);
  const first = pair.find((r) => !r.deduplicated);
  assert.equal(lockedBuyerView(first).paymentState, 'awaiting_payment');
  assert.equal(readStore().orders.length, before + 1);
  assert.deepEqual(inbox.slice(mailStart).map(m => m.kind), ['order_created']);
  assert.ok(!events.slice(eventStart).some(e => e.event === 'link_requested'));
  assert.deepEqual(events.slice(eventStart), [{ event: 'order_created', orderId: first.order.id }]);
  assert.equal(networkAttempts, 0);
});

await test('Short PayPal form only queues review, never assumes payer email or releases files', async () => {
  const data = { ...request('en', 'paypal'), idempotencyKey: 'short-proof', email: 'delivery@example.test' };
  const created = await createExchangeOrder(data);
  const proof = { orderId: created.order.id, paidAt: '2026-01-12T18:48', timezone: 'Europe/Samara (UTC+4)', payerName: 'Иван' };
  assert.equal((await submitBuyerPaymentProof(proof)).status, 400);
  const png = validateAndSanitizeReceiptImage(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAGUlEQVR4nO3BMQEAAADCoPVP7WENoAAAAG4MIAABt9NlCQAAAABJRU5ErkJggg==', 'base64'));
  assert.equal(png.ok, true);
  const input = { ...proof, sanitizedReceipts: [png] };
  const result = await submitBuyerPaymentProof(input);
  assert.equal(result.ok, true);
  assert.equal(result.order.email, data.email);
  const sub = result.order.payerSubmission;
  assert.equal(sub.paidAt, proof.paidAt);
  assert.equal(sub.timezone, proof.timezone);
  assert.equal(sub.payerName, proof.payerName);
  assert.equal(sub.receipts.length, 1);
  assert.equal(sub.payerEmail, '');
  assert.equal(sub.comment, '');
  assert.equal(sub.claimedTxId, '');
  const text = formatExchangerCopyText(result.order);
  assert.ok(text.includes(proof.payerName) && text.includes(proof.timezone));
  assert.ok(!text.includes(data.email));
  assert.equal((await submitBuyerPaymentProof(input)).status, 409);
  assert.equal(events.filter(e => e.event === 'proof_submitted' && e.orderId === proof.orderId).length, 1);
  assert.equal(lockedBuyerView(created).paymentState, 'under_review');
  assert.equal(networkAttempts, 0);
});
