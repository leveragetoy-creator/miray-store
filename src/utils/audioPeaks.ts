export interface ExtractedAudioMetadata {
  duration: number;
  waveform: number[];
  detectedBpm: number | null;
  detectedKey: string | null;
  bpmSource: 'id3' | 'audio' | null;
  keySource: 'id3' | 'audio' | null;
}

export function generateFallbackWaveform(length = 100): number[] {
  return Array.from({ length }, (_, i) => {
    const val = 0.25 + 0.65 * Math.abs(Math.sin(i * 0.23) * Math.cos(i * 0.09));
    return Math.max(0.12, Math.min(1, Number(val.toFixed(3))));
  });
}

// ==================== ID3v2 TAG READER (TBPM & TKEY) ====================

const FLAT_TO_SHARP: Record<string, string> = {
  DB: 'C#',
  EB: 'D#',
  GB: 'F#',
  AB: 'G#',
  BB: 'A#',
};

function normalizeId3Key(raw: string): string | null {
  const cleaned = raw.replace(/\0/g, '').trim();
  if (!cleaned) return null;
  // Matches formats like "F#m", "B", "Bm", "C#min", "Bb Maj", "A minor", "Ebm"
  const m = cleaned.match(/^([A-Ga-g])([#b♯♭]?)\s*(minor|major|min|maj|m)?$/i);
  if (!m) return null;

  let root = m[1].toUpperCase();
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2] || '';
  if (acc === 'b' || acc === 'B') {
    root = FLAT_TO_SHARP[`${root}B`] || root;
  } else if (acc === '#') {
    root = root === 'E' ? 'F' : root === 'B' ? 'C' : `${root}#`;
  }

  const qual = (m[3] || '').toLowerCase();
  // In ID3 TKEY spec, bare note name like "B" or "C#" means Major; trailing "m"/"min"/"minor" means Minor
  const scale = qual.startsWith('m') && !qual.startsWith('maj') ? 'Min' : 'Maj';
  const validRoots = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return validRoots.includes(root) ? `${root} ${scale}` : null;
}

function decodeId3TextFrame(bytes: Uint8Array): string {
  if (bytes.length < 2) return '';
  const encoding = bytes[0];
  const payload = bytes.subarray(1);
  try {
    if (encoding === 1 || encoding === 2) {
      return new TextDecoder(encoding === 1 ? 'utf-16' : 'utf-16be')
        .decode(payload)
        .replace(/\0/g, '')
        .trim();
    }
    return new TextDecoder('utf-8').decode(payload).replace(/\0/g, '').trim();
  } catch {
    return Array.from(payload)
      .filter((b) => b >= 32 && b < 127)
      .map((b) => String.fromCharCode(b))
      .join('')
      .trim();
  }
}

export function extractId3BpmAndKey(buffer: ArrayBuffer): {
  bpm: number | null;
  musicalKey: string | null;
} {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 10) return { bpm: null, musicalKey: null };
  // Check "ID3" magic
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
    return { bpm: null, musicalKey: null };
  }

  const version = bytes[3]; // 3 = ID3v2.3, 4 = ID3v2.4
  if (version < 3 || version > 4) return { bpm: null, musicalKey: null };

  // Synchsafe 28-bit tag size
  const tagSize =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);

  const end = Math.min(bytes.length, 10 + tagSize);
  let offset = 10;

  // Skip extended header if flag bit 6 is set
  if ((bytes[5] & 0x40) !== 0 && offset + 4 <= end) {
    const extSize =
      version === 4
        ? ((bytes[offset] & 0x7f) << 21) |
          ((bytes[offset + 1] & 0x7f) << 14) |
          ((bytes[offset + 2] & 0x7f) << 7) |
          (bytes[offset + 3] & 0x7f)
        : (bytes[offset] << 24) |
          (bytes[offset + 1] << 16) |
          (bytes[offset + 2] << 8) |
          bytes[offset + 3];
    offset += Math.max(4, extSize);
  }

  let bpm: number | null = null;
  let musicalKey: string | null = null;

  while (offset + 10 <= end) {
    const b0 = bytes[offset];
    if (b0 === 0) break; // padding

    const frameId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );

    const frameSize =
      version === 4
        ? ((bytes[offset + 4] & 0x7f) << 21) |
          ((bytes[offset + 5] & 0x7f) << 14) |
          ((bytes[offset + 6] & 0x7f) << 7) |
          (bytes[offset + 7] & 0x7f)
        : ((bytes[offset + 4] << 24) |
            (bytes[offset + 5] << 16) |
            (bytes[offset + 6] << 8) |
            bytes[offset + 7]) >>>
          0;

    if (frameSize <= 0 || offset + 10 + frameSize > end) break;

    if (frameId === 'TBPM' && bpm === null) {
      const text = decodeId3TextFrame(bytes.subarray(offset + 10, offset + 10 + frameSize));
      const parsed = Math.round(Number(text.replace(/[^0-9.]/g, '')));
      if (parsed >= 50 && parsed <= 240) bpm = parsed;
    } else if (frameId === 'TKEY' && musicalKey === null) {
      const text = decodeId3TextFrame(bytes.subarray(offset + 10, offset + 10 + frameSize));
      musicalKey = normalizeId3Key(text);
    }

    offset += 10 + frameSize;
    if (bpm !== null && musicalKey !== null) break;
  }

  return { bpm, musicalKey };
}

// ==================== DSP BPM DETECTOR (ONSET + COMB AUTOCORRELATION) ====================

export function detectBpmFromSamples(samples: Float32Array, sampleRate: number): number | null {
  if (samples.length < sampleRate * 4) return null;

  // Analyze up to 45 seconds starting after 10% intro (so quiet intros don't skew tempo)
  const totalSec = samples.length / sampleRate;
  const startSec = totalSec > 25 ? Math.min(totalSec * 0.12, 15) : 0;
  const analyzeSec = Math.min(45, totalSec - startSec);
  const startIdx = Math.floor(startSec * sampleRate);
  const endIdx = Math.min(samples.length, startIdx + Math.floor(analyzeSec * sampleRate));

  // Overlapping 25ms RMS window stepped by 5ms hop (smooths bass cycles while keeping crisp kick/snare transients)
  const hopSamples = Math.max(1, Math.round(sampleRate * 0.005));
  const winSamples = Math.max(hopSamples * 4, Math.round(sampleRate * 0.025));
  const envRate = sampleRate / hopSamples;
  const frameCount = Math.floor((endIdx - startIdx - winSamples) / hopSamples);
  if (frameCount < 400) return null;

  // Compute smoothed energy envelope per 5ms step using 25ms window
  const energy = new Float32Array(frameCount);
  const stride = Math.max(1, Math.floor(winSamples / 64));
  for (let f = 0; f < frameCount; f++) {
    const base = startIdx + f * hopSamples;
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < winSamples; i += stride) {
      const s = samples[base + i] || 0;
      sumSq += s * s;
      count++;
    }
    energy[f] = Math.sqrt(sumSq / Math.max(1, count));
  }

  // Half-wave rectified onset flux with local moving-average subtraction
  const onset = new Float32Array(frameCount);
  const win = 16;
  for (let f = 1; f < frameCount; f++) {
    const diff = energy[f] - energy[f - 1];
    onset[f] = diff > 0 ? diff : 0;
  }

  const novelty = new Float32Array(frameCount);
  let maxNov = 0;
  for (let f = 0; f < frameCount; f++) {
    const lo = Math.max(0, f - win);
    const hi = Math.min(frameCount - 1, f + win);
    let mean = 0;
    for (let k = lo; k <= hi; k++) mean += onset[k];
    mean /= hi - lo + 1;
    const val = Math.max(0, onset[f] - mean * 1.25);
    // Power compression emphasizes crisp drum transients over slow synth/pad swells
    const sharp = val * val;
    novelty[f] = sharp;
    if (sharp > maxNov) maxNov = sharp;
  }

  if (maxNov < 1e-6) return null;

  // Autocorrelation up to 4-beat lags (covers 4 bars at ~65 BPM down to 1 beat at 200 BPM)
  const minLag = Math.max(20, Math.floor((60 * envRate) / 205));
  const maxLag = Math.min(Math.floor(frameCount * 0.65), Math.ceil((60 * envRate) / 55) * 2);
  const ac = new Float32Array(maxLag + 2);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      sum += novelty[i] * novelty[i + lag];
    }
    ac[lag] = sum / limit;
  }

  const acInterp = (exactLag: number): number => {
    if (exactLag < minLag || exactLag > maxLag) return 0;
    const lo = Math.floor(exactLag);
    const frac = exactLag - lo;
    return ac[lo] * (1 - frac) + ac[lo + 1] * frac;
  };

  // Score candidate integer BPMs (70..190) using strictly binary beat harmonics (1x, 2x, 4x)
  let bestBpm = 140;
  let bestScore = -1;

  for (let bpm = 70; bpm <= 190; bpm++) {
    const exactLag = (60 * envRate) / bpm;
    if (exactLag < minLag || exactLag > maxLag) continue;

    const c1 = acInterp(exactLag);
    const c2 = acInterp(exactLag * 2);
    const c4 = acInterp(exactLag * 4);

    // Gentle prior favoring typical beat tempos (100-170 BPM) over half-time (70)
    const tempoPrior = 0.92 + 0.14 * Math.exp(-Math.pow((bpm - 138) / 50, 2));
    const score = (c1 + 0.6 * c2 + 0.3 * c4) * tempoPrior;

    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }

  // Double-time check for half-time hip-hop/trap/rage (e.g., 77 -> 154, 72 -> 144)
  if (bestBpm < 86 && bestBpm * 2 <= 185) {
    const cDouble = acInterp((60 * envRate) / (bestBpm * 2));
    const cBase = acInterp((60 * envRate) / bestBpm);
    if (cDouble > cBase * 0.15) {
      bestBpm = bestBpm * 2;
    }
  }

  return bestBpm;
}

// ==================== DSP MUSICAL KEY DETECTOR (GOERTZEL CHROMA + KRUMHANSL) ====================

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

// Temperley / Krumhansl-Schmuckler perceptual key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearsonCorrelation(x: number[], y: number[]): number {
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < 12; i++) {
    sumX += x[i];
    sumY += y[i];
  }
  const meanX = sumX / 12;
  const meanY = sumY / 12;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < 12; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  return denom > 1e-9 ? num / denom : -1;
}

function goertzelPower(frame: Float32Array, coeff: number): number {
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < frame.length; i++) {
    const s0 = frame[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2);
}

export function detectKeyFromSamples(samples: Float32Array, sampleRate: number): string | null {
  if (samples.length < sampleRate * 2) return null;

  // Downsample by factor to ~11025 Hz so Goertzel is ultra-fast and crystal clear from 65 Hz to 2 kHz
  const decimate = Math.max(1, Math.round(sampleRate / 11025));
  const effRate = sampleRate / decimate;
  const frameLen = 2048; // ~185ms window -> ~5.4 Hz resolution (separates low bass notes cleanly!)

  const totalDownsampled = Math.floor(samples.length / decimate);
  if (totalDownsampled < frameLen * 2) return null;

  // Precompute Hann window
  const hann = new Float32Array(frameLen);
  for (let i = 0; i < frameLen; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameLen - 1)));
  }

  // Precompute Goertzel coefficients for MIDI notes 36 (C2, 65.4Hz) through 83 (B5, 987.8Hz)
  const bins: { pitchClass: number; coeff: number; weight: number }[] = [];
  for (let midi = 36; midi <= 83; midi++) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    if (freq >= effRate * 0.45) continue;
    const omega = (2 * Math.PI * freq) / effRate;
    // Slight emphasis on bass/mid-range (C2..B4) where 808s and chords live
    const octave = Math.floor(midi / 12) - 1;
    const weight = octave === 2 ? 1.15 : octave === 3 ? 1.25 : octave === 4 ? 1.0 : 0.75;
    bins.push({
      pitchClass: midi % 12,
      coeff: 2 * Math.cos(omega),
      weight,
    });
  }

  // Sample 26 evenly spaced windows across 10%..90% of the beat
  const numWindows = 26;
  const startPos = Math.floor(totalDownsampled * 0.1);
  const endPos = Math.max(startPos + frameLen, Math.floor(totalDownsampled * 0.9) - frameLen);
  const step = Math.max(frameLen, Math.floor((endPos - startPos) / Math.max(1, numWindows - 1)));

  const chroma = new Array<number>(12).fill(0);
  const frame = new Float32Array(frameLen);
  let activeWindows = 0;

  for (let w = 0; w < numWindows; w++) {
    const baseDown = startPos + w * step;
    if (baseDown + frameLen >= totalDownsampled) break;

    let energy = 0;
    for (let i = 0; i < frameLen; i++) {
      const s = samples[(baseDown + i) * decimate] || 0;
      const ws = s * hann[i];
      frame[i] = ws;
      energy += ws * ws;
    }
    // Skip silent gaps
    if (energy < 1e-4) continue;
    activeWindows += 1;

    for (let b = 0; b < bins.length; b++) {
      const bin = bins[b];
      const mag = Math.sqrt(goertzelPower(frame, bin.coeff));
      chroma[bin.pitchClass] += mag * bin.weight;
    }
  }

  if (activeWindows === 0) return null;

  // Find best key across all 12 major and 12 minor keys
  let bestKey = 'C Min';
  let bestCorr = -2;

  for (let root = 0; root < 12; root++) {
    const rotated = new Array<number>(12);
    for (let i = 0; i < 12; i++) {
      rotated[i] = chroma[(root + i) % 12];
    }

    const majCorr = pearsonCorrelation(rotated, MAJOR_PROFILE);
    if (majCorr > bestCorr) {
      bestCorr = majCorr;
      bestKey = `${PITCH_NAMES[root]} Maj`;
    }

    const minCorr = pearsonCorrelation(rotated, MINOR_PROFILE);
    if (minCorr > bestCorr) {
      bestCorr = minCorr;
      bestKey = `${PITCH_NAMES[root]} Min`;
    }
  }

  return bestKey;
}

// ==================== COMBINED AUDIO EXTRACTOR ====================

export async function extractAudioPeaks(
  file: File,
  barCount = 100,
  options: { detectBpm?: boolean; detectKey?: boolean } = {}
): Promise<ExtractedAudioMetadata> {
  const { detectBpm = true, detectKey = true } = options;

  let id3Bpm: number | null = null;
  let id3Key: string | null = null;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    return {
      duration: 120,
      waveform: generateFallbackWaveform(barCount),
      detectedBpm: null,
      detectedKey: null,
      bpmSource: null,
      keySource: null,
    };
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();

    // Layer 2: Check ID3 tags (fast, <1ms) before decoding
    const id3 = extractId3BpmAndKey(arrayBuffer);
    id3Bpm = id3.bpm;
    id3Key = id3.musicalKey;

    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const left = audioBuffer.getChannelData(0);
    const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    // Mix down mono for waveform & analysis
    let mono: Float32Array;
    if (right) {
      mono = new Float32Array(left.length);
      for (let i = 0; i < left.length; i++) {
        mono[i] = (left[i] + right[i]) * 0.5;
      }
    } else {
      mono = left;
    }

    const duration = Math.max(1, Math.round(audioBuffer.duration));
    const blockSize = Math.max(1, Math.floor(mono.length / barCount));

    const peaks: number[] = [];
    let maxPeak = 0.0001;

    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const end = Math.min(mono.length, start + blockSize);
      let sumSq = 0;
      const step = Math.max(1, Math.floor((end - start) / 256));
      let count = 0;
      for (let j = start; j < end; j += step) {
        const sample = mono[j];
        sumSq += sample * sample;
        count++;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, count));
      peaks.push(rms);
      if (rms > maxPeak) maxPeak = rms;
    }

    const normalized = peaks.map((p) =>
      Math.max(0.12, Math.min(1, Number((p / maxPeak).toFixed(3))))
    );

    let detectedBpm = id3Bpm;
    let bpmSource: 'id3' | 'audio' | null = id3Bpm ? 'id3' : null;
    if (detectBpm && detectedBpm === null) {
      detectedBpm = detectBpmFromSamples(mono, audioBuffer.sampleRate);
      if (detectedBpm !== null) bpmSource = 'audio';
    }

    let detectedKey = id3Key;
    let keySource: 'id3' | 'audio' | null = id3Key ? 'id3' : null;
    if (detectKey && detectedKey === null) {
      detectedKey = detectKeyFromSamples(mono, audioBuffer.sampleRate);
      if (detectedKey !== null) keySource = 'audio';
    }

    return {
      duration,
      waveform: normalized,
      detectedBpm,
      detectedKey,
      bpmSource,
      keySource,
    };
  } catch {
    return {
      duration: 120,
      waveform: generateFallbackWaveform(barCount),
      detectedBpm: id3Bpm,
      detectedKey: id3Key,
      bpmSource: id3Bpm ? 'id3' : null,
      keySource: id3Key ? 'id3' : null,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
