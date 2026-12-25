import React, { useRef, useState } from 'react';
import { Crop, Download, ImagePlus, Music2, Pause, Play, Sparkles, Upload, X, Zap } from 'lucide-react';
import { createBeat, suggestBeatDrop, updateBeat } from '../../api/client';
import type { Beat, BeatMarker, BeatMarkerType, BeatStatus, LicenseTier } from '../../types/store';
import { extractAudioPeaks, formatDuration, generateFallbackWaveform } from '../../utils/audioPeaks';
import { GENRES, MUSICAL_KEYS, parseBeatFilename } from '../../utils/beatFilenameParser';
import { INSTRUMENTS_CATALOG, MOODS_CATALOG, TYPE_BEAT_PRESETS } from '../../utils/taxonomy';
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
  const [secondaryGenresText, setSecondaryGenresText] = useState(
    (beat?.secondaryGenres || []).join(', ')
  );
  const [typeBeat, setTypeBeat] = useState(beat?.typeBeat || '');
  const [mood, setMood] = useState(beat?.mood || 'Dark');
  const [energy, setEnergy] = useState(beat?.energy ? String(beat.energy) : '');
  const [primaryInstrument, setPrimaryInstrument] = useState(beat?.primaryInstrument || '');
  const [secondaryInstrumentsText, setSecondaryInstrumentsText] = useState(
    (beat?.secondaryInstruments || []).join(', ')
  );
  const [tagsText, setTagsText] = useState(beat?.tags.join(', ') || '');
  const [dropTimeStr, setDropTimeStr] = useState(
    beat?.dropTime ? formatDuration(beat.dropTime) : ''
  );
  const [previewStartStr, setPreviewStartStr] = useState(
    typeof beat?.previewStart === 'number' && beat.previewStart >= 0
      ? formatDuration(beat.previewStart)
      : ''
  );
  const [markers, setMarkers] = useState<BeatMarker[]>(beat?.markers || []);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string>(beat?.audioUrl || '');
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewNow, setPreviewNow] = useState(0);
  const previewElRef = useRef<HTMLAudioElement | null>(null);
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

  // Private post-purchase delivery URLs & Private Master File Uploads
  const [mp3DeliveryUrl, setMp3DeliveryUrl] = useState(beat?.deliveryLinks?.mp3Url || '');
  const [wavDeliveryUrl, setWavDeliveryUrl] = useState(beat?.deliveryLinks?.wavUrl || '');
  const [stemsDeliveryUrl, setStemsDeliveryUrl] = useState(beat?.deliveryLinks?.stemsUrl || '');
  const [masterMp3File, setMasterMp3File] = useState<File | null>(null);
  const [masterWavFile, setMasterWavFile] = useState<File | null>(null);
  const [masterStemsFile, setMasterStemsFile] = useState<File | null>(null);
  const [masterMidiFile, setMasterMidiFile] = useState<File | null>(null);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [demoAudioFile, setDemoAudioFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [rawCoverToCrop, setRawCoverToCrop] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string>(
    beat?.displayCoverUrl || beat?.coverUrl || ''
  );
  const [duration, setDuration] = useState<number>(beat?.duration || 120);
  const [waveform, setWaveform] = useState<number[]>(
    beat?.waveform || generateFallbackWaveform(100)
  );
  const [analyzingAudio, setAnalyzingAudio] = useState(false);
  const [autoDetectedNote, setAutoDetectedNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parseTimeToSeconds = (raw: string): number | null => {
    const clean = raw.trim();
    if (!clean) return null;
    if (/^\d{1,2}:\d{2}(\.\d+)?$/.test(clean)) {
      const [m, s] = clean.split(':');
      return Math.round((Number(m) * 60 + Number(s)) * 10) / 10;
    }
    const n = Number(clean);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null;
  };

  const handleAutoSuggestDrop = async () => {
    if (beat?.id) {
      try {
        const res = await suggestBeatDrop(beat.id);
        if (res.suggestedDropTime !== null) {
          setDropTimeStr(formatDuration(res.suggestedDropTime));
          setAutoDetectedNote(`Suggested drop at ${formatDuration(res.suggestedDropTime)} (confirm before saving)`);
          return;
        }
      } catch {
        // fallback to client peaks below
      }
    }
    // Client-side real waveform energy-jump suggestion
    if (waveform.length >= 24 && duration >= 30) {
      const n = waveform.length;
      const start = Math.max(4, Math.floor(n * 0.08));
      const end = Math.min(n - 6, Math.floor(n * 0.55));
      const win = Math.max(3, Math.floor(n * 0.05));
      let bestIdx = -1;
      let bestDelta = 0;
      for (let i = start; i < end; i++) {
        const before = waveform.slice(Math.max(0, i - win), i).reduce((a, b) => a + b, 0) / win;
        const after = waveform.slice(i, Math.min(n, i + win)).reduce((a, b) => a + b, 0) / win;
        const d = after - before;
        if (after >= 0.55 && d > bestDelta) {
          bestDelta = d;
          bestIdx = i;
        }
      }
      if (bestIdx !== -1 && bestDelta >= 0.14) {
        const sec = Math.round((bestIdx / n) * duration);
        setDropTimeStr(formatDuration(sec));
        setAutoDetectedNote(`Suggested drop at ${formatDuration(sec)} (confirm before saving)`);
        return;
      }
    }
    setAutoDetectedNote('No clear drop transition auto-detected — mark manually while listening.');
  };

  const addLiveMarker = (type: BeatMarkerType, label: string) => {
    const timeSec = Math.round((previewElRef.current?.currentTime || previewNow || 0) * 10) / 10;
    if (type === 'drop') {
      setDropTimeStr(formatDuration(timeSec));
    }
    setMarkers((prev) => [
      ...prev.filter((m) => !(m.type === type && Math.abs(m.time - timeSec) < 1)),
      { id: `${type}-${Date.now()}`, type, label, time: timeSec },
    ].sort((a, b) => a.time - b.time));
  };

  const handleAudioChange = async (file: File | null) => {
    if (!file) return;
    setAudioFile(file);
    setPreviewAudioUrl(URL.createObjectURL(file));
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
      if (masterMp3File) fd.append('masterMp3', masterMp3File);
      if (masterWavFile) fd.append('masterWav', masterWavFile);
      if (masterStemsFile) fd.append('masterStems', masterStemsFile);
      if (masterMidiFile) fd.append('masterMidi', masterMidiFile);
      fd.append('title', title.trim());
      fd.append('producer', producer.trim());
      fd.append('description', description.trim());
      fd.append('bpm', bpm);
      fd.append('musicalKey', musicalKey);
      fd.append('genre', genre);
      fd.append('secondaryGenres', secondaryGenresText);
      fd.append('typeBeat', typeBeat.trim());
      fd.append('mood', mood);
      fd.append('energy', energy);
      fd.append('primaryInstrument', primaryInstrument);
      fd.append('secondaryInstruments', secondaryInstrumentsText);
      const dropSec = parseTimeToSeconds(dropTimeStr);
      fd.append('dropTime', dropSec !== null && dropSec > 0 ? String(dropSec) : '');
      const prevSec = parseTimeToSeconds(previewStartStr);
      fd.append('previewStart', prevSec !== null ? String(prevSec) : '');
      fd.append('markers', JSON.stringify(markers));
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
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-sm text-white outline-none focus:border-[var(--gold)]/45';

  return (
    <>
      <div
        onClick={onClose}
        className="studio-modal fixed inset-0 z-[140] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="studio-beat-heading"
          className="relative max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/10 bg-[var(--bg-surface)] p-6 shadow-2xl"
        >
          <button
            onClick={onClose}
            aria-label="Close beat form"
            className="absolute right-4 top-4 rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          <h3 id="studio-beat-heading" className="font-display text-xl font-bold text-white">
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
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-black/30 p-4 text-center transition-colors hover:border-[var(--gold)]/50">
                <Music2 className="h-6 w-6 text-[var(--gold)]" />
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

              <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-black/30 p-4 text-center transition-colors hover:border-[var(--gold)]/50">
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
                  <Crop className="h-3 w-3 text-[var(--gold)]" />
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
                <select value={mood} onChange={(e) => setMood(e.target.value)} className={inputClass}>
                  {MOODS_CATALOG.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* V3 Extended Metadata: Type Beat, Energy, Instruments, Secondary Genres */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Type Beat (Artist Sound)
                </label>
                <input
                  list="beat-form-typebeats"
                  value={typeBeat}
                  onChange={(e) => setTypeBeat(e.target.value)}
                  placeholder="Che, Ken Carson, Yeat..."
                  className={inputClass}
                />
                <datalist id="beat-form-typebeats">
                  {TYPE_BEAT_PRESETS.map((p) => (
                    <option key={p.slug} value={p.artistName} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Primary Instrument
                </label>
                <select
                  value={primaryInstrument}
                  onChange={(e) => setPrimaryInstrument(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Not specified</option>
                  {INSTRUMENTS_CATALOG.map((inst) => (
                    <option key={inst} value={inst}>
                      {inst}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Energy (1–10)
                </label>
                <select
                  value={energy}
                  onChange={(e) => setEnergy(e.target.value)}
                  className={inputClass}
                >
                  <option value="">Not specified</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n} / 10
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Secondary Genres (comma separated)
                </label>
                <input
                  value={secondaryGenresText}
                  onChange={(e) => setSecondaryGenresText(e.target.value)}
                  placeholder="Opium, Underground, Hyperpop"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Additional Instruments (comma separated)
                </label>
                <input
                  value={secondaryInstrumentsText}
                  onChange={(e) => setSecondaryInstrumentsText(e.target.value)}
                  placeholder="808, Distorted Bass, Bell"
                  className={inputClass}
                />
              </div>
            </div>

            {/* Skip-to-Drop & Live Section Markers */}
            <div className="rounded-2xl border border-[var(--gold)]/20 bg-black/35 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono-tech text-[11px] font-bold text-[var(--gold)] uppercase">
                  <Zap className="h-3.5 w-3.5" /> Drop Time &amp; Section Markers
                </span>
                <button
                  type="button"
                  onClick={handleAutoSuggestDrop}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--gold)]/35 bg-[var(--gold)]/12 px-2.5 py-1 text-[11px] font-bold text-[var(--gold)] hover:bg-[var(--gold)]/20 cursor-pointer"
                >
                  <Sparkles className="h-3 w-3" /> Auto-Suggest Drop
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Drop Time (mm:ss or sec)
                  </label>
                  <input
                    value={dropTimeStr}
                    onChange={(e) => setDropTimeStr(e.target.value)}
                    placeholder="e.g. 0:23"
                    className={`${inputClass} font-mono-tech`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">
                    Quick Preview Start (optional)
                  </label>
                  <input
                    value={previewStartStr}
                    onChange={(e) => setPreviewStartStr(e.target.value)}
                    placeholder="Defaults to Drop Time"
                    className={`${inputClass} font-mono-tech`}
                  />
                </div>
              </div>

              {previewAudioUrl && (
                <div className="space-y-2 rounded-xl border border-white/10 bg-[var(--bg)] p-2.5">
                  <audio
                    ref={previewElRef}
                    src={previewAudioUrl}
                    onTimeUpdate={(e) => setPreviewNow(e.currentTarget.currentTime)}
                    onPlay={() => setPreviewPlaying(true)}
                    onPause={() => setPreviewPlaying(false)}
                    onEnded={() => setPreviewPlaying(false)}
                  />
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        const a = previewElRef.current;
                        if (!a) return;
                        if (a.paused) a.play().catch(() => {});
                        else a.pause();
                      }}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--gold)] text-[var(--bg)] cursor-pointer"
                    >
                      {previewPlaying ? (
                        <Pause className="h-3.5 w-3.5 fill-current" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current translate-x-0.5" />
                      )}
                    </button>
                    <div className="flex-1">
                      <WaveformCanvas
                        peaks={waveform}
                        progress={duration > 0 ? previewNow / duration : 0}
                        isActive={true}
                        height={28}
                        barWidth={2}
                        barGap={2}
                        dropTime={parseTimeToSeconds(dropTimeStr)}
                        markers={markers}
                        duration={duration}
                        onSeek={(ratio) => {
                          if (previewElRef.current && duration > 0) {
                            previewElRef.current.currentTime = ratio * duration;
                            setPreviewNow(ratio * duration);
                          }
                        }}
                      />
                    </div>
                    <span className="font-mono-tech text-[11px] text-zinc-300 w-10 text-right">
                      {formatDuration(previewNow)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { type: 'intro', label: 'Intro' },
                        { type: 'drop', label: 'Drop' },
                        { type: 'hook', label: 'Hook' },
                        { type: 'verse', label: 'Verse' },
                        { type: 'switch', label: 'Beat Switch' },
                        { type: 'outro', label: 'Outro' },
                      ] as Array<{ type: BeatMarkerType; label: string }>
                    ).map((m) => (
                      <button
                        key={m.type}
                        type="button"
                        onClick={() => addLiveMarker(m.type, m.label)}
                        className={`rounded-lg border px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                          m.type === 'drop'
                            ? 'border-[var(--gold)]/40 bg-[var(--gold)]/12 text-[var(--gold)]'
                            : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white'
                        }`}
                      >
                        + {m.label} ({formatDuration(previewNow)})
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {markers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {markers.map((m) => (
                    <span
                      key={m.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.05] px-2 py-0.5 font-mono-tech text-[10px] text-zinc-200"
                    >
                      {m.label} @ {formatDuration(m.time)}
                      <button
                        type="button"
                        onClick={() => setMarkers((prev) => prev.filter((x) => x.id !== m.id))}
                        className="text-zinc-400 hover:text-rose-400 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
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
                  <p className="font-mono-tech text-[11px] font-semibold text-[var(--gold)] uppercase">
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
                    className="accent-[var(--gold)]"
                  />
                  Enable Free Demo
                </label>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-white/15 bg-black/30 px-3.5 py-2.5 text-xs text-zinc-300 hover:border-[var(--gold)]/40">
                <span className="inline-flex items-center gap-2 truncate">
                  <Download className="h-4 w-4 text-[var(--gold)] shrink-0" />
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

            {/* Private Master Files (Stored Privately, Unlock Tiers Automatically) */}
            <div className="space-y-3 rounded-2xl border border-[var(--gold)]/25 bg-black/35 p-4">
              <div>
                <p className="font-mono-tech text-[11px] font-semibold text-[var(--gold)] uppercase">
                  Private Master Files (WAV / Stems ZIP / MIDI / Clean MP3)
                </p>
                <p className="text-[11px] text-zinc-400">
                  Files upload straight to private storage (never public). Attaching WAV unlocks WAV Lease; WAV + Stems ZIP unlocks Trackout &amp; Unlimited; adding MIDI (separate or inside ZIP) unlocks Exclusive.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    ['masterMp3', 'Clean MP3 (320kbps)', '.mp3,audio/mpeg', masterMp3File, setMasterMp3File],
                    ['masterWav', '24-bit Master WAV', '.wav,audio/wav', masterWavFile, setMasterWavFile],
                    ['masterStems', 'Trackout Stems (.zip)', '.zip,application/zip', masterStemsFile, setMasterStemsFile],
                    ['masterMidi', 'Original MIDI (.mid)', '.mid,.midi,audio/midi', masterMidiFile, setMasterMidiFile],
                  ] as const
                ).map(([fieldKey, label, accept, fileVal, setter]) => (
                  <label
                    key={fieldKey}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-white/15 bg-black/30 px-3 py-2 text-xs text-zinc-300 hover:border-[var(--gold)]/50"
                  >
                    <span className="truncate">
                      {fileVal ? `✓ ${fileVal.name}` : label}
                    </span>
                    <input
                      type="file"
                      accept={accept}
                      data-testid={`beat-form-${fieldKey}`}
                      className="hidden"
                      onChange={(e) => setter(e.target.files?.[0] || null)}
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Optional Supported Storage Links */}
            <div className="space-y-2.5 rounded-2xl border border-white/10 bg-black/30 p-4">
              <div>
                <p className="font-mono-tech text-[11px] font-semibold text-zinc-200 uppercase">
                  Supported Storage Links (Optional Fallback)
                </p>
                <p className="text-[11px] text-zinc-500">
                  Direct HTTPS links only from configured Supabase/allowed storage hosts. Prefer uploading private masters above.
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
                  className="accent-[var(--gold)]"
                />
                Include in Spotlight Selection
              </label>

              <div className="flex items-center gap-2">
                <span className="text-xs text-zinc-400">Status:</span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as BeatStatus)}
                  className="rounded-lg border border-white/10 bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-white outline-none cursor-pointer"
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
