import React, { useMemo } from 'react';
import { ArrowRight, Play } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat } from '../types/store';
import { localizeMood } from '../utils/licenseI18n';
import { formatBeatsCount } from '../utils/pluralize';
import { buildTypeBeatCollections, type ComputedTypeBeatCollection } from '../utils/taxonomy';
import { BeatCover } from './BeatCover';

import '../library.css';

interface CollectionsSectionProps {
  beats: Beat[];
  onOpenCollection: (slug: string) => void;
  onSelectMood: (mood: string) => void;
}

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

  const { moodCards, showMoodRail } = useMemo(() => {
    const activeBeats = beats.filter((b) => b.status === 'active');
    const map = new Map<string, Beat[]>();
    for (const b of activeBeats) {
      if (!b.mood) continue;
      const key = b.mood.trim();
      if (!key) continue;
      const arr = map.get(key) || [];
      arr.push(b);
      map.set(key, arr);
    }
    const cards = [...map.entries()]
      .filter(([, list]) => list.length > 0)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([mood, list]) => ({ mood, beats: list }));
    // Hide the mood rail when a single mood covers 100% of active beats (no filtering value)
    const narrowsCatalog =
      cards.length > 1 || (cards.length === 1 && cards[0].beats.length < activeBeats.length);
    return { moodCards: cards, showMoodRail: narrowsCatalog };
  }, [beats]);

  if (collections.length === 0 && !showMoodRail) return null;

  return (
    <div className="mr-collections">
      {collections.length > 0 && (
        <section aria-label={t.v3.browseByArtist}>
          <div className="mr-section-head">
            <h2>{t.v3.browseByArtist}</h2>
            <p>{t.v3.browseByArtistSub}</p>
          </div>
          <div className="mr-artist-grid">
            {collections.map((col) => (
              <article key={col.slug} className="mr-artist">
                <BeatCover beat={col.beats[0]} variant="thumb" size={200} alt={col.title} />
                <div>
                  <span>{formatBeatsCount(col.beatCount, lang)}</span>
                  <h3>{col.title}</h3>
                  <p>{lang === 'ru' ? col.descriptionRu : col.descriptionEn}</p>
                </div>
                <div className="mr-artist-actions">
                  <button type="button" onClick={() => onOpenCollection(col.slug)}>
                    {t.v3.viewCollection}<ArrowRight size={16} />
                  </button>
                  <button type="button" className="mr-round-play" onClick={() => playAll(col.beats)}
                    aria-label={`${t.v3.playCollection} · ${col.title}`}><Play size={16} fill="currentColor" /></button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {showMoodRail && (
        <section aria-label={t.v3.browseByMood}>
          <div className="mr-section-head">
            <h2>{t.v3.browseByMood}</h2>
            <p>{t.v3.browseByMoodSub}</p>
          </div>
          <div className="mr-mood-grid">
            {moodCards.map(({ mood, beats: tracks }) => (
              <div key={mood} className="mr-mood">
                <button type="button" onClick={() => onSelectMood(mood)}>
                  <BeatCover beat={tracks[0]} variant="thumb" size={200} alt={localizeMood(mood, lang)} />
                  <span>{localizeMood(mood, lang)}<small>{formatBeatsCount(tracks.length, lang)}</small></span>
                </button>
                <button type="button" className="mr-round-play" onClick={() => playAll(tracks)}
                  aria-label={`${t.v3.playCollection} · ${localizeMood(mood, lang)}`}>
                  <Play size={15} fill="currentColor" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
