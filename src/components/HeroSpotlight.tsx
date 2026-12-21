import React, { useMemo } from 'react';
import { ArrowUpRight, Pause, Play } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat, StoreSettings } from '../types/store';

export type StageMotionPreset = 'velvet' | 'vhs' | 'spotlight' | 'still';

interface HeroSpotlightProps {
  settings: StoreSettings;
  beats: Beat[];
  spotlightBeat: Beat | null;
  searchQuery?: string;
  recentSearches?: string[];
  popularSearches?: string[];
  selectedGenre?: string;
  onSearchChange?: (q: string) => void;
  onCommitSearch?: (q: string) => void;
  onClearRecentSearches?: () => void;
  onSelectGenre?: (genre: string) => void;
  onOpenLicenseModal?: (beat: Beat) => void;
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

export const HeroSpotlight: React.FC<HeroSpotlightProps> = ({
  settings,
  beats,
  spotlightBeat,
  onOpenCustomBeat,
}) => {
  const { currentBeat, isPlaying, currentTime, playBeat, togglePlay } = usePlayer();
  const { lang } = useLanguage();
  const isRu = lang === 'ru';

  const stageMotion: StageMotionPreset = useMemo(() => {
    if (settings.heroAnimationEnabled === false) return 'still';
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('motion');
      if (q === 'velvet' || q === 'vhs' || q === 'spotlight' || q === 'still') {
        return q;
      }
    }
    return 'spotlight';
  }, [settings.heroAnimationEnabled]);

  const handleListenClick = () => {
    if (currentBeat) {
      togglePlay();
      return;
    }
    const target = spotlightBeat || beats[0];
    if (target) {
      playBeat(target, beats);
    } else {
      document.getElementById('full-catalog-list')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const listenLabel = !currentBeat
    ? isRu
      ? 'Слушать биты'
      : 'Play beats'
    : isPlaying
    ? isRu
      ? 'Пауза'
      : 'Pause'
    : isRu
    ? 'Продолжить'
    : 'Resume';

  const customLabel = isRu ? 'Заказать бит' : 'Custom beat';

  return (
    <section
      aria-labelledby="hero-heading"
      data-stage-motion={stageMotion}
      className="miray-stage"
    >
      {/* Background stage portrait (animatronic in gilded frame on burgundy velvet) */}
      <div className="miray-stage-bg" aria-hidden="true" />
      <div className="miray-grain" aria-hidden="true" />
      <div className="miray-spotlight-sweep" aria-hidden="true" />

      {/* VHS Viewfinder overlay (decorative only — never overlaps interactive controls) */}
      <div className="miray-viewfinder" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <span className="miray-rec">
          <b className="miray-rec-dot" />
          <span>REC</span>
        </span>
        <span className="miray-time">SP &nbsp; {formatVhsTimecode(currentTime)}</span>
      </div>

      {/* Main Poster Composition */}
      <div className="mx-auto w-[min(91%,1420px)] sm:w-[min(88%,1420px)] miray-hero">
        <div className="miray-bill">
          <h1 id="hero-heading" className="leading-[0.9]">
            <img
              src="/brand/miray.svg"
              alt="MIRAY"
              width={655}
              height={188}
              className="miray-wordmark"
            />
          </h1>

          <div className="miray-subtitle">
            <span>DARK TRAP</span>
            <i className="miray-subtitle-star" aria-hidden="true">
              ✦
            </i>
            <span>RAGE BEATS</span>
          </div>

          <div className="flex items-center justify-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              data-testid="hero-listen-btn"
              onClick={handleListenClick}
              className="btn-accent inline-flex h-[46px] sm:h-[51px] flex-1 sm:flex-initial sm:min-w-[42%] items-center justify-center gap-2.5 rounded-[4px] px-3 sm:px-6 text-[13px] sm:text-[15px] font-semibold whitespace-nowrap cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-current shrink-0" />
              ) : (
                <Play className="h-4 w-4 fill-current shrink-0" />
              )}
              <span>{listenLabel}</span>
            </button>

            <button
              type="button"
              data-testid="hero-custom-btn"
              onClick={onOpenCustomBeat}
              className="btn-night-outline inline-flex h-[46px] sm:h-[51px] flex-1 sm:flex-initial sm:min-w-[42%] items-center justify-center gap-2 rounded-[4px] px-3 sm:px-6 text-[13px] sm:text-[15px] font-semibold whitespace-nowrap cursor-pointer"
            >
              <span>{customLabel}</span>
              <ArrowUpRight className="h-4 w-4 shrink-0" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
