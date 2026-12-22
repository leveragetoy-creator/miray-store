import React, { useEffect, useRef } from 'react';
import type { VisualizerMode } from '../context/PlayerContext';

const EMPTY_PEAKS: number[] = [];

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  isPlaying: boolean;
  mode: VisualizerMode;
  fallbackPeaks?: number[];
  progress?: number;
  height?: number;
  className?: string;
}

/**
 * Real-time Web Audio API Canvas Visualizer (Waveform / Spectrum / Circular / Minimal).
 * Reacts to real bass & frequency bins, pauses RAF when tab is hidden, respects prefers-reduced-motion,
 * smoothly decays on pause, and gracefully falls back to waveform peaks when CORS blocks AnalyserNode.
 */
export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  analyser,
  isPlaying,
  mode,
  fallbackPeaks = EMPTY_PEAKS,
  progress = 0,
  height = 88,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const smoothedRef = useRef<Float32Array>(new Float32Array(64));

  const progressRef = useRef(progress);
  const redrawRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    progressRef.current = progress;
    if (mode === 'waveform') redrawRef.current?.();
  }, [progress, mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reduced = () => motion.matches || document.documentElement.dataset.motion === 'off';
    let prefersReduced = reduced();
    const palette = getComputedStyle(canvas);
    const gold = palette.getPropertyValue('--gold').trim() || '#cab38b';
    const red = palette.getPropertyValue('--red').trim() || '#e44337';

    let rafId = 0;
    let hidden = typeof document !== 'undefined' ? document.hidden : false;
    const freqData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    const timeData = analyser ? new Uint8Array(analyser.fftSize) : null;

    const requestFrame = () => {
      if (!hidden && !rafId) rafId = requestAnimationFrame(render);
    };
    const syncMotion = () => {
      hidden = document.hidden;
      prefersReduced = reduced();
      requestFrame();
    };

    const drawStaticOrFrame = (t: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.floor(rect.width * dpr);
      const h = Math.floor(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const cw = rect.width;
      const ch = rect.height;
      ctx.clearRect(0, 0, cw, ch);

      const bars = smoothedRef.current;
      let hasLiveSignal = false;
      let bassEnergy = 0;

      if (analyser && freqData && isPlaying && !prefersReduced) {
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < 8; i++) sum += freqData[i] || 0;
        bassEnergy = sum / (8 * 255);
        for (let i = 0; i < bars.length; i++) {
          const binIdx = Math.min(freqData.length - 1, Math.floor((i / bars.length) * (freqData.length * 0.72)));
          const val = (freqData[binIdx] || 0) / 255;
          if (val > 0.01) hasLiveSignal = true;
          bars[i] = bars[i] * 0.76 + val * 0.24;
        }
      }

      // Graceful fallback when CORS blocks live Web Audio or paused
      if (!hasLiveSignal) {
        for (let i = 0; i < bars.length; i++) {
          if (prefersReduced) {
            const sample = Math.floor(i * fallbackPeaks.length / bars.length);
            bars[i] = fallbackPeaks[sample] ?? .2;
          } else if (isPlaying) {
            const peakIdx = fallbackPeaks.length
              ? Math.floor((i / bars.length) * fallbackPeaks.length)
              : 0;
            const basePeak = fallbackPeaks[peakIdx] ?? 0.35;
            const pulse = 0.55 + 0.45 * Math.sin(t * 0.006 + i * 0.35);
            const target = Math.min(1, basePeak * pulse * 0.85);
            bars[i] = bars[i] * 0.8 + target * 0.2;
          } else {
            // Smooth decay on pause
            bars[i] = bars[i] * 0.86;
          }
        }
        bassEnergy = (bars[0] + bars[1] + bars[2] + bars[3]) / 4;
      }

      if (mode === 'minimal') {
        const lineY = ch / 2;
        const amp = Math.max(2, bassEnergy * ch * 0.42);
        ctx.strokeStyle = 'rgba(228, 67, 55,0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, lineY);
        ctx.lineTo(cw, lineY);
        ctx.stroke();

        ctx.shadowColor = 'rgba(228, 67, 55,0.55)';
        ctx.shadowBlur = 10 + bassEnergy * 14;
        ctx.strokeStyle = gold;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let x = 0; x <= cw; x += 6) {
          const norm = x / cw;
          const idx = Math.min(bars.length - 1, Math.floor(norm * bars.length));
          const env = Math.sin(norm * Math.PI);
          const y = lineY + Math.sin(norm * 14 + t * 0.005) * (bars[idx] * amp + 1.5) * env;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else if (mode === 'circular') {
        const cx = cw / 2;
        const cy = ch / 2;
        const baseR = Math.min(cw, ch) * (0.18 + bassEnergy * .03);

        ctx.shadowColor = 'rgba(228, 67, 55,0.45)';
        ctx.shadowBlur = 12 + bassEnergy * 16;
        ctx.strokeStyle = 'rgba(228, 67, 55,0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
        ctx.stroke();

        const segs = 48;
        for (let i = 0; i < segs; i++) {
          const angle = (i / segs) * Math.PI * 2 - Math.PI / 2;
          const val = bars[Math.floor((i / segs) * bars.length)] || 0;
          const len = 3 + val * Math.min(cw, ch) * 0.15;
          const x1 = cx + Math.cos(angle) * (baseR + 3);
          const y1 = cy + Math.sin(angle) * (baseR + 3);
          const x2 = cx + Math.cos(angle) * (baseR + 3 + len);
          const y2 = cy + Math.sin(angle) * (baseR + 3 + len);
          ctx.strokeStyle = i % 3 === 0 ? red : gold;
          ctx.lineWidth = 2.2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }
      } else if (mode === 'waveform') {
        if (analyser && timeData && isPlaying && hasLiveSignal && !prefersReduced) {
          analyser.getByteTimeDomainData(timeData);
          ctx.shadowColor = 'rgba(228, 67, 55,0.45)';
          ctx.shadowBlur = 10;
          ctx.strokeStyle = gold;
          ctx.lineWidth = 2;
          ctx.beginPath();
          const slice = cw / timeData.length;
          for (let i = 0; i < timeData.length; i++) {
            const v = timeData[i] / 128.0;
            const y = (v * ch) / 2;
            if (i === 0) ctx.moveTo(0, y);
            else ctx.lineTo(i * slice, y);
          }
          ctx.stroke();
        } else {
          // Render static/reactive waveform bars using real peaks
          const count = Math.min(64, Math.max(24, Math.floor(cw / 5)));
          const step = cw / count;
          const barW = Math.max(2, step - 2.2);
          for (let i = 0; i < count; i++) {
            const pIdx = fallbackPeaks.length
              ? Math.floor((i / count) * fallbackPeaks.length)
              : 0;
            const peak = fallbackPeaks[pIdx] ?? 0.35;
            const boost = isPlaying ? 1 + (bars[i % bars.length] || 0) * 0.28 : 1;
            const bh = Math.max(4, Math.min(ch - 6, peak * ch * 0.82 * boost));
            const played = i / count <= progressRef.current;
            ctx.fillStyle = played ? red : 'rgba(202,179,139,.55)';
            ctx.beginPath();
            ctx.roundRect(i * step, (ch - bh) / 2, barW, bh, 2);
            ctx.fill();
          }
        }
      } else {
        // Spectrum mode (default) — bass reactive #e44337 frequency bars with soft glow
        const count = Math.min(48, Math.max(20, Math.floor(cw / 7)));
        const step = cw / count;
        const barW = Math.max(2.5, step - 2.5);

        ctx.shadowColor = 'rgba(228, 67, 55,0.45)';
        ctx.shadowBlur = 8 + bassEnergy * 12;

        for (let i = 0; i < count; i++) {
          const val = bars[Math.floor((i / count) * bars.length)] || 0;
          const bh = Math.max(3, val * (ch - 8));
          const x = i * step + 1;
          const y = ch - bh - 2;
          const grad = ctx.createLinearGradient(0, y, 0, ch);
          grad.addColorStop(0, gold);
          grad.addColorStop(1, 'rgba(228, 67, 55,0.22)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(x, y, barW, bh, 2);
          ctx.fill();
        }
      }

      ctx.restore();
    };

    const render = (t: number) => {
      if (hidden) {
        rafId = 0;
        return;
      }
      drawStaticOrFrame(prefersReduced ? 0 : t);
      if (isPlaying && !prefersReduced) {
        rafId = requestAnimationFrame(render);
      } else {
        // Keep decaying smoothly for ~25 frames after pause, then stop RAF to save CPU
        const maxResidual = smoothedRef.current.reduce((m, v) => Math.max(m, v), 0);
        if (maxResidual > 0.015 && !prefersReduced) {
          rafId = requestAnimationFrame(render);
        } else {
          rafId = 0;
        }
      }
    };

    const resize = new ResizeObserver(requestFrame);
    resize.observe(canvas);
    redrawRef.current = requestFrame;
    motion.addEventListener('change', syncMotion);
    window.addEventListener('miray:motion', syncMotion);
    document.addEventListener('visibilitychange', syncMotion);
    requestFrame();

    return () => {
      redrawRef.current = null;
      resize.disconnect();
      motion.removeEventListener('change', syncMotion);
      window.removeEventListener('miray:motion', syncMotion);
      document.removeEventListener('visibilitychange', syncMotion);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [analyser, isPlaying, mode, fallbackPeaks, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height }}
      aria-hidden="true"
      className={`block w-full select-none ${className}`}
    />
  );
};
