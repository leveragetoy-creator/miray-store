import React, { useEffect, useState } from 'react';
import { Check, Download, Mail, User as UserIcon, X } from 'lucide-react';
import { requestFreeDemo } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { Beat } from '../types/store';
import { BeatCover } from './BeatCover';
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
        className="commerce-backdrop flex h-[100dvh] w-full items-center justify-center p-4"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.demoModal.title}
          onClick={(e) => e.stopPropagation()}
          className="commerce-dialog commerce-demo relative max-h-[90dvh] w-full max-w-md overflow-y-auto p-6 pb-safe"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label={t.licensing.closeModal}
            className="absolute right-4 top-4 commerce-icon"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="flex items-center gap-3.5 pr-8 pb-4 border-b border-dashed border-[var(--border-strong)]">
            <span className="mr-ah-box mr-ah-box--56 border border-[var(--rule)]">
              <BeatCover
                beat={beat}
                variant="thumb"
                size={56}
                eager
                alt={beat.title}
              />
            </span>
            <div className="min-w-0 flex-1">
              <span className="font-mono-tech text-[10px] font-semibold tracking-[0.16em] text-[var(--gold)] uppercase">
                {t.demoModal.badge}
              </span>
              <h3 className="font-poster truncate text-2xl">{beat.title}</h3>
              <p className="font-mono-tech text-[11px] text-[var(--low)]">
                {beat.bpm} BPM • {beat.musicalKey}
              </p>
            </div>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-[var(--low)]">{t.demoModal.subtitle}</p>
          <p className="cart-delivery mt-3">
            {t.demoModal.termsNote}
          </p>

          {downloadUrl ? (
            <div className="mt-5 space-y-3 commerce-alert p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--gold)]">
                <Check className="h-4 w-4" />
                <span>{t.demoModal.readyTitle}</span>
              </div>
              <a
                href={downloadUrl}
                download
                className="btn-accent inline-flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] text-xs font-bold"
              >
                <Download className="h-4 w-4" />
                <span>{t.demoModal.downloadNow}</span>
              </a>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
              {error && (
                <div role="alert" className="commerce-error">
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
                <label htmlFor="freedemomodal-artistName" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                  {t.demoModal.artistNameLabel}
                </label>
                <div className="relative">
                  <UserIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--low)]" />
                  <input
                    id="freedemomodal-artistName"
                    type="text"
                    required
                    value={artistName}
                    onChange={(e) => setArtistName(e.target.value)}
                    placeholder={t.demoModal.artistNamePlaceholder}
                    className="commerce-field w-full py-2.5 pl-10 pr-3.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="freedemomodal-email" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                  {t.demoModal.emailLabel}
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--low)]" />
                  <input
                    id="freedemomodal-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.demoModal.emailPlaceholder}
                    className="commerce-field w-full py-2.5 pl-10 pr-3.5 text-sm"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-[var(--low)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={marketingOptIn}
                  onChange={(e) => setMarketingOptIn(e.target.checked)}
                  className="mt-0.5 accent-[var(--red)]"
                />
                <span>{t.demoModal.optIn}</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="btn-accent h-11 w-full rounded-[var(--radius-control)] text-xs font-bold disabled:opacity-50 cursor-pointer"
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
