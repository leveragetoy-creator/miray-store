import React, { useMemo } from 'react';
import { ArrowRight, Flame, Music2, Play, Sparkles, Waves } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat } from '../types/store';
import { localizeMood } from '../utils/licenseI18n';
import { formatBeatsCount } from '../utils/pluralize';
import { buildTypeBeatCollections, type ComputedTypeBeatCollection } from '../utils/taxonomy';

interface CollectionsSectionProps {
  beats: Beat[];
  onOpenCollection: (slug: string) => void;
  onSelectMood: (mood: string) => void;
}

const MOOD_PATTERNS: Record<string, string> = {
  dark: 'from-zinc-900 via-[#121218] to-black',
  aggressive: 'from-[#1c1114] via-[#121014] to-black',
  melodic: 'from-[#101820] via-[#101016] to-black',
  atmospheric: 'from-[#0f171a] via-[#101015] to-black',
  energetic: 'from-[#171d0e] via-[#111214] to-black',
  emotional: 'from-[#181221] via-[#101015] to-black',
  hard: 'from-[#1c1610] via-[#101014] to-black',
  experimental: 'from-[#111b17] via-[#101015] to-black',
  ambient: 'from-[#0e151c] via-[#0e0e13] to-black',
  sad: 'from-[#12131d] via-[#0d0d12] to-black',
  evil: 'from-[#1e0e12] via-[#0e0d11] to-black',
  hypnotic: 'from-[#131910] via-[#101015] to-black',
  futuristic: 'from-[#0e1918] via-[#101014] to-black',
};

export const CollectionsSection: React.FC<CollectionsSectionProps> = ({
  beats,
  onOpenCollection,
  onSelectMood,
}) => {
  const { t, lang } = useLanguage();
  const { playAll } = usePlayer();

  const collections: ComputedTypeBeatCollection[] = useMemo(
    () => buildTypeBeatCollections(beats),
    [beats]
  );

  const moodCards = useMemo(() => {
    const map = new Map<string, Beat[]>();
    for (const b of beats) {
      if (b.status !== 'active' || !b.mood) continue;
      const key = b.mood.trim();
      const arr = map.get(key) || [];
      arr.push(b);
      map.set(key, arr);
    }
    return [...map.entries()]
      .filter(([, list]) => list.length > 0)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([mood, list]) => ({ mood, beats: list }));
  }, [beats]);

  if (collections.length === 0 && moodCards.length === 0) return null;

  return (
    <div className="space-y-10">
      {/* 10. Type Beat Collections (Browse by Artist Sound) — ONLY real non-empty collections */}
      {collections.length > 0 && (
        <section aria-label={t.v3.browseByArtist}>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[#B9FF38] uppercase">
                TYPE BEAT COLLECTIONS
              </span>
              <h2 className="font-display mt-0.5 text-xl sm:text-2xl font-bold text-white">
                {t.v3.browseByArtist}
              </h2>
              <p className="mt-1 text-xs text-zinc-400 max-w-2xl">{t.v3.browseByArtistSub}</p>
            </div>
          </div>

          <div className="flex gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:overflow-visible no-scrollbar">
            {collections.map((col) => (
              <div
                key={col.slug}
                className="group relative min-w-[270px] sm:min-w-0 snap-start overflow-hidden rounded-2xl border border-white/[0.09] bg-[#101014] p-4 transition-all hover:border-[#B9FF38]/40"
              >
                {/* Original abstract typographic mini-cover */}
                <div className="relative mb-3.5 flex h-28 items-end justify-between overflow-hidden rounded-xl border border-white/10 bg-[#09090C] p-3.5">
                  <div
                    className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full opacity-20 blur-2xl"
                    style={{ background: col.accentHue }}
                  />
                  <div className="pointer-events-none absolute right-3 top-2.5 font-display text-4xl font-black tracking-tighter text-white/[0.06] select-none uppercase">
                    {col.artistName}
                  </div>
                  <div className="relative z-10">
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#B9FF38]/30 bg-[#B9FF38]/10 px-2 py-0.5 font-mono-tech text-[10px] font-bold text-[#B9FF38]">
                      <Sparkles className="h-2.5 w-2.5" />
                      {formatBeatsCount(col.beatCount, lang)}
                    </span>
                    <h3 className="font-display mt-1.5 text-lg font-bold text-white leading-tight">
                      {col.title}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => playAll(col.beats)}
                    aria-label={`${t.v3.playCollection}: ${col.title}`}
                    className="relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#B9FF38] text-[#070709] shadow-lg transition-transform hover:scale-105 cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current translate-x-0.5" />
                  </button>
                </div>

                <p className="line-clamp-2 text-xs text-zinc-400">
                  {lang === 'ru' ? col.descriptionRu : col.descriptionEn}
                </p>

                <button
                  type="button"
                  onClick={() => onOpenCollection(col.slug)}
                  className="mt-3.5 inline-flex items-center gap-1.5 text-xs font-bold text-zinc-200 hover:text-[#B9FF38] transition-colors cursor-pointer"
                >
                  <span>{t.v3.viewCollection}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 11. Browse by Mood — Horizontal compact card carousel (only non-empty moods) */}
      {moodCards.length > 0 && (
        <section aria-label={t.v3.browseByMood}>
          <div className="mb-4">
            <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[#B9FF38] uppercase">
              VIBE & ATMOSPHERE
            </span>
            <h2 className="font-display mt-0.5 text-xl sm:text-2xl font-bold text-white">
              {t.v3.browseByMood}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">{t.v3.browseByMoodSub}</p>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar">
            {moodCards.map(({ mood, beats: moodBeats }, idx) => {
              const grad = MOOD_PATTERNS[mood.toLowerCase()] || 'from-zinc-900 via-[#101014] to-black';
              const Icon = idx % 3 === 0 ? Flame : idx % 3 === 1 ? Waves : Music2;
              return (
                <div
                  key={mood}
                  onClick={() => onSelectMood(mood)}
                  className={`group relative flex min-w-[185px] sm:min-w-[205px] shrink-0 snap-start flex-col justify-between overflow-hidden rounded-2xl border border-white/[0.09] bg-gradient-to-br ${grad} p-4 cursor-pointer transition-all hover:border-[#B9FF38]/40`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-[#B9FF38]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        playAll(moodBeats);
                      }}
                      aria-label={`${t.v3.playCollection}: ${mood}`}
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white hover:bg-[#B9FF38] hover:text-[#070709] hover:border-[#B9FF38] transition-colors cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 fill-current translate-x-0.5" />
                    </button>
                  </div>
                  <div className="mt-5">
                    <p className="font-display text-base font-bold text-white group-hover:text-[#B9FF38] transition-colors">
                      {localizeMood(mood, lang)}
                    </p>
                    <p className="font-mono-tech text-[11px] text-zinc-400">
                      {formatBeatsCount(moodBeats.length, lang)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
