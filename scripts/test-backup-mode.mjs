// Runs without HTTP, a browser or external services. Node >= 20.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-backup-mode-'));
const owner = 777000;
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATA_ROOT: tmp,
  DISABLE_SUPABASE: '1',
  SUPABASE_URL: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  TELEGRAM_ORDERS_BOT_TOKEN: 'offline-only',
  TELEGRAM_OWNER_ID: String(owner),
  TELEGRAM_OWNER_CHAT_ID: String(owner),
  SITE_URL: 'https://miray.example.test',
});
globalThis.fetch = async () => { throw new Error('Network disabled in this test'); };

try {
  const { readStore, writeStore, createDefaultStore, savePrivateObject } = await import('../server/storage.js');
  const { setOrderEngineAdapters } = await import('../server/orderEngine.js');
  const { handleTelegramWebhookUpdate, setTelegramTransport } = await import('../server/telegramBot.js');
  await savePrivateObject('masters/demo.mp3', Buffer.from('ID3BACKUP_DEMO'), 'audio/mpeg');
  const replies = [];
  const emails = [];
  setTelegramTransport(async (type, body) => {
    replies.push({ type, body });
    return { message_id: 100 + replies.length };
  });
  setOrderEngineAdapters({
    emailSender: async (_, msg) => {
      emails.push(msg);
      return { accepted: true };
    },
  });

  const seed = createDefaultStore();
  seed.beats = [{ id: 'beat-demo', slug: 'demo', title: 'Demo', status: 'active', prices: { mp3: 29.99 }, privateMasters: { mp3: 'masters/demo.mp3' } }];
  seed.orders = [];
  seed.telegramState = { processedUpdateIds: [], pendingPrompts: {}, actions: {}, outbox: [] };
  for (const id of [1, 2, 3]) {
    seed.orders.push({
      id: 'test-' + id, orderCode: 'MR-300' + id, version: 1, totalCents: 2999,
      currency: 'USD', artistName: 'Test', email: 'demo@example.test', locale: 'ru',
      paymentMethod: 'manual_request', paymentState: 'awaiting_link', paymentLinkSnapshot: {},
      items: [{ beatId: 'beat-demo', licenseKey: 'mp3', beatTitle: 'Demo', licenseName: 'MP3', priceCents: 2999 }], history: [],
    });
    seed.telegramState.pendingPrompts[id] = {
      orderId: 'test-' + id, mode: 'prompt_link', promptMessageId: id, orderVersion: 1,
      createdAt: Date.now() - (id === 3 ? 3601_000 : 0),
    };
  }
  writeStore(seed);
  const reply = (id, text, updateId) => handleTelegramWebhookUpdate({
    update_id: updateId,
    message: {
      text, from: { id: owner }, chat: { id: owner, type: 'private' },
      message_id: 300 + updateId, reply_to_message: { message_id: id },
    },
  }, { siteUrl: process.env.SITE_URL });
  const paypal = 'https://www.paypal.com/ncp/payment/TESTBACKUP';
  const stripe = 'https://buy.stripe.com/test_Backup';
  const order = (id) => readStore().orders.find((o) => o.id === 'test-' + id);
  assert.equal((await reply(1, paypal, 1)).retry, true);
  assert.match(replies.at(-1).body.text, /<code>manual<\/code>/);
  assert.match(replies.at(-1).body.text, /<code>fixed<\/code>/);
  assert.equal((await reply(1, 'manual https://example.test/not-a-method', 2)).retry, true);
  assert.equal(order(1).paymentState, 'awaiting_link');
  assert.ok(readStore().telegramState.pendingPrompts[1]);
  assert.equal((await reply(3, 'manual ' + paypal, 3)).stale, true);
  assert.equal(order(3).paymentState, 'awaiting_link');
  assert.equal(emails.length, 0);
  assert.equal((await reply(2, 'fixed ' + stripe, 4)).ok, true);
  assert.equal(order(2).paymentLinkSnapshot.fixedAmountCents, 2999);
  assert.equal(order(2).paymentLinkSnapshot.amountMode, 'fixed');
  assert.equal(order(1).paymentState, 'awaiting_link');
  assert.equal((await reply(1, 'manual ' + paypal, 5)).ok, true);
  await reply(1, 'manual ' + paypal, 5);
  assert.equal(order(1).paymentLinkSnapshot.amountMode, 'manual');
  assert.equal(order(1).paymentLinkSnapshot.fixedAmountCents, null);
  assert.equal(order(1).paymentState, 'awaiting_payment');
  assert.equal(order(2).paymentState, 'awaiting_payment');
  assert.equal(readStore().deliveryJobs.length, 0);
  assert.equal(emails.length, 2);
  assert.equal(Object.keys(readStore().telegramState.pendingPrompts).length, 0);
  console.log('PASS Backup links: missing mode, retry, expiry, two orders, PayPal manual, Stripe fixed, duplicate, no delivery');
} finally {
  if (path.dirname(tmp) === path.resolve(os.tmpdir()) && path.basename(tmp).startsWith('miray-backup-mode-')) {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
