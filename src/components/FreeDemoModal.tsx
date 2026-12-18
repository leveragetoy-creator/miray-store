import React, { useEffect, useState } from 'react';
import { Check, Download, Mail, X } from 'lucide-react';
import { requestFreeDemo } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';

interface FreeDemoModalProps {
  beat: Beat | null;
  onClose: () => void;
}

export const FreeDemoModal: React.FC<FreeDemoModalProps> = ({ beat, onClose }) => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [email, setEmail] = useState(user?.email || '');
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  useEffect(() => {
    if (beat) {
      setEmail(user?.email || '');
      setMarketingOptIn(false);
      setHoneypot('');
      setError(null);
      setDownloadUrl(null);
    }
  }, [beat, user]);

  useEffect(() => {
    if (!beat) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [beat, onClose]);

  if (!beat) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await requestFreeDemo(beat.id, {
        email: email.trim(),
        marketingOptIn,
        website: honeypot,
      });
      setDownloadUrl(res.downloadUrl);
      showToast(t.demoModal.readyTitle, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock demo');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md rounded-3xl border border-white/10 bg-[#101014] p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3.5 pr-8">
          <img
            src={beat.coverUrl}
            alt={beat.title}
            className="h-14 w-14 rounded-xl border border-white/10 object-cover"
          />
          <div className="min-w-0">
            <span className="font-mono-tech text-[10px] font-semibold tracking-[0.16em] text-[#B9FF38] uppercase">
              FREE TAGGED DEMO
            </span>
            <h3 className="font-display truncate text-lg font-bold text-white">{beat.title}</h3>
            <p className="font-mono-tech text-[11px] text-zinc-400">
              {beat.bpm} BPM • {beat.musicalKey}
            </p>
          </div>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-zinc-400">{t.demoModal.subtitle}</p>

        {downloadUrl ? (
          <div className="mt-5 space-y-3 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.06] p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-[#B9FF38]">
              <Check className="h-4 w-4" />
              <span>{t.demoModal.readyTitle}</span>
            </div>
            <a
              href={downloadUrl}
              download
              className="btn-accent inline-flex w-full items-center justify-center gap-2 rounded-xl py-3 text-xs font-bold"
            >
              <Download className="h-4 w-4" />
              <span>{t.demoModal.downloadNow}</span>
            </a>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <input
              type="text"
              name="website"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              className="hidden"
              aria-hidden="true"
            />

            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.demoModal.emailPlaceholder}
                className="w-full rounded-xl border border-white/10 bg-black/45 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none focus:border-[#B9FF38]/45"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-0.5 accent-[#B9FF38]"
              />
              <span>{t.demoModal.optIn}</span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="btn-accent w-full rounded-xl py-3 text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {loading ? t.demoModal.downloading : t.demoModal.submit}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
