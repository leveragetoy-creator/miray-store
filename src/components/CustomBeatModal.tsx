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
  const { t, lang } = useLanguage();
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
    'commerce-field w-full px-3.5 py-2.5 text-sm';

  return (
    <ModalPortal isOpen={isOpen} onClose={handleClose} zIndexClass="z-[120]">
      <div
        onClick={handleClose}
        className="commerce-backdrop flex h-[100dvh] w-full items-end sm:items-center justify-center sm:p-4"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.customModal.title}
          onClick={(e) => e.stopPropagation()}
          className="commerce-dialog relative flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="commerce-heading">
            <div className="flex items-center gap-3">
              <div className="commerce-emblem">
                <Sliders className="h-5 w-5" />
              </div>
              <div>
                <span className="font-mono-tech text-[10px] tracking-[0.2em] text-[var(--gold)] uppercase">
                  {t.customModal.eyebrow}
                </span>
                <h3 className="font-poster text-xl sm:text-2xl">
                  {t.customModal.title}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label={t.licensing.closeModal}
              className="commerce-icon"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable Form */}
          <div className="commerce-scroll flex-1 overflow-y-auto px-5 py-4">
            <p className="text-xs text-[var(--low)] leading-relaxed">{t.customModal.subtitle}</p>

            {confirmed ? (
              <div className="mt-4 space-y-4 commerce-alert p-5">
                <div>
                  <span className="font-mono-tech text-xs font-semibold text-[var(--gold)]">
                    {t.customModal.sentBadge} • #{confirmed.orderCode}
                  </span>
                  <h4 className="font-display mt-1 text-lg font-bold text-[var(--fg)]">
                    {t.customModal.sentTitle}
                  </h4>
                </div>

                <div className="rounded-[var(--radius-control)] border border-[var(--rule)] bg-[var(--bg)] p-3 font-mono-tech text-[11px] text-[var(--fg)] whitespace-pre-wrap">
                  {summaryText}
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {links?.telegramUrl && (
                    <a
                      href={links.telegramUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-accent inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] py-2.5 text-xs font-bold"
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
                      className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-bold text-[var(--fg)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> {t.customModal.followInstagram}
                    </a>
                  )}
                  {links?.emailUrl && (
                    <a
                      href={links.emailUrl}
                      className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-semibold text-[var(--fg)]"
                    >
                      <Mail className="h-3.5 w-3.5" /> {t.customModal.followEmail}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex items-center justify-center gap-2 btn-night-outline py-2.5 text-xs font-semibold text-[var(--fg)]  cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--gold)]" /> {t.customModal.copiedBrief}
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

                <h4 className="ticket-eyebrow">{lang === 'ru' ? 'Контакты' : 'Contact details'}</h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="custombeatmodal-artistName" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.artistLabel}
                    </label>
                    <input
                      id="custombeatmodal-artistName"
                      required
                      value={artistName}
                      onChange={(e) => setArtistName(e.target.value)}
                      placeholder={t.customModal.artistPlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="custombeatmodal-email" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.emailLabel}
                    </label>
                    <input
                      id="custombeatmodal-email"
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
                    <label htmlFor="custombeatmodal-socialHandle" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.handleLabel}
                    </label>
                    <input
                      id="custombeatmodal-socialHandle"
                      value={socialHandle}
                      onChange={(e) => setSocialHandle(e.target.value)}
                      placeholder={t.customModal.handlePlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="custombeatmodal-contactChannel" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.channelLabel}
                    </label>
                    <select
                      id="custombeatmodal-contactChannel"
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

                <h4 className="ticket-eyebrow pt-2">{lang === 'ru' ? 'Звучание и условия' : 'Sound & project details'}</h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="custombeatmodal-genre" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.genreLabel}
                    </label>
                    <input
                      id="custombeatmodal-genre"
                      required
                      value={genre}
                      onChange={(e) => setGenre(e.target.value)}
                      placeholder={t.customModal.genrePlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="custombeatmodal-bpm" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.bpmLabel}
                    </label>
                    <input
                      id="custombeatmodal-bpm"
                      value={bpm}
                      onChange={(e) => setBpm(e.target.value)}
                      placeholder={t.customModal.bpmPlaceholder}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="custombeatmodal-mood" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.moodLabel}
                    </label>
                    <input
                      id="custombeatmodal-mood"
                      value={mood}
                      onChange={(e) => setMood(e.target.value)}
                      placeholder={t.customModal.moodPlaceholder}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="custombeatmodal-budget" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.budgetLabel}
                    </label>
                    <select
                      id="custombeatmodal-budget"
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
                    <label htmlFor="custombeatmodal-deadline" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                      {t.customModal.deadlineLabel}
                    </label>
                    <select
                      id="custombeatmodal-deadline"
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
                  <label htmlFor="custombeatmodal-references" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                    {t.customModal.referencesLabel}
                  </label>
                  <input
                    id="custombeatmodal-references"
                    value={references}
                    onChange={(e) => setReferences(e.target.value)}
                    placeholder={t.customModal.referencesPlaceholder}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="custombeatmodal-notes" className="mb-1 block text-xs font-medium text-[var(--fg)]">
                    {t.customModal.notesLabel}
                  </label>
                  <textarea
                    id="custombeatmodal-notes"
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
            <div className="commerce-actions shrink-0 px-5 py-3.5 pb-safe">
              <button
                type="submit"
                form="custom-beat-form"
                disabled={submitting}
                className="btn-accent h-12 w-full rounded-[var(--radius-control)] text-sm font-bold disabled:opacity-50 cursor-pointer"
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
