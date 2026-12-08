import React, { useRef, useState } from 'react';
import {
  Eye,
  Heart,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Repeat,
  Share2,
} from 'lucide-react';
import { formatTimecode } from '../utils/hinglishEngine';

interface ReelPhonePreviewProps {
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  /** Direct DOM ref updated at 60fps without React re-renders */
  timecodeRef: React.RefObject<HTMLSpanElement | null>;
  /** Direct DOM ref for the cut scrubber fill bar updated at 60fps */
  scrubberFillRef?: React.RefObject<HTMLDivElement | null>;
  showSafeZone: boolean;
  onToggleSafeZone: () => void;
  isPlaying: boolean;
  loopCut: boolean;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  trimStart: number;
  trimEnd: number;
  clipElapsedSec: number;
  onSeekClipTime: (clipSec: number) => void;
  clipTimeLabel: string;
  captionPositionY: number;
  onCaptionPositionYChange: (nextY: number) => void;
}

export const ReelPhonePreview: React.FC<ReelPhonePreviewProps> = ({
  previewCanvasRef,
  timecodeRef,
  scrubberFillRef,
  showSafeZone,
  onToggleSafeZone,
  isPlaying,
  loopCut,
  onTogglePlay,
  onToggleLoop,
  trimStart,
  trimEnd,
  clipElapsedSec,
  onSeekClipTime,
  clipTimeLabel,
  captionPositionY,
  onCaptionPositionYChange,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const captionDragRef = useRef<{
    pointerId: number;
    startClientY: number;
    startPosY: number;
    rectHeight: number;
    movedVertically: boolean;
  } | null>(null);
  const scrubDragRef = useRef<{ pointerId: number } | null>(null);

  const [isDraggingCaption, setIsDraggingCaption] = useState(false);
  const [snappedCenter, setSnappedCenter] = useState(false);

  const clipDuration = Math.max(0.1, trimEnd - trimStart);
  const scrubPct = Math.max(0, Math.min(100, (clipElapsedSec / clipDuration) * 100));

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const vp = viewportRef.current;
    if (!vp) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    const rect = vp.getBoundingClientRect();
    captionDragRef.current = {
      pointerId: e.pointerId,
      startClientY: e.clientY,
      startPosY: captionPositionY,
      rectHeight: Math.max(1, rect.height),
      movedVertically: false,
    };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = captionDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const deltaPx = e.clientY - drag.startClientY;
    if (!drag.movedVertically && Math.abs(deltaPx) > 5) {
      drag.movedVertically = true;
      setIsDraggingCaption(true);
    }
    if (!drag.movedVertically) return;

    const deltaPct = (deltaPx / drag.rectHeight) * 100;
    let nextY = Math.max(14, Math.min(84, drag.startPosY + deltaPct));

    // Magnetic center snap at 50% height (within ±2.5%)
    if (Math.abs(nextY - 50) <= 2.5) {
      nextY = 50;
      setSnappedCenter(true);
    } else {
      setSnappedCenter(false);
    }
    onCaptionPositionYChange(Math.round(nextY));
  };

  const finishCanvasPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = captionDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const wasTap = !drag.movedVertically;
    captionDragRef.current = null;
    setIsDraggingCaption(false);
    setSnappedCenter(false);
    if (wasTap) {
      onTogglePlay();
    }
  };

  const scrubFromClientX = (clientX: number) => {
    const el = scrubberRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)),
    );
    onSeekClipTime(frac * clipDuration);
  };

  const handleScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    scrubDragRef.current = { pointerId: e.pointerId };
    scrubFromClientX(e.clientX);
  };

  const handleScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubDragRef.current || scrubDragRef.current.pointerId !== e.pointerId) {
      return;
    }
    scrubFromClientX(e.clientX);
  };

  const finishScrubPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubDragRef.current || scrubDragRef.current.pointerId !== e.pointerId) {
      return;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    scrubDragRef.current = null;
  };

  return (
    <section
      aria-label="9:16 Vertical Reel Preview"
      className="flex shrink-0 flex-col items-center justify-center border-b border-white/10 bg-[#09090B] px-3 py-2 lg:h-full lg:min-h-0 lg:flex-1 lg:border-b-0 lg:border-r lg:px-4"
    >
      {/* Top Preview Controls */}
      <div className="mb-1.5 flex w-full max-w-[380px] shrink-0 items-center justify-between gap-2 lg:max-w-full">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-zinc-200">9:16 Live Preview</span>
          <span className="hidden text-zinc-600 sm:inline" aria-hidden="true">·</span>
          <span className="hidden font-mono text-[11px] tabular-nums text-zinc-400 sm:inline">
            {formatTimecode(trimStart).slice(0, 7)} → {formatTimecode(trimEnd).slice(0, 7)}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleSafeZone}
          aria-pressed={showSafeZone}
          className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors sm:min-h-[26px] whitespace-nowrap ${
            showSafeZone
              ? 'border-violet-500/50 bg-violet-500/15 text-violet-200'
              : 'border-white/10 bg-zinc-900/80 text-zinc-400 hover:border-white/20 hover:text-zinc-200'
          }`}
        >
          <Eye className="h-3 w-3" />
          Safe-Zone
        </button>
      </div>

      {/* Exact 9:16 Smartphone Bezel Frame (Mobile: 42dvh max 380px | Desktop: fits cleanly inside center column up to 640px) */}
      <div className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden py-0.5">
        <div
          className="relative mx-auto inline-flex h-[42dvh] max-h-[380px] w-auto items-center justify-center rounded-[24px] border-[4px] border-zinc-800 bg-zinc-950 p-1 shadow-[0_24px_64px_rgba(0,0,0,0.75)] ring-1 ring-white/10 lg:h-full lg:max-h-[640px] lg:rounded-[28px] lg:border-[5px]"
          data-testid="phone-preview-frame"
        >
          {/* Minimal top earpiece speaker pill */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-2 left-1/2 z-30 h-1.5 w-12 -translate-x-1/2 rounded-full bg-zinc-900/90 ring-1 ring-white/10 lg:top-2.5 lg:w-14"
          />

          {/* Interactive exact 9:16 Canvas viewport (tap to Play/Pause · drag vertically to reposition captions) */}
          <div
            ref={viewportRef}
            className="relative aspect-[9/16] h-full w-auto overflow-hidden rounded-[18px] bg-black lg:rounded-[21px]"
          >
            <canvas
              ref={previewCanvasRef}
              width={540}
              height={960}
              data-testid="reel-preview-canvas"
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={finishCanvasPointer}
              onPointerCancel={finishCanvasPointer}
              style={{ touchAction: 'none' }}
              title="Tap to Play/Pause · Drag vertically to reposition captions"
              className={`block h-full w-full touch-none ${
                isDraggingCaption ? 'cursor-ns-resize' : 'cursor-pointer'
              }`}
            />

            {/* Horizontal 50% Center-Snap Guide Line while dragging captions directly on phone preview */}
            {isDraggingCaption && (
              <div
                aria-hidden="true"
                data-testid="caption-snap-guide"
                className="pointer-events-none absolute inset-0 z-25"
              >
                <div
                  className={`absolute inset-x-0 top-1/2 h-px transition-colors ${
                    snappedCenter
                      ? 'bg-cyan-400 shadow-[0_0_8px_rgba(6,182,212,0.95)]'
                      : 'border-t border-dashed border-white/35'
                  }`}
                />
                <div className="absolute right-2 top-1/2 -translate-y-6 rounded border border-cyan-500/35 bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-cyan-300">
                  Y {captionPositionY}% {snappedCenter ? '· CENTER' : ''}
                </div>
              </div>
            )}

            {/* Platform Safe-Zone Wireframe Overlay (Preview-only, never baked into export) */}
            {showSafeZone && (
              <div
                data-testid="safe-zone-overlay"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20"
              >
                <div className="absolute inset-x-0 top-0 flex h-[11%] items-end justify-between border-b border-dashed border-amber-400/50 bg-amber-500/8 px-3 pb-1.5">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-amber-300/90">
                    Reels · Shorts · TikTok Top UI
                  </span>
                </div>

                <div className="absolute bottom-[20%] right-1.5 flex w-[17%] flex-col items-center justify-end gap-3 rounded-lg border border-dashed border-rose-400/55 bg-rose-500/10 py-3 text-white/75">
                  <Heart className="h-4 w-4" />
                  <MessageCircle className="h-4 w-4" />
                  <Share2 className="h-4 w-4" />
                  <Music2 className="h-3.5 w-3.5" />
                </div>

                <div className="absolute inset-x-0 bottom-0 flex h-[20%] flex-col justify-end gap-1.5 border-t border-dashed border-rose-400/55 bg-rose-500/10 p-3">
                  <div className="h-2 w-24 rounded bg-white/25" />
                  <div className="h-1.5 w-36 rounded bg-white/18" />
                  <span className="font-mono text-[9px] uppercase tracking-wider text-rose-300/90">
                    Avoid Caption Overlap
                  </span>
                </div>

                <div className="absolute left-3 right-[20%] top-1/2 -translate-y-1/2 border-t border-dashed border-cyan-400/45" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Integrated Cut-Clip Play/Pause + Touch Scrubber Bar (Strict 0 -> clipDuration) */}
      <div className="mt-2 flex w-full max-w-[380px] items-center gap-2.5 lg:max-w-[420px]">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause cut clip' : 'Play cut clip'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-cyan-500 text-zinc-950 transition-colors hover:bg-cyan-400 active:scale-95 sm:h-8 sm:w-8"
        >
          {isPlaying ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="h-4 w-4 fill-current" />
          )}
        </button>

        {/* Touch-enabled Cut Scrubber */}
        <div
          ref={scrubberRef}
          role="slider"
          aria-label="Cut clip scrubber"
          aria-valuemin={0}
          aria-valuemax={Number(clipDuration.toFixed(2))}
          aria-valuenow={Number(clipElapsedSec.toFixed(2))}
          tabIndex={0}
          data-testid="cut-scrubber-bar"
          onPointerDown={handleScrubPointerDown}
          onPointerMove={handleScrubPointerMove}
          onPointerUp={finishScrubPointer}
          onPointerCancel={finishScrubPointer}
          style={{ touchAction: 'none' }}
          className="relative flex h-8 flex-1 cursor-pointer touch-none items-center"
        >
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              ref={scrubberFillRef}
              style={{ width: `${scrubPct}%` }}
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-violet-400"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleLoop}
          aria-pressed={loopCut}
          aria-label="Toggle loop cut clip"
          title="Loop Cut Clip (L)"
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors sm:h-8 sm:w-8 ${
            loopCut
              ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-300'
              : 'border-white/10 bg-zinc-900 text-zinc-500 hover:text-zinc-200'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" />
        </button>

        <span
          ref={timecodeRef}
          data-testid="preview-timecode"
          className="shrink-0 font-mono text-[11px] tabular-nums text-zinc-300"
        >
          {clipTimeLabel}
        </span>
      </div>
    </section>
  );
};
