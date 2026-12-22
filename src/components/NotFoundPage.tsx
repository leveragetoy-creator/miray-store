import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface NotFoundPageProps {
  onGoHome: () => void;
}

export const NotFoundPage: React.FC<NotFoundPageProps> = ({ onGoHome }) => {
  const { t } = useLanguage();
  return (
    <div className="missing-track flex min-h-[78vh] flex-col items-start justify-center px-[6%]">
      <span className="font-mono-tech text-xs font-bold tracking-[0.25em] text-[#cab38b]">
        MIRAY &nbsp;/&nbsp; {t.notFound.code}
      </span>
      <h1 className="font-poster mt-3 max-w-[14ch] text-5xl sm:text-7xl text-[#f3e7d5]">
        {t.notFound.title}
      </h1>
      <p className="mt-3 text-sm text-zinc-400">{t.notFound.desc}</p>
      <button
        type="button"
        onClick={onGoHome}
        className="btn-accent mt-7 inline-flex items-center gap-2 rounded-xl px-6 py-3 text-xs font-bold cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>{t.notFound.backHome}</span>
      </button>
    </div>
  );
};
