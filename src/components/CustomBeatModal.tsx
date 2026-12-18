import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Mail, Send, Sliders, X } from 'lucide-react';
import { submitOrder } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { Order, StoreSettings } from '../types/store';
import { buildChannelLinks } from '../utils/cartDeals';
import { ModalPortal } from './ModalPortal';

interface CustomBeatModalProps {
  isOpen: boolean;
  settings: StoreSettings;
  onClose: () => void;
}

const BUDGET_OPTIONS = [
  '$150 – $250 (Custom Lease + WAV/Stems)',
  '$250 – $500 (Custom Exclusive)',
  '$500+ (Priority Exclusive + Full Trackout)',
  'Open / Let’s Discuss',
];

const DEADLINE_OPTIONS = [
  'Standard (3–5 days)',
  'Fast (48 hours)',
  'Rush (24 hours)',
  'Flexible / No rush',
];

export const CustomBeatModal: React.FC<CustomBeatModalProps> = ({
  isOpen,
  settings,
  onClose,
}) => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { showToast } = useToast();

  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [contactChannel, setContactChannel] = useState<'telegram' | 'instagram' | 'email'>('telegram');

  const [genre, setGenre] = useState('Dark Trap');
  const [bpm, setBpm] = useState('');
  const [mood, setMood] = useState('');
  const [references, setReferences] = useState('');
  const [budget, setBudget] = useState(BUDGET_OPTIONS[1]);
  const [deadline, setDeadline] = useState(DEADLINE_OPTIONS[0]);
  const [notes, setNotes] = useState('');
  const [honeypot, setHoneypot] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<Order | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (user) {
      setArtistName((prev) => prev || user.artistName);
      setEmail((prev) => prev || user.email);
      setSocialHandle((prev) => prev || user.socialHandle || '');
    }
  }, [user]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!artistName.trim() || (!email.trim() && !socialHandle.trim())) {
      setError(`${t.customModal.artistLabel} & ${t.customModal.emailLabel}`);
      return;
    }

    setSubmitting(true);
    try {
      const safeEmail =
        email.trim() ||
        `${socialHandle.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'artist'}@telegram.miray`;
      const { order } = await submitOrder({
        type: 'custom_beat',
        artistName: artistName.trim(),
        email: safeEmail,
        socialHandle: socialHandle.trim(),
        contactChannel,
        notes: notes.trim(),
        items: [],
        subtotal: 0,
        discount: 0,
        total: 0,
        website: honeypot,
        idempotencyKey: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        customBrief: {
          style: genre.trim(),
          genre: genre.trim(),
          bpm: bpm.trim(),
          mood: mood.trim(),
          bpmMood: [bpm.trim(), mood.trim()].filter(Boolean).join(' • '),
          references: references.trim(),
          budget,
          deadline,
        },
      });
      setConfirmed(order);
      showToast(t.customModal.sentToast, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit custom beat inquiry.');
    } finally {
      setSubmitting(false);
    }
  };

  const summaryText = confirmed
    ? [
        `🎛️ CUSTOM BEAT INQUIRY — ${settings.storeName}`,
        `Ref: #${confirmed.orderCode}`,
        `Artist: ${confirmed.artistName}`,
        confirmed.email ? `Email: ${confirmed.email}` : '',
        confirmed.socialHandle ? `Handle: ${confirmed.socialHandle}` : '',
        '',
        `Genre / Style: ${confirmed.customBrief?.genre || confirmed.customBrief?.style || genre}`,
        confirmed.customBrief?.bpm ? `BPM: ${confirmed.customBrief.bpm}` : '',
        confirmed.customBrief?.mood ? `Mood: ${confirmed.customBrief.mood}` : '',
        confirmed.customBrief?.budget ? `Budget: ${confirmed.customBrief.budget}` : '',
        confirmed.customBrief?.deadline ? `Deadline: ${confirmed.customBrief.deadline}` : '',
        confirmed.customBrief?.references ? `References: ${confirmed.customBrief.references}` : '',
        confirmed.notes ? `Notes: ${confirmed.notes}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const links = confirmed ? buildChannelLinks(settings, summaryText) : null;

  const handleCopy = () => {
    navigator.clipboard?.writeText(summaryText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleClose = () => {
    setConfirmed(null);
    setError(null);
    onClose();
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#B9FF38]/45';

  return (
    <ModalPortal isOpen={isOpen} onClose={handleClose} zIndexClass="z-[120]">
      <div
        onClick={handleClose}
        className="flex h-[100dvh] w-full items-end sm:items-center justify-center bg-black/82 sm:p-4 backdrop-blur-md"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.customModal.title}
          onClick={(e) => e.stopPropagation()}
          className="relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border border-white/12 bg-[#101014] shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-4 shrink-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#B9FF38]/25 bg-[#B9FF38]/10 text-[#B9FF38]">
                <Sliders className="h-5 w-5" />
              </div>
              <div>
                <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[#B9FF38] uppercase">
                  {t.customModal.eyebrow}
                </span>
                <h3 className="font-display text-lg sm:text-xl font-bold text-white">
                  {t.customModal.title}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.licensing.closeModal}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable Form */}
          <div className="flex-1 overflow-y-auto px-5 py-4">
            <p className="text-xs text-zinc-400 leading-relaxed">{t.customModal.subtitle}</p>

            {confirmed ? (
              <div className="mt-4 space-y-4 rounded-2xl border border-[#B9FF38]/35 bg-[#B9FF38]/[0.05] p-5">
                <div>
                  <span className="font-mono-tech text-xs font-semibold text-[#B9FF38]">
                    {t.customModal.sentBadge} • #{confirmed.orderCode}
                  </span>
                  <h4 className="font-display mt-1 text-lg font-bold text-white">
                    {t.customModal.sentTitle}
                  </h4>
                </div>

                <div className="rounded-xl border border-white/10 bg-black/45 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
                  {summaryText}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {links?.telegramUrl && (
                    <a
                      href={links.telegramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-accent inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold"
                    >
                      <Send className="h-3.5 w-3.5" /> {t.customModal.followTelegram}
                    </a>
                  )}
                  {links?.instagramUrl && (
                    <a
                      href={links.instagramUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={handleCopy}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 py-2.5 text-xs font-bold text-white hover:bg-white/20"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> {t.customModal.followInstagram}
                    </a>
                  )}
                  {links?.emailUrl && (
                    <a
                      href={links.emailUrl}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                    >
                      <Mail className="h-3.5 w-3.5" /> {t.customModal.followEmail}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/30 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#B9FF38]" /> {t.customModal.copiedBrief}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> {t.customModal.copyBrief}
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <form id="custom-beat-form" onSubmit={handleSubmit} className="mt-4 space-y-3">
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

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.artistLabel}
                    </label>
                    <input
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      placeholder={t.customModal.artistPlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.emailLabel}
                    </label>
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.customModal.emailPlaceholder}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.handleLabel}
                    </label>
                    <input
                      value={socialHandle}
                      onChange={(e) => setSocialHandle(e.target.value)}
                      placeholder={t.customModal.handlePlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.channelLabel}
                    </label>
                    <select
                      value={contactChannel}
                      onChange={(e) =>
                        setContactChannel(e.target.value as 'telegram' | 'instagram' | 'email')
                      }
                      className={`${inputClass} cursor-pointer`}
                    >
                      <option value="telegram">Telegram DM</option>
                      <option value="instagram">Instagram DM</option>
                      <option value="email">Email</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.genreLabel}
                    </label>
                    <input
                      required
                      value={genre}
                      onChange={(e) => setGenre(e.target.value)}
                      placeholder={t.customModal.genrePlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.bpmLabel}
                    </label>
                    <input
                      value={bpm}
                      onChange={(e) => setBpm(e.target.value)}
                      placeholder={t.customModal.bpmPlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.moodLabel}
                    </label>
                    <input
                      value={mood}
                      onChange={(e) => setMood(e.target.value)}
                      placeholder={t.customModal.moodPlaceholder}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.budgetLabel}
                    </label>
                    <select
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className={`${inputClass} cursor-pointer`}
                    >
                      {BUDGET_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-zinc-300">
                      {t.customModal.deadlineLabel}
                    </label>
                    <select
                      value={deadline}
                      onChange={(e) => setDeadline(e.target.value)}
                      className={`${inputClass} cursor-pointer`}
                    >
                      {DEADLINE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.customModal.referencesLabel}
                  </label>
                  <input
                    value={references}
                    onChange={(e) => setReferences(e.target.value)}
                    placeholder={t.customModal.referencesPlaceholder}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-300">
                    {t.customModal.notesLabel}
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={t.customModal.notesPlaceholder}
                    className={inputClass}
                  />
                </div>
              </form>
            )}
          </div>

          {!confirmed && (
            <div className="shrink-0 border-t border-white/10 bg-[#0D0D11] px-5 py-3.5 pb-safe">
              <button
                type="submit"
                form="custom-beat-form"
                disabled={submitting}
                className="btn-accent h-12 w-full rounded-xl text-sm font-bold disabled:opacity-50 cursor-pointer"
              >
                {submitting ? t.customModal.submitting : t.customModal.submit}
              </button>
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
