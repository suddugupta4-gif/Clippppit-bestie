import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  Heart,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Repeat,
  Share2,
  Sparkles,
} from 'lucide-react';
import type { OutputAspectRatio } from '../types/studio';
import { getAspectRatioSpec } from '../utils/aspectRatios';
import { formatTimecode } from '../utils/hinglishEngine';
import { AspectRatioSelector } from './AspectRatioSelector';

interface ReelPhonePreviewProps {
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  /** Direct DOM ref updated at 60fps without React re-renders */
  timecodeRef: React.RefObject<HTMLSpanElement | null>;
  /** Direct DOM ref for the cut scrubber fill bar updated at 60fps */
  scrubberFillRef?: React.RefObject<HTMLDivElement | null>;
  outputRatio: OutputAspectRatio;
  onOutputRatioChange: (ratio: OutputAspectRatio) => void;
  showSafeZone: boolean;
  onToggleSafeZone: () => void;
  hdClarity?: boolean;
  onToggleHdClarity?: () => void;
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
  outputRatio,
  onOutputRatioChange,
  showSafeZone,
  onToggleSafeZone,
  hdClarity = false,
  onToggleHdClarity,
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
  const stageAreaRef = useRef<HTMLDivElement>(null);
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
  const [frameBoxSize, setFrameBoxSize] = useState<{ w: number; h: number } | null>(
    null,
  );

  const ratioSpec = getAspectRatioSpec(outputRatio);
  const isPhoneBezel = outputRatio === '9:16';
  const clipDuration = Math.max(0.1, trimEnd - trimStart);
  const scrubPct = Math.max(
    0,
    Math.min(100, (clipElapsedSec / clipDuration) * 100),
  );

  // Measure available center preview stage and fit any aspect ratio (9:16 -> 16:9) without clipping or distortion
  useEffect(() => {
    const area = stageAreaRef.current;
    if (!area) return;

    const computeFit = () => {
      const rect = area.getBoundingClientRect();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      const isDesktop = vw >= 1024;

      const maxAvailW = isDesktop
        ? Math.max(180, rect.width - 12)
        : Math.max(180, Math.min(rect.width - 8, vw * 0.92));
      const maxAvailH = isDesktop
        ? Math.max(180, Math.min(rect.height - 8, vh - 210))
        : Math.max(180, Math.min(rect.height > 40 ? rect.height - 4 : vh * 0.42, vh * 0.42));

      const targetAspect = ratioSpec.w / ratioSpec.h;
      let fitW = maxAvailW;
      let fitH = fitW / targetAspect;
      if (fitH > maxAvailH) {
        fitH = maxAvailH;
        fitW = fitH * targetAspect;
      }

      setFrameBoxSize({
        w: Math.max(140, Math.floor(fitW)),
        h: Math.max(140, Math.floor(fitH)),
      });
    };

    computeFit();
    const ro = new ResizeObserver(computeFit);
    ro.observe(area);
    window.addEventListener('resize', computeFit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', computeFit);
    };
  }, [ratioSpec.w, ratioSpec.h]);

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
      aria-label={`${outputRatio} Live Preview`}
      className="flex shrink-0 flex-col items-center justify-center border-b border-white/10 bg-[#09090B] px-3 py-2 lg:h-full lg:min-h-0 lg:flex-1 lg:border-b-0 lg:border-r lg:px-4"
    >
      {/* Top Preview Controls + Compact Multi-Ratio Switcher */}
      <div className="mb-1.5 flex w-full max-w-[440px] shrink-0 flex-col gap-1.5 lg:max-w-full">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span
              data-testid="preview-ratio-heading"
              className="font-semibold text-zinc-200 whitespace-nowrap"
            >
              {outputRatio} Live Preview
            </span>
            <span className="hidden text-zinc-600 sm:inline" aria-hidden="true">·</span>
            <span className="hidden font-mono text-[11px] tabular-nums text-zinc-400 sm:inline whitespace-nowrap">
              {formatTimecode(trimStart).slice(0, 7)} →{' '}
              {formatTimecode(trimEnd).slice(0, 7)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {onToggleHdClarity && (
              <button
                type="button"
                onClick={onToggleHdClarity}
                aria-pressed={hdClarity}
                data-testid="hd-clarity-preview-toggle"
                title="Preview subtle HD Clarity & Color Pop grade on video layers"
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors sm:min-h-[26px] whitespace-nowrap ${
                  hdClarity
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-white/10 bg-zinc-900/80 text-zinc-400 hover:border-white/20 hover:text-zinc-200'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                HD Pop
              </button>
            )}

            <button
              type="button"
              onClick={onToggleSafeZone}
              aria-pressed={showSafeZone}
              data-testid="safe-zone-toggle-btn"
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors sm:min-h-[26px] whitespace-nowrap ${
                showSafeZone
                  ? 'border-violet-500/50 bg-violet-500/15 text-violet-200'
                  : 'border-white/10 bg-zinc-900/80 text-zinc-400 hover:border-white/20 hover:text-zinc-200'
              }`}
            >
              <Eye className="h-3 w-3" />
              Safe-Zone
            </button>
          </div>
        </div>

        <div className="flex items-center justify-center lg:justify-start">
          <AspectRatioSelector
            value={outputRatio}
            onChange={onOutputRatioChange}
            compact
            testIdPrefix="preview-ratio"
          />
        </div>
      </div>

      {/* Responsive Morphing Preview Frame (Phone Bezel for 9:16 -> Studio Monitor Frame for 4:5, 1:1, 3:4, 16:9) */}
      <div
        ref={stageAreaRef}
        className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden py-0.5"
      >
        <div
          style={{
            aspectRatio: `${ratioSpec.w} / ${ratioSpec.h}`,
            ...(frameBoxSize
              ? { width: `${frameBoxSize.w}px`, height: `${frameBoxSize.h}px` }
              : {}),
          }}
          className={`relative mx-auto inline-flex max-h-[42dvh] max-w-[92vw] items-center justify-center bg-zinc-950 transition-[border-radius] duration-200 lg:max-h-[calc(100dvh-210px)] lg:max-w-full ${
            isPhoneBezel
              ? 'rounded-[24px] border-[4px] border-zinc-800 p-1 shadow-[0_24px_64px_rgba(0,0,0,0.75)] ring-1 ring-white/10 lg:rounded-[28px] lg:border-[5px]'
              : 'rounded-xl border-2 border-zinc-800 p-1 shadow-[0_20px_54px_rgba(0,0,0,0.72)] ring-1 ring-white/10'
          }`}
          data-testid="phone-preview-frame"
          data-output-ratio={outputRatio}
        >
          {/* Minimal top earpiece speaker pill strictly for 9:16 phone bezel */}
          {isPhoneBezel && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-2 left-1/2 z-30 h-1.5 w-12 -translate-x-1/2 rounded-full bg-zinc-900/90 ring-1 ring-white/10 lg:top-2.5 lg:w-14"
            />
          )}

          {/* Interactive Canvas viewport (tap to Play/Pause · drag vertically to reposition captions) */}
          <div
            ref={viewportRef}
            style={{ aspectRatio: `${ratioSpec.w} / ${ratioSpec.h}` }}
            className={`relative h-full w-full overflow-hidden bg-black ${
              isPhoneBezel ? 'rounded-[18px] lg:rounded-[21px]' : 'rounded-[8px]'
            }`}
          >
            <canvas
              ref={previewCanvasRef}
              width={ratioSpec.preview.w}
              height={ratioSpec.preview.h}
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

            {/* Horizontal 50% Center-Snap Guide Line while dragging captions directly on preview */}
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

            {/* Adaptive Platform Safe-Zone Overlay (Preview-only, never baked into export) */}
            {showSafeZone && (
              <div
                data-testid="safe-zone-overlay"
                data-safe-ratio={outputRatio}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-20"
              >
                {outputRatio === '9:16' && (
                  <>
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
                  </>
                )}

                {(outputRatio === '4:5' || outputRatio === '1:1' || outputRatio === '3:4') && (
                  <>
                    <div className="absolute inset-[5%] rounded-lg border border-dashed border-cyan-400/55" />
                    <div className="absolute inset-x-0 top-0 flex h-[9%] items-end justify-between border-b border-dashed border-amber-400/45 bg-amber-500/8 px-3 pb-1">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-amber-300/90">
                        {outputRatio === '3:4'
                          ? 'Portrait Feed Safe Margin'
                          : 'IG / FB Feed Safe Frame'}
                      </span>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 flex h-[11%] items-center justify-between border-t border-dashed border-rose-400/50 bg-rose-500/8 px-3">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-rose-300/90">
                        Keep Text Inside Inner Box
                      </span>
                    </div>
                  </>
                )}

                {outputRatio === '16:9' && (
                  <>
                    <div className="absolute inset-x-0 top-0 flex h-[13%] items-end justify-between border-b border-dashed border-amber-400/50 bg-amber-500/8 px-3 pb-1.5">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-amber-300/90">
                        YouTube Title Overlay Safe-Zone
                      </span>
                    </div>
                    <div className="absolute inset-x-0 bottom-0 flex h-[17%] items-center justify-between border-t border-dashed border-rose-400/55 bg-rose-500/10 px-3">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-rose-300/90">
                        YouTube Player Controls Bar
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Integrated Cut-Clip Play/Pause + Touch Scrubber Bar (Strict 0 -> clipDuration) */}
      <div className="mt-2 flex w-full max-w-[380px] items-center gap-2.5 lg:max-w-[440px]">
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
