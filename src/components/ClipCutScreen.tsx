import React from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Play, Scissors } from 'lucide-react';
import type { WordToken } from '../types/studio';
import { WaveformTimeline } from './WaveformTimeline';

interface ClipCutScreenProps {
  videoSlotRef: React.RefObject<HTMLDivElement | null>;
  demoCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  playheadRef: React.RefObject<HTMLDivElement | null>;
  timecodeRef: React.RefObject<HTMLSpanElement | null>;
  isDemo: boolean;
  videoName: string;
  videoWidth: number;
  videoHeight: number;
  duration: number;
  currentTime: number;
  trimStart: number;
  trimEnd: number;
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
}

export const ClipCutScreen: React.FC<ClipCutScreenProps> = ({
  videoSlotRef,
  demoCanvasRef,
  playheadRef,
  timecodeRef,
  isDemo,
  videoName,
  videoWidth,
  videoHeight,
  duration,
  currentTime,
  trimStart,
  trimEnd,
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
}) => {
  const selectedDuration = Math.max(0.1, trimEnd - trimStart);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#09090B]"
      data-testid="clip-cut-screen"
    >
      {/* Stage 1 Sub-header */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/10 bg-zinc-900/40 px-3 py-2 sm:px-5 sm:py-2.5">
        <div className="flex items-center gap-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-zinc-100">
            <Scissors className="h-3.5 w-3.5 text-cyan-400" />
            <span>Step 1 · Cut Your Clip</span>
          </div>
          <span className="hidden text-zinc-600 md:inline" aria-hidden="true">·</span>
          <span className="hidden text-zinc-400 md:inline">
            Drag the Cyan/Violet handles or slide the highlighted window bar to select your exact moment
          </span>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3">
          <span
            ref={timecodeRef}
            className="font-mono text-xs tabular-nums text-zinc-400"
          >
            {selectedDuration.toFixed(2)}s selected
          </span>

          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={onProceedToEditor}
            data-testid="continue-to-studio-btn"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 px-3.5 text-xs font-semibold text-zinc-950 shadow-sm transition-opacity hover:opacity-95 sm:min-h-[34px] sm:px-4 whitespace-nowrap"
          >
            Continue to 9:16 Studio
            <ArrowRight className="h-3.5 w-3.5 stroke-[2.25]" />
          </motion.button>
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
