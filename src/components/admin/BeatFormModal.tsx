import React, { useState } from 'react';
import { Crop, Download, ImagePlus, Music2, Upload, X } from 'lucide-react';
import { createBeat, updateBeat } from '../../api/client';
import type { Beat, BeatStatus, LicenseTier } from '../../types/store';
import { extractAudioPeaks, formatDuration, generateFallbackWaveform } from '../../utils/audioPeaks';
import { GENRES, MUSICAL_KEYS, parseBeatFilename } from '../../utils/beatFilenameParser';
import { WaveformCanvas } from '../WaveformCanvas';
import { CoverCropModal } from './CoverCropModal';

interface BeatFormModalProps {
  beat?: Beat | null;
  licenses: LicenseTier[];
  defaultProducer: string;
  onClose: () => void;
  onSaved: () => void;
}

export const BeatFormModal: React.FC<BeatFormModalProps> = ({
  beat,
  licenses,
  defaultProducer,
  onClose,
  onSaved,
}) => {
  const isEditing = Boolean(beat);

  const [title, setTitle] = useState(beat?.title || '');
  const [producer, setProducer] = useState(beat?.producer || defaultProducer);
  const [description, setDescription] = useState(beat?.description || '');
  const [bpm, setBpm] = useState(String(beat?.bpm || 140));
  const [musicalKey, setMusicalKey] = useState(beat?.musicalKey || 'C Min');
  const [genre, setGenre] = useState(beat?.genre || 'Dark Trap');
  const [mood, setMood] = useState(beat?.mood || 'Dark');
  const [tagsText, setTagsText] = useState(beat?.tags.join(', ') || '');
  const [status, setStatus] = useState<BeatStatus>(beat?.status || 'active');
  const [featured, setFeatured] = useState(Boolean(beat?.featured));
  const [freeDownload, setFreeDownload] = useState(Boolean(beat?.freeDownload));

  const [mp3Price, setMp3Price] = useState(
    String(beat?.prices.mp3 ?? licenses.find((l) => l.key === 'mp3')?.price ?? 29.99)
  );
  const [wavPrice, setWavPrice] = useState(
    String(beat?.prices.wav ?? licenses.find((l) => l.key === 'wav')?.price ?? 49.99)
  );
  const [stemsPrice, setStemsPrice] = useState(
    String(beat?.prices.stems ?? licenses.find((l) => l.key === 'stems')?.price ?? 99.99)
  );
  const [unlimitedPrice, setUnlimitedPrice] = useState(
    String(beat?.prices.unlimited ?? licenses.find((l) => l.key === 'unlimited')?.price ?? 199.99)
  );

  // Private post-purchase delivery URLs
  const [mp3DeliveryUrl, setMp3DeliveryUrl] = useState(beat?.deliveryLinks?.mp3Url || '');
  const [wavDeliveryUrl, setWavDeliveryUrl] = useState(beat?.deliveryLinks?.wavUrl || '');
  const [stemsDeliveryUrl, setStemsDeliveryUrl] = useState(beat?.deliveryLinks?.stemsUrl || '');

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [demoAudioFile, setDemoAudioFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [rawCoverToCrop, setRawCoverToCrop] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string>(beat?.coverUrl || '');
  const [duration, setDuration] = useState<number>(beat?.duration || 120);
  const [waveform, setWaveform] = useState<number[]>(
    beat?.waveform || generateFallbackWaveform(100)
  );
  const [analyzingAudio, setAnalyzingAudio] = useState(false);
  const [autoDetectedNote, setAutoDetectedNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAudioChange = async (file: File | null) => {
    if (!file) return;
    setAudioFile(file);
    setAutoDetectedNote(null);

    const parsed = parseBeatFilename(file.name);
    if (!title.trim()) {
      setTitle(parsed.title);
    }
    if (!isEditing) {
      if (parsed.bpm) setBpm(String(parsed.bpm));
      if (parsed.musicalKey) setMusicalKey(parsed.musicalKey);
    }

    setAnalyzingAudio(true);
    try {
      const meta = await extractAudioPeaks(file, 100, {
        detectBpm: !isEditing && !parsed.bpm,
        detectKey: !isEditing && !parsed.musicalKey,
      });
      setDuration(meta.duration);
      setWaveform(meta.waveform);

      if (!isEditing) {
        const finalBpm = parsed.bpm ?? meta.detectedBpm;
        const finalKey = parsed.musicalKey ?? meta.detectedKey;
        if (!parsed.bpm && meta.detectedBpm) setBpm(String(meta.detectedBpm));
        if (!parsed.musicalKey && meta.detectedKey) setMusicalKey(meta.detectedKey);
        if (finalBpm || finalKey) {
          setAutoDetectedNote(
            `Auto-detected ${finalBpm ? `${finalBpm} BPM` : ''}${
              finalBpm && finalKey ? ' • ' : ''
            }${finalKey || ''}`
          );
        }
      }
    } finally {
      setAnalyzingAudio(false);
    }
  };

  const handleCoverChange = (file: File | null) => {
    if (!file) return;
    setRawCoverToCrop(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isEditing && !audioFile) {
      setError('Please select an MP3 or WAV audio file.');
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      if (audioFile) fd.append('audio', audioFile);
      if (demoAudioFile) fd.append('demoAudio', demoAudioFile);
      if (coverFile) fd.append('cover', coverFile);
      fd.append('title', title.trim());
      fd.append('producer', producer.trim());
      fd.append('description', description.trim());
      fd.append('bpm', bpm);
      fd.append('musicalKey', musicalKey);
      fd.append('genre', genre);
      fd.append('mood', mood);
      fd.append(
        'tags',
        JSON.stringify(
          tagsText
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        )
      );
      fd.append('duration', String(duration));
      fd.append('waveform', JSON.stringify(waveform));
      fd.append(
        'prices',
        JSON.stringify({
          mp3: Number(mp3Price) || 29.99,
          wav: Number(wavPrice) || 49.99,
          stems: Number(stemsPrice) || 99.99,
          unlimited: Number(unlimitedPrice) || 199.99,
          exclusive: null,
        })
      );
      fd.append(
        'deliveryLinks',
        JSON.stringify({
          mp3Url: mp3DeliveryUrl.trim(),
          wavUrl: wavDeliveryUrl.trim(),
          stemsUrl: stemsDeliveryUrl.trim(),
        })
      );
      fd.append('status', status);
      fd.append('featured', String(featured));
      fd.append('freeDownload', String(freeDownload));

      if (isEditing && beat) {
        await updateBeat(beat.id, fd);
      } else {
        await createBeat(fd);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save beat.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-sm text-white outline-none focus:border-[#B9FF38]/45';

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/10 bg-[#101014] p-6 shadow-2xl"
        >
          <button
            onClick={onClose}
            aria-label="Close beat form"
            className="absolute right-4 top-4 rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          <h3 className="font-display text-xl font-bold text-white">
            {isEditing ? `Edit Beat — ${beat?.title}` : 'Upload New Beat'}
          </h3>
          <p className="mt-1 text-xs text-zinc-400">
            Waveform, BPM &amp; Key auto-detected • Cover images auto-cropped to optimized WebP.
          </p>

          {error && (
            <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {/* File Dropzones */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-black/30 p-4 text-center transition-colors hover:border-[#B9FF38]/50">
                <Music2 className="h-6 w-6 text-[#B9FF38]" />
                <span className="mt-2 text-xs font-semibold text-white">
                  {audioFile
                    ? audioFile.name
                    : isEditing
                    ? 'Replace Preview Audio (MP3 / WAV)'
                    : 'Select Preview Audio (MP3 / WAV) *'}
                </span>
                <span className="mt-1 text-[11px] text-zinc-500">
                  {analyzingAudio ? 'Analyzing waveform...' : `Duration: ${formatDuration(duration)}`}
                </span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.flac,.m4a"
                  className="hidden"
                  onChange={(e) => handleAudioChange(e.target.files?.[0] || null)}
                />
              </label>

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-black/30 p-4 text-center transition-colors hover:border-[#B9FF38]/50">
                {coverPreview ? (
                  <img
                    src={coverPreview}
                    alt="Cover preview"
                    className="h-14 w-14 rounded-xl border border-white/10 object-cover"
                  />
                ) : (
                  <ImagePlus className="h-6 w-6 text-zinc-400" />
                )}
                <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-white">
                  <Crop className="h-3 w-3 text-[#B9FF38]" />
                  {coverFile ? coverFile.name : 'Upload & Crop Cover (WebP)'}
                </span>
                <span className="mt-1 text-[11px] text-zinc-500">
                  Auto-generates unique dark art if omitted
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleCoverChange(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {/* Live Waveform Preview */}
            <div className="rounded-2xl border border-white/10 bg-black/40 p-3">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>
                  {analyzingAudio
                    ? 'Analyzing waveform, BPM & musical key...'
                    : autoDetectedNote || 'Waveform Preview (100 bars)'}
                </span>
                <span className="font-mono-tech">{formatDuration(duration)}</span>
              </div>
              <WaveformCanvas peaks={waveform} progress={1} isActive={true} height={36} />
            </div>

            {/* Core Metadata */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Title *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. NIGHTFALL"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Producer</label>
                <input
                  value={producer}
                  onChange={(e) => setProducer(e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">BPM *</label>
                <input
                  required
                  type="number"
                  min={40}
                  max={240}
                  value={bpm}
                  onChange={(e) => setBpm(e.target.value)}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Key</label>
                <select
                  value={musicalKey}
                  onChange={(e) => setMusicalKey(e.target.value)}
                  className={inputClass}
                >
                  {MUSICAL_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Genre</label>
                <select value={genre} onChange={(e) => setGenre(e.target.value)} className={inputClass}>
                  {GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Mood</label>
                <input
                  value={mood}
                  onChange={(e) => setMood(e.target.value)}
                  placeholder="Dark"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Tags (comma separated)
              </label>
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Playboi Carti, Rage, Dark Trap, 808"
                className={inputClass}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                Beat Description (shown on /beats/slug page &amp; SEO)
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional vibe notes, synth/808 details, artist inspirations..."
                className={inputClass}
              />
            </div>

            {/* Pricing */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">MP3 ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  value={mp3Price}
                  onChange={(e) => setMp3Price(e.target.value)}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">WAV ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  value={wavPrice}
                  onChange={(e) => setWavPrice(e.target.value)}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Stems ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  value={stemsPrice}
                  onChange={(e) => setStemsPrice(e.target.value)}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">Unlimited ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  value={unlimitedPrice}
                  onChange={(e) => setUnlimitedPrice(e.target.value)}
                  className={`${inputClass} font-mono-tech`}
                />
              </div>
            </div>

            {/* Free Tagged Demo Dedicated Upload */}
            <div className="rounded-2xl border border-white/10 bg-black/30 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono-tech text-[11px] font-semibold text-[#B9FF38] uppercase">
                    Free Tagged Demo File (Email-Gated)
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Upload a tagged MP3 demo specifically for free downloads. Paid files remain strictly private.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={freeDownload}
                    onChange={(e) => setFreeDownload(e.target.checked)}
                    className="accent-[#B9FF38]"
                  />
                  Enable Free Demo
                </label>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-white/15 bg-black/30 px-3.5 py-2.5 text-xs text-zinc-300 hover:border-[#B9FF38]/40">
                <span className="inline-flex items-center gap-2 truncate">
                  <Download className="h-4 w-4 text-[#B9FF38] shrink-0" />
                  <span className="truncate">
                    {demoAudioFile
                      ? demoAudioFile.name
                      : beat?.demoAudioUrl
                      ? 'Tagged demo file already uploaded (click to replace)'
                      : 'Upload Tagged Demo MP3 (optional)'}
                  </span>
                </span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.wav"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setDemoAudioFile(f);
                    if (f) setFreeDownload(true);
                  }}
                />
              </label>
            </div>

            {/* Private Post-Purchase Delivery Links */}
            <div className="space-y-2.5 rounded-2xl border border-white/10 bg-black/30 p-4">
              <div>
                <p className="font-mono-tech text-[11px] font-semibold text-zinc-200 uppercase">
                  Private Delivery Links (Hidden Until Paid)
                </p>
                <p className="text-[11px] text-zinc-500">
                  Google Drive / Dropbox / Mega links to clean untagged files.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2.5">
                <input
                  value={mp3DeliveryUrl}
                  onChange={(e) => setMp3DeliveryUrl(e.target.value)}
                  placeholder="Untagged MP3 download URL (optional)"
                  className={inputClass}
                />
                <input
                  value={wavDeliveryUrl}
                  onChange={(e) => setWavDeliveryUrl(e.target.value)}
                  placeholder="Untagged 24-Bit WAV download URL (optional)"
                  className={inputClass}
                />
                <input
                  value={stemsDeliveryUrl}
                  onChange={(e) => setStemsDeliveryUrl(e.target.value)}
                  placeholder="Trackout Stems ZIP download URL (optional)"
                  className={inputClass}
                />
              </div>
            </div>

            {/* Status & Flags */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-black/30 px-4 py-3">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={featured}
                  onChange={(e) => setFeatured(e.target.checked)}
                  className="accent-[#B9FF38]"
                />
                Include in Spotlight Selection
              </label>

              <div className="flex items-center gap-2">
                <span className="text-xs text-zinc-400">Status:</span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as BeatStatus)}
                  className="rounded-lg border border-white/10 bg-[#141418] px-2.5 py-1.5 text-xs text-white outline-none cursor-pointer"
                >
                  <option value="active">Active (Published)</option>
                  <option value="draft">Draft (Hidden)</option>
                  <option value="archived">Archived</option>
                  <option value="sold">Sold (Exclusive)</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || analyzingAudio}
              className="btn-accent inline-flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              {submitting
                ? 'Uploading & Saving...'
                : isEditing
                ? 'Save Beat Changes'
                : 'Publish Beat to Store'}
            </button>
          </form>
        </div>
      </div>

      <CoverCropModal
        file={rawCoverToCrop}
        onCancel={() => setRawCoverToCrop(null)}
        onCropped={(cropped, preview) => {
          setCoverFile(cropped);
          setCoverPreview(preview);
          setRawCoverToCrop(null);
        }}
      />
    </>
  );
};
