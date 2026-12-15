import React, { useEffect, useRef, useState } from 'react';

interface WaveformCanvasProps {
  peaks: number[];
  progress: number; // 0 to 1
  isActive?: boolean;
  height?: number;
  barWidth?: number;
  barGap?: number;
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
  onSeek,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const step = barWidth + barGap;
    const barCount = Math.max(12, Math.floor(width / step));
    const safePeaks = peaks && peaks.length > 0 ? peaks : [0.4, 0.7, 0.5, 0.8, 0.3];

    const grad = ctx.createLinearGradient(0, 0, width, 0);
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(1, '#D4D4D8');

    for (let i = 0; i < barCount; i++) {
      const peakIdx = Math.min(
        safePeaks.length - 1,
        Math.floor((i / barCount) * safePeaks.length)
      );
      const amp = Math.max(0.12, Math.min(1, safePeaks[peakIdx] ?? 0.35));
      const barH = Math.max(4, Math.round(amp * (height - 4)));
      const x = i * step;
      const y = Math.round((height - barH) / 2);
      const barRatio = (i + 0.5) / barCount;

      const isPlayed = isActive && barRatio <= progress;
      const isHovered = hoverRatio !== null && barRatio <= hoverRatio;

      if (isPlayed) {
        ctx.fillStyle = grad;
      } else if (isHovered) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      } else {
        ctx.fillStyle = isActive ? 'rgba(255, 255, 255, 0.2)' : 'rgba(255, 255, 255, 0.15)';
      }

      const radius = Math.min(barWidth / 2, 2);
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barH, radius);
      ctx.fill();
    }
  }, [peaks, progress, isActive, hoverRatio, width, height, barWidth, barGap]);

  const computeRatio = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  return (
    <div
      ref={containerRef}
      role={onSeek ? 'slider' : undefined}
      aria-label={onSeek ? 'Audio waveform seek bar' : undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      onClick={(e) => {
        if (!onSeek) return;
        e.stopPropagation();
        onSeek(computeRatio(e.clientX));
      }}
      onMouseMove={(e) => {
        if (!onSeek) return;
        setHoverRatio(computeRatio(e.clientX));
      }}
      onMouseLeave={() => setHoverRatio(null)}
      className={`relative w-full select-none ${onSeek ? 'cursor-pointer' : ''} ${className}`}
      style={{ height }}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
