import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import type { BeatMarker } from '../types/store';

interface WaveformCanvasProps {
  peaks: number[];
  progress: number; // 0 to 1
  isActive?: boolean;
  height?: number;
  barWidth?: number;
  barGap?: number;
  dropTime?: number | null;
  markers?: BeatMarker[];
  duration?: number;
  onSeek?: (ratio: number) => void;
  className?: string;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  progress,
  isActive = false,
  height = 42,
  barWidth = 3,
  barGap = 2,
  dropTime = null,
  markers = [],
  duration = 0,
  onSeek,
  className = '',
}) => {
  const { lang } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [width, setWidth] = useState(320);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    observer.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width) || 320);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const step = barWidth + barGap;
    const barCount = Math.max(12, Math.floor(width / step));
    const safePeaks = peaks && peaks.length > 0 ? peaks : [0.4, 0.7, 0.5, 0.8, 0.3];

    const grad = ctx.createLinearGradient(0, 0, width, 0);
    const colors = getComputedStyle(canvas);
    const gold = colors.getPropertyValue('--gold').trim() || '#cab38b';
    const red = colors.getPropertyValue('--red').trim() || '#e44337';
    grad.addColorStop(0, red);
    grad.addColorStop(1, gold);

    for (let i = 0; i < barCount; i++) {
      const peakIdx = Math.min(
        safePeaks.length - 1,
        Math.floor((i / barCount) * safePeaks.length)
      );
      const amp = Math.max(0.14, Math.min(1, safePeaks[peakIdx] ?? 0.35));
      const barH = Math.max(4, Math.round(amp * (height - 4)));
      const x = i * step;
      const y = Math.round((height - barH) / 2);
      const barRatio = (i + 0.5) / barCount;

      const isPlayed = isActive && barRatio <= progress;
      const isHovered = hoverRatio !== null && barRatio <= hoverRatio;

      if (isPlayed) {
        ctx.fillStyle = grad;
      } else if (isHovered) {
        ctx.fillStyle = 'rgba(228, 67, 55, 0.5)';
      } else {
        ctx.fillStyle = isActive ? 'rgba(179, 146, 130, 0.52)' : 'rgba(118, 109, 105, 0.55)';
      }

      const radius = Math.min(barWidth / 2, 1.5);
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barH, radius);
      ctx.fill();
    }

    if (isActive && progress > 0) {
      const cursor = Math.min(width - 1, Math.round(width * progress));
      ctx.fillStyle = '#f2eade';
      ctx.fillRect(cursor, 0, 1, height);
    }

    // Render key markers & warm gold/cinnabar drop pin when confirmed
    if (duration > 0) {
      const allMarkers: Array<{ time: number; isDrop: boolean }> = [];
      if (typeof dropTime === 'number' && dropTime > 0 && dropTime < duration) {
        allMarkers.push({ time: dropTime, isDrop: true });
      }
      for (const m of markers || []) {
        if (m.time > 0 && m.time < duration) {
          if (m.type === 'drop' && allMarkers.some((x) => x.isDrop && Math.abs(x.time - m.time) < 1)) {
            continue;
          }
          allMarkers.push({ time: m.time, isDrop: m.type === 'drop' });
        }
      }
      for (const mk of allMarkers) {
        const mx = Math.round((mk.time / duration) * width);
        ctx.save();
        ctx.strokeStyle = mk.isDrop ? gold : 'rgba(242,234,222,0.35)';
        ctx.lineWidth = mk.isDrop ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(mx, 0);
        ctx.lineTo(mx, height);
        ctx.stroke();
        if (mk.isDrop) {
          ctx.fillStyle = red;
          ctx.beginPath();
          ctx.arc(mx, 4, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
  }, [peaks, progress, isActive, hoverRatio, width, height, barWidth, barGap, dropTime, markers, duration]);

  const computeRatio = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  return (
    <div
      ref={containerRef}
      role={onSeek ? 'slider' : undefined}
      aria-label={
        onSeek
          ? lang === 'ru'
            ? 'Шкала перемотки звуковой волны'
            : 'Audio waveform seek bar'
          : undefined
      }
      tabIndex={onSeek ? 0 : undefined}
      aria-valuemin={onSeek ? 0 : undefined}
      aria-valuemax={onSeek ? 100 : undefined}
      aria-valuenow={onSeek ? Math.round(progress * 100) : undefined}
      onKeyDown={e => {
        if (!onSeek) return;
        const step = duration > 0 ? 5 / duration : .05;
        const ratios: Record<string, number> = {
          ArrowRight: progress + step, ArrowUp: progress + step, End: 1,
          ArrowLeft: progress - step, ArrowDown: progress - step, Home: 0,
        };
        if (!Object.hasOwn(ratios, e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        onSeek(Math.max(0, Math.min(1, ratios[e.key])));
      }}
      onClick={(e) => {
        if (!onSeek) return;
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        if (!onSeek) return;
        e.stopPropagation();
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        const ratio = computeRatio(e.clientX);
        setHoverRatio(ratio);
        onSeek(ratio);
      }}
      onPointerMove={(e) => {
        if (!onSeek) return;
        const ratio = computeRatio(e.clientX);
        setHoverRatio(ratio);
        if (draggingRef.current) {
          onSeek(ratio);
        }
      }}
      onPointerUp={(e) => {
        if (draggingRef.current) {
          draggingRef.current = false;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }
      }}
      onLostPointerCapture={() => { draggingRef.current = false; setHoverRatio(null); }}
      onPointerLeave={() => {
        if (!draggingRef.current) setHoverRatio(null);
      }}
      className={`relative w-full select-none touch-none ${onSeek ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-gold)]' : ''} ${className}`}
      style={{ height }}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
