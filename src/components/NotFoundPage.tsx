import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface NotFoundPageProps {
  onGoHome: () => void;
}

export const NotFoundPage: React.FC<NotFoundPageProps> = ({ onGoHome }) => {
  const { t } = useLanguage();
  return (
    <div className="mx-auto flex min-h-[65vh] max-w-xl flex-col items-center justify-center px-4 text-center">
      <span className="font-mono-tech text-xs font-bold tracking-[0.25em] text-[#cab38b]">
        ERROR {t.notFound.code}
      </span>
      <h1 className="font-display mt-3 text-4xl sm:text-5xl font-bold text-white">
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
