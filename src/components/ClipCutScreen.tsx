import React from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Film, Play, RefreshCw, Scissors, Trash2 } from 'lucide-react';
import type { OutputAspectRatio, WordToken } from '../types/studio';
import { AspectRatioSelector } from './AspectRatioSelector';
import { WaveformTimeline } from './WaveformTimeline';

interface ClipCutScreenProps {
  videoSlotRef: React.RefObject<HTMLDivElement | null>;
  demoCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  playheadRef: React.RefObject<HTMLDivElement | null>;
  timecodeRef: React.RefObject<HTMLSpanElement | null>;
  isDemo: boolean;
  videoName: string;
  videoSize?: number;
  videoWidth: number;
  videoHeight: number;
  duration: number;
  currentTime: number;
  trimStart: number;
  trimEnd: number;
  outputRatio: OutputAspectRatio;
  onOutputRatioChange: (ratio: OutputAspectRatio) => void;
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
  playbackNotice?: string | null;
  onProceedToEditor: () => void;
  onDeleteClip: () => void;
  onReplaceClip: () => void;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'In-memory';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatFullDuration(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export const ClipCutScreen: React.FC<ClipCutScreenProps> = ({
  videoSlotRef,
  demoCanvasRef,
  playheadRef,
  timecodeRef,
  isDemo,
  videoName,
  videoSize,
  videoWidth,
  videoHeight,
  duration,
  currentTime,
  trimStart,
  trimEnd,
  outputRatio,
  onOutputRatioChange,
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
  playbackNotice,
  onProceedToEditor,
  onDeleteClip,
  onReplaceClip,
}) => {
  const selectedDuration = Math.max(0.1, trimEnd - trimStart);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#09090B]"
      data-testid="clip-cut-screen"
    >
      {/* Stage 1 Sub-header */}
      <div className="relative z-20 flex flex-col gap-2 border-b border-white/10 bg-zinc-900/40 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-2.5">
        <div className="flex items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-zinc-100 whitespace-nowrap">
            <Scissors className="h-3.5 w-3.5 text-cyan-400" />
            <span>Step 1 · Cut Your Clip</span>
          </div>
          <span className="hidden text-zinc-600 xl:inline" aria-hidden="true">·</span>
          <span className="hidden text-zinc-400 xl:inline">
            Select output ratio, drag Cyan/Violet handles to trim, then enter Studio
          </span>
        </div>

        <div className="flex flex-col items-stretch gap-2 sm:items-end">
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <span className="text-[11px] font-medium text-zinc-400 whitespace-nowrap sm:hidden">
              Target Ratio
            </span>
            <AspectRatioSelector
              value={outputRatio}
              onChange={onOutputRatioChange}
              compact
              testIdPrefix="cut-ratio"
            />
          </div>

          <div className="flex items-center justify-between gap-2.5 sm:justify-end sm:gap-3">
            <span
              ref={timecodeRef}
              className="font-mono text-xs tabular-nums text-zinc-400 whitespace-nowrap"
            >
              {selectedDuration.toFixed(2)}s selected
            </span>

            <motion.button
              whileTap={{ scale: 0.97 }}
              type="button"
              onClick={onProceedToEditor}
              data-testid="continue-to-studio-btn"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 px-3.5 text-xs font-semibold text-zinc-950 shadow-sm transition-opacity hover:opacity-95 sm:min-h-[32px] sm:px-4 whitespace-nowrap"
            >
              Continue to {outputRatio} Studio
              <ArrowRight className="h-3.5 w-3.5 stroke-[2.25]" />
            </motion.button>
          </div>
        </div>
      </div>

      {/* Selected Clip Bar with Memory-Safe Delete Clip & Replace Clip Controls */}
      <div
        data-testid="selected-clip-bar"
        className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-zinc-950/80 px-3 py-2 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <Film className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
          <span
            className="max-w-[170px] truncate font-medium text-zinc-200 sm:max-w-[280px]"
            title={videoName}
            data-testid="selected-clip-name"
          >
            {videoName}
          </span>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span
            data-testid="selected-clip-size"
            className="font-mono text-[11px] tabular-nums text-zinc-400 whitespace-nowrap"
          >
            {isDemo ? 'Demo Clip' : formatFileSize(videoSize)}
          </span>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span
            data-testid="selected-clip-duration"
            className="font-mono text-[11px] tabular-nums text-cyan-300 whitespace-nowrap"
          >
            Full {formatFullDuration(duration)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onReplaceClip}
            data-testid="cut-replace-clip-btn"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/12 bg-zinc-900/90 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-cyan-500/40 hover:bg-zinc-800 hover:text-white whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5 text-cyan-400" />
            <span>Replace Clip</span>
          </button>
          <button
            type="button"
            onClick={onDeleteClip}
            data-testid="cut-delete-clip-btn"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 text-xs font-semibold text-rose-300 transition-colors hover:border-rose-400/60 hover:bg-rose-500/22 hover:text-rose-200 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete Clip</span>
          </button>
        </div>
      </div>

      {/* Large Centered Source Preview (Hosts the single App-level master <video>) */}
      <div className="flex min-h-0 flex-1 items-center justify-center p-3 sm:p-4 lg:p-6">
        <div
          ref={videoSlotRef}
          onClick={onTogglePlay}
          style={{
            aspectRatio: `${Math.max(1, videoWidth)} / ${Math.max(1, videoHeight)}`,
          }}
          className="relative h-full max-h-full max-w-full cursor-pointer overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl"
        >
          {isDemo && (
            <canvas
              ref={demoCanvasRef}
              width={videoWidth}
              height={videoHeight}
              data-testid="cut-demo-canvas"
              className="h-full w-full cursor-pointer object-contain"
            />
          )}

          <div className="pointer-events-none absolute left-2.5 top-2.5 z-20 rounded border border-white/10 bg-zinc-950/80 px-2 py-1 font-mono text-[10px] text-zinc-300 backdrop-blur-md sm:text-[11px]">
            {videoName} · {videoWidth}×{videoHeight}
          </div>

          {playbackNotice && !isPlaying && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onTogglePlay();
              }}
              data-testid="cut-tap-to-play-btn"
              className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-zinc-950/90 px-3 py-1.5 text-xs font-semibold text-cyan-200 shadow-lg backdrop-blur-md hover:bg-zinc-900"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>{playbackNotice}</span>
            </button>
          )}
        </div>
      </div>

      {/* Bottom Precision Waveform Cutter */}
      <WaveformTimeline
        duration={duration}
        currentTime={currentTime}
        playheadRef={playheadRef}
        trimStart={trimStart}
        trimEnd={trimEnd}
        isPlaying={isPlaying}
        loopCut={loopCut}
        playbackRate={playbackRate}
        waveformPeaks={waveformPeaks}
        words={words}
        wordsPerLine={wordsPerLine}
        onSeek={onSeek}
        onTogglePlay={onTogglePlay}
        onStepFrame={onStepFrame}
        onSetTrim={onSetTrim}
        onToggleLoop={onToggleLoop}
        onPlaybackRateChange={onPlaybackRateChange}
      />
    </div>
  );
};
