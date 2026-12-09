import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  GripHorizontal,
  Pause,
  Play,
  Repeat,
  ZoomIn,
} from 'lucide-react';
import type { WordToken } from '../types/studio';
import {
  formatTimecode,
  groupWordsIntoPhrases,
  parseTimecode,
} from '../utils/hinglishEngine';

interface WaveformTimelineProps {
  duration: number;
  currentTime: number;
  /** Direct DOM ref driven by 60fps requestAnimationFrame via transform: translateX(...) */
  playheadRef: React.RefObject<HTMLDivElement | null>;
  trimStart: number;
  trimEnd: number;
  /** When true (Dashboard Stage 2), locks waveform & scrubber strictly to [trimStart, trimEnd] mapped as 00:00.0 -> clipDuration */
  cutOnlyMode?: boolean;
  isPlaying: boolean;
  loopCut: boolean;
  playbackRate: number;
  waveformPeaks: Float32Array;
  words: WordToken[];
  wordsPerLine: number;
  onSeek: (timeSec: number) => void;
  onTogglePlay: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onSetTrim: (start: number, end: number, commitHistory: boolean) => void;
  onToggleLoop: () => void;
  onPlaybackRateChange: (rate: number) => void;
}

type ActiveTimelineDrag =
  | { kind: 'scrub'; pointerId: number }
  | { kind: 'edge'; edge: 'start' | 'end'; pointerId: number; latestStart: number; latestEnd: number }
  | {
      kind: 'window';
      pointerId: number;
      pointerStartX: number;
      trackWidth: number;
      initialStart: number;
      windowDur: number;
      latestStart: number;
      latestEnd: number;
    };

export const WaveformTimeline: React.FC<WaveformTimelineProps> = ({
  duration,
  currentTime,
  playheadRef,
  trimStart,
  trimEnd,
  cutOnlyMode = false,
  isPlaying,
  loopCut,
  playbackRate,
  waveformPeaks,
  words,
  wordsPerLine,
  onSeek,
  onTogglePlay,
  onStepFrame,
  onSetTrim,
  onToggleLoop,
  onPlaybackRateChange,
}) => {
  const [zoom, setZoom] = useState(1);
  const [startInput, setStartInput] = useState(formatTimecode(trimStart));
  const [endInput, setEndInput] = useState(formatTimecode(trimEnd));
  const [trackWidthPx, setTrackWidthPx] = useState(800);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<ActiveTimelineDrag | null>(null);

  useEffect(() => {
    setStartInput(formatTimecode(trimStart));
  }, [trimStart]);

  useEffect(() => {
    setEndInput(formatTimecode(trimEnd));
  }, [trimEnd]);

  // Track exact pixel width via ResizeObserver so transform: translateX(...) & waveform stay razor-sharp
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setTrackWidthPx(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [zoom]);

  const phrases = useMemo(
    () => groupWordsIntoPhrases(words, wordsPerLine),
    [words, wordsPerLine],
  );

  const safeDur = Math.max(0.1, duration);
  const clipDuration = Math.max(0.1, trimEnd - trimStart);

  // Sync playhead DOM transform when paused/seeked/resized/zoomed
  useEffect(() => {
    const el = playheadRef.current;
    if (!el) return;
    const frac = cutOnlyMode
      ? Math.max(0, Math.min(1, (currentTime - trimStart) / clipDuration))
      : Math.max(0, Math.min(1, currentTime / safeDur));
    el.style.transform = `translate3d(${frac * trackWidthPx}px, 0, 0)`;
  }, [currentTime, safeDur, trimStart, clipDuration, cutOnlyMode, trackWidthPx, playheadRef]);

  // Render crisp dual-mirror audio waveform on HTML5 Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(100, trackWidthPx);
    const height = canvas.clientHeight || 52;
    if (
      canvas.width !== Math.round(width * dpr) ||
      canvas.height !== Math.round(height * dpr)
    ) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const midY = height / 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    const totalBars = waveformPeaks.length || 1;
    const startFrac = duration > 0 ? trimStart / duration : 0;
    const endFrac = duration > 0 ? trimEnd / duration : 1;

    if (cutOnlyMode) {
      // Slice waveform peaks strictly to [trimStart, trimEnd]
      const startIdx = Math.floor(startFrac * totalBars);
      const endIdx = Math.max(startIdx + 1, Math.ceil(endFrac * totalBars));
      const sliceCount = Math.max(1, endIdx - startIdx);
      const barSpacing = width / sliceCount;
      const barW = Math.max(1.5, barSpacing * 0.65);

      for (let i = 0; i < sliceCount; i++) {
        const amp = waveformPeaks[Math.min(totalBars - 1, startIdx + i)] ?? 0.12;
        const barH = Math.max(2, amp * (height * 0.84));
        const x = i * barSpacing;
        const localFrac = i / Math.max(1, sliceCount - 1);
        const r = Math.round(6 + (139 - 6) * localFrac);
        const g = Math.round(182 + (92 - 182) * localFrac);
        const b = Math.round(212 + (246 - 212) * localFrac);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.9)`;
        ctx.fillRect(x, midY - barH / 2, barW, barH);
      }
    } else {
      const barSpacing = width / totalBars;
      const barW = Math.max(1.5, barSpacing * 0.65);

      for (let i = 0; i < totalBars; i++) {
        const frac = i / totalBars;
        const amp = waveformPeaks[i] ?? 0.08;
        const barH = Math.max(2, amp * (height * 0.82));
        const x = i * barSpacing;
        const inSelection = frac >= startFrac && frac <= endFrac;

        if (inSelection) {
          const localFrac =
            (frac - startFrac) / Math.max(0.001, endFrac - startFrac);
          const r = Math.round(6 + (139 - 6) * localFrac);
          const g = Math.round(182 + (92 - 182) * localFrac);
          const b = Math.round(212 + (246 - 212) * localFrac);
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.88)`;
        } else {
          ctx.fillStyle = 'rgba(113, 113, 122, 0.35)';
        }

        ctx.fillRect(x, midY - barH / 2, barW, barH);
      }
    }

    ctx.restore();
  }, [waveformPeaks, trimStart, trimEnd, duration, trackWidthPx, cutOnlyMode]);

  const startPct = (trimStart / safeDur) * 100;
  const endPct = (trimEnd / safeDur) * 100;

  const clientXToAbsTime = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return trimStart;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)),
    );
    if (cutOnlyMode) {
      return trimStart + frac * clipDuration;
    }
    return frac * safeDur;
  };

  // Click or touch-drag anywhere directly on the audio waveform to seek instantaneously
  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = { kind: 'scrub', pointerId: e.pointerId };
    onSeek(clientXToAbsTime(e.clientX));
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'scrub' || d.pointerId !== e.pointerId) return;
    onSeek(clientXToAbsTime(e.clientX));
  };

  const finishTrackPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'scrub' || d.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragRef.current = null;
  };

  // Drag Cyan Start Handle or Violet End Handle (with setPointerCapture for touch)
  const handleTrimEdgePointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    edge: 'start' | 'end',
  ) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = {
      kind: 'edge',
      edge,
      pointerId: e.pointerId,
      latestStart: trimStart,
      latestEnd: trimEnd,
    };
  };

  const handleTrimEdgePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'edge' || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const t = clientXToAbsTime(e.clientX);
    if (d.edge === 'start') {
      d.latestStart = Math.max(0, Math.min(d.latestEnd - 0.5, t));
    } else {
      d.latestEnd = Math.min(safeDur, Math.max(d.latestStart + 0.5, t));
    }
    onSetTrim(
      Number(d.latestStart.toFixed(3)),
      Number(d.latestEnd.toFixed(3)),
      false,
    );
  };

  const finishTrimEdgePointer = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'edge' || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragRef.current = null;
    onSetTrim(
      Number(d.latestStart.toFixed(3)),
      Number(d.latestEnd.toFixed(3)),
      true,
    );
  };

  // Drag the highlighted middle bar to slide the entire selected clip window preserving exact duration
  const handleWindowPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const el = trackRef.current;
    if (!el) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const rect = el.getBoundingClientRect();
    const windowDur = Math.max(0.5, trimEnd - trimStart);
    dragRef.current = {
      kind: 'window',
      pointerId: e.pointerId,
      pointerStartX: e.clientX,
      trackWidth: Math.max(1, rect.width),
      initialStart: trimStart,
      windowDur,
      latestStart: trimStart,
      latestEnd: trimStart + windowDur,
    };
  };

  const handleWindowPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'window' || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dxSec = ((e.clientX - d.pointerStartX) / d.trackWidth) * safeDur;
    const maxStart = Math.max(0, safeDur - d.windowDur);
    d.latestStart = Math.max(0, Math.min(maxStart, d.initialStart + dxSec));
    d.latestEnd = Math.min(safeDur, d.latestStart + d.windowDur);
    onSetTrim(
      Number(d.latestStart.toFixed(3)),
      Number(d.latestEnd.toFixed(3)),
      false,
    );
  };

  const finishWindowPointer = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.kind !== 'window' || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragRef.current = null;
    onSetTrim(
      Number(d.latestStart.toFixed(3)),
      Number(d.latestEnd.toFixed(3)),
      true,
    );
    onSeek(Number(d.latestStart.toFixed(3)));
  };

  const commitStartInput = () => {
    const parsed = parseTimecode(startInput);
    if (parsed === null) {
      setStartInput(formatTimecode(trimStart));
      return;
    }
    const clamped = Math.max(0, Math.min(trimEnd - 0.5, parsed));
    onSetTrim(Number(clamped.toFixed(3)), trimEnd, true);
  };

  const commitEndInput = () => {
    const parsed = parseTimecode(endInput);
    if (parsed === null) {
      setEndInput(formatTimecode(trimEnd));
      return;
    }
    const clamped = Math.min(safeDur, Math.max(trimStart + 0.5, parsed));
    onSetTrim(trimStart, Number(clamped.toFixed(3)), true);
  };

  const setInAtPlayhead = () => {
    const nextStart = Math.max(0, Math.min(trimEnd - 0.5, currentTime));
    onSetTrim(Number(nextStart.toFixed(3)), trimEnd, true);
  };

  const setOutAtPlayhead = () => {
    const nextEnd = Math.min(safeDur, Math.max(trimStart + 0.5, currentTime));
    onSetTrim(trimStart, Number(nextEnd.toFixed(3)), true);
  };

  return (
    <section
      aria-label="Waveform Timeline and Clip Cutter"
      className="safe-area-bottom safe-area-x flex shrink-0 flex-col border-t border-white/10 bg-zinc-950/95"
    >
      {/* Top NLE Transport & Millisecond Timecode Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5 sm:px-4">
        {/* Left: Playback & Frame Step Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            aria-label="Step back 1 frame"
            title="Step -1 Frame (←)"
            className="flex h-8 w-8 items-center justify-center rounded-md border border-white/10 bg-zinc-900 text-zinc-300 transition-colors hover:border-white/20 hover:text-white sm:h-7 sm:w-7"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title="Play / Pause (Space)"
            className="flex h-8 w-9 items-center justify-center rounded-md bg-cyan-500 text-zinc-950 transition-colors hover:bg-cyan-400 sm:h-7 sm:w-8"
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(1)}
            aria-label="Step forward 1 frame"
            title="Step +1 Frame (→)"
            className="flex h-8 w-8 items-center justify-center rounded-md border border-white/10 bg-zinc-900 text-zinc-300 transition-colors hover:border-white/20 hover:text-white sm:h-7 sm:w-7"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          {!cutOnlyMode && (
            <>
              <span className="mx-1 h-4 w-px bg-white/10" aria-hidden="true" />
              <button
                type="button"
                onClick={setInAtPlayhead}
                title="Set Start Cut at Playhead (I)"
                className="h-8 rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 text-[11px] font-medium text-cyan-300 transition-colors hover:bg-cyan-500/20 sm:h-7 whitespace-nowrap"
              >
                Set In (I)
              </button>
              <button
                type="button"
                onClick={setOutAtPlayhead}
                title="Set End Cut at Playhead (O)"
                className="h-8 rounded-md border border-violet-500/35 bg-violet-500/10 px-2 text-[11px] font-medium text-violet-300 transition-colors hover:bg-violet-500/20 sm:h-7 whitespace-nowrap"
              >
                Set Out (O)
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleLoop}
            aria-pressed={loopCut}
            title="Toggle Loop Cut Clip (L)"
            className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors sm:h-7 whitespace-nowrap ${
              loopCut
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Repeat className="h-3 w-3" />
            Loop Cut
          </button>

          {/* Playback Speed */}
          <div className="hidden items-center rounded-md border border-white/10 bg-zinc-900 p-0.5 sm:flex">
            {[0.5, 1, 1.5].map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => onPlaybackRateChange(rate)}
                aria-pressed={playbackRate === rate}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
                  playbackRate === rate
                    ? 'bg-zinc-800 text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        {/* Center: Editable Millisecond Timecodes (Full Cut Mode) OR Cut Range Telemetry (Dashboard Cut-Only Mode) */}
        {cutOnlyMode ? (
          <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-zinc-300">
            <span className="font-sans text-[11px] text-cyan-400">Cut Range</span>
            <span>00:00.0</span>
            <span className="text-zinc-600">→</span>
            <span data-testid="clip-duration">{formatTimecode(clipDuration).slice(0, 7)}</span>
            <span className="text-[11px] text-zinc-500">({clipDuration.toFixed(1)}s)</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
            <label className="flex items-center gap-1.5 text-zinc-400">
              <span className="font-sans text-[11px] text-cyan-400">Start</span>
              <input
                type="text"
                aria-label="Start cut timecode"
                value={startInput}
                onChange={(e) => setStartInput(e.target.value)}
                onBlur={commitStartInput}
                onKeyDown={(e) => e.key === 'Enter' && commitStartInput()}
                className="w-[80px] rounded border border-white/10 bg-zinc-900 px-1.5 py-0.5 text-center text-xs text-zinc-100 focus:border-cyan-500 focus:outline-none sm:w-[84px]"
              />
            </label>

            <label className="flex items-center gap-1.5 text-zinc-400">
              <span className="font-sans text-[11px] text-violet-400">End</span>
              <input
                type="text"
                aria-label="End cut timecode"
                value={endInput}
                onChange={(e) => setEndInput(e.target.value)}
                onBlur={commitEndInput}
                onKeyDown={(e) => e.key === 'Enter' && commitEndInput()}
                className="w-[80px] rounded border border-white/10 bg-zinc-900 px-1.5 py-0.5 text-center text-xs text-zinc-100 focus:border-violet-500 focus:outline-none sm:w-[84px]"
              />
            </label>

            <div className="hidden items-center gap-1 text-zinc-400 md:flex">
              <span className="font-sans text-[11px] text-zinc-500">Clip</span>
              <span className="font-semibold text-zinc-200" data-testid="clip-duration">
                {clipDuration.toFixed(2)}s
              </span>
            </div>
          </div>
        )}

        {/* Right: Timeline Zoom Slider (1x to 8x) */}
        <div className="hidden items-center gap-2 sm:flex">
          <ZoomIn className="h-3.5 w-3.5 text-zinc-400" />
          <label className="sr-only" htmlFor="timeline-zoom">
            Timeline zoom
          </label>
          <input
            id="timeline-zoom"
            type="range"
            min={1}
            max={8}
            step={0.5}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="studio-slider w-20"
          />
          <span className="w-7 font-mono text-[11px] tabular-nums text-zinc-400">
            {zoom.toFixed(1)}x
          </span>
        </div>
      </div>

      {/* Scrollable Waveform Track + Slidable Clip Window Bar + Trim Handles + Caption Markers */}
      <div className="overflow-x-auto px-3 py-2 sm:px-4">
        <div
          ref={trackRef}
          data-testid="waveform-track"
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={finishTrackPointer}
          onPointerCancel={finishTrackPointer}
          style={{ width: `${zoom * 100}%`, minWidth: '100%', touchAction: 'none' }}
          className="relative select-none touch-none"
        >
          {/* Waveform Container */}
          <div className="relative h-12 w-full cursor-pointer overflow-hidden rounded-lg border border-white/10 bg-zinc-900/70 sm:h-13">
            <canvas
              ref={canvasRef}
              data-testid="waveform-canvas"
              className="h-full w-full"
            />

            {!cutOnlyMode && (
              <>
                {/* Dimmed trimmed-off regions outside active cut */}
                <div
                  aria-hidden="true"
                  style={{ width: `${startPct}%` }}
                  className="pointer-events-none absolute inset-y-0 left-0 bg-zinc-950/75"
                />
                <div
                  aria-hidden="true"
                  style={{ left: `${endPct}%`, right: 0 }}
                  className="pointer-events-none absolute inset-y-0 bg-zinc-950/75"
                />

                {/* Active Cut Selection Top/Bottom Frame */}
                <div
                  aria-hidden="true"
                  style={{
                    left: `${startPct}%`,
                    width: `${Math.max(0, endPct - startPct)}%`,
                  }}
                  className="pointer-events-none absolute inset-y-0 border-y border-cyan-400/55"
                />

                {/* Draggable Highlighted Middle Bar to Slide Entire Clip Window (Keeps Exact Duration) */}
                <button
                  type="button"
                  data-testid="trim-window-bar"
                  aria-label="Slide selected clip window"
                  title="Drag to slide entire selected clip window while keeping exact duration"
                  onPointerDown={handleWindowPointerDown}
                  onPointerMove={handleWindowPointerMove}
                  onPointerUp={finishWindowPointer}
                  onPointerCancel={finishWindowPointer}
                  style={{
                    left: `${startPct}%`,
                    width: `${Math.max(0, endPct - startPct)}%`,
                    touchAction: 'none',
                  }}
                  className="absolute top-0 z-15 flex h-4 cursor-grab touch-none items-center justify-center bg-gradient-to-r from-cyan-500/85 via-sky-400/85 to-violet-500/85 text-zinc-950 opacity-90 transition-opacity hover:opacity-100 active:cursor-grabbing sm:h-3.5"
                >
                  <GripHorizontal className="h-3 w-3" />
                </button>

                {/* Draggable Start Cut Handle (Cyan) */}
                <button
                  type="button"
                  aria-label="Drag start cut handle"
                  onPointerDown={(e) => handleTrimEdgePointerDown(e, 'start')}
                  onPointerMove={handleTrimEdgePointerMove}
                  onPointerUp={finishTrimEdgePointer}
                  onPointerCancel={finishTrimEdgePointer}
                  style={{ left: `${startPct}%`, touchAction: 'none' }}
                  className="absolute inset-y-0 z-20 -ml-2.5 flex w-5 cursor-ew-resize touch-none items-center justify-center rounded-l bg-cyan-500 text-zinc-950 shadow-md transition-colors hover:bg-cyan-400 sm:-ml-2 sm:w-4"
                >
                  <span className="h-5 w-0.5 rounded-full bg-zinc-950/80" />
                </button>

                {/* Draggable End Cut Handle (Violet) */}
                <button
                  type="button"
                  aria-label="Drag end cut handle"
                  onPointerDown={(e) => handleTrimEdgePointerDown(e, 'end')}
                  onPointerMove={handleTrimEdgePointerMove}
                  onPointerUp={finishTrimEdgePointer}
                  onPointerCancel={finishTrimEdgePointer}
                  style={{ left: `${endPct}%`, touchAction: 'none' }}
                  className="absolute inset-y-0 z-20 -ml-2.5 flex w-5 cursor-ew-resize touch-none items-center justify-center rounded-r bg-violet-500 text-zinc-950 shadow-md transition-colors hover:bg-violet-400 sm:-ml-2 sm:w-4"
                >
                  <span className="h-5 w-0.5 rounded-full bg-zinc-950/80" />
                </button>
              </>
            )}

            {/* Zero-React-Lag GPU-Composited Playhead Needle */}
            <div
              ref={playheadRef}
              aria-hidden="true"
              data-testid="playhead-needle"
              style={{ transform: 'translate3d(0px, 0, 0)', willChange: 'transform' }}
              className="pointer-events-none absolute inset-y-0 left-0 z-30 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
            >
              <div className="absolute -left-1.5 -top-0.5 h-2.5 w-3.5 rounded-b-sm bg-white" />
            </div>
          </div>

          {/* Caption Phrase Markers Track directly underneath Waveform */}
          <div className="relative mt-1 h-5 w-full rounded bg-zinc-900/50">
            {phrases.length === 0 ? (
              <div className="flex h-full items-center px-2 text-[10px] text-zinc-600">
                Caption phrase alignment markers will appear here after AI transcription
              </div>
            ) : (
              phrases.map((phrase) => {
                const absStart = trimStart + phrase.start;
                const absEnd = trimStart + phrase.end;
                const left = cutOnlyMode
                  ? (phrase.start / clipDuration) * 100
                  : (absStart / safeDur) * 100;
                const width = cutOnlyMode
                  ? Math.max(1.5, ((phrase.end - phrase.start) / clipDuration) * 100)
                  : Math.max(1.2, ((absEnd - absStart) / safeDur) * 100);
                const isActive = currentTime >= absStart && currentTime <= absEnd;

                return (
                  <button
                    key={phrase.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSeek(absStart + 0.01);
                    }}
                    title={`${phrase.words.map((w) => w.text).join(' ')} (${formatTimecode(phrase.start)})`}
                    style={{ left: `${Math.max(0, Math.min(98, left))}%`, width: `${Math.min(100 - left, width)}%` }}
                    className={`absolute top-0.5 bottom-0.5 truncate rounded px-1.5 text-left text-[10px] font-medium transition-colors ${
                      isActive
                        ? 'bg-cyan-500 text-zinc-950'
                        : 'border border-white/10 bg-zinc-800/90 text-zinc-300 hover:border-cyan-400/50 hover:text-white'
                    }`}
                  >
                    {phrase.words.map((w) => w.text).join(' ')}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
