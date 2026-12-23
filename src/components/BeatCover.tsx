import React, { useEffect, useState } from 'react';
import type { Beat } from '../types/store';
import '../covers.css';

export const COVER_FALLBACK_URL = '/covers-ah/v1/fallback.webp?v=ah2';

export type BeatCoverVariant = 'thumb' | 'card' | 'detail' | 'player';

export type BeatCoverSource = Pick<
  Beat,
  | 'id'
  | 'title'
  | 'coverUrl'
  | 'displayCoverUrl'
  | 'coverThumbUrl'
  | 'coverBakedTypography'
  | 'coverCatalogNo'
  | 'coverGrade'
>;

export function resolveBeatImageSrc(
  beat: Partial<BeatCoverSource> | null | undefined,
  variant: BeatCoverVariant = 'thumb'
): string {
  if (!beat) return COVER_FALLBACK_URL;
  if (variant === 'thumb') {
    return beat.coverThumbUrl || beat.displayCoverUrl || beat.coverUrl || COVER_FALLBACK_URL;
  }
  return beat.displayCoverUrl || beat.coverUrl || beat.coverThumbUrl || COVER_FALLBACK_URL;
}

interface BeatCoverProps {
  beat: Partial<BeatCoverSource> | null | undefined;
  variant?: BeatCoverVariant;
  size?: number;
  eager?: boolean;
  hasTopLeftStamp?: boolean;
  className?: string;
  alt?: string;
  draggable?: boolean;
}

export const BeatCover: React.FC<BeatCoverProps> = ({
  beat,
  variant = 'thumb',
  size,
  eager = false,
  hasTopLeftStamp = false,
  className = '',
  alt = '',
  draggable = false,
}) => {
  const targetSrc = resolveBeatImageSrc(beat, variant);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [targetSrc]);

  const effectiveSrc = failedSrc === targetSrc ? COVER_FALLBACK_URL : targetSrc;
  const baked = beat?.coverBakedTypography !== false;
  const showOverlay = variant !== 'thumb' && !baked && Boolean(beat?.title);
  const titleText = String(beat?.title || '').trim();
  const lenBucket =
    titleText.length <= 7 ? 'short' : titleText.length <= 14 ? 'med' : 'long';
  const serial = beat?.coverCatalogNo ? `MR / ${beat.coverCatalogNo}` : 'MIRAY';
  const defaultSize = variant === 'thumb' ? 200 : 624;
  const imgSize = size || defaultSize;

  return (
    <span
      className={`mr-ah-cover mr-ah-cover--${variant}${
        hasTopLeftStamp ? ' mr-ah-cover--has-stamp' : ''
      }${className ? ` ${className}` : ''}`}
      data-baked={baked ? 'true' : 'false'}
      data-grade={String(beat?.coverGrade ?? 0)}
    >
      <img
        src={effectiveSrc}
        alt={alt}
        width={imgSize}
        height={imgSize}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        draggable={draggable}
        onError={() => {
          if (effectiveSrc !== COVER_FALLBACK_URL) {
            setFailedSrc(targetSrc);
          }
        }}
      />
      {showOverlay && (
        <span className="mr-ah-overlay" aria-hidden="true">
          <span className="mr-ah-top">
            <span className="mr-ah-serial">
              <span className="mr-ah-dot" />
              {serial}
            </span>
          </span>
          <span className="mr-ah-bottom">
            <span className="mr-ah-title" data-len={lenBucket}>
              {titleText}
            </span>
            <svg className="mr-ah-mark" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8.4 2.2c-1.1 0-1.9 1.3-1.8 3.2.1 1.7.7 3.7 1.5 5.1-1.9.8-3.1 2.5-3.1 4.5 0 3.1 3.1 5.6 7 5.6s7-2.5 7-5.6c0-2-1.2-3.7-3.1-4.5.8-1.4 1.4-3.4 1.5-5.1.1-1.9-.7-3.2-1.8-3.2-1.2 0-2.3 1.7-2.9 4.5-.2 1-.4 1.9-.7 2.5-.3-.6-.5-1.5-.7-2.5-.6-2.8-1.7-4.5-2.9-4.5zm1.1 11.4a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5zm5 0a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5z" />
            </svg>
          </span>
        </span>
      )}
    </span>
  );
};
