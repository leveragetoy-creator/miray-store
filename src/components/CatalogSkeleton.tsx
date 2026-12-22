import { useLanguage } from '../context/LanguageContext';

interface CatalogSkeletonProps {
  label?: string;
}

/**
 * Compact After Hours route status used ONLY for lazy-loaded internal routes (<Suspense>).
 * Never renders legacy grey bars or duplicates the first-frame Playhead SVG IDs.
 */
export const CatalogSkeleton = ({ label }: CatalogSkeletonProps) => {
  const { lang } = useLanguage();
  const text = label || (lang === 'ru' ? 'Загрузка раздела…' : 'Loading section…');
  return (
    <div role="status" aria-live="polite" className="mr-route-status">
      <span aria-hidden="true" className="mr-route-led" />
      <span>{text}</span>
    </div>
  );
};
