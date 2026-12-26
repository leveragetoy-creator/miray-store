import React, { useMemo } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat, LicenseKey } from '../types/store';
import { buildTypeBeatCollections } from '../utils/taxonomy';
import { BeatCard } from './BeatCard';
import { BeatCover } from './BeatCover';
import { formatBeatsCount } from '../utils/pluralize';

interface TypeBeatPageProps {
  slug: string;
  allBeats: Beat[];
  onBack: () => void;
  onSelectBeat: (beat: Beat) => void;
  onSelectTag: (tag: string) => void;
  onOpenLicenseModal: (beat: Beat, initialLicenseKey?: LicenseKey) => void;
  onOpenFreeDemo: (beat: Beat) => void;
  onLikesChanged?: (beatId: string, likesCount: number) => void;
}

export const TypeBeatPage: React.FC<TypeBeatPageProps> = ({
  slug,
  allBeats,
  onBack,
  onSelectBeat,
  onSelectTag,
  onOpenLicenseModal,
  onOpenFreeDemo,
  onLikesChanged,
}) => {
  const { t, lang } = useLanguage();
  const { playAll } = usePlayer();

  const collection = useMemo(() => {
    const all = buildTypeBeatCollections(allBeats);
    return all.find((c) => c.slug === slug.toLowerCase()) || null;
  }, [allBeats, slug]);

  if (!collection) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-24 text-center">
        <p className="font-mono-tech text-xs text-[#cab38b] uppercase">404</p>
        <h1 className="font-display mt-2 text-3xl font-bold text-white">{t.notFound.title}</h1>
        <p className="mt-2 text-sm text-zinc-400">{t.notFound.desc}</p>
        <button
          type="button"
          onClick={onBack}
          className="btn-accent mt-6 inline-flex items-center gap-2 rounded-xl px-5 py-3 text-xs font-bold cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{t.beatPage.backToCatalog}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className="mr-library-page mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      style={{
        paddingBottom: 'calc(var(--sticky-player-height, 0px) + 3rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <button
        type="button"
        onClick={onBack}
        className="mb-5 inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#151111] px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:border-white/25 hover:text-white cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>{t.beatPage.backToCatalog}</span>
      </button>

      <div className="mr-artist mr-banner">
        <BeatCover beat={collection.beats[0]} variant="thumb" size={200} alt={collection.title} />
        <div>
          <span>{formatBeatsCount(collection.beatCount, lang)}</span>
          <h1>{collection.title}</h1>
          <p>{lang === 'ru' ? collection.descriptionRu : collection.descriptionEn}</p>
        </div>
        <button type="button" onClick={() => playAll(collection.beats)}
          className="btn-accent inline-flex min-h-12 items-center gap-2 rounded-md px-6 text-sm font-bold cursor-pointer">
          <Play className="h-4 w-4 fill-current" />{t.v3.playCollection}
        </button>
      </div>

      {/* Collection Beats Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {collection.beats.map((beat) => (
          <BeatCard
            key={beat.id}
            beat={beat}
            queue={collection.beats}
            onSelectTag={onSelectTag}
            onOpenLicenseModal={onOpenLicenseModal}
            onOpenBeatPage={onSelectBeat}
            onOpenFreeDemo={onOpenFreeDemo}
            onLikesChanged={onLikesChanged}
          />
        ))}
      </div>
    </div>
  );
};
