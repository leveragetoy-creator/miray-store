export interface ExtractedAudioMetadata {
  duration: number;
  waveform: number[];
}

export function generateFallbackWaveform(length = 100): number[] {
  return Array.from({ length }, (_, i) => {
    const val = 0.25 + 0.65 * Math.abs(Math.sin(i * 0.23) * Math.cos(i * 0.09));
    return Math.max(0.12, Math.min(1, Number(val.toFixed(3))));
  });
}

export async function extractAudioPeaks(file: File, barCount = 100): Promise<ExtractedAudioMetadata> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { duration: 120, waveform: generateFallbackWaveform(barCount) };
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    const duration = Math.max(1, Math.round(audioBuffer.duration));
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));

    const peaks: number[] = [];
    let maxPeak = 0.0001;

    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      const end = Math.min(channelData.length, start + blockSize);
      let sumSq = 0;
      const step = Math.max(1, Math.floor((end - start) / 256));
      let count = 0;
      for (let j = start; j < end; j += step) {
        const sample = channelData[j];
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

    return { duration, waveform: normalized };
  } catch {
    return { duration: 120, waveform: generateFallbackWaveform(barCount) };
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
