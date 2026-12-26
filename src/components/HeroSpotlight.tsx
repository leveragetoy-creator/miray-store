import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Film, Pause, Play, SkipBack, SkipForward, Sparkles, CirclePause } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat } from '../types/store';

import type { useMotion } from '../utils/useMotion';
import '../stage.css';

export type StageMotionPreset = 'velvet' | 'vhs' | 'spotlight' | 'still';

interface HeroSpotlightProps {
  motion: ReturnType<typeof useMotion>;
  beats: Beat[];
  spotlightBeat: Beat | null;
  onOpenCustomBeat: () => void;
  onOpenBeatPage?: (beat: Beat) => void;
}

function formatVhsTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

// Draw dust in the projection beam at a capped frame rate. Sleep outside the viewport.
function ProjectionDust({ analyser }: { analyser: AnalyserNode | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sound = useRef(analyser);
  useEffect(() => { sound.current = analyser; }, [analyser]);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx || !('IntersectionObserver' in window)) return;
    const desk = canvas.parentElement?.querySelector<HTMLElement>('.booth-studio');
    const bins = new Float32Array(3);
    let visible = false, frame = 0, last = 0;
    let level = -1;
    const specks = Array.from({ length: 60 }, () => ({
      x: Math.random(), y: Math.random(), depth: 0.3 + Math.random() ** 2,
      phase: 6.28 * Math.random(),
    }));
    const resize = new ResizeObserver(() => {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
    });
    resize.observe(canvas);
    function draw(time: number) {
      frame = requestAnimationFrame(draw);
      if (time - last < 1000 / 24) return;
      last = time;
      const t = time / 1000;
      // Reuse the player's analyser. Do not mount another Web Audio graph.
      if (sound.current && desk) {
        // Float bins preserve headroom above the analyser's default byte ceiling.
        sound.current.getFloatFrequencyData(bins);
        const bassDb = Math.max(bins[0], bins[1], bins[2]);
        const signal = Math.max(0, Math.min(1, Math.round(bassDb + 52) / 42));
        if (signal !== level) {
          desk.style.setProperty('--signal', String(signal));
          level = signal;
        }
      } else if (level !== -1) {
        desk?.style.removeProperty('--signal');
        level = -1;
      }
      const { width, height } = canvas;
      ctx!.clearRect(0, 0, width, height);
      ctx!.fillStyle = '#ffdda3';
      for (const { x, y, depth, phase } of specks) {
        const rise = (y + t * 0.021 * depth) % 1;
        const drift = Math.sin(t * 0.6 + phase) * 13 + 36 * rise;
        ctx!.globalAlpha = (.22 + .18 * Math.sin(t * .93 + phase)) * Math.sin(rise * Math.PI);
        ctx!.beginPath();
        ctx!.arc(x * width + drift, (1 - rise) * height, depth * 1.35, 0, Math.PI * 2);
        ctx!.fill();
      }
    }
    function sync() {
      cancelAnimationFrame(frame);
      if (visible && !document.hidden) frame = requestAnimationFrame(draw);
    }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      desk?.style.removeProperty('--signal');
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="booth-dust" />;
}

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  beats, spotlightBeat, onOpenCustomBeat, onOpenBeatPage, motion,
}) => {
  const { currentBeat, isPlaying, currentTime, playBeat, togglePlay, next, prev, analyserNode } = usePlayer();
  const { lang } = useLanguage();
  const ru = lang === 'ru';
  const [sideB, setSideB] = useState(false);
  const target = currentBeat || spotlightBeat || beats[0];
  const preset: StageMotionPreset = !motion.active ? 'still' :
    motion.preset === 'velvet' || motion.preset === 'vhs' ? motion.preset : 'spotlight';

  const play = () => {
    if (currentBeat) togglePlay();
    else if (target) playBeat(target, beats);
    else document.getElementById('catalog')?.scrollIntoView();
  };
  function skip(step: number) {
    if (currentBeat) return step > 0 ? next() : prev();
    const index = beats.findIndex(beat => beat.id === target?.id);
    playBeat(beats[(index + step + beats.length) % beats.length], beats);
  }

  const listen = !currentBeat ? (ru ? 'Слушать биты' : 'Play beats') :
    isPlaying ? (ru ? 'Пауза' : 'Pause') : (ru ? 'Продолжить' : 'Resume');
  const sceneLabel = ru ? 'Сменить сцену' : 'Switch scene';
  const motionLabel = motion.active ? (ru ? 'Выключить анимации' : 'Turn off motion') :
    (ru ? 'Включить анимации' : 'Turn on motion');

  return (
    <section aria-labelledby="hero-heading" data-stage-motion={preset} className="miray-stage"
      data-playing={isPlaying} data-scene={sideB ? 'portrait' : 'studio'}>
      <div className="booth-art" aria-hidden="true">
        <div className="miray-stage-bg" />
        <div className="booth-studio">
          <i /><i />
          <span className="booth-reel" /><span className="booth-reel" />
          <b className="booth-meter" /><b className="booth-meter" />
        </div>
        <div className="booth-light" />
        {motion.active && <ProjectionDust analyser={isPlaying && !sideB ? analyserNode : null} />}
        <div className="booth-scan" />
      </div>
      <div className="booth-frame" aria-hidden="true">
        <span><i /> {isPlaying ? 'PLAY' : 'SP'} &nbsp;{formatVhsTimecode(currentTime)}</span>
      </div>
      <div className="booth-tools">
        <button type="button" onClick={() => setSideB(!sideB)} aria-label={sceneLabel}
          title={sceneLabel} data-testid="stage-scene">
          <Film size={15} /> <span>{sideB ? '02' : '01'} / 02</span>
        </button>
        {motion.canAnimate && (
          <button type="button" onClick={motion.toggle} title={motionLabel} aria-label={motionLabel}
            data-testid="stage-motion">
            {motion.active ? <CirclePause size={17} /> : <Sparkles size={17} />}
          </button>
        )}
      </div>
      <div className="booth-wrap">
        <div className="booth-copy">
          <h1 id="hero-heading">
            <span className="sr-only">{ru ? 'MIRAY — Магазин битов' : 'MIRAY — Official Beat Store'}</span>
            <img src="/brand/miray.svg" alt="" width="655" height="188" />
          </h1>
          <div className="booth-actions">
            <button type="button" data-testid="hero-listen-btn" className="btn-accent" onClick={play}>
              {isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              {listen}
            </button>
            <button type="button" data-testid="hero-custom-btn" className="btn-night-outline" onClick={onOpenCustomBeat}>
              {ru ? 'Заказать бит' : 'Custom beat'} <ArrowUpRight size={17} />
            </button>
          </div>
          {target && (
            <div className="booth-cue">
              <button type="button" data-testid="hero-prev" onClick={() => skip(-1)}
                disabled={beats.length < 2} aria-label={ru ? 'Предыдущий бит' : 'Previous beat'}>
                <SkipBack size={14} fill="currentColor" />
              </button>
              <button type="button" className="booth-track" title={target.title} onClick={() => onOpenBeatPage?.(target)}>
                <span aria-hidden="true" className="booth-vu"><i /><i /><i /><i /><i /></span>
                <strong key={target.id}>{target.title}</strong>
                {target.bpm > 0 && <span>{target.bpm} BPM</span>}
                {target.musicalKey && <span>{target.musicalKey}</span>}
              </button>
              <button type="button" data-testid="hero-next" onClick={() => skip(1)}
                disabled={beats.length < 2} aria-label={ru ? 'Следующий бит' : 'Next beat'}>
                <SkipForward size={14} fill="currentColor" />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
