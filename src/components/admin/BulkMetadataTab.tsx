import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  History,
  Layers,
  Search,
  Sparkles,
  Tag,
} from 'lucide-react';
import { bulkUpdateBeats, fetchDuplicateBeats } from '../../api/client';
import type { Beat, BeatStatus, MetadataHistoryEntry } from '../../types/store';
import {
  GENRES_CATALOG,
  INSTRUMENTS_CATALOG,
  MOODS_CATALOG,
  TYPE_BEAT_PRESETS,
} from '../../utils/taxonomy';

interface BulkMetadataTabProps {
  beats: Beat[];
  history: MetadataHistoryEntry[];
  onUpdated: () => void;
}

export const BulkMetadataTab: React.FC<BulkMetadataTabProps> = ({
  beats,
  history,
  onUpdated,
}) => {
  const [search, setSearch] = useState('');
  const [filterMissing, setFilterMissing] = useState<
    'all' | 'no_typebeat' | 'no_drop' | 'no_instrument' | 'no_energy'
  >('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Bulk edit fields (only non-empty fields are applied)
  const [genre, setGenre] = useState('');
  const [mood, setMood] = useState('');
  const [typeBeat, setTypeBeat] = useState('');
  const [primaryInstrument, setPrimaryInstrument] = useState('');
  const [energy, setEnergy] = useState('');
  const [addTagsText, setAddTagsText] = useState('');
  const [removeTagsText, setRemoveTagsText] = useState('');
  const [status, setStatus] = useState<'' | BeatStatus>('');
  const [mp3Price, setMp3Price] = useState('');
  const [wavPrice, setWavPrice] = useState('');

  const [previewRows, setPreviewRows] = useState<
    Array<{
      id: string;
      title: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Duplicate finder
  const [dupGroups, setDupGroups] = useState<
    Array<{
      reason: string;
      key: string;
      beats: Array<{ id: string; title: string; bpm: number; musicalKey: string; duration: number; status: string }>;
    }> | null
  >(null);
  const [checkingDups, setCheckingDups] = useState(false);

  const filteredBeats = useMemo(() => {
    const q = search.trim().toLowerCase();
    return beats.filter((b) => {
      if (filterMissing === 'no_typebeat' && b.typeBeat?.trim()) return false;
      if (filterMissing === 'no_drop' && typeof b.dropTime === 'number' && b.dropTime > 0)
        return false;
      if (filterMissing === 'no_instrument' && b.primaryInstrument?.trim()) return false;
      if (filterMissing === 'no_energy' && typeof b.energy === 'number') return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.genre.toLowerCase().includes(q) ||
        b.mood.toLowerCase().includes(q) ||
        (b.typeBeat || '').toLowerCase().includes(q) ||
        b.tags.some((t) => t.toLowerCase().includes(q)) ||
        String(b.bpm).includes(q)
      );
    });
  }, [beats, search, filterMissing]);

  const buildChangesPayload = () => {
    const changes: Record<string, unknown> = {};
    if (genre) changes.genre = genre;
    if (mood) changes.mood = mood;
    if (typeBeat.trim()) changes.typeBeat = typeBeat.trim();
    if (primaryInstrument) changes.primaryInstrument = primaryInstrument;
    if (energy) changes.energy = Number(energy);
    const addTags = addTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (addTags.length > 0) changes.addTags = addTags;
    const removeTags = removeTagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (removeTags.length > 0) changes.removeTags = removeTags;
    if (status) changes.status = status;
    const prices: Record<string, number> = {};
    if (mp3Price && Number(mp3Price) > 0) prices.mp3 = Number(mp3Price);
    if (wavPrice && Number(wavPrice) > 0) prices.wav = Number(wavPrice);
    if (Object.keys(prices).length > 0) changes.prices = prices;
    return changes;
  };

  const toggleId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setPreviewRows([]);
  };

  const selectAllFiltered = () => {
    const ids = filteredBeats.map((b) => b.id);
    if (ids.length > 0 && ids.every((id) => selectedIds.includes(id))) {
      setSelectedIds([]);
    } else {
      setSelectedIds(ids);
    }
    setPreviewRows([]);
  };

  const handlePreview = async () => {
    if (selectedIds.length === 0) return;
    const changes = buildChangesPayload();
    if (Object.keys(changes).length === 0) {
      setFeedback('Choose at least one field to update.');
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await bulkUpdateBeats({ ids: selectedIds, changes, dryRun: true });
      setPreviewRows(res.preview || []);
      setFeedback(`Preview ready: ${res.affectedCount || 0} beat(s) will be updated.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (selectedIds.length === 0) return;
    const changes = buildChangesPayload();
    if (Object.keys(changes).length === 0) {
      setFeedback('Choose at least one field to update.');
      return;
    }
    if (!window.confirm(`Apply bulk metadata update to ${selectedIds.length} beat(s)?`)) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await bulkUpdateBeats({ ids: selectedIds, changes, dryRun: false });
      setFeedback(`Updated ${res.updatedCount || 0} beat(s) successfully.`);
      setPreviewRows([]);
      setSelectedIds([]);
      onUpdated();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleFindDuplicates = async () => {
    setCheckingDups(true);
    try {
      const res = await fetchDuplicateBeats();
      setDupGroups(res.groups || []);
    } finally {
      setCheckingDups(false);
    }
  };

  const inputClass =
    'h-9 w-full rounded-xl border border-white/10 bg-[var(--bg-elevated)] px-3 text-xs text-white placeholder-zinc-500 outline-none focus:border-[var(--gold)]/40';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-lg font-bold text-white">
            Bulk Metadata & Tag Manager ({beats.length} beats)
          </h3>
          <p className="text-xs text-zinc-400">
            Select filtered beats, preview changes, apply safely with audit history, or scan for duplicates.
          </p>
        </div>
        <button
          type="button"
          disabled={checkingDups}
          onClick={handleFindDuplicates}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:border-white/30 hover:text-white cursor-pointer"
        >
          <Copy className="h-3.5 w-3.5 text-[var(--gold)]" />
          {checkingDups ? 'Scanning...' : 'Scan Duplicates'}
        </button>
      </div>

      {/* Duplicate Finder Result */}
      {dupGroups !== null && (
        <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              Duplicate Scan: {dupGroups.length} group(s) found
            </span>
            <button
              type="button"
              onClick={() => setDupGroups(null)}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          {dupGroups.length === 0 ? (
            <p className="text-xs text-emerald-400">No duplicate beats detected in your catalog.</p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {dupGroups.map((g, idx) => (
                <div key={idx} className="rounded-xl border border-white/[0.08] bg-black/35 p-2.5 text-xs">
                  <p className="font-mono-tech text-[10px] text-amber-300 uppercase">{g.reason}</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {g.beats.map((b) => (
                      <span key={b.id} className="rounded-md bg-white/[0.06] px-2 py-0.5 text-zinc-200">
                        {b.title} ({b.bpm} BPM • {b.musicalKey})
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bulk Change Form */}
      <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono-tech text-[11px] font-bold text-[var(--gold)] uppercase">
            <Sparkles className="h-3.5 w-3.5" />
            Selected Beats: {selectedIds.length}
          </span>
          {feedback && <span className="text-xs text-[var(--gold)]">{feedback}</span>}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <select value={genre} onChange={(e) => setGenre(e.target.value)} className={inputClass}>
            <option value="">Genre (no change)</option>
            {GENRES_CATALOG.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select value={mood} onChange={(e) => setMood(e.target.value)} className={inputClass}>
            <option value="">Mood (no change)</option>
            {MOODS_CATALOG.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <div>
            <input
              list="typebeat-suggestions"
              value={typeBeat}
              onChange={(e) => setTypeBeat(e.target.value)}
              placeholder="Type Beat (e.g. Che, Ken Carson)"
              className={inputClass}
            />
            <datalist id="typebeat-suggestions">
              {TYPE_BEAT_PRESETS.map((p) => (
                <option key={p.slug} value={p.artistName} />
              ))}
            </datalist>
          </div>

          <select
            value={primaryInstrument}
            onChange={(e) => setPrimaryInstrument(e.target.value)}
            className={inputClass}
          >
            <option value="">Primary Instrument (no change)</option>
            {INSTRUMENTS_CATALOG.map((inst) => (
              <option key={inst} value={inst}>
                {inst}
              </option>
            ))}
          </select>

          <select value={energy} onChange={(e) => setEnergy(e.target.value)} className={inputClass}>
            <option value="">Energy 1-10 (no change)</option>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n} value={n}>
                Energy {n}/10
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <input
            value={addTagsText}
            onChange={(e) => setAddTagsText(e.target.value)}
            placeholder="Add tags (comma-separated)"
            className={inputClass}
          />
          <input
            value={removeTagsText}
            onChange={(e) => setRemoveTagsText(e.target.value)}
            placeholder="Remove tags (comma-separated)"
            className={inputClass}
          />
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as '' | BeatStatus)}
            className={inputClass}
          >
            <option value="">Status (no change)</option>
            <option value="active">Active (Published)</option>
            <option value="draft">Draft (Hidden)</option>
            <option value="archived">Archived</option>
          </select>
          <input
            type="number"
            step="0.01"
            min="1"
            value={mp3Price}
            onChange={(e) => setMp3Price(e.target.value)}
            placeholder="New MP3 Price ($)"
            className={inputClass}
          />
          <input
            type="number"
            step="0.01"
            min="1"
            value={wavPrice}
            onChange={(e) => setWavPrice(e.target.value)}
            placeholder="New WAV Price ($)"
            className={inputClass}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={handlePreview}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-4 text-xs font-semibold text-zinc-200 hover:border-white/30 disabled:opacity-40 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5" />
            Preview Changes ({selectedIds.length})
          </button>
          <button
            type="button"
            disabled={busy || selectedIds.length === 0}
            onClick={handleApply}
            className="btn-accent inline-flex h-9 items-center gap-1.5 rounded-xl px-5 text-xs font-bold disabled:opacity-40 cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            Apply to {selectedIds.length} Beat(s)
          </button>
        </div>

        {previewRows.length > 0 && (
          <div className="mt-3 rounded-xl border border-[var(--gold)]/25 bg-black/40 p-3 max-h-48 overflow-y-auto space-y-1.5 text-xs">
            <p className="font-mono-tech text-[10px] text-[var(--gold)] uppercase">
              Dry-Run Preview (showing up to 50)
            </p>
            {previewRows.map((row) => (
              <div key={row.id} className="flex flex-wrap justify-between gap-2 border-b border-white/[0.05] pb-1">
                <span className="font-semibold text-white">{row.title}</span>
                <span className="font-mono-tech text-[11px] text-zinc-400">
                  {String(row.before.genre)}/{String(row.before.mood)} →{' '}
                  <span className="text-[var(--gold)]">
                    {String(row.after.genre)}/{String(row.after.mood)}
                    {row.after.typeBeat ? ` • ${String(row.after.typeBeat)}` : ''}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Filter & Beat Selector Table */}
      <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, genre, mood, tag, BPM..."
              className="h-9 w-full rounded-xl border border-white/10 bg-[var(--bg-elevated)] pl-8 pr-3 text-xs text-white placeholder-zinc-500 outline-none"
            />
          </div>

          <select
            value={filterMissing}
            onChange={(e) => setFilterMissing(e.target.value as typeof filterMissing)}
            className="h-9 rounded-xl border border-white/10 bg-[var(--bg-elevated)] px-3 text-xs text-zinc-200 outline-none"
          >
            <option value="all">All Beats ({beats.length})</option>
            <option value="no_typebeat">Missing Type Beat</option>
            <option value="no_drop">Missing Drop Time</option>
            <option value="no_instrument">Missing Instrument</option>
            <option value="no_energy">Missing Energy</option>
          </select>

          <button
            type="button"
            onClick={selectAllFiltered}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs font-semibold text-zinc-200 hover:border-white/30 cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5" />
            Select All Filtered ({filteredBeats.length})
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-white/[0.06]">
          {filteredBeats.map((b) => {
            const checked = selectedIds.includes(b.id);
            return (
              <label
                key={b.id}
                className={`flex items-center justify-between gap-3 px-2 py-2 text-xs cursor-pointer transition-colors ${
                  checked ? 'bg-[var(--gold)]/[0.06]' : 'hover:bg-white/[0.03]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleId(b.id)}
                    className="h-4 w-4 accent-[var(--gold)]"
                  />
                  <span className="font-semibold text-white truncate">{b.title}</span>
                  <span className="font-mono-tech text-[10px] text-zinc-400">
                    {b.bpm} BPM • {b.musicalKey}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-300">
                    {b.genre}
                  </span>
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400">
                    {b.mood}
                  </span>
                  {b.typeBeat && (
                    <span className="rounded bg-[var(--gold)]/12 px-1.5 py-0.5 text-[10px] text-[var(--gold)]">
                      {b.typeBeat}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-zinc-500">
                    <Tag className="h-2.5 w-2.5" /> {b.tags.length}
                  </span>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Change History */}
      {history.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[var(--bg-surface)] p-4">
          <div className="mb-3 flex items-center gap-2">
            <History className="h-4 w-4 text-[var(--gold)]" />
            <h4 className="font-display text-sm font-bold text-white">Recent Bulk Changes</h4>
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto text-xs">
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap justify-between gap-2 border-b border-white/[0.05] pb-1.5">
                <span className="text-zinc-200">
                  <strong className="text-[var(--gold)]">{h.beatCount} beats</strong> — {h.summary}
                </span>
                <span className="font-mono-tech text-[10px] text-zinc-500">
                  {new Date(h.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
