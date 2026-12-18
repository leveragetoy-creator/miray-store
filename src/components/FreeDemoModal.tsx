import React, { useEffect, useState } from 'react';
import { Check, Download, Mail, User as UserIcon, X } from 'lucide-react';
import { requestFreeDemo } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { ModalPortal } from './ModalPortal';

interface FreeDemoModalProps {
  beat: Beat | null;
  onClose: () => void;
}

export const FreeDemoModal: React.FC<FreeDemoModalProps> = ({ beat, onClose }) => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  useEffect(() => {
    if (beat) {
      setArtistName(user?.artistName || '');
      setEmail(user?.email || '');
      setMarketingOptIn(false);
      setHoneypot('');
      setError(null);
      setDownloadUrl(null);
    }
  }, [beat, user]);

  if (!beat) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await requestFreeDemo(beat.id, {
        artistName: artistName.trim(),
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
    <ModalPortal isOpen={Boolean(beat)} onClose={onClose} zIndexClass="z-[120]">
      <div
        onClick={onClose}
        className="flex h-[100dvh] w-full items-center justify-center bg-black/82 p-4 backdrop-blur-md"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.demoModal.title}
          onClick={(e) => e.stopPropagation()}
          className="relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-white/12 bg-[#101014] p-6 pb-safe shadow-2xl"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label={t.licensing.closeModal}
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
                {t.demoModal.badge}
              </span>
              <h3 className="font-display truncate text-lg font-bold text-white">{beat.title}</h3>
              <p className="font-mono-tech text-[11px] text-zinc-400">
                {beat.bpm} BPM • {beat.musicalKey}
              </p>
            </div>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-zinc-400">{t.demoModal.subtitle}</p>
          <p className="mt-2 rounded-xl border border-white/10 bg-black/35 px-3 py-2 font-mono-tech text-[10px] text-zinc-300">
            {t.demoModal.termsNote}
          </p>

          {downloadUrl ? (
            <div className="mt-5 space-y-3 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.06] p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-[#B9FF38]">
                <Check className="h-4 w-4" />
                <span>{t.demoModal.readyTitle}</span>
              </div>
              <a
                href={downloadUrl}
                download
                className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl text-xs font-bold"
              >
                <Download className="h-4 w-4" />
                <span>{t.demoModal.downloadNow}</span>
              </a>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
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

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  {t.demoModal.artistNameLabel}
                </label>
                <div className="relative">
                  <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    required
                    value={artistName}
                    onChange={(e) => setArtistName(e.target.value)}
                    placeholder={t.demoModal.artistNamePlaceholder}
                    className="w-full rounded-xl border border-white/10 bg-black/45 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none focus:border-[#B9FF38]/45"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  {t.demoModal.emailLabel}
                </label>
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
                className="btn-accent h-11 w-full rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                {loading ? t.demoModal.downloading : t.demoModal.submit}
              </button>
            </form>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
