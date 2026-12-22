import React, { useMemo } from 'react';
import { ArrowRight, Play } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePlayer } from '../context/PlayerContext';
import type { Beat } from '../types/store';
import { localizeMood } from '../utils/licenseI18n';
import { formatBeatsCount } from '../utils/pluralize';
import { buildTypeBeatCollections, type ComputedTypeBeatCollection } from '../utils/taxonomy';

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
                <img src={col.beats[0]?.coverUrl} alt="" loading="lazy" decoding="async" />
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

      {moodCards.length > 0 && (
        <section aria-label={t.v3.browseByMood}>
          <div className="mr-section-head">
            <h2>{t.v3.browseByMood}</h2>
            <p>{t.v3.browseByMoodSub}</p>
          </div>
          <div className="mr-mood-grid">
            {moodCards.map(({ mood, beats: tracks }) => (
              <div key={mood} className="mr-mood">
                <button type="button" onClick={() => onSelectMood(mood)}>
                  <img src={tracks[0].coverUrl} alt="" loading="lazy" decoding="async" />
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
