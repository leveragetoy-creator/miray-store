/**
 * Safe Telegram Webhook Diagnostics & Repair Utility (Server Env Only).
 *
 * NEVER prints bot tokens, secrets, or chat contents.
 *
 * Usage (in Render Shell or local env with variables set):
 *   node scripts/telegram-webhook-tool.mjs --check
 *   node scripts/telegram-webhook-tool.mjs --repair
 *
 * --repair sets webhook to `${SITE_URL}/api/telegram/miray-webhook` with
 * secret_token, allowed_updates=["message","callback_query"], and
 * drop_pending_updates=false (NEVER drops pending updates!).
 */
const mode = process.argv.includes('--repair') ? 'repair' : 'check';
const botToken = String(
  process.env.TELEGRAM_ORDERS_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || ''
).trim();
const webhookSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
const siteUrl = String(
  process.env.APP_BASE_URL || process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || ''
)
  .trim()
  .replace(/\/+$/, '');

if (!botToken) {
  console.error('[MIRAY TG TOOL] Missing TELEGRAM_ORDERS_BOT_TOKEN / TELEGRAM_BOT_TOKEN in env.');
  process.exit(1);
}

async function tgCall(method, body = null) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) {
    throw new Error(`Telegram ${method} failed (HTTP ${res.status}): ${json.description || 'unknown'}`);
  }
  return json.result;
}

async function printDiagnostics() {
  const [me, wh] = await Promise.all([tgCall('getMe'), tgCall('getWebhookInfo')]);
  let host = '';
  let path = '';
  if (wh.url) {
    try {
      const u = new URL(wh.url);
      host = u.hostname;
      path = u.pathname;
    } catch {
      host = 'invalid';
    }
  }
  const allowed = Array.isArray(wh.allowed_updates) ? wh.allowed_updates : null;
  console.log(
    JSON.stringify(
      {
        bot: { id: me.id, username: me.username || '' },
        webhook: {
          isSet: Boolean(wh.url),
          host,
          path,
          pendingUpdateCount: Number(wh.pending_update_count) || 0,
          allowedUpdates: allowed,
          includesMessage: allowed === null || allowed.includes('message'),
          includesCallbackQuery: allowed === null || allowed.includes('callback_query'),
          lastErrorDate: wh.last_error_date ? new Date(wh.last_error_date * 1000).toISOString() : null,
          lastErrorMessage: wh.last_error_message || null,
        },
        envStatus: {
          ownerIdSet: Boolean(process.env.TELEGRAM_OWNER_ID),
          ownerChatIdSet: Boolean(process.env.TELEGRAM_OWNER_CHAT_ID || process.env.TELEGRAM_ADMIN_CHAT_ID),
          webhookSecretSet: Boolean(webhookSecret),
          siteUrlHost: siteUrl ? new URL(siteUrl).hostname : null,
        },
      },
      null,
      2
    )
  );
}

try {
  if (mode === 'repair') {
    if (!siteUrl || !/^https:\/\//i.test(siteUrl)) {
      console.error('[MIRAY TG TOOL] --repair requires HTTPS SITE_URL / APP_BASE_URL in env.');
      process.exit(1);
    }
    if (!webhookSecret || webhookSecret.length < 16) {
      console.error('[MIRAY TG TOOL] --repair requires TELEGRAM_WEBHOOK_SECRET (>= 16 chars) in env.');
      process.exit(1);
    }
    const targetUrl = `${siteUrl}/api/telegram/miray-webhook`;
    await tgCall('setWebhook', {
      url: targetUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message', 'callback_query'],
      drop_pending_updates: false,
    });
    console.log(`[MIRAY TG TOOL] Webhook updated cleanly for host=${new URL(targetUrl).hostname} path=/api/telegram/miray-webhook (drop_pending_updates=false).`);
  }
  await printDiagnostics();
} catch (err) {
  console.error('[MIRAY TG TOOL] Error:', err?.message || 'Unknown error');
  process.exit(1);
}
