import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  calculateServerOrderPricing,
  filterBeatsServer,
  parseMusicalQueryServer,
  suggestDropTimeFromWaveform,
} from '../server/commerce.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error('       ', err instanceof Error ? err.message : err);
    failed++;
  }
}

// ==================== GROUP A: VOLUME PERSISTENCE LOGIC ====================
function createMemStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// Mirror exact pure functions from src/utils/volumeStorage.ts for Node execution without bundler
const V2_KEY = 'miray_player_volume_v2';
const V1_KEY = 'miray_player_volume_v1';
const V1_MUTED = 'miray_player_muted_v1';
const DEFAULT_VOL = 0.75;

function clampVol(val, fb = DEFAULT_VOL) {
  if (val === null || val === undefined) return fb;
  if (typeof val === 'string' && val.trim() === '') return fb;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 1) return fb;
  return Math.round(n * 100) / 100;
}

function readVol(storage) {
  const fb = { version: 2, volume: DEFAULT_VOL, muted: false, explicitZero: false, lastNonZeroVolume: DEFAULT_VOL };
  try {
    const rawV2 = storage.getItem(V2_KEY);
    if (rawV2 !== null && rawV2.trim() !== '') {
      const p = JSON.parse(rawV2);
      if (p && typeof p === 'object') {
        const vol = clampVol(p.volume, NaN);
        if (Number.isFinite(vol)) {
          const explicitZero = vol === 0 ? Boolean(p.explicitZero) : false;
          const safeVol = vol === 0 && !explicitZero ? DEFAULT_VOL : vol;
          const lastNz = clampVol(p.lastNonZeroVolume, DEFAULT_VOL);
          return { version: 2, volume: safeVol, muted: Boolean(p.muted), explicitZero, lastNonZeroVolume: safeVol > 0 ? safeVol : lastNz > 0 ? lastNz : DEFAULT_VOL };
        }
      }
      return fb;
    }
    const rawV1 = storage.getItem(V1_KEY);
    if (rawV1 !== null && rawV1.trim() !== '') {
      const n = clampVol(rawV1, NaN);
      if (Number.isFinite(n) && n > 0 && n <= 1) {
        return { version: 2, volume: n, muted: storage.getItem(V1_MUTED) === 'true', explicitZero: false, lastNonZeroVolume: n };
      }
    }
  } catch {
    return fb;
  }
  return fb;
}

function setVol(prev, nextV) {
  const c = clampVol(nextV, prev.volume);
  return {
    version: 2,
    volume: c,
    muted: c > 0 ? false : prev.muted,
    explicitZero: c === 0,
    lastNonZeroVolume: c > 0 ? c : prev.lastNonZeroVolume > 0 ? prev.lastNonZeroVolume : DEFAULT_VOL,
  };
}

function toggleMute(prev) {
  if (!prev.muted && prev.volume > 0) return { ...prev, muted: true, lastNonZeroVolume: prev.volume };
  const r = prev.volume > 0 ? prev.volume : prev.lastNonZeroVolume > 0 ? prev.lastNonZeroVolume : DEFAULT_VOL;
  return { ...prev, volume: r, muted: false, explicitZero: false, lastNonZeroVolume: r };
}

// ==================== GROUP B: REALISTIC 172-BEAT CATALOG ====================
function build172Catalog() {
  const beats = [
    { id: 'b1', slug: 'so-spacy', title: 'SO SPACY', producer: 'MIRAY', bpm: 159, musicalKey: 'C Min', genre: 'Dark Trap', mood: 'Dark', tags: [], status: 'active', plays: 12, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b2', slug: 'sniper', title: 'SNIPER', producer: 'MIRAY', bpm: 156, musicalKey: 'A Min', genre: 'Dark Trap', mood: 'Dark', tags: [], status: 'active', plays: 9, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b3', slug: 'looks', title: 'LOOKS', producer: 'MIRAY', bpm: 150, musicalKey: 'G Min', genre: 'Rage', mood: 'Dark', tags: [], status: 'active', plays: 8, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b4', slug: 'cluj-napoca', title: 'CLUJ NAPOCA', producer: 'MIRAY', bpm: 153, musicalKey: 'E Min', genre: 'Rage', mood: 'Dark', tags: [], status: 'active', plays: 7, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b5', slug: 'layer', title: 'LAYER', producer: 'MIRAY', bpm: 153, musicalKey: 'A Min', genre: 'Rage', mood: 'Dark', tags: [], status: 'active', plays: 6, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b6', slug: 'x-man', title: 'X-MAN', producer: 'MIRAY', bpm: 158, musicalKey: 'E Min', genre: 'Rage', mood: 'Dark', tags: [], status: 'active', plays: 5, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b7', slug: 'zan', title: 'ZAN', producer: 'MIRAY', bpm: 145, musicalKey: 'E Maj', genre: 'Rage', mood: 'Dark', tags: [], status: 'active', plays: 5, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-10T00:00:00Z' },
    { id: 'b8', slug: '2k17', title: '2K17', producer: 'MIRAY', bpm: 149, musicalKey: 'A Maj', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage', 'Underground'], status: 'active', plays: 2, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-19T00:00:00Z' },
    { id: 'b9', slug: 'xort', title: 'XORT', producer: 'MIRAY', bpm: 152, musicalKey: 'F Min', genre: 'Rage', mood: 'Dark', tags: ['Che', 'Rage', 'Underground'], status: 'active', plays: 4, prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 }, createdAt: '2026-12-19T00:00:00Z' },
  ];
  // Add 14 more exact 150 BPM Che/Rage beats (total 15 at 150 BPM, 2 of them A Min)
  for (let i = 0; i < 14; i++) {
    beats.push({
      id: `r150-${i}`,
      slug: `che-150-${i}`,
      title: `CHE TRACK ${i + 1}`,
      producer: 'MIRAY',
      bpm: 150,
      musicalKey: i < 2 ? 'A Min' : 'C Maj',
      genre: 'Rage',
      mood: 'Dark',
      tags: ['Che', 'Rage', 'Underground'],
      status: 'active',
      plays: 1,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      createdAt: '2026-12-19T00:00:00Z',
    });
  }
  // Add 144 other Rage beats with BPMs 145..168 (excluding 150)
  for (let i = 0; i < 144; i++) {
    const bpms = [145, 146, 147, 148, 149, 151, 152, 153, 154, 155, 156, 158, 160, 164];
    beats.push({
      id: `r-other-${i}`,
      slug: `rage-cut-${i}`,
      title: `RAGE CUT ${i + 1}`,
      producer: 'MIRAY',
      bpm: bpms[i % bpms.length],
      musicalKey: 'D Min',
      genre: 'Rage',
      mood: 'Dark',
      tags: ['Che', 'Rage', 'Underground'],
      status: 'active',
      plays: 0,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      createdAt: '2026-12-19T00:00:00Z',
    });
  }
  // Add 5 more Dark Trap beats (total 7 Dark Trap + 165 Rage = 172 beats!)
  for (let i = 0; i < 5; i++) {
    beats.push({
      id: `dt-${i}`,
      slug: `dt-cut-${i}`,
      title: `DARK CUT ${i + 1}`,
      producer: 'MIRAY',
      bpm: 151 + i,
      musicalKey: 'G Min',
      genre: 'Dark Trap',
      mood: 'Dark',
      tags: [],
      status: 'active',
      plays: 1,
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99 },
      createdAt: '2026-12-10T00:00:00Z',
    });
  }
  return beats;
}

async function run() {
  console.log('=== MIRAY STORE V3 AUTOMATED VERIFICATION SUITE ===\n');

  // --- Volume Tests ---
  await test('Volume: clean new browser defaults to 75% (0.75) unmuted', () => {
    const s = readVol(createMemStorage({}));
    assert.equal(s.volume, 0.75);
    assert.equal(s.muted, false);
  });

  await test('Volume: poisoned legacy v1 "0" safely recovers to 75%', () => {
    const s = readVol(createMemStorage({ [V1_KEY]: '0' }));
    assert.equal(s.volume, 0.75);
  });

  await test('Volume: intentional user 0% persists across reload', () => {
    const mem = createMemStorage({});
    const s0 = setVol(readVol(mem), 0);
    mem.setItem(V2_KEY, JSON.stringify(s0));
    const reloaded = readVol(mem);
    assert.equal(reloaded.volume, 0);
    assert.equal(reloaded.explicitZero, true);
  });

  await test('Volume: saved 50% and 75% persist accurately across reload', () => {
    const mem50 = createMemStorage({});
    mem50.setItem(V2_KEY, JSON.stringify(setVol(readVol(mem50), 0.5)));
    assert.equal(readVol(mem50).volume, 0.5);

    const mem75 = createMemStorage({});
    mem75.setItem(V2_KEY, JSON.stringify(setVol(readVol(mem75), 0.75)));
    assert.equal(readVol(mem75).volume, 0.75);
  });

  await test('Volume: corrupted storage values fall back to 75%', () => {
    for (const bad of ['null', 'undefined', 'NaN', '-5', '999', 'abc', '{}', '']) {
      const s = readVol(createMemStorage({ [V2_KEY]: bad }));
      assert.equal(s.volume, 0.75, `Failed fallback for bad value: ${bad}`);
    }
  });

  await test('Volume: mute saves previous volume and unmute restores it', () => {
    const start = setVol(readVol(createMemStorage({})), 0.62);
    const muted = toggleMute(start);
    assert.equal(muted.muted, true);
    assert.equal(muted.lastNonZeroVolume, 0.62);
    const unmuted = toggleMute(muted);
    assert.equal(unmuted.muted, false);
    assert.equal(unmuted.volume, 0.62);
  });

  // --- Structured Search & Taxonomy Tests ---
  const catalog172 = build172Catalog();

  await test('Search: 150, 150bpm, 150 BPM all return exact 15 tracks (all BPM === 150)', () => {
    for (const q of ['150', '150bpm', '150 BPM']) {
      const r = filterBeatsServer(catalog172, { q });
      assert.equal(r.exactItems.length, 15, `Query "${q}" expected 15, got ${r.exactItems.length}`);
      assert.ok(r.exactItems.every((b) => b.bpm === 150));
    }
  });

  await test('Search: "Rage 150" & "Rage 150 BPM" return exact 15 tracks (NOT 94!)', () => {
    for (const q of ['Rage 150', 'Rage 150 BPM', '  rage   150   bpm  ']) {
      const r = filterBeatsServer(catalog172, { q });
      assert.equal(r.exactItems.length, 15, `Query "${q}" expected 15, got ${r.exactItems.length}`);
      assert.ok(r.exactItems.every((b) => b.bpm === 150 && b.genre === 'Rage'));
    }
  });

  await test('Search: "Che 150 BPM" returns exact 14 Che tracks at 150 BPM (excludes LOOKS without Che)', () => {
    const r = filterBeatsServer(catalog172, { q: 'Che 150 BPM' });
    assert.equal(r.exactItems.length, 14);
    assert.ok(r.exactItems.every((b) => b.bpm === 150 && b.tags.includes('Che')));
  });

  await test('Search: "150 bpm Am" returns exact 2 tracks (150 BPM + A Min)', () => {
    const r = filterBeatsServer(catalog172, { q: '150 bpm Am' });
    assert.equal(r.exactItems.length, 2);
    assert.ok(r.exactItems.every((b) => b.bpm === 150 && b.musicalKey === 'A Min'));
  });

  await test('Search: "159 bpm Cm", "C minor", "Cmin", "C Min", "Dark Trap 159" find SO SPACY', () => {
    for (const q of ['159 bpm Cm', 'C minor', 'Cmin', 'C Min', 'Dark Trap 159']) {
      const r = filterBeatsServer(catalog172, { q });
      assert.equal(r.exactItems.length, 1, `Query "${q}" expected 1`);
      assert.equal(r.exactItems[0].title, 'SO SPACY');
    }
  });

  await test('Search: BPM ranges "145-155 BPM" & "Rage 150-160 BPM" filter accurately', () => {
    const r1 = filterBeatsServer(catalog172, { q: '145-155 BPM' });
    assert.ok(r1.exactItems.length > 0 && r1.exactItems.every((b) => b.bpm >= 145 && b.bpm <= 155));

    const r2 = filterBeatsServer(catalog172, { q: 'Rage 150-160 BPM' });
    assert.ok(r2.exactItems.length > 0 && r2.exactItems.every((b) => b.genre === 'Rage' && b.bpm >= 150 && b.bpm <= 160));
  });

  await test('Search: "Che Type Beat", "Underground Rage", numeric title "2K17"', () => {
    assert.equal(filterBeatsServer(catalog172, { q: 'Che Type Beat' }).exactItems.length, 160);
    assert.equal(filterBeatsServer(catalog172, { q: 'Underground Rage' }).exactItems.length, 160);
    const numRes = filterBeatsServer(catalog172, { q: '2K17' });
    assert.equal(numRes.exactItems.length, 1);
    assert.equal(numRes.exactItems[0].title, '2K17');
  });

  await test('Search: typo "SNIPR" yields 0 exact matches and cleanly separates SNIPER into similarItems', () => {
    const r = filterBeatsServer(catalog172, { q: 'SNIPR' });
    assert.equal(r.exactItems.length, 0);
    assert.ok(r.similarItems.some((b) => b.title === 'SNIPER'));
  });

  await test('Taxonomy: #Rage tag matches ALL 165 Rage beats (including LOOKS, CLUJ NAPOCA, LAYER, X-MAN, ZAN)', () => {
    const r = filterBeatsServer(catalog172, { tag: 'Rage' });
    assert.equal(r.exactItems.length, 165);
    for (const title of ['LOOKS', 'CLUJ NAPOCA', 'LAYER', 'X-MAN', 'ZAN']) {
      assert.ok(r.exactItems.some((b) => b.title === title), `Missing ${title} from #Rage`);
    }
  });

  await test('Drop detection: detects clear intro->drop energy surge and returns null on flat audio', () => {
    const flat = new Array(100).fill(0.7);
    assert.equal(suggestDropTimeFromWaveform(flat, 140), null);

    const withDrop = [
      ...new Array(20).fill(0.25),
      ...new Array(80).fill(0.85),
    ];
    const detected = suggestDropTimeFromWaveform(withDrop, 120);
    assert.ok(detected !== null && detected >= 20 && detected <= 28, `Unexpected drop time: ${detected}`);
  });

  // --- Server-side 1,050-beat scale, Beat Packs, Bulk Metadata & SSR SEO test ---
  const tmpDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'miray-v3-1000-'));
  const dataDir = path.join(tmpDataRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const thousandBeats = [...catalog172];
  for (let i = thousandBeats.length; i < 1050; i++) {
    thousandBeats.push({
      id: `scale-${i}`,
      slug: `scale-beat-${i}`,
      title: `SCALE BEAT ${i}`,
      producer: 'MIRAY',
      bpm: 130 + (i % 45),
      musicalKey: i % 2 === 0 ? 'C Min' : 'F# Min',
      genre: i % 3 === 0 ? 'Dark Trap' : 'Rage',
      mood: i % 4 === 0 ? 'Aggressive' : 'Dark',
      tags: ['Rage', 'Underground'],
      duration: 135,
      audioUrl: '/uploads/audio/demo.mp3',
      coverUrl: `/api/beats/scale-beat-${i}/cover.svg`,
      waveform: new Array(100).fill(0.5),
      prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
      featured: i < 4,
      freeDownload: false,
      status: 'active',
      plays: i % 15,
      createdAt: new Date(Date.now() - i * 60000).toISOString(),
    });
  }

  fs.writeFileSync(
    path.join(dataDir, 'store.json'),
    JSON.stringify({
      settings: {
        storeName: 'MIRAY STORE',
        producerLegalName: 'MIRAY',
        dealConfig: { type: 'BUY2GET1', active: true, repeatable: true, stackWithPromo: false, allowedLicenses: ['mp3', 'wav', 'stems', 'unlimited'] },
      },
      beats: thousandBeats,
      packs: [],
      orders: [],
      users: [],
      promoCodes: [],
      demoLeads: [],
    }),
    'utf8'
  );

  const PORT = 3057;
  const serverProc = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_ROOT: tmpDataRoot,
      ADMIN_PASSWORD: 'testv3password',
      SITE_URL: `http://localhost:${PORT}`,
      PAYMENT_SANDBOX_ENABLED: 'true',
      SUPABASE_URL: '',
      SUPABASE_SERVICE_ROLE_KEY: '',
      TELEGRAM_BOT_TOKEN: '',
      EMAIL_WEBHOOK_URL: '',
      SMTP_HOST: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverErr = '';
  serverProc.stderr.on('data', (d) => { serverErr += d.toString(); });
  serverProc.stdout.on('data', (d) => { serverErr += d.toString(); });

  try {
    // Wait for server health
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const h = await fetch(`http://localhost:${PORT}/api/health`);
        if (h.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(ready, `Isolated V3 test server failed to start: ${serverErr}`);

    await test('Server Pagination (1,050 beats): GET /api/beats?limit=20&offset=0 returns 20 fast', async () => {
      const t0 = Date.now();
      const res = await fetch(`http://localhost:${PORT}/api/beats?limit=20&offset=0&compact=1`);
      const ms = Date.now() - t0;
      const data = await res.json();
      assert.equal(res.status, 200);
      assert.equal(data.total, 1050);
      assert.equal(data.items.length, 20);
      assert.equal(data.hasMore, true);
      assert.equal(data.items[0].waveform.length, 0);
      assert.ok(ms < 1000, `Expected fast response, took ${ms}ms`);
    });

    await test('Server Admin: login, Beat Pack CRUD, Pack Order cent-exact pricing, Bulk Metadata preview+apply & Duplicates', async () => {
      const loginRes = await fetch(`http://localhost:${PORT}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'testv3password' }),
      });
      const { token } = await loginRes.json();
      assert.ok(token);

      // Create Beat Pack
      const packRes = await fetch(`http://localhost:${PORT}/api/admin/packs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          title: 'Rage Essentials 3 Pack',
          description: 'Three curated beats',
          beatIds: ['b3', 'b4', 'b9'],
          allowedLicenses: ['mp3', 'wav'],
          prices: { mp3: 59.99, wav: 99.99 },
          published: true,
        }),
      });
      assert.equal(packRes.status, 201);
      const { pack } = await packRes.json();
      assert.equal(pack.beatIds.length, 3);

      // Place order containing the Beat Pack
      const ordRes = await fetch(`http://localhost:${PORT}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artistName: 'Pack Tester',
          email: 'pack@test.local',
          items: [],
          packs: [{ packId: pack.id, licenseKey: 'mp3' }],
        }),
      });
      assert.equal(ordRes.status, 201);
      const { order } = await ordRes.json();
      assert.equal(order.total, 59.99);
      assert.equal(order.items.length, 3);

      // Bulk metadata dryRun + apply
      const dryRes = await fetch(`http://localhost:${PORT}/api/beats/bulk-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ids: ['b3', 'b4'], changes: { typeBeat: 'Che', energy: 9 }, dryRun: true }),
      });
      const dryData = await dryRes.json();
      assert.equal(dryData.affectedCount, 2);

      const applyRes = await fetch(`http://localhost:${PORT}/api/beats/bulk-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ids: ['b3', 'b4'], changes: { typeBeat: 'Che', energy: 9 }, dryRun: false }),
      });
      const applyData = await applyRes.json();
      assert.equal(applyData.updatedCount, 2);
      assert.ok(applyData.historyEntry?.id);

      // Duplicates scan
      const dupRes = await fetch(`http://localhost:${PORT}/api/admin/duplicates`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(dupRes.status, 200);
    });

    await test('SSR SEO: /beats/xort title format, /packs, /type-beats/che, /sitemap.xml, 404 status', async () => {
      const beatHtmlRes = await fetch(`http://localhost:${PORT}/beats/xort`);
      assert.equal(beatHtmlRes.status, 200);
      const beatHtml = await beatHtmlRes.text();
      assert.ok(
        beatHtml.includes('XORT — 152 BPM F Minor Rage Type Beat | MIRAY'),
        'Missing exact SEO title format on /beats/xort'
      );
      assert.ok(beatHtml.includes('application/ld+json'));

      const tbRes = await fetch(`http://localhost:${PORT}/type-beats/che`);
      assert.equal(tbRes.status, 200);

      const packsRes = await fetch(`http://localhost:${PORT}/packs`);
      assert.equal(packsRes.status, 200);

      const missingRes = await fetch(`http://localhost:${PORT}/beats/non-existent-beat-xyz`);
      assert.equal(missingRes.status, 404);

      const smRes = await fetch(`http://localhost:${PORT}/sitemap.xml`);
      assert.equal(smRes.status, 200);
      const smXml = await smRes.text();
      assert.ok(smXml.includes('/beats/xort') && smXml.includes('/type-beats/che') && smXml.includes('/packs'));
    });

    await test('Cent-Exact Server Pricing: Buy 2 Get 1 Free on 1..6 beats', () => {
      const mockStore = {
        settings: { dealConfig: { type: 'BUY2GET1', active: true, repeatable: true, stackWithPromo: false, allowedLicenses: ['mp3', 'wav', 'stems', 'unlimited'] } },
        licenses: [{ key: 'mp3', name: 'MP3 Lease', price: 29.99 }],
        beats: thousandBeats.slice(0, 6),
        packs: [],
        promoCodes: [],
        orders: [],
      };
      const expectedTotals = [29.99, 59.98, 59.98, 89.97, 119.96, 119.96];
      for (let cnt = 1; cnt <= 6; cnt++) {
        const items = thousandBeats.slice(0, cnt).map((b) => ({ beatId: b.id, licenseKey: 'mp3' }));
        const res = calculateServerOrderPricing(mockStore, items);
        assert.equal(res.ok, true);
        assert.equal(res.total, expectedTotals[cnt - 1], `Count ${cnt}: expected $${expectedTotals[cnt - 1]}, got $${res.total}`);
      }
    });
  } finally {
    serverProc.kill();
    try {
      fs.rmSync(tmpDataRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log(`\nV3 AUTOMATED SUITE: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
