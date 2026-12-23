/**
 * MIRAY STORE — Automated Verification for:
 * 1) Owner Profile Access via MIRAY_OWNER_USER_ID (guest, customer, owner, revocation, logout, CSRF, Telegram binding, UI)
 * 2) Telegram Callback Handling ("Добавить ссылку", immediate answerCallbackQuery, parallel orders, retries, expired, slow op, send failure)
 *
 * 100% isolated in temporary DATA_ROOT — NEVER touches prod DB, Render, real Telegram, or real email.
 * Run via: npm run test:owner-tg
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { blockExternalRequests } from './test-local-store.mjs';

const TEST_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-owner-tg-'));
process.env.DATA_ROOT = TEST_ROOT;
process.env.DISABLE_SUPABASE = '1';
process.env.SUPABASE_URL = '';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.ADMIN_PASSWORD = 'test_admin_bootstrap_pw_777';
process.env.MIRAY_OWNER_USER_ID = '';
process.env.TELEGRAM_BOT_TOKEN = '888888:TEST_TOKEN_FOR_LOCAL_MOCK_ONLY';
process.env.TELEGRAM_ORDERS_BOT_TOKEN = '888888:TEST_TOKEN_FOR_LOCAL_MOCK_ONLY';
process.env.TELEGRAM_OWNER_ID = '6519737468';
process.env.TELEGRAM_OWNER_CHAT_ID = '6519737468';
process.env.TELEGRAM_WEBHOOK_SECRET = 'test_webhook_secret_abcdef1234567890';
process.env.MIRAY_SKIP_AUTOLISTEN = '1';
process.env.NODE_ENV = 'test';

const {
  createDefaultStore,
  ensureDirectories,
  mutateStore,
  readStore,
  savePrivateObject,
  writeStore,
  AUDIO_DIR,
  COVERS_DIR,
} = await import('../server/storage.js');
const { applyExchangePaymentsMigration } = await import('../server/migrations/exchangePaymentsMigration.js');
const { createExchangeOrder, setOrderEngineAdapters, submitBuyerPaymentProof } = await import('../server/orderEngine.js');
const { notifyOwnerTelegram, setTelegramTransport } = await import('../server/telegramBot.js');
const { app } = await import('../server/index.js');

const tgEvents = [];
let tgSendDelayMs = 0;
let tgFailNextSendMessage = false;
let tgMsgIdSeq = 900;

setTelegramTransport(async (method, body) => {
  const startedAt = Date.now();
  if (method === 'sendMessage' && tgSendDelayMs > 0) {
    await new Promise((r) => setTimeout(r, tgSendDelayMs));
  }
  if (method === 'sendMessage' && tgFailNextSendMessage && String(body?.text || '').includes('Добавить ссылку')) {
    tgFailNextSendMessage = false;
    tgEvents.push({ method, body, failed: true, at: Date.now(), startedAt });
    const err = new Error('Simulated Telegram sendMessage outage');
    err.name = 'TelegramNetworkError';
    throw err;
  }
  tgMsgIdSeq += 1;
  const completedAt = Date.now();
  tgEvents.push({ method, body, failed: false, at: completedAt, startedAt });
  if (method === 'sendMessage') {
    return { message_id: tgMsgIdSeq, chat: { id: body.chat_id }, text: body.text };
  }
  return true;
});

const localEmails = [];
setOrderEngineAdapters({
  emailSender: async (_s, payload) => {
    localEmails.push(payload);
    return { deliveryMode: 'email', accepted: true, messageId: `m-${localEmails.length}` };
  },
  telegramNotifier: async (eventType, order, extra) => notifyOwnerTelegram(eventType, order, extra),
});

function buildSignedTelegramPayload(fields, botToken) {
  const data = { ...fields, auth_date: Math.floor(Date.now() / 1000) };
  const checkStr = Object.keys(data)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('\n');
  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(checkStr).digest('hex');
  return { ...data, hash };
}

let server;
let baseUrl = '';
let passed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err);
    throw err;
  }
}

try {
  ensureDirectories();
  fs.writeFileSync(path.join(COVERS_DIR, 'c.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>');
  fs.writeFileSync(path.join(AUDIO_DIR, 'p.mp3'), Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00PREVIEW'));
  await savePrivateObject('masters/b1.mp3', Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00CLEAN_B1'), 'audio/mpeg');
  await savePrivateObject('masters/b1.wav', Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'audio/wav');

  const seeded = applyExchangePaymentsMigration(createDefaultStore());
  seeded.beats = [
    {
      id: 'beat-1',
      slug: 'xort',
      title: 'XORT',
      producer: 'MIRAY',
      description: '',
      bpm: 152,
      musicalKey: 'F Min',
      genre: 'Rage',
      mood: 'Dark',
      tags: ['Rage'],
      duration: 120,
      audioUrl: '/uploads/audio/p.mp3',
      demoAudioUrl: '/uploads/audio/p.mp3',
      coverUrl: '/uploads/covers/c.svg',
      waveform: [0.4, 0.7, 0.5],
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: 500 },
      featured: true,
      freeDownload: false,
      status: 'active',
      plays: 0,
      privateMasters: { mp3: 'masters/b1.mp3', wav: 'masters/b1.wav' },
      assetVersion: 'v1',
      createdAt: new Date().toISOString(),
    },
  ];
  writeStore(seeded);

  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  process.env.SITE_URL = baseUrl;

  console.log(`\n=== MIRAY STORE Owner Profile & Telegram Callback Verification (${baseUrl}) ===\n`);

  // Helper: create verified user directly via store (or Telegram OAuth) and login
  async function registerAndLoginEmailUser(artistName, email, password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    const uid = crypto.randomUUID();
    await mutateStore((s) => {
      s.users.push({
        id: uid,
        artistName,
        email,
        socialHandle: '',
        provider: 'email',
        emailVerified: true,
        passwordHash: `${salt}:${derived}`,
        createdAt: new Date().toISOString(),
      });
      return s;
    });
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(loginRes.status, 200);
    return loginRes.json();
  }

  let ownerLogin;
  let customerLogin;
  let tgOwnerLogin;

  await runTest('1. Guest, first user (no auto-owner), and regular customer are strictly denied /api/admin/*', async () => {
    // Guest
    assert.equal((await fetch(`${baseUrl}/api/admin/overview`)).status, 401);

    // First signed-in user WITHOUT MIRAY_OWNER_USER_ID -> NEVER auto-owner!
    ownerLogin = await registerAndLoginEmailUser('MIRAY Owner', 'owner@miray.test', 'OwnerPass123!');
    assert.equal(ownerLogin.user.isOwner, false, 'First signed-in user is NOT auto-owner');
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${ownerLogin.token}` } })).status,
      401,
      'Without MIRAY_OWNER_USER_ID, admin API stays 401'
    );

    // Customer account
    customerLogin = await registerAndLoginEmailUser('Customer', 'customer@miray.test', 'CustPass123!');

    // Enable MIRAY_OWNER_USER_ID for ownerLogin.user.id ONLY
    process.env.MIRAY_OWNER_USER_ID = ownerLogin.user.id;

    // Customer tries spoofing artistName, handle, query params -> STILL denied!
    await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${customerLogin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ artistName: 'MIRAY Owner', socialHandle: '@miraystore' }),
    });
    const custMe = await (
      await fetch(`${baseUrl}/api/auth/me?isOwner=true&owner=1`, {
        headers: { Authorization: `Bearer ${customerLogin.token}` },
      })
    ).json();
    assert.equal(custMe.user.isOwner, false, 'Customer cannot escalate via handle/query');
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview?isOwner=true`, { headers: { Authorization: `Bearer ${customerLogin.token}` } })).status,
      401
    );
  });

  await runTest('2. Verified owner profile accesses Studio, CSRF cross-origin blocked, reauth & password login work', async () => {
    const ownerMe = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${ownerLogin.token}` } })
    ).json();
    assert.equal(ownerMe.user.isOwner, true, 'Server confirms isOwner=true for exact MIRAY_OWNER_USER_ID');

    const ovRes = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${ownerLogin.token}` },
    });
    assert.equal(ovRes.status, 200, 'Owner profile token accesses /api/admin/overview');

    // CSRF protection: cross-origin state-changing request is rejected (403)
    const csrfBad = await fetch(`${baseUrl}/api/admin/exchange/settings`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${ownerLogin.token}`,
        'Content-Type': 'application/json',
        Origin: 'https://evil-attacker.example',
      },
      body: JSON.stringify({ allowManualLinkRequest: false }),
    });
    assert.equal(csrfBad.status, 403, 'Cross-origin CSRF blocked with 403');

    // Same-origin request succeeds
    const csrfOk = await fetch(`${baseUrl}/api/admin/exchange/settings`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${ownerLogin.token}`,
        'Content-Type': 'application/json',
        Origin: baseUrl,
      },
      body: JSON.stringify({ allowManualLinkRequest: true }),
    });
    assert.equal(csrfOk.status, 200, 'Same-origin admin mutation succeeds');

    // Re-verification endpoint works for owner password & rejects wrong password
    const reBad = await fetch(`${baseUrl}/api/admin/reauth`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerLogin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(reBad.status, 401);
    const reOk = await fetch(`${baseUrl}/api/admin/reauth`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerLogin.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'OwnerPass123!' }),
    });
    assert.equal(reOk.status, 200);

    // Existing ADMIN_PASSWORD login still works independently
    const pwRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }),
    });
    assert.equal(pwRes.status, 200);
    const { token: pwToken } = await pwRes.json();
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${pwToken}` } })).status,
      200
    );
  });

  await runTest('3. Telegram Sign In does NOT auto-merge accounts; revoking MIRAY_OWNER_USER_ID & logout immediately revoke active sessions', async () => {
    const tgPayload = buildSignedTelegramPayload(
      { id: 6519737468, first_name: 'Miray', username: 'mirayowner' },
      process.env.TELEGRAM_BOT_TOKEN
    );
    const tgRes = await fetch(`${baseUrl}/api/auth/telegram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tgPayload),
    });
    assert.equal(tgRes.status, 200);
    tgOwnerLogin = await tgRes.json();
    assert.notEqual(tgOwnerLogin.user.id, ownerLogin.user.id, 'Telegram account is NOT auto-merged with email account');
    assert.equal(tgOwnerLogin.user.isOwner, false, 'Telegram account is NOT owner while MIRAY_OWNER_USER_ID points elsewhere');
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${tgOwnerLogin.token}` } })).status,
      401
    );

    // Revoke rights from ownerLogin by unsetting MIRAY_OWNER_USER_ID -> active session IMMEDIATELY loses access!
    process.env.MIRAY_OWNER_USER_ID = '';
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${ownerLogin.token}` } })).status,
      401,
      'Clearing MIRAY_OWNER_USER_ID instantly revokes active owner session'
    );
    const meRevoked = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${ownerLogin.token}` } })
    ).json();
    assert.equal(meRevoked.user.isOwner, false);

    // Assign Telegram account ID as MIRAY_OWNER_USER_ID -> works, then logout revokes token server-side!
    process.env.MIRAY_OWNER_USER_ID = tgOwnerLogin.user.id;
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${tgOwnerLogin.token}` } })).status,
      200
    );
    const outRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tgOwnerLogin.token}` },
    });
    assert.equal(outRes.status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${tgOwnerLogin.token}` } })).status,
      401,
      'Logged-out token rejected by /api/auth/me'
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: `Bearer ${tgOwnerLogin.token}` } })).status,
      401,
      'Logged-out token rejected by /api/admin/overview'
    );

    // Restore ownerLogin as MIRAY_OWNER_USER_ID for Playwright UI check
    process.env.MIRAY_OWNER_USER_ID = ownerLogin.user.id;
  });

  await runTest('4. Playwright UI: Store Account ID copy box visible; Studio button visible ONLY for verified owner', async () => {
    const chromePath = [
      process.env.CHROME_PATH,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ].find((p) => p && fs.existsSync(p));
    const browser = await chromium.launch({ ...(chromePath ? { executablePath: chromePath } : {}), headless: true });
    try {
      // A) Customer sees Store Account ID in Settings, NEVER sees Producer Studio button!
      const cCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const cPage = await cCtx.newPage();
      cPage.setDefaultTimeout(10000);
      await blockExternalRequests(cPage, baseUrl);
      await cPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await cPage.evaluate((tok) => {
        localStorage.setItem('miray_user_token', tok);
        localStorage.setItem('miray_lang_v1', 'ru');
      }, customerLogin.token);
      await cPage.reload({ waitUntil: 'domcontentloaded' });
      await cPage.locator('header button').filter({ hasText: /MIRAY Owner/i }).first().click();
      await cPage.waitForSelector('[role="dialog"]');
      assert.equal(await cPage.locator('[data-testid="account-open-studio-btn"]').count(), 0, 'Customer NEVER sees Producer Studio button');
      await cPage.locator('[role="dialog"] button').filter({ hasText: /Настройки|Settings/i }).first().click();
      assert.equal(await cPage.locator('[data-testid="account-store-user-id"]').inputValue(), customerLogin.user.id);
      await cCtx.close();

      // B) Verified owner sees Producer Studio button -> clicks -> lands inside unlocked /admin Studio!
      const oCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const oPage = await oCtx.newPage();
      oPage.setDefaultTimeout(10000);
      await blockExternalRequests(oPage, baseUrl);
      await oPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await oPage.evaluate((tok) => {
        localStorage.setItem('miray_user_token', tok);
        localStorage.setItem('miray_lang_v1', 'ru');
      }, ownerLogin.token);
      await oPage.reload({ waitUntil: 'domcontentloaded' });
      await oPage.locator('header button').filter({ hasText: /MIRAY Owner/i }).first().click();
      await oPage.waitForSelector('[data-testid="account-open-studio-btn"]');
      await oPage.locator('[data-testid="account-open-studio-btn"]').click();
      await oPage.waitForSelector('text=MIRAY Studio Admin');
      assert.ok(oPage.url().includes('/admin'), 'Navigated directly to unlocked /admin Producer Studio');
      await oCtx.close();
    } finally {
      await browser.close();
    }
  });

  // ==================== PART B: TELEGRAM CALLBACKS & "ДОБАВИТЬ ССЫЛКУ" ====================

  const postWebhook = (payload, secret = process.env.TELEGRAM_WEBHOOK_SECRET) =>
    fetch(`${baseUrl}/api/telegram/miray-webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}),
      },
      body: JSON.stringify(payload),
    });

  await runTest('5. "Добавить ссылку" answers callback IMMEDIATELY before slow sendMessage, validates URL, never unlocks files', async () => {
    const o1 = await createExchangeOrder({
      artistName: 'Manual Guest A',
      email: 'guest.a@example.test',
      items: [{ beatId: 'beat-1', licenseKey: 'mp3' }],
      paymentMethod: 'manual_request',
      siteUrl: baseUrl,
    });
    assert.equal(o1.ok, true);
    assert.equal(o1.order.paymentState, 'awaiting_link');

    const linkAction = Object.entries(readStore().telegramState.actions).find(
      ([, v]) => v.orderId === o1.order.id && v.action === 'prompt_link'
    );
    assert.ok(linkAction, 'prompt_link callback registered for manual_request order');

    // Simulate slow downstream sendMessage (350ms) and verify answerCallbackQuery completes FIRST!
    tgEvents.length = 0;
    tgSendDelayMs = 350;
    const whRes = await postWebhook({
      update_id: 50001,
      callback_query: {
        id: 'cb-slow-1',
        from: { id: 6519737468 },
        message: { message_id: 901, chat: { id: 6519737468, type: 'private' } },
        data: linkAction[0],
      },
    });
    tgSendDelayMs = 0;
    assert.equal(whRes.status, 200);

    const ansIdx = tgEvents.findIndex((e) => e.method === 'answerCallbackQuery' && e.body.callback_query_id === 'cb-slow-1');
    const msgIdx = tgEvents.findIndex((e) => e.method === 'sendMessage' && e.body.text.includes(o1.order.orderCode));
    assert.ok(ansIdx >= 0 && msgIdx > ansIdx, 'answerCallbackQuery called STRICTLY BEFORE sendMessage');
    assert.ok(tgEvents[msgIdx].at - tgEvents[ansIdx].at >= 300, 'answerCallbackQuery completed immediately while sendMessage was slow');

    // Duplicate retry of SAME update_id STILL calls answerCallbackQuery (clears spinner) without sending 2nd prompt!
    const sendCountBeforeDup = tgEvents.filter((e) => e.method === 'sendMessage').length;
    const dupRes = await postWebhook({
      update_id: 50001,
      callback_query: {
        id: 'cb-slow-1-retry',
        from: { id: 6519737468 },
        message: { message_id: 901, chat: { id: 6519737468, type: 'private' } },
        data: linkAction[0],
      },
    });
    assert.equal(dupRes.status, 200);
    assert.ok(tgEvents.some((e) => e.method === 'answerCallbackQuery' && e.body.callback_query_id === 'cb-slow-1-retry'), 'Duplicate callback still answered');
    assert.equal(tgEvents.filter((e) => e.method === 'sendMessage').length, sendCountBeforeDup, 'No duplicate prompt sent');

    // Reply with valid Stripe URL -> attaches to exact order, stays awaiting_payment (NOT paid, files locked!)
    const promptMsgId = Object.keys(readStore().telegramState.pendingPrompts).find(
      (k) => readStore().telegramState.pendingPrompts[k]?.orderId === o1.order.id
    );
    assert.ok(promptMsgId);
    const bareReply = await postWebhook({
      update_id: 50000,
      message: {
        message_id: 948,
        from: { id: 6519737468 },
        chat: { id: 6519737468, type: 'private' },
        reply_to_message: { message_id: Number(promptMsgId) },
        text: 'https://buy.stripe.com/test_attached_link_1042',
      },
    });
    assert.equal(bareReply.status, 200);
    assert.equal(readStore().orders.find((o) => o.id === o1.order.id).paymentState, 'awaiting_link');
    assert.ok(readStore().telegramState.pendingPrompts[promptMsgId], 'Bare URL keeps the exact prompt for retry');
    assert.match(tgEvents.at(-1).body.text, /<code>manual<\/code>/);
    assert.match(tgEvents.at(-1).body.text, /<code>fixed<\/code>/);
    const replyRes = await postWebhook({
      update_id: 50002,
      message: {
        message_id: 950,
        from: { id: 6519737468 },
        chat: { id: 6519737468, type: 'private' },
        reply_to_message: { message_id: Number(promptMsgId) },
        text: 'manual https://buy.stripe.com/test_attached_link_1042',
      },
    });
    assert.equal(replyRes.status, 200);
    const updatedOrder = readStore().orders.find((o) => o.id === o1.order.id);
    assert.equal(updatedOrder.paymentState, 'awaiting_payment', 'Link attached -> awaiting_payment (NOT paid!)');
    assert.equal(updatedOrder.paymentMethod, 'stripe');
    assert.equal(updatedOrder.paymentLinkSnapshot.amountMode, 'manual');
    assert.equal(updatedOrder.paymentLinkSnapshot.fixedAmountCents, null);
    assert.equal(updatedOrder.paymentLinkSnapshot.url, 'https://buy.stripe.com/test_attached_link_1042');
    assert.equal(readStore().deliveryJobs.filter((j) => j.orderId === o1.order.id).length, 0, 'Adding link NEVER triggers delivery');
  });

  await runTest('6. Two parallel manual_request orders bind links to exact orders; expired, wrong secret, foreign chat & send failure recovery', async () => {
    const pA = await createExchangeOrder({ artistName: 'Par A', email: 'pa@example.test', items: [{ beatId: 'beat-1', licenseKey: 'mp3' }], paymentMethod: 'manual_request', siteUrl: baseUrl });
    const pB = await createExchangeOrder({ artistName: 'Par B', email: 'pb@example.test', items: [{ beatId: 'beat-1', licenseKey: 'wav' }], paymentMethod: 'manual_request', siteUrl: baseUrl });

    const waitForAction = async (orderId, action) => {
      for (let i = 0; i < 40; i++) {
        const found = Object.entries(readStore().telegramState.actions || {}).find(
          ([, v]) => v.orderId === orderId && v.action === action
        );
        if (found) return found;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`Action ${action} for order ${orderId} was not registered`);
    };

    const actA = await waitForAction(pA.order.id, 'prompt_link');
    const actB = await waitForAction(pB.order.id, 'prompt_link');

    // Simulate transient sendMessage failure on Order A's first tap -> returns 500 (retryable), NOT lost!
    tgFailNextSendMessage = true;
    const failRes = await postWebhook({
      update_id: 50010,
      callback_query: {
        id: 'cb-fail-a',
        from: { id: 6519737468 },
        message: { message_id: 910, chat: { id: 6519737468, type: 'private' } },
        data: actA[0],
      },
    });
    assert.equal(failRes.status, 500, 'Retryable sendMessage failure returns 500 so Telegram retries');
    assert.equal(readStore().telegramState.processedUpdateIds.includes(50010), false, 'Failed update_id NOT permanently dropped');

    // Retry SAME update_id 50010 -> now succeeds!
    const retryOk = await postWebhook({
      update_id: 50010,
      callback_query: {
        id: 'cb-fail-a-2',
        from: { id: 6519737468 },
        message: { message_id: 910, chat: { id: 6519737468, type: 'private' } },
        data: actA[0],
      },
    });
    assert.equal(retryOk.status, 200);

    // Open prompt for Order B too
    assert.equal(
      (
        await postWebhook({
          update_id: 50011,
          callback_query: {
            id: 'cb-b',
            from: { id: 6519737468 },
            message: { message_id: 911, chat: { id: 6519737468, type: 'private' } },
            data: actB[0],
          },
        })
      ).status,
      200
    );

    const promptA = Object.keys(readStore().telegramState.pendingPrompts).find((k) => readStore().telegramState.pendingPrompts[k]?.orderId === pA.order.id);
    const promptB = Object.keys(readStore().telegramState.pendingPrompts).find((k) => readStore().telegramState.pendingPrompts[k]?.orderId === pB.order.id);
    assert.ok(promptA && promptB && promptA !== promptB);

    // Reply out of order: B first (PayPal), then A (Stripe)
    await postWebhook({
      update_id: 50012,
      message: { message_id: 960, from: { id: 6519737468 }, chat: { id: 6519737468, type: 'private' }, reply_to_message: { message_id: Number(promptB) }, text: 'manual https://www.paypal.com/ncp/payment/ORDERBVALID99' },
    });
    await postWebhook({
      update_id: 50013,
      message: { message_id: 961, from: { id: 6519737468 }, chat: { id: 6519737468, type: 'private' }, reply_to_message: { message_id: Number(promptA) }, text: 'fixed https://buy.stripe.com/test_order_a_valid99' },
    });
    assert.equal(readStore().orders.find((o) => o.id === pB.order.id).paymentLinkSnapshot.url, 'https://www.paypal.com/ncp/payment/ORDERBVALID99');
    assert.equal(readStore().orders.find((o) => o.id === pA.order.id).paymentLinkSnapshot.url, 'https://buy.stripe.com/test_order_a_valid99');
    assert.equal(readStore().orders.find((o) => o.id === pB.order.id).paymentLinkSnapshot.amountMode, 'manual');
    assert.equal(readStore().orders.find((o) => o.id === pA.order.id).paymentLinkSnapshot.fixedAmountCents, pA.order.totalCents);

    // Expired button -> answers with show_alert=true and zero state mutation
    const expKey = 'm:expired_test_btn';
    await mutateStore((s) => {
      s.telegramState.actions[expKey] = {
        ownerId: 6519737468,
        chatId: 6519737468,
        orderId: pA.order.id,
        orderVersion: 1,
        action: 'prompt_link',
        expiresAt: Date.now() - 10_000,
      };
      return s;
    });
    tgEvents.length = 0;
    const expRes = await postWebhook({
      update_id: 50014,
      callback_query: { id: 'cb-exp', from: { id: 6519737468 }, message: { message_id: 912, chat: { id: 6519737468, type: 'private' } }, data: expKey },
    });
    assert.equal(expRes.status, 200);
    assert.ok(tgEvents.some((e) => e.method === 'answerCallbackQuery' && e.body.callback_query_id === 'cb-exp' && e.body.show_alert === true));

    // Wrong webhook secret -> 401
    assert.equal((await postWebhook({ update_id: 50015 }, 'WRONG_SECRET')).status, 401);

    // Foreign user & group chat -> zero Telegram API responses
    tgEvents.length = 0;
    await postWebhook({
      update_id: 50016,
      callback_query: { id: 'cb-foreign', from: { id: 111111 }, message: { message_id: 1, chat: { id: 111111, type: 'private' } }, data: actA[0] },
    });
    await postWebhook({
      update_id: 50017,
      callback_query: { id: 'cb-group', from: { id: 6519737468 }, message: { message_id: 1, chat: { id: -100999, type: 'supergroup' } }, data: actA[0] },
    });
    assert.equal(tgEvents.length, 0, 'Unauthorized user & group chat receive zero disclosure');
  });

  console.log(`\n✅ ALL ${passed}/6 OWNER PROFILE & TELEGRAM CALLBACK TESTS PASSED!\n`);
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  try {
    fs.rmSync(TEST_ROOT, { recursive: true, force: true });
  } catch {
    // ignore
  }
}
