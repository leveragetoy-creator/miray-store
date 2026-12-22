import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

// Configure before importing storage or the Express app. Keep the tests in one
// process so all routes share the in-memory email and Telegram adapters.
export function isolateStore(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  Object.assign(process.env, {
    DATA_ROOT: root,
    DISABLE_SUPABASE: '1',
    NODE_ENV: 'test',
    MIRAY_SKIP_AUTOLISTEN: '1',
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    APP_BASE_URL: 'http://127.0.0.1:0',
    SITE_URL: 'http://127.0.0.1:0',
  });
  process.once('exit', () => fs.rmSync(root, { force: true, recursive: true, maxRetries: 3 }));
  return root;
}

export async function serveLocalStore(app) {
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.APP_BASE_URL = process.env.SITE_URL = base;
  return { server, base };
}

export function localBrowser() {
  const executablePath = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].find((p) => p && fs.existsSync(p));
  return chromium.launch({ executablePath, headless: true });
}

export function blockExternalRequests(page, baseUrl) {
  return page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseUrl || url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    return route.abort();
  });
}
