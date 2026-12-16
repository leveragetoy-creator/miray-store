import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Mail, Send, Sliders, X } from 'lucide-react';
import { submitOrder } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { Order, StoreSettings } from '../types/store';
import { buildChannelLinks } from '../utils/cartDeals';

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
  const [artistName, setArtistName] = useState(user?.artistName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [socialHandle, setSocialHandle] = useState(user?.socialHandle || '');
  const [contactChannel, setContactChannel] = useState<'telegram' | 'instagram' | 'email'>('telegram');

  const [style, setStyle] = useState('');
  const [bpmMood, setBpmMood] = useState('');
  const [references, setReferences] = useState('');
  const [budget, setBudget] = useState(BUDGET_OPTIONS[1]);
  const [deadline, setDeadline] = useState(DEADLINE_OPTIONS[0]);
  const [notes, setNotes] = useState('');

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
    if (!style.trim()) {
      setError('Please describe the style or vibe you want.');
      return;
    }

    setSubmitting(true);
    try {
      const { order } = await submitOrder({
        type: 'custom_beat',
        artistName,
        email,
        socialHandle,
        contactChannel,
        notes,
        items: [],
        subtotal: 0,
        discount: 0,
        total: 0,
        customBrief: {
          style: style.trim(),
          bpmMood: bpmMood.trim(),
          references: references.trim(),
          budget,
          deadline,
        },
      });
      setConfirmed(order);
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
        `Email: ${confirmed.email}`,
        confirmed.socialHandle ? `Handle: ${confirmed.socialHandle}` : '',
        '',
        `Style / Vibe: ${confirmed.customBrief?.style || style}`,
        confirmed.customBrief?.bpmMood ? `BPM / Mood: ${confirmed.customBrief.bpmMood}` : '',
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
    'w-full rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5 text-sm text-white outline-none focus:border-white/40';

  return (
    <div
      onClick={handleClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-white/10 bg-[#111114] p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close custom beat modal"
          className="absolute right-4 top-4 rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-white">
            <Sliders className="h-5 w-5" />
          </div>
          <div>
            <span className="font-mono-tech text-[10px] tracking-[0.2em] text-zinc-400 uppercase">
              BESPOKE PRODUCTION
            </span>
            <h3 className="font-display text-xl font-bold text-white">Order a Custom Beat</h3>
          </div>
        </div>

        <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
          Want a beat built from scratch around your sound and references? Send your brief below — you’ll get a direct response in DM to lock in the direction and deposit.
        </p>

        {confirmed ? (
          <div className="mt-5 space-y-4 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-5">
            <div>
              <span className="font-mono-tech text-xs font-semibold text-emerald-300">
                BRIEF SENT • #{confirmed.orderCode}
              </span>
              <h4 className="font-display mt-1 text-lg font-bold text-white">
                Inquiry Received!
              </h4>
              <p className="mt-1 text-xs text-zinc-300">
                Your custom beat request has been sent directly to the producer. Message via your preferred channel below to speed up the session.
              </p>
            </div>

            <div className="rounded-xl border border-white/10 bg-black/40 p-3 font-mono-tech text-[11px] text-zinc-300 whitespace-pre-wrap">
              {summaryText}
            </div>

            <div className="grid grid-cols-1 gap-2">
              {links?.telegramUrl && (
                <a
                  href={links.telegramUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200"
                >
                  <Send className="h-3.5 w-3.5" /> Follow Up in Telegram DM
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
                  <ExternalLink className="h-3.5 w-3.5" /> Copy &amp; Open Instagram DM
                </a>
              )}
              {links?.emailUrl && (
                <a
                  href={links.emailUrl}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10"
                >
                  <Mail className="h-3.5 w-3.5" /> Send via Email
                </a>
              )}
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/30 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied Brief!
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy Brief Text
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Artist / Stage Name *
                </label>
                <input
                  required
                  value={artistName}
                  onChange={(e) => setArtistName(e.target.value)}
                  placeholder="Your artist name"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Email *</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="artist@gmail.com"
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  IG / TG Handle
                </label>
                <input
                  value={socialHandle}
                  onChange={(e) => setSocialHandle(e.target.value)}
                  placeholder="@handle"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Preferred DM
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

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Style / Vibe / Artist Type *
              </label>
              <input
                required
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                placeholder="e.g. Playboi Carti / Ken Carson Rage, Dark Synth, Hard 808s"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  BPM / Mood (optional)
                </label>
                <input
                  value={bpmMood}
                  onChange={(e) => setBpmMood(e.target.value)}
                  placeholder="e.g. 150-160 BPM, Dark / Energetic"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Timeline</label>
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
                Reference Tracks (YouTube / Spotify links)
              </label>
              <input
                value={references}
                onChange={(e) => setReferences(e.target.value)}
                placeholder="Paste 1–2 reference URLs or song names"
                className={inputClass}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">Budget Range</label>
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
                Extra Notes (instruments, structure, beat switch, etc.)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any specific details you want in the beat..."
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-white py-3 text-sm font-bold text-zinc-950 transition-all hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Sending Custom Brief...' : 'Submit Custom Beat Request'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
