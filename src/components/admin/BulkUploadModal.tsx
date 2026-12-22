import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FolderUp,
  ImagePlus,
  Layers,
  Loader2,
  Music2,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { createBeat } from '../../api/client';
import type { BeatStatus, LicenseTier } from '../../types/store';
import { extractAudioPeaks } from '../../utils/audioPeaks';
import {
  GENRES,
  MUSICAL_KEYS,
  getFilenameStem,
  parseBeatFilename,
} from '../../utils/beatFilenameParser';

interface BulkUploadModalProps {
  licenses: LicenseTier[];
  defaultProducer: string;
  onClose: () => void;
  onCompleted: () => void;
}

type QueueItemStatus = 'pending' | 'analyzing' | 'uploading' | 'done' | 'error';

type MetaSource = 'filename' | 'id3' | 'audio' | null;

interface QueueItem {
  localId: string;
  file: File;
  coverFile: File | null;
  coverPreview: string;
  title: string;
  cleanTitle: string;
  rawTitle: string;
  titleEdited: boolean;
  bpm: string;
  bpmEdited: boolean;
  bpmSource: MetaSource;
  musicalKey: string;
  keyEdited: boolean;
  keySource: MetaSource;
  needsAudioDetect: boolean;
  preAnalyzing: boolean;
  cachedDuration?: number;
  cachedWaveform?: number[];
  genre: string;
  mood: string;
  tags: string;
  status: QueueItemStatus;
  error?: string;
}

const AUDIO_EXT_RE = /\.(mp3|wav|ogg|flac|m4a|aac)$/i;
const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|svg)$/i;

function isAudioFile(file: File): boolean {
  return file.type.startsWith('audio/') || AUDIO_EXT_RE.test(file.name);
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name);
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const BulkUploadModal: React.FC<BulkUploadModalProps> = ({
  licenses,
  defaultProducer,
  onClose,
  onCompleted,
}) => {
  const [producer, setProducer] = useState(defaultProducer);
  const [defaultGenre, setDefaultGenre] = useState<string>('Dark Trap');
  const [defaultMood, setDefaultMood] = useState('Dark');
  const [defaultTags, setDefaultTags] = useState('');
  const [defaultStatus, setDefaultStatus] = useState<BeatStatus>('active');
  const [freeDownload, setFreeDownload] = useState(false);
  const [cleanTitles, setCleanTitles] = useState(true);

  const [mp3Price, setMp3Price] = useState(
    String(licenses.find((l) => l.key === 'mp3')?.price ?? 29.99)
  );
  const [wavPrice, setWavPrice] = useState(
    String(licenses.find((l) => l.key === 'wav')?.price ?? 49.99)
  );
  const [stemsPrice, setStemsPrice] = useState(
    String(licenses.find((l) => l.key === 'stems')?.price ?? 99.99)
  );
  const [unlimitedPrice, setUnlimitedPrice] = useState(
    String(licenses.find((l) => l.key === 'unlimited')?.price ?? 199.99)
  );

  const [sharedCoverFile, setSharedCoverFile] = useState<File | null>(null);
  const [sharedCoverPreview, setSharedCoverPreview] = useState('');

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [currentUploadName, setCurrentUploadName] = useState('');
  const [uploadedAny, setUploadedAny] = useState(false);
  const cancelRef = useRef(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stats = useMemo(() => {
    const total = queue.length;
    const done = queue.filter((q) => q.status === 'done').length;
    const failed = queue.filter((q) => q.status === 'error').length;
    const pending = queue.filter((q) => q.status === 'pending').length;
    return { total, done, failed, pending };
  }, [queue]);

  const addFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    const audioFiles = files.filter(isAudioFile);
    const imageFiles = files.filter(isImageFile);

    const imageByStem = new Map<string, File>();
    for (const img of imageFiles) {
      imageByStem.set(getFilenameStem(img.name), img);
    }

    setQueue((prev) => {
      // First attach any matching images to existing queued items
      const updatedExisting = prev.map((item) => {
        if (item.coverFile) return item;
        const matched = imageByStem.get(getFilenameStem(item.file.name));
        if (!matched) return item;
        return {
          ...item,
          coverFile: matched,
          coverPreview: URL.createObjectURL(matched),
        };
      });

      const existingKeys = new Set(
        updatedExisting.map((item) => `${item.file.name}::${item.file.size}`)
      );

      const newItems: QueueItem[] = [];
      for (const file of audioFiles) {
        const dedupKey = `${file.name}::${file.size}`;
        if (existingKeys.has(dedupKey)) continue;
        existingKeys.add(dedupKey);

        const parsed = parseBeatFilename(file.name);
        const matchedImg = imageByStem.get(getFilenameStem(file.name)) || null;

        newItems.push({
          localId: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          file,
          coverFile: matchedImg,
          coverPreview: matchedImg ? URL.createObjectURL(matchedImg) : '',
          title: cleanTitles ? parsed.title : parsed.rawTitle,
          cleanTitle: parsed.title,
          rawTitle: parsed.rawTitle,
          titleEdited: false,
          bpm: String(parsed.bpm || 140),
          bpmEdited: false,
          bpmSource: parsed.bpm ? 'filename' : null,
          musicalKey: parsed.musicalKey || 'C Min',
          keyEdited: false,
          keySource: parsed.musicalKey ? 'filename' : null,
          needsAudioDetect: !parsed.bpm || !parsed.musicalKey,
          preAnalyzing: false,
          genre: defaultGenre,
          mood: defaultMood,
          tags: defaultTags,
          status: 'pending',
        });
      }

      return [...updatedExisting, ...newItems];
    });
  };

  // Automatically analyze audio files missing BPM or Key (1 at a time in background)
  const preAnalyzingRef = useRef(false);
  useEffect(() => {
    if (uploading || preAnalyzingRef.current) return;
    const nextItem = queue.find(
      (q) => q.status === 'pending' && q.needsAudioDetect && !q.preAnalyzing
    );
    if (!nextItem) return;

    let cancelled = false;
    preAnalyzingRef.current = true;
    const targetId = nextItem.localId;

    setQueue((prev) =>
      prev.map((item) => (item.localId === targetId ? { ...item, preAnalyzing: true } : item))
    );

    extractAudioPeaks(nextItem.file, 100, {
      detectBpm: nextItem.bpmSource !== 'filename',
      detectKey: nextItem.keySource !== 'filename',
    })
      .then((meta) => {
        if (cancelled) return;
        setQueue((prev) =>
          prev.map((item) => {
            if (item.localId !== targetId) return item;
            return {
              ...item,
              preAnalyzing: false,
              needsAudioDetect: false,
              cachedDuration: meta.duration,
              cachedWaveform: meta.waveform,
              bpm:
                !item.bpmEdited && item.bpmSource !== 'filename' && meta.detectedBpm
                  ? String(meta.detectedBpm)
                  : item.bpm,
              bpmSource:
                !item.bpmEdited && item.bpmSource !== 'filename' && meta.detectedBpm
                  ? meta.bpmSource
                  : item.bpmSource,
              musicalKey:
                !item.keyEdited && item.keySource !== 'filename' && meta.detectedKey
                  ? meta.detectedKey
                  : item.musicalKey,
              keySource:
                !item.keyEdited && item.keySource !== 'filename' && meta.detectedKey
                  ? meta.keySource
                  : item.keySource,
            };
          })
        );
      })
      .catch(() => {
        if (cancelled) return;
        setQueue((prev) =>
          prev.map((item) =>
            item.localId === targetId
              ? { ...item, preAnalyzing: false, needsAudioDetect: false }
              : item
          )
        );
      })
      .finally(() => {
        preAnalyzingRef.current = false;
      });

    return () => {
      cancelled = true;
    };
  }, [queue, uploading]);

  const handleToggleCleanTitles = (checked: boolean) => {
    setCleanTitles(checked);
    setQueue((prev) =>
      prev.map((item) =>
        item.titleEdited || item.status === 'done'
          ? item
          : { ...item, title: checked ? item.cleanTitle : item.rawTitle }
      )
    );
  };

  const applyDefaultsToAll = () => {
    setQueue((prev) =>
      prev.map((item) =>
        item.status === 'done'
          ? item
          : {
              ...item,
              genre: defaultGenre,
              mood: defaultMood,
              tags: defaultTags,
            }
      )
    );
  };

  const updateItem = (localId: string, patch: Partial<QueueItem>) => {
    setQueue((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item))
    );
  };

  const removeItem = (localId: string) => {
    setQueue((prev) => prev.filter((item) => item.localId !== localId));
  };

  const handleSharedCoverChange = (file: File | null) => {
    if (!file) {
      setSharedCoverFile(null);
      setSharedCoverPreview('');
      return;
    }
    setSharedCoverFile(file);
    setSharedCoverPreview(URL.createObjectURL(file));
  };

  const handleRowCoverChange = (localId: string, file: File | null) => {
    if (!file) return;
    updateItem(localId, {
      coverFile: file,
      coverPreview: URL.createObjectURL(file),
    });
  };

  const runUpload = async (onlyFailed = false) => {
    const targets = queue.filter((q) =>
      onlyFailed ? q.status === 'error' : q.status === 'pending' || q.status === 'error'
    );
    if (targets.length === 0) return;

    cancelRef.current = false;
    setUploading(true);

    let uploadedSharedCoverUrl = '';
    let successCount = 0;

    const pricesJson = JSON.stringify({
      mp3: Number(mp3Price) || 29.99,
      wav: Number(wavPrice) || 49.99,
      stems: Number(stemsPrice) || 99.99,
      unlimited: Number(unlimitedPrice) || 199.99,
      exclusive: null,
    });

    for (const target of targets) {
      if (cancelRef.current) break;

      setCurrentUploadName(target.title || target.file.name);
      updateItem(target.localId, { status: 'analyzing', error: undefined });

      try {
        // 1. Use pre-analyzed waveform & BPM/Key if already computed, otherwise extract now
        let duration = target.cachedDuration;
        let waveform = target.cachedWaveform;
        let finalBpm = Number(target.bpm) || 140;
        let finalKey = target.musicalKey || 'C Min';

        if (!duration || !waveform) {
          const meta = await extractAudioPeaks(target.file, 100, {
            detectBpm: !target.bpmEdited && target.bpmSource !== 'filename',
            detectKey: !target.keyEdited && target.keySource !== 'filename',
          });
          duration = meta.duration;
          waveform = meta.waveform;
          if (!target.bpmEdited && target.bpmSource !== 'filename' && meta.detectedBpm) {
            finalBpm = meta.detectedBpm;
            updateItem(target.localId, {
              bpm: String(meta.detectedBpm),
              bpmSource: meta.bpmSource,
            });
          }
          if (!target.keyEdited && target.keySource !== 'filename' && meta.detectedKey) {
            finalKey = meta.detectedKey;
            updateItem(target.localId, {
              musicalKey: meta.detectedKey,
              keySource: meta.keySource,
            });
          }
        }

        if (cancelRef.current) {
          updateItem(target.localId, { status: 'pending' });
          break;
        }

        // 2. Build FormData and upload to backend / Supabase
        updateItem(target.localId, { status: 'uploading' });

        const fd = new FormData();
        fd.append('audio', target.file);

        const usesSharedCover = !target.coverFile && Boolean(sharedCoverFile);
        if (target.coverFile) {
          fd.append('cover', target.coverFile);
        } else if (usesSharedCover && uploadedSharedCoverUrl) {
          fd.append('existingCoverUrl', uploadedSharedCoverUrl);
        } else if (usesSharedCover && sharedCoverFile) {
          fd.append('cover', sharedCoverFile);
        }

        fd.append('title', target.title.trim() || target.cleanTitle || 'UNTITLED');
        fd.append('producer', producer.trim() || defaultProducer);
        fd.append('bpm', String(Math.max(40, Math.min(240, finalBpm))));
        fd.append('musicalKey', finalKey);
        fd.append('genre', target.genre || defaultGenre);
        fd.append('mood', target.mood.trim() || defaultMood || 'Dark');
        fd.append(
          'tags',
          JSON.stringify(
            target.tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          )
        );
        fd.append('duration', String(duration));
        fd.append('waveform', JSON.stringify(waveform));
        fd.append('prices', pricesJson);
        fd.append('status', defaultStatus);
        fd.append('featured', 'false');
        fd.append('freeDownload', String(freeDownload));

        const res = await createBeat(fd);
        if (usesSharedCover && !uploadedSharedCoverUrl && res.beat?.coverUrl) {
          uploadedSharedCoverUrl = res.beat.coverUrl;
        }

        successCount += 1;
        setUploadedAny(true);
        updateItem(target.localId, { status: 'done', error: undefined });
      } catch (err) {
        updateItem(target.localId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Upload failed',
        });
      }
    }

    setUploading(false);
    setCurrentUploadName('');
    if (successCount > 0) {
      onCompleted();
    }
  };

  const handleClose = () => {
    if (uploading) {
      if (!window.confirm('Upload is still running. Stop after the current beat and close?')) {
        return;
      }
      cancelRef.current = true;
    }
    if (uploadedAny) {
      onCompleted();
    }
    onClose();
  };

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-black/45 px-3 py-2 text-xs text-white outline-none focus:border-white/40';

  const progressPct =
    stats.total > 0 ? Math.round(((stats.done + stats.failed) / stats.total) * 100) : 0;

  return (
    <div
      onClick={handleClose}
      className="studio-modal fixed inset-0 z-[140] flex items-center justify-center bg-black/80 p-3 sm:p-5 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Bulk Beat Upload"
        className="studio-batch relative flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[var(--bg-elevated)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-white" />
              <h3 className="font-display text-xl font-bold text-white">Bulk Beat Upload</h3>
              {stats.total > 0 && (
                <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 font-mono-tech text-[11px] font-semibold text-zinc-200">
                  {stats.done}/{stats.total} uploaded
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Drop 5, 20, or 50+ MP3/WAV beats at once. Title, BPM &amp; Key are parsed automatically from filenames (e.g.{' '}
              <span className="font-mono-tech text-zinc-300">POPPIN 165 BMAJ @MIRAY.mp3</span>).
            </p>
          </div>
          <button
            onClick={handleClose}
            aria-label="Close bulk upload"
            className="rounded-xl border border-white/10 bg-white/5 p-2 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Batch Defaults */}
          <div className="rounded-2xl border border-white/10 bg-black/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-zinc-300" />
                <span className="font-mono-tech text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
                  Batch Defaults (Applied to All Beats)
                </span>
              </div>
              {queue.length > 0 && !uploading && (
                <button
                  type="button"
                  onClick={applyDefaultsToAll}
                  className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                >
                  Apply Genre / Mood / Tags to All
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Producer</label>
                <input
                  value={producer}
                  onChange={(e) => setProducer(e.target.value)}
                  disabled={uploading}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Default Genre</label>
                <select
                  value={defaultGenre}
                  onChange={(e) => setDefaultGenre(e.target.value)}
                  disabled={uploading}
                  className={inputClass}
                >
                  {GENRES.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Default Mood</label>
                <input
                  value={defaultMood}
                  onChange={(e) => setDefaultMood(e.target.value)}
                  disabled={uploading}
                  placeholder="Dark"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Status</label>
                <select
                  value={defaultStatus}
                  onChange={(e) => setDefaultStatus(e.target.value as BeatStatus)}
                  disabled={uploading}
                  className={inputClass}
                >
                  <option value="active">Active (Live)</option>
                  <option value="draft">Draft (Hidden)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">
                  Default Tags (comma separated)
                </label>
                <input
                  value={defaultTags}
                  onChange={(e) => setDefaultTags(e.target.value)}
                  disabled={uploading}
                  placeholder="Future, Dark Trap, 808"
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">MP3 ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={1}
                    value={mp3Price}
                    onChange={(e) => setMp3Price(e.target.value)}
                    disabled={uploading}
                    className={`${inputClass} font-mono-tech`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">WAV ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={1}
                    value={wavPrice}
                    onChange={(e) => setWavPrice(e.target.value)}
                    disabled={uploading}
                    className={`${inputClass} font-mono-tech`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Stems ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={1}
                    value={stemsPrice}
                    onChange={(e) => setStemsPrice(e.target.value)}
                    disabled={uploading}
                    className={`${inputClass} font-mono-tech`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Unlim ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={1}
                    value={unlimitedPrice}
                    onChange={(e) => setUnlimitedPrice(e.target.value)}
                    disabled={uploading}
                    className={`${inputClass} font-mono-tech`}
                  />
                </div>
              </div>
            </div>

            {/* Shared Cover + Toggles */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/10">
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/10">
                  {sharedCoverPreview ? (
                    <img
                      src={sharedCoverPreview}
                      alt="Shared cover"
                      className="h-5 w-5 rounded object-cover"
                    />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5 text-zinc-400" />
                  )}
                  <span>
                    {sharedCoverFile ? `Shared Cover: ${sharedCoverFile.name}` : 'Set Shared Cover (Optional)'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploading}
                    className="hidden"
                    onChange={(e) => handleSharedCoverChange(e.target.files?.[0] || null)}
                  />
                </label>
                {sharedCoverFile && !uploading && (
                  <button
                    type="button"
                    onClick={() => handleSharedCoverChange(null)}
                    className="text-[11px] text-zinc-400 hover:text-rose-300 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cleanTitles}
                    disabled={uploading}
                    onChange={(e) => handleToggleCleanTitles(e.target.checked)}
                    className="accent-white"
                  />
                  Auto-clean titles (strip BPM/Key/@tag)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={freeDownload}
                    disabled={uploading}
                    onChange={(e) => setFreeDownload(e.target.checked)}
                    className="accent-white"
                  />
                  Free Tagged Demo
                </label>
              </div>
            </div>
          </div>

          {/* Drag & Drop Multi-File Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!uploading) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (!uploading && e.dataTransfer.files?.length) {
                addFiles(e.dataTransfer.files);
              }
            }}
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all ${
              dragOver
                ? 'border-white bg-white/10'
                : 'border-white/15 bg-black/25 hover:border-white/40 hover:bg-black/35'
            } ${uploading ? 'pointer-events-none opacity-60' : ''}`}
          >
            <FolderUp className="h-7 w-7 text-zinc-200" />
            <p className="mt-2 text-sm font-semibold text-white">
              Drag &amp; drop MP3 / WAV beats here, or click to select multiple files
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              Tip: You can also drop matching cover images alongside audio files (same filename = auto-paired).
              If omitted, clean dark covers are generated automatically.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="audio/*,image/*,.mp3,.wav,.ogg,.flac,.m4a,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  addFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </div>

          {/* Queue Table */}
          {queue.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono-tech text-xs text-zinc-400">
                  QUEUE ({queue.length} {queue.length === 1 ? 'BEAT' : 'BEATS'})
                </span>
                {!uploading && (
                  <button
                    type="button"
                    onClick={() => setQueue([])}
                    className="text-xs text-zinc-500 hover:text-rose-300 cursor-pointer"
                  >
                    Clear Queue
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {queue.map((item) => {
                  const isLocked = uploading || item.status === 'done';
                  const isTooBig = item.file.size > 48 * 1024 * 1024;
                  const thumbSrc = item.coverPreview || sharedCoverPreview;

                  return (
                    <div
                      key={item.localId}
                      className={`rounded-2xl border p-3 transition-colors ${
                        item.status === 'done'
                          ? 'border-emerald-500/30 bg-emerald-500/5'
                          : item.status === 'error'
                          ? 'border-rose-500/40 bg-rose-500/5'
                          : item.status === 'uploading' || item.status === 'analyzing'
                          ? 'border-white/30 bg-white/5'
                          : 'border-white/10 bg-[var(--bg)]'
                      }`}
                    >
                      <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12 lg:items-center">
                        {/* Cover + File Info */}
                        <div className="flex items-center gap-2.5 lg:col-span-4">
                          <label
                            title="Click to set individual cover for this beat"
                            className={`relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-black/50 ${
                              isLocked ? 'opacity-70' : 'cursor-pointer hover:border-white/40'
                            }`}
                          >
                            {thumbSrc ? (
                              <img
                                src={thumbSrc}
                                alt={item.title}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Music2 className="h-4 w-4 text-zinc-500" />
                            )}
                            {!isLocked && (
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) =>
                                  handleRowCoverChange(item.localId, e.target.files?.[0] || null)
                                }
                              />
                            )}
                          </label>

                          <div className="min-w-0 flex-1">
                            <input
                              value={item.title}
                              disabled={isLocked}
                              onChange={(e) =>
                                updateItem(item.localId, {
                                  title: e.target.value,
                                  titleEdited: true,
                                })
                              }
                              placeholder="Beat title"
                              className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-white/40 disabled:opacity-65"
                            />
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-zinc-500 font-mono-tech">
                              <span className="truncate">{item.file.name}</span>
                              <span className={isTooBig ? 'text-amber-400 font-semibold' : ''}>
                                {formatFileSize(item.file.size)}
                              </span>
                              {item.preAnalyzing ? (
                                <span className="inline-flex items-center gap-1 text-zinc-300">
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" /> Detecting BPM &amp; Key...
                                </span>
                              ) : (item.bpmSource || item.keySource) ? (
                                <span className="text-emerald-400/80">
                                  auto ({item.bpmSource === item.keySource
                                    ? item.bpmSource
                                    : [item.bpmSource, item.keySource].filter(Boolean).join('/')})
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {/* BPM */}
                        <div className="grid grid-cols-3 gap-2 lg:col-span-4">
                          <input
                            type="number"
                            min={40}
                            max={240}
                            value={item.bpm}
                            disabled={isLocked}
                            onChange={(e) =>
                              updateItem(item.localId, { bpm: e.target.value, bpmEdited: true })
                            }
                            title="BPM"
                            className="rounded-lg border border-white/10 bg-black/45 px-2 py-1.5 font-mono-tech text-xs text-white outline-none focus:border-white/40 disabled:opacity-65"
                          />

                          <select
                            value={item.musicalKey}
                            disabled={isLocked}
                            onChange={(e) =>
                              updateItem(item.localId, {
                                musicalKey: e.target.value,
                                keyEdited: true,
                              })
                            }
                            title="Musical Key"
                            className="rounded-lg border border-white/10 bg-black/45 px-2 py-1.5 text-xs text-white outline-none focus:border-white/40 disabled:opacity-65"
                          >
                            {MUSICAL_KEYS.map((k) => (
                              <option key={k} value={k}>
                                {k}
                              </option>
                            ))}
                          </select>

                          <select
                            value={item.genre}
                            disabled={isLocked}
                            onChange={(e) => updateItem(item.localId, { genre: e.target.value })}
                            title="Genre"
                            className="rounded-lg border border-white/10 bg-black/45 px-2 py-1.5 text-xs text-white outline-none focus:border-white/40 disabled:opacity-65"
                          >
                            {GENRES.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Tags + Status + Delete */}
                        <div className="flex items-center gap-2 lg:col-span-4">
                          <input
                            value={item.tags}
                            disabled={isLocked}
                            onChange={(e) => updateItem(item.localId, { tags: e.target.value })}
                            placeholder="Tags (optional)"
                            className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-xs text-white outline-none focus:border-white/40 disabled:opacity-65"
                          />

                          {/* Status Badge */}
                          <div className="shrink-0">
                            {item.status === 'done' && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Done
                              </span>
                            )}
                            {item.status === 'analyzing' && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px] font-medium text-zinc-200">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Peaks...
                              </span>
                            )}
                            {item.status === 'uploading' && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2 py-1 text-[11px] font-semibold text-white">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading
                              </span>
                            )}
                            {item.status === 'error' && (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 text-[11px] font-semibold text-rose-300">
                                <AlertCircle className="h-3.5 w-3.5" /> Error
                              </span>
                            )}
                          </div>

                          {!uploading && (
                            <button
                              type="button"
                              onClick={() => removeItem(item.localId)}
                              aria-label="Remove from queue"
                              className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-zinc-400 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {item.error && (
                        <p className="mt-2 text-[11px] text-rose-300">{item.error}</p>
                      )}
                      {isTooBig && item.status === 'pending' && (
                        <p className="mt-1.5 text-[11px] text-amber-300">
                          File is over 48 MB — Supabase Free bucket limit is 50 MB. Consider MP3 320kbps for streaming preview.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer with Live Progress + Upload Action */}
        <div className="border-t border-white/10 bg-[var(--bg)] px-6 py-4 space-y-3">
          {uploading && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300 truncate">
                  Uploading <strong className="text-white">{currentUploadName}</strong>...
                </span>
                <span className="font-mono-tech text-zinc-400">
                  {stats.done + stats.failed} / {stats.total} ({progressPct}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-white transition-all duration-300"
                  style={{ width: `${Math.max(5, progressPct)}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-400">
              {stats.total === 0
                ? 'Select or drag audio files above to start.'
                : stats.done === stats.total
                ? `All ${stats.done} beats published to your store!`
                : `${stats.pending} ready${stats.done ? ` • ${stats.done} done` : ''}${
                    stats.failed ? ` • ${stats.failed} failed` : ''
                  }`}
            </p>

            <div className="flex items-center gap-2.5">
              {uploading ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelRef.current = true;
                  }}
                  className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                >
                  Stop After Current
                </button>
              ) : (
                <>
                  {stats.failed > 0 && (
                    <button
                      type="button"
                      onClick={() => runUpload(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Retry Failed ({stats.failed})
                    </button>
                  )}

                  {stats.done === stats.total && stats.total > 0 ? (
                    <button
                      type="button"
                      onClick={handleClose}
                      className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
                    >
                      <CheckCircle2 className="h-4 w-4" /> Done
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={stats.pending + stats.failed === 0}
                      onClick={() => runUpload(false)}
                      className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
                    >
                      <Upload className="h-4 w-4" />
                      Upload {stats.pending + stats.failed}{' '}
                      {stats.pending + stats.failed === 1 ? 'Beat' : 'Beats'}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
