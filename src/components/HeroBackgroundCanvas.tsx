import React, { useEffect, useRef } from 'react';

interface HeroBackgroundCanvasProps {
  enabled?: boolean;
}

/**
 * Subtle dark underground animated Hero Canvas (slow drifting smoke blobs, abstract sound waves,
 * faint #B9FF38 light particles). Automatically falls back to static on reduced-motion or low-end
 * mobile devices and pauses completely when tab is hidden.
 */
export const HeroBackgroundCanvas: React.FC<HeroBackgroundCanvasProps> = ({ enabled = true }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSmallMobile = window.innerWidth < 640;
    const lowHardware =
      typeof navigator !== 'undefined' &&
      'hardwareConcurrency' in navigator &&
      Number(navigator.hardwareConcurrency) <= 2;

    const particles = Array.from({ length: isSmallMobile ? 12 : 28 }, (_, i) => ({
      x: ((i * 137) % 100) / 100,
      y: ((i * 71) % 100) / 100,
      r: i % 5 === 0 ? 1.8 : 1.1,
      vx: ((i % 7) - 3) * 0.00004,
      vy: -0.00004 - (i % 4) * 0.00002,
      lime: i % 4 === 0,
    }));

    let rafId = 0;
    let hidden = document.hidden;

    const drawFrame = (t: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, isSmallMobile ? 1 : 1.5);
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

      // 1. Slow drifting dark smoke & faint acid-lime ambient pockets
      const s1x = cw * (0.22 + Math.sin(t * 0.00018) * 0.06);
      const s1y = ch * (0.35 + Math.cos(t * 0.00014) * 0.08);
      const g1 = ctx.createRadialGradient(s1x, s1y, 10, s1x, s1y, cw * 0.42);
      g1.addColorStop(0, 'rgba(185, 255, 56, 0.048)');
      g1.addColorStop(0.55, 'rgba(24, 28, 22, 0.08)');
      g1.addColorStop(1, 'rgba(7, 7, 9, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, cw, ch);

      const s2x = cw * (0.78 + Math.cos(t * 0.00016) * 0.05);
      const s2y = ch * (0.58 + Math.sin(t * 0.00012) * 0.08);
      const g2 = ctx.createRadialGradient(s2x, s2y, 10, s2x, s2y, cw * 0.38);
      g2.addColorStop(0, 'rgba(255, 255, 255, 0.032)');
      g2.addColorStop(1, 'rgba(7, 7, 9, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, cw, ch);

      // 2. Subtle abstract soundwave lines
      const waveCount = isSmallMobile ? 2 : 3;
      for (let wIdx = 0; wIdx < waveCount; wIdx++) {
        ctx.beginPath();
        ctx.strokeStyle =
          wIdx === 1 ? 'rgba(185, 255, 56, 0.075)' : 'rgba(255, 255, 255, 0.045)';
        ctx.lineWidth = 1;
        const baseY = ch * (0.32 + wIdx * 0.22);
        for (let x = 0; x <= cw; x += 18) {
          const y =
            baseY +
            Math.sin(x * 0.0045 + t * 0.00045 + wIdx * 1.8) * (14 + wIdx * 5) +
            Math.cos(x * 0.009 - t * 0.00028) * 6;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // 3. Sparse light particles
      for (const p of particles) {
        if (!prefersReduced && !lowHardware) {
          p.x = (p.x + p.vx + 1) % 1;
          p.y = (p.y + p.vy + 1) % 1;
        }
        ctx.fillStyle = p.lime ? 'rgba(185, 255, 56, 0.38)' : 'rgba(255, 255, 255, 0.22)';
        ctx.beginPath();
        ctx.arc(p.x * cw, p.y * ch, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    };

    const tick = (t: number) => {
      if (hidden) {
        rafId = 0;
        return;
      }
      drawFrame(t);
      if (!prefersReduced && !lowHardware) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const onVisibility = () => {
      hidden = document.hidden;
      if (!hidden && !rafId && !prefersReduced && !lowHardware) {
        rafId = requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    rafId = requestAnimationFrame(tick);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-95"
    />
  );
};
