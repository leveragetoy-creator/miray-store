import React, { useEffect, useRef, useState } from 'react';
import { Check, Crop, X, ZoomIn } from 'lucide-react';

interface CoverCropModalProps {
  file: File | null;
  onCancel: () => void;
  onCropped: (croppedFile: File, previewUrl: string) => void;
}

export const CoverCropModal: React.FC<CoverCropModalProps> = ({ file, onCancel, onCropped }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setLoaded(true);
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
      setLoaded(false);
    };
  }, [file]);

  useEffect(() => {
    if (!loaded || !imgRef.current || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 320;
    canvas.width = size;
    canvas.height = size;
    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, size, size);

    const img = imgRef.current;
    const baseScale = Math.max(size / img.width, size / img.height);
    const scale = baseScale * zoom;
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = (size - drawW) / 2 + offsetX;
    const y = (size - drawH) / 2 + offsetY;

    ctx.drawImage(img, x, y, drawW, drawH);
  }, [loaded, zoom, offsetX, offsetY]);

  if (!file) return null;

  const handleExport = () => {
    const img = imgRef.current;
    if (!img) return;
    const out = document.createElement('canvas');
    const outSize = 800;
    out.width = outSize;
    out.height = outSize;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    const ratio = outSize / 320;
    const baseScale = Math.max(outSize / img.width, outSize / img.height);
    const scale = baseScale * zoom;
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const x = (outSize - drawW) / 2 + offsetX * ratio;
    const y = (outSize - drawH) / 2 + offsetY * ratio;

    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, outSize, outSize);
    ctx.drawImage(img, x, y, drawW, drawH);

    out.toBlob(
      (blob) => {
        if (!blob) return;
        const baseName = file.name.replace(/\.[^.]+$/, '');
        const webpFile = new File([blob], `${baseName}.webp`, { type: 'image/webp' });
        const preview = URL.createObjectURL(webpFile);
        onCropped(webpFile, preview);
      },
      'image/webp',
      0.88
    );
  };

  return (
    <div
      onClick={onCancel}
      className="studio-modal fixed inset-0 z-[150] flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Crop cover"
        className="w-full max-h-[94dvh] overflow-y-auto max-w-sm rounded-3xl border border-white/15 bg-[var(--bg-surface)] p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between pb-3">
          <div className="flex items-center gap-2">
            <Crop className="h-4 w-4 text-[var(--gold)]" />
            <h4 className="font-display text-sm font-bold text-white">Crop Cover (1:1 WebP)</h4>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close crop editor"
            className="rounded-lg p-1 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex justify-center">
          <canvas
            ref={canvasRef}
            width={320}
            height={320}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = { x: e.clientX, y: e.clientY, ox: offsetX, oy: offsetY };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current) return;
              setOffsetX(dragRef.current.ox + (e.clientX - dragRef.current.x));
              setOffsetY(dragRef.current.oy + (e.clientY - dragRef.current.y));
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            className="aspect-square w-full max-w-[280px] rounded-2xl border border-[var(--gold)]/35 cursor-grab active:cursor-grabbing touch-none"
          />
        </div>

        <div className="mt-4 flex items-center gap-3">
          <ZoomIn className="h-4 w-4 text-zinc-400 shrink-0" />
          <input
            type="range"
            min={1}
            max={2.6}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="flex-1 accent-[var(--gold)] cursor-pointer"
          />
          <span className="font-mono-tech text-[11px] text-zinc-400 w-10 text-right">
            {Math.round(zoom * 100)}%
          </span>
        </div>

        <p className="mt-2 text-center text-[11px] text-zinc-500">
          Drag image to frame • Exports optimized 800×800 WebP
        </p>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-xl border border-white/10 bg-white/5 py-2.5 text-xs font-semibold text-zinc-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="btn-accent flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" /> Apply WebP Crop
          </button>
        </div>
      </div>
    </div>
  );
};
