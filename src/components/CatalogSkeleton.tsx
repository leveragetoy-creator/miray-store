import { useLanguage } from '../context/LanguageContext';

export const CatalogSkeleton = () => {
  const { lang } = useLanguage();
  return (
    <div role="status" className="mr-loading">
      <span className="sr-only">{lang === 'ru' ? 'Загрузка…' : 'Loading…'}</span>
      <div className="mr-loading-poster" aria-hidden="true">MIRAY</div>
      {Array.from({ length: 5 }, (_, i) => <div key={i} className="mr-loading-line" aria-hidden="true"><i /><i /><i /></div>)}
    </div>
  );
};
