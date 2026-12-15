import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AUDIO_DIR,
  COVERS_DIR,
  DATA_DIR,
  STORE_FILE,
  createDefaultStore,
  ensureDirectories,
  isSupabaseEnabled,
  writeStore,
} from '../server/storage.js';
import {
  ensureSupabaseBuckets,
  loadRemoteStoreJson,
  saveRemoteStoreJson,
  uploadBufferToSupabase,
} from '../server/supabase.js';

const SAMPLE_RATE = 22050;
const FORCE = process.argv.includes('--force');

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function deterministicNoise(seed) {
  let x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function encodeWav16(samples, sampleRate = SAMPLE_RATE) {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM
  buffer.writeUInt16LE(1, 20); // Linear PCM
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buffer;
}

function computeWaveformPeaks(samples, numBars = 100) {
  const blockSize = Math.max(1, Math.floor(samples.length / numBars));
  const raw = [];
  let maxVal = 0.0001;

  for (let i = 0; i < numBars; i++) {
    const start = i * blockSize;
    const end = Math.min(samples.length, start + blockSize);
    let sumSq = 0;
    for (let j = start; j < end; j++) {
      sumSq += samples[j] * samples[j];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    raw.push(rms);
    if (rms > maxVal) maxVal = rms;
  }

  return raw.map((v) => Math.max(0.12, Math.min(1, Number((v / maxVal).toFixed(3)))));
}

function synthesizeBeat(config) {
  const stepDur = 60 / config.bpm / 4; // 16th note in seconds
  const totalBars = config.bars || 8;
  const totalSteps = totalBars * 16;
  const durationSec = Number((totalSteps * stepDur).toFixed(2));
  const totalSamples = Math.floor(durationSec * SAMPLE_RATE);
  const samples = new Float32Array(totalSamples);

  // Trigger helper for kicks, snares, hats, 808s, and melodic plucks
  function addKick(startSample, punchHz = 135, subHz = 48) {
    const len = Math.floor(0.22 * SAMPLE_RATE);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const freq = subHz + (punchHz - subHz) * Math.exp(-t * 38);
      const env = Math.exp(-t * 14);
      const val = Math.tanh(Math.sin(2 * Math.PI * freq * t) * 1.9) * env * 0.72;
      samples[startSample + i] += val;
    }
  }

  function add808(startSample, midiNote, durSec, glide = false, grit = 1.6) {
    const len = Math.floor(durSec * SAMPLE_RATE);
    const baseHz = midiToHz(midiNote);
    let phase = 0;
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const ratio = i / len;
      const freq = glide
        ? baseHz * (1 + 0.18 * Math.sin(ratio * Math.PI) * (ratio > 0.55 ? 1 : 0))
        : baseHz * (1 + 0.45 * Math.exp(-t * 45));
      phase += (2 * Math.PI * freq) / SAMPLE_RATE;
      const env = Math.min(1, t / 0.008) * Math.exp(-t * (2.2 / Math.max(0.25, durSec)));
      const sub = Math.tanh(Math.sin(phase) * grit);
      samples[startSample + i] += sub * env * 0.68;
    }
  }

  function addSnare(startSample, clap = false) {
    const len = Math.floor(0.18 * SAMPLE_RATE);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const noise = deterministicNoise(startSample + i);
      const tone = Math.sin(2 * Math.PI * (clap ? 210 : 185) * t) * Math.exp(-t * 28);
      const nEnv = Math.exp(-t * (clap ? 18 : 22));
      samples[startSample + i] += (noise * nEnv * 0.42 + tone * 0.25);
    }
  }

  function addHat(startSample, accent = 1, open = false) {
    const len = Math.floor((open ? 0.16 : 0.045) * SAMPLE_RATE);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const prev = deterministicNoise(startSample + i - 1);
      const curr = deterministicNoise(startSample + i);
      const hp = curr - prev * 0.85; // simple high-pass crispness
      const env = Math.exp(-t * (open ? 18 : 75));
      samples[startSample + i] += hp * env * 0.18 * accent;
    }
  }

  function addSynthNote(startSample, midiNote, durSec, style = 'bell') {
    const len = Math.floor(durSec * SAMPLE_RATE);
    const hz = midiToHz(midiNote);
    for (let i = 0; i < len && startSample + i < totalSamples; i++) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / (style === 'pad' ? 0.05 : 0.008));
      const decay = Math.exp(-t * (style === 'pad' ? 2.5 : style === 'lead' ? 4.2 : 6.0));
      let wave = 0;
      if (style === 'bell') {
        const mod = Math.sin(2 * Math.PI * hz * 2.0 * t) * Math.exp(-t * 9) * 1.4;
        wave = Math.sin(2 * Math.PI * hz * t + mod);
      } else if (style === 'saw') {
        const s1 = ((hz * t) % 1) * 2 - 1;
        const s2 = ((hz * 1.006 * t) % 1) * 2 - 1;
        wave = Math.tanh((s1 + s2) * 0.55);
      } else if (style === 'pad') {
        wave =
          0.55 * Math.sin(2 * Math.PI * hz * t) +
          0.3 * Math.sin(2 * Math.PI * hz * 1.5 * t) +
          0.15 * Math.sin(2 * Math.PI * hz * 2 * t);
      } else {
        // lead / pluck
        wave =
          0.65 * Math.sin(2 * Math.PI * hz * t) +
          0.35 * Math.tanh(Math.sin(2 * Math.PI * hz * 2 * t) * 1.5);
      }
      samples[startSample + i] += wave * attack * decay * (style === 'saw' ? 0.24 : 0.28);
    }
  }

  for (let step = 0; step < totalSteps; step++) {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const samplePos = Math.floor(step * stepDur * SAMPLE_RATE);

    // Kick
    if (config.kicks.includes(s)) {
      addKick(samplePos, config.kickPunch || 140, config.kickSub || 48);
    }

    // 808 Bass
    const bassHit = config.bass.find((b) => b.step === s);
    if (bassHit) {
      const transpose = bar % 4 === 3 && config.turnaround ? config.turnaround : 0;
      add808(
        samplePos,
        bassHit.midi + transpose,
        stepDur * (bassHit.steps || 3.5),
        Boolean(bassHit.glide),
        config.grit || 1.6
      );
    }

    // Snare / Clap
    if (config.snares.includes(s)) {
      addSnare(samplePos, config.clap);
    }

    // Hi-hats + Trap Rolls
    if (config.hats.includes(s)) {
      addHat(samplePos, s % 4 === 0 ? 1.0 : 0.65, config.openHats?.includes(s));
    }
    if (config.hatRolls?.includes(s) && bar % 2 === 1) {
      const subLen = Math.floor((stepDur / 3) * SAMPLE_RATE);
      addHat(samplePos + subLen, 0.55);
      addHat(samplePos + subLen * 2, 0.75);
    }

    // Melody / Chords
    const mel = config.melody[step % config.melody.length];
    if (mel !== null && mel !== undefined) {
      const notes = Array.isArray(mel) ? mel : [mel];
      for (const n of notes) {
        addSynthNote(samplePos, n, stepDur * (config.noteLen || 2.2), config.synthStyle);
      }
    }
  }

  // Optional subtle vinyl texture for Boom Bap / Lo-Fi
  if (config.vinyl) {
    for (let i = 0; i < totalSamples; i++) {
      samples[i] += deterministicNoise(i * 0.77) * 0.014;
    }
  }

  // Soft master limiter + fade out
  const fadeSamples = Math.floor(0.25 * SAMPLE_RATE);
  for (let i = 0; i < totalSamples; i++) {
    let v = Math.tanh(samples[i] * 0.92);
    if (i > totalSamples - fadeSamples) {
      v *= (totalSamples - i) / fadeSamples;
    }
    samples[i] = v;
  }

  return {
    wavBuffer: encodeWav16(samples, SAMPLE_RATE),
    waveform: computeWaveformPeaks(samples, 100),
    duration: Math.round(durationSec),
  };
}

function generateArtworkSvg(beat, index) {
  const palettes = [
    ['#E4E4E7', '#71717A', '#141417'],
    ['#D4D4D8', '#52525B', '#111113'],
    ['#F4F4F5', '#A1A1AA', '#151518'],
    ['#A1A1AA', '#52525B', '#121214'],
    ['#E4E4E7', '#3F3F46', '#101012'],
    ['#D4D4D8', '#71717A', '#131316'],
    ['#F4F4F5', '#52525B', '#111114'],
    ['#A1A1AA', '#71717A', '#121215'],
  ];
  const [c1, c2, bgTint] = palettes[index % palettes.length];
  const safeTitle = beat.title.replace(/[<>&"']/g, '').toUpperCase();
  const safeSub = `${beat.bpm} BPM • ${beat.musicalKey} • ${beat.genre}`.toUpperCase();

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0A0A0B"/>
      <stop offset="55%" stop-color="${bgTint}"/>
      <stop offset="100%" stop-color="#080809"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="42%" r="48%">
      <stop offset="0%" stop-color="${c1}" stop-opacity="0.16"/>
      <stop offset="52%" stop-color="${c2}" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#0A0A0B" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="600" height="600" fill="url(#bg)"/>
  <rect width="600" height="600" fill="url(#glow)"/>
  <g stroke="rgba(255,255,255,0.045)" stroke-width="1">
    <line x1="0" y1="120" x2="600" y2="120"/>
    <line x1="0" y1="240" x2="600" y2="240"/>
    <line x1="0" y1="360" x2="600" y2="360"/>
    <line x1="0" y1="480" x2="600" y2="480"/>
    <line x1="120" y1="0" x2="120" y2="600"/>
    <line x1="240" y1="0" x2="240" y2="600"/>
    <line x1="360" y1="0" x2="360" y2="600"/>
    <line x1="480" y1="0" x2="480" y2="600"/>
  </g>
  <circle cx="300" cy="245" r="142" fill="none" stroke="url(#ring)" stroke-width="1.5" stroke-opacity="0.4"/>
  <circle cx="300" cy="245" r="108" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1" stroke-dasharray="6 8"/>
  <circle cx="300" cy="245" r="64" fill="none" stroke="${c2}" stroke-width="2" stroke-opacity="0.5"/>
  <circle cx="300" cy="245" r="12" fill="${c1}" fill-opacity="0.75"/>
  <text x="44" y="50" fill="rgba(255,255,255,0.45)" font-family="monospace" font-size="14" letter-spacing="3">MIRAY STORE // 0${index + 1}</text>
  <text x="44" y="504" fill="#FFFFFF" font-family="system-ui, -apple-system, sans-serif" font-size="40" font-weight="800" letter-spacing="2">${safeTitle}</text>
  <text x="44" y="542" fill="#A1A1AA" font-family="monospace" font-size="15" letter-spacing="2">${safeSub}</text>
</svg>`;
}

const DEMO_BEATS = [
  {
    title: 'NIGHTFALL',
    bpm: 142,
    musicalKey: 'F# Min',
    genre: 'Dark Trap',
    mood: 'Menacing',
    tags: ['Future', 'Metro Boomin', 'Dark', '808'],
    featured: true,
    freeDownload: true,
    plays: 14820,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    synth: {
      bpm: 142,
      bars: 8,
      kicks: [0, 6, 10],
      snares: [8],
      hats: [0, 2, 4, 6, 8, 10, 12, 14],
      hatRolls: [7, 15],
      bass: [
        { step: 0, midi: 30, steps: 6 },
        { step: 6, midi: 30, steps: 4 },
        { step: 10, midi: 31, steps: 6, glide: true },
      ],
      turnaround: 2,
      grit: 1.75,
      synthStyle: 'bell',
      noteLen: 2.2,
      melody: [66, null, 69, null, 73, null, 70, null, 66, null, 69, null, 74, null, 73, null],
    },
  },
  {
    title: 'CHROME HEART',
    bpm: 154,
    musicalKey: 'C Min',
    genre: 'Rage',
    mood: 'Aggressive',
    tags: ['Playboi Carti', 'Ken Carson', 'Rage', 'Synth'],
    featured: true,
    freeDownload: false,
    plays: 11290,
    prices: { mp3: 34.99, wav: 54.99, stems: 109.99, unlimited: 219.99, exclusive: null },
    synth: {
      bpm: 154,
      bars: 8,
      kicks: [0, 3, 8, 11],
      snares: [4, 12],
      clap: true,
      hats: [0, 2, 4, 6, 8, 10, 12, 14],
      hatRolls: [6, 14],
      bass: [
        { step: 0, midi: 36, steps: 3 },
        { step: 3, midi: 36, steps: 5 },
        { step: 8, midi: 39, steps: 3 },
        { step: 11, midi: 34, steps: 5 },
      ],
      grit: 2.2,
      synthStyle: 'saw',
      noteLen: 3.5,
      melody: [
        [60, 67], null, null, null,
        [60, 67], null, null, null,
        [63, 70], null, null, null,
        [58, 65], null, null, null,
      ],
    },
  },
  {
    title: 'VELVET SMOKE',
    bpm: 128,
    musicalKey: 'D Min',
    genre: 'Melodic Trap',
    mood: 'Atmospheric',
    tags: ['Travis Scott', 'Don Toliver', 'Ambient', 'Late Night'],
    featured: true,
    freeDownload: true,
    plays: 9640,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    synth: {
      bpm: 128,
      bars: 8,
      kicks: [0, 10],
      snares: [8],
      hats: [0, 2, 4, 6, 8, 10, 12, 14],
      openHats: [14],
      bass: [
        { step: 0, midi: 38, steps: 8 },
        { step: 10, midi: 33, steps: 6 },
      ],
      grit: 1.35,
      synthStyle: 'pad',
      noteLen: 6.5,
      melody: [
        [62, 65, 69], null, null, null, null, null, null, null,
        [57, 60, 64], null, null, null, null, null, null, null,
      ],
    },
  },
  {
    title: 'OPIUM DRIFT',
    bpm: 148,
    musicalKey: 'G# Min',
    genre: 'Rage',
    mood: 'Chaotic',
    tags: ['Destroy Lonely', 'Opium', 'Hard', 'Distorted'],
    featured: false,
    freeDownload: false,
    plays: 8150,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    synth: {
      bpm: 148,
      bars: 8,
      kicks: [0, 6, 12],
      snares: [4, 12],
      clap: true,
      hats: [0, 1, 2, 4, 6, 8, 9, 10, 12, 14],
      hatRolls: [3, 11],
      bass: [
        { step: 0, midi: 32, steps: 6 },
        { step: 6, midi: 32, steps: 6 },
        { step: 12, midi: 35, steps: 4 },
      ],
      turnaround: -1,
      grit: 2.1,
      synthStyle: 'saw',
      noteLen: 2.0,
      melody: [68, null, 71, null, 75, null, 71, null, 68, null, 72, null, 75, null, 79, null],
    },
  },
  {
    title: 'MIDNIGHT DRILL',
    bpm: 140,
    musicalKey: 'A Min',
    genre: 'Drill',
    mood: 'Cold',
    tags: ['Pop Smoke', 'Central Cee', 'UK Drill', 'Slides'],
    featured: false,
    freeDownload: true,
    plays: 7430,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    synth: {
      bpm: 140,
      bars: 8,
      kicks: [0, 3, 10],
      snares: [8, 14],
      hats: [0, 3, 6, 8, 11, 14],
      hatRolls: [5, 13],
      bass: [
        { step: 0, midi: 33, steps: 5 },
        { step: 6, midi: 33, steps: 4, glide: true },
        { step: 10, midi: 36, steps: 6, glide: true },
      ],
      grit: 1.9,
      synthStyle: 'bell',
      noteLen: 2.5,
      melody: [69, null, null, 72, null, null, 76, null, 69, null, null, 71, null, null, 74, null],
    },
  },
  {
    title: 'CLOUD NINE',
    bpm: 132,
    musicalKey: 'E Min',
    genre: 'Pluggnb',
    mood: 'Dreamy',
    tags: ['Summrs', 'Autumn', 'Pluggnb', 'Melodic'],
    featured: false,
    freeDownload: false,
    plays: 6190,
    prices: { mp3: 24.99, wav: 44.99, stems: 89.99, unlimited: 179.99, exclusive: null },
    synth: {
      bpm: 132,
      bars: 8,
      kicks: [0, 5, 10],
      snares: [8],
      clap: true,
      hats: [0, 2, 4, 6, 8, 10, 12, 14],
      openHats: [6],
      bass: [
        { step: 0, midi: 40, steps: 5 },
        { step: 5, midi: 38, steps: 5 },
        { step: 10, midi: 35, steps: 6 },
      ],
      grit: 1.3,
      synthStyle: 'pad',
      noteLen: 4.5,
      melody: [
        [64, 67, 71, 74], null, null, null,
        null, [62, 66, 69, 73], null, null,
        null, null, [59, 62, 66, 71], null,
        null, null, null, null,
      ],
    },
  },
  {
    title: 'SHADOW RUNNER',
    bpm: 160,
    musicalKey: 'B Min',
    genre: 'Dark Trap',
    mood: 'Energetic',
    tags: ['21 Savage', 'Lil Baby', 'Fast', 'Club'],
    featured: false,
    freeDownload: false,
    plays: 5380,
    prices: { mp3: 29.99, wav: 49.99, stems: 99.99, unlimited: 199.99, exclusive: null },
    synth: {
      bpm: 160,
      bars: 8,
      kicks: [0, 7, 10],
      snares: [8],
      hats: [0, 2, 4, 6, 8, 10, 12, 14],
      hatRolls: [12, 15],
      bass: [
        { step: 0, midi: 35, steps: 6 },
        { step: 7, midi: 35, steps: 3 },
        { step: 10, midi: 37, steps: 6 },
      ],
      grit: 1.85,
      synthStyle: 'lead',
      noteLen: 1.8,
      melody: [71, null, 74, null, 78, null, 74, null, 71, null, 73, null, 76, null, 74, null],
    },
  },
  {
    title: 'SOUL TAPE',
    bpm: 92,
    musicalKey: 'C# Min',
    genre: 'Boom Bap',
    mood: 'Nostalgic',
    tags: ['Griselda', 'J Cole', 'Vinyl', '90s'],
    featured: false,
    freeDownload: true,
    plays: 4910,
    prices: { mp3: 24.99, wav: 44.99, stems: 89.99, unlimited: 179.99, exclusive: null },
    synth: {
      bpm: 92,
      bars: 6,
      kicks: [0, 6, 10],
      snares: [4, 12],
      hats: [0, 2, 4, 6, 8, 10, 12, 14],
      bass: [
        { step: 0, midi: 37, steps: 6 },
        { step: 6, midi: 37, steps: 4 },
        { step: 10, midi: 35, steps: 6 },
      ],
      grit: 1.25,
      vinyl: true,
      synthStyle: 'pad',
      noteLen: 5.0,
      melody: [
        [61, 64, 68], null, null, null,
        null, null, [59, 63, 66], null,
        null, null, [57, 61, 64], null,
        null, null, null, null,
      ],
    },
  },
];

async function runSeed() {
  ensureDirectories();

  const useSupabase = isSupabaseEnabled();
  if (useSupabase && !FORCE) {
    try {
      await ensureSupabaseBuckets(DATA_DIR);
      const remote = await loadRemoteStoreJson(DATA_DIR);
      if (remote && Array.isArray(remote.beats) && remote.beats.length > 0) {
        console.log(
          `[seed-demo] Remote Supabase store already contains ${remote.beats.length} beats. Skipping seed.`
        );
        return;
      }
    } catch (err) {
      console.warn('[seed-demo] Supabase check warning:', err.message);
    }
  }

  if (!useSupabase && fs.existsSync(STORE_FILE) && !FORCE) {
    try {
      const existing = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
      if (Array.isArray(existing.beats) && existing.beats.length > 0) {
        console.log(
          `[seed-demo] store.json already contains ${existing.beats.length} beats. Use --force to re-seed.`
        );
        return;
      }
    } catch {
      // proceed if corrupted
    }
  }

  const store = createDefaultStore();
  const baseTime = Date.now();
  const seededBeats = [];

  for (let idx = 0; idx < DEMO_BEATS.length; idx++) {
    const item = DEMO_BEATS[idx];
    const slug = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const audioFilename = `demo-${idx + 1}-${slug}.wav`;
    const coverFilename = `demo-${idx + 1}-${slug}.svg`;

    const { wavBuffer, waveform, duration } = synthesizeBeat(item.synth);
    const svgText = generateArtworkSvg(item, idx);

    let audioUrl = `/uploads/audio/${audioFilename}`;
    let coverUrl = `/uploads/covers/${coverFilename}`;

    if (useSupabase) {
      audioUrl = await uploadBufferToSupabase(
        wavBuffer,
        `audio/${audioFilename}`,
        'audio/wav',
        DATA_DIR
      );
      coverUrl = await uploadBufferToSupabase(
        Buffer.from(svgText, 'utf8'),
        `covers/${coverFilename}`,
        'image/svg+xml',
        DATA_DIR
      );
    } else {
      fs.writeFileSync(path.join(AUDIO_DIR, audioFilename), wavBuffer);
      fs.writeFileSync(path.join(COVERS_DIR, coverFilename), svgText, 'utf8');
    }

    seededBeats.push({
      id: crypto.randomUUID(),
      title: item.title,
      producer: store.settings.storeName,
      bpm: item.bpm,
      musicalKey: item.musicalKey,
      genre: item.genre,
      mood: item.mood,
      tags: item.tags,
      duration,
      audioUrl,
      coverUrl,
      waveform,
      prices: item.prices,
      featured: item.featured,
      freeDownload: item.freeDownload,
      status: 'active',
      plays: item.plays,
      createdAt: new Date(baseTime - idx * 86400000).toISOString(),
    });
  }

  store.beats = seededBeats;
  writeStore(store);
  if (useSupabase) {
    await saveRemoteStoreJson(store, DATA_DIR);
  }
  console.log(
    `[seed-demo] Successfully generated ${seededBeats.length} WAV instrumentals, covers, and store (${useSupabase ? 'Supabase + local' : 'local'}).`
  );
}

runSeed().catch((err) => {
  console.error('[seed-demo] Failed:', err);
  process.exit(1);
});
