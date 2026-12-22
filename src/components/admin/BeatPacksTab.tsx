import React, { useMemo, useState } from 'react';
import { Check, Edit3, Eye, EyeOff, Layers, Plus, Search, Trash2 } from 'lucide-react';
import { createAdminPack, deleteAdminPack, updateAdminPack } from '../../api/client';
import type { Beat, BeatPack, LicenseKey } from '../../types/store';
import { formatMoney } from '../../utils/cartDeals';

type LeaseKey = Exclude<LicenseKey, 'exclusive'>;

interface BeatPacksTabProps {
  packs: BeatPack[];
  beats: Beat[];
  onUpdated: () => void;
}

export const BeatPacksTab: React.FC<BeatPacksTabProps> = ({ packs, beats, onUpdated }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [selectedBeatIds, setSelectedBeatIds] = useState<string[]>([]);
  const [allowedLicenses, setAllowedLicenses] = useState<LeaseKey[]>(['mp3', 'wav', 'stems']);
  const [mp3Price, setMp3Price] = useState('79.99');
  const [wavPrice, setWavPrice] = useState('129.99');
  const [stemsPrice, setStemsPrice] = useState('249.99');
  const [unlimitedPrice, setUnlimitedPrice] = useState('449.99');
  const [published, setPublished] = useState(false);
  const [beatSearch, setBeatSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeBeats = useMemo(() => beats.filter((b) => b.status === 'active'), [beats]);
  const filteredPickerBeats = useMemo(() => {
    const q = beatSearch.trim().toLowerCase();
    if (!q) return activeBeats.slice(0, 60);
    return activeBeats
      .filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.genre.toLowerCase().includes(q) ||
          String(b.bpm).includes(q)
      )
      .slice(0, 60);
  }, [activeBeats, beatSearch]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setCoverUrl('');
    setSelectedBeatIds([]);
    setAllowedLicenses(['mp3', 'wav', 'stems']);
    setMp3Price('79.99');
    setWavPrice('129.99');
    setStemsPrice('249.99');
    setUnlimitedPrice('449.99');
    setPublished(false);
    setError(null);
  };

  const startEdit = (pack: BeatPack) => {
    setEditingId(pack.id);
    setTitle(pack.title);
    setDescription(pack.description || '');
    setCoverUrl(pack.coverUrl || '');
    setSelectedBeatIds(pack.beatIds || []);
    setAllowedLicenses(pack.allowedLicenses || ['mp3', 'wav']);
    setMp3Price(String(pack.prices?.mp3 ?? 79.99));
    setWavPrice(String(pack.prices?.wav ?? 129.99));
    setStemsPrice(String(pack.prices?.stems ?? 249.99));
    setUnlimitedPrice(String(pack.prices?.unlimited ?? 449.99));
    setPublished(Boolean(pack.published));
    setError(null);
  };

  const toggleBeat = (id: string) => {
    setSelectedBeatIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleLicense = (k: LeaseKey) => {
    setAllowedLicenses((prev) =>
      prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('Pack title is required.');
      return;
    }
    if (selectedBeatIds.length < 2) {
      setError('Select at least 2 beats.');
      return;
    }
    if (allowedLicenses.length === 0) {
      setError('Enable at least one license tier.');
      return;
    }

    const payload = {
      title: title.trim(),
      description: description.trim(),
      coverUrl: coverUrl.trim(),
      beatIds: selectedBeatIds,
      allowedLicenses,
      prices: {
        mp3: Number(mp3Price) || undefined,
        wav: Number(wavPrice) || undefined,
        stems: Number(stemsPrice) || undefined,
        unlimited: Number(unlimitedPrice) || undefined,
      },
      published,
    };

    setSaving(true);
    try {
      if (editingId) {
        await updateAdminPack(editingId, payload);
      } else {
        await createAdminPack(payload);
      }
      resetForm();
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save pack.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (pack: BeatPack) => {
    await updateAdminPack(pack.id, { published: !pack.published });
    onUpdated();
  };

  const handleDelete = async (pack: BeatPack) => {
    if (!window.confirm(`Delete Beat Pack "${pack.title}"?`)) return;
    await deleteAdminPack(pack.id);
    onUpdated();
  };

  const inputClass =
    'h-9 w-full rounded-xl border border-white/10 bg-[var(--bg-elevated)] px-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-[var(--gold)]/40';

  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-display text-lg font-bold text-white">Beat Packs Manager</h3>
        <p className="text-xs text-zinc-400">
          Bundle beats into curated packs with special pricing. Packs stay hidden until you toggle Published.
        </p>
      </div>

      {/* Create / Edit Pack Form */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h4 className="font-display text-sm font-bold text-white flex items-center gap-2">
            <Layers className="h-4 w-4 text-[var(--gold)]" />
            {editingId ? 'Edit Beat Pack' : 'Create New Beat Pack'}
          </h4>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Pack Title (e.g. Rage Collection — 5 Beats)"
            className={inputClass}
          />
          <input
            value={coverUrl}
            onChange={(e) => setCoverUrl(e.target.value)}
            placeholder="Custom Cover URL (optional — defaults to 1st beat cover)"
            className={inputClass}
          />
        </div>

        <textarea
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Short pack description..."
          className="w-full rounded-xl border border-white/10 bg-[var(--bg-elevated)] p-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-[var(--gold)]/40"
        />

        {/* Allowed Licenses + Prices */}
        <div>
          <p className="mb-2 font-mono-tech text-[10px] text-zinc-400 uppercase">
            Allowed Licenses & Bundle Prices (USD)
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {(
              [
                { key: 'mp3', label: 'MP3 Pack ($)', val: mp3Price, set: setMp3Price },
                { key: 'wav', label: 'WAV Pack ($)', val: wavPrice, set: setWavPrice },
                { key: 'stems', label: 'Stems Pack ($)', val: stemsPrice, set: setStemsPrice },
                { key: 'unlimited', label: 'Unlimited ($)', val: unlimitedPrice, set: setUnlimitedPrice },
              ] as const
            ).map((t) => {
              const on = allowedLicenses.includes(t.key);
              return (
                <div
                  key={t.key}
                  className={`rounded-xl border p-2.5 ${
                    on ? 'border-[var(--gold)]/35 bg-[var(--gold)]/[0.05]' : 'border-white/10 bg-black/30 opacity-60'
                  }`}
                >
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-white cursor-pointer mb-1.5">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggleLicense(t.key)}
                      className="accent-[var(--gold)]"
                    />
                    {t.label}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    disabled={!on}
                    value={t.val}
                    onChange={(e) => t.set(e.target.value)}
                    className={inputClass}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Beat Picker */}
        <div className="rounded-xl border border-white/10 bg-black/30 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-tech text-[10px] text-[var(--gold)] uppercase">
              Select Beats ({selectedBeatIds.length} chosen)
            </span>
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
              <input
                value={beatSearch}
                onChange={(e) => setBeatSearch(e.target.value)}
                placeholder="Filter beats..."
                className="h-8 w-full rounded-lg border border-white/10 bg-[var(--bg-elevated)] pl-7 pr-2 text-[11px] text-white outline-none"
              />
            </div>
          </div>
          <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
            {filteredPickerBeats.map((b) => {
              const checked = selectedBeatIds.includes(b.id);
              return (
                <label
                  key={b.id}
                  className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px] cursor-pointer ${
                    checked
                      ? 'border-[var(--gold)]/40 bg-[var(--gold)]/10 text-white'
                      : 'border-white/[0.06] bg-white/[0.02] text-zinc-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleBeat(b.id)}
                    className="accent-[var(--gold)]"
                  />
                  <span className="truncate font-semibold">{b.title}</span>
                  <span className="ml-auto font-mono-tech text-[10px] text-zinc-500">{b.bpm}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={published}
              onChange={(e) => setPublished(e.target.checked)}
              className="h-4 w-4 accent-[var(--gold)]"
            />
            Publish pack on storefront (/packs)
          </label>
          <button
            type="submit"
            disabled={saving}
            className="btn-accent inline-flex h-10 items-center gap-2 rounded-xl px-5 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {editingId ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {saving ? 'Saving...' : editingId ? 'Save Pack' : 'Create Beat Pack'}
          </button>
        </div>
      </form>

      {/* Existing Packs List */}
      <div className="space-y-2.5">
        {packs.length === 0 ? (
          <p className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-6 text-center text-xs text-zinc-400">
            No Beat Packs created yet.
          </p>
        ) : (
          packs.map((pack) => (
            <div
              key={pack.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-bold text-white">{pack.title}</span>
                  <span
                    className={`rounded-md px-2 py-0.5 font-mono-tech text-[10px] font-bold uppercase ${
                      pack.published
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {pack.published ? 'Published' : 'Draft'}
                  </span>
                </div>
                <p className="mt-0.5 font-mono-tech text-[11px] text-zinc-400">
                  {pack.beatIds.length} beats • /packs/{pack.slug} •{' '}
                  {Object.entries(pack.prices || {})
                    .map(([k, v]) => `${k.toUpperCase()} ${formatMoney(Number(v))}`)
                    .join(' | ')}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleTogglePublish(pack)}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs text-zinc-200 hover:border-white/25 cursor-pointer"
                >
                  {pack.published ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {pack.published ? 'Unpublish' : 'Publish'}
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(pack)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(pack)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
