import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  Clapperboard,
  Download,
  FileText,
  HelpCircle,
  Redo2,
  Scissors,
  Settings,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import type {
  CloudAiEngine,
  HardwareMode,
  OutputAspectRatio,
  StudioStage,
} from '../types/studio';

interface StudioHeaderProps {
  stage: StudioStage;
  hasVideo: boolean;
  videoName?: string;
  outputRatio: OutputAspectRatio;
  trimStart: number;
  trimEnd: number;
  cloudEngine: CloudAiEngine;
  hardwareMode: HardwareMode;
  hardwareFallbackNotice?: string | null;
  canUndo: boolean;
  canRedo: boolean;
  hasCaptions: boolean;
  onSwitchStage: (stage: 'cut' | 'editor') => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSettings: () => void;
  onExportSrt: () => void;
  onOpenExportModal: () => void;
  onChangeVideo: () => void;
  onDeleteClip: () => void;
}

const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: 'Space', label: 'Play / Pause preview' },
  { keys: '← / →', label: 'Step ±1 Frame (33ms)' },
  { keys: 'I', label: 'Set Start Cut at playhead' },
  { keys: 'O', label: 'Set End Cut at playhead' },
  { keys: 'L', label: 'Toggle Loop Cut Clip' },
  { keys: 'Ctrl+Z', label: 'Undo edit' },
  { keys: 'Ctrl+Shift+Z', label: 'Redo edit' },
];

function formatShortTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  stage,
  hasVideo,
  videoName,
  outputRatio,
  trimStart,
  trimEnd,
  cloudEngine,
  hardwareMode,
  hardwareFallbackNotice,
  canUndo,
  canRedo,
  hasCaptions,
  onSwitchStage,
  onUndo,
  onRedo,
  onOpenSettings,
  onExportSrt,
  onOpenExportModal,
  onChangeVideo,
  onDeleteClip,
}) => {
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const deleteConfirmRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showShortcuts && !confirmDelete) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        showShortcuts &&
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        setShowShortcuts(false);
      }
      if (
        confirmDelete &&
        deleteConfirmRef.current &&
        !deleteConfirmRef.current.contains(e.target as Node)
      ) {
        setConfirmDelete(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [showShortcuts, confirmDelete]);

  // Reset confirmation popover if clip is cleared
  useEffect(() => {
    if (!hasVideo) {
      setConfirmDelete(false);
    }
  }, [hasVideo]);

  const handleDeleteClick = () => {
    if (hasCaptions) {
      setConfirmDelete((prev) => !prev);
    } else {
      setConfirmDelete(false);
      onDeleteClip();
    }
  };

  const engineLabel =
    cloudEngine === 'whisper-turbo'
      ? 'Workers AI · Whisper Turbo'
      : cloudEngine === 'nova-3'
        ? 'Workers AI · Nova-3'
        : hardwareMode === 'webgpu'
          ? 'Offline WebGPU'
          : 'Offline WASM q8';

  const activeCutDuration = Math.max(0, trimEnd - trimStart);

  return (
    <header className="safe-area-top safe-area-x sticky top-0 z-30 flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#09090B]/95 px-2.5 py-1.5 backdrop-blur-xl sm:min-h-14 sm:gap-3 sm:px-4 sm:py-2 lg:px-5">
      {/* Zone 1: Brand + Mobile Back-to-Cut + Engine Info */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {/* Mobile Back to Cut Button (< 1024px when inside Studio) */}
        {hasVideo && stage === 'editor' && (
          <button
            type="button"
            onClick={() => onSwitchStage('cut')}
            data-testid="mobile-recut-btn"
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/12 px-2.5 text-xs font-semibold text-cyan-200 transition-colors active:bg-cyan-500/25 lg:hidden whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Cut</span>
          </button>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-violet-500 text-zinc-950 sm:h-8 sm:w-8">
            <Clapperboard className="h-3.5 w-3.5 stroke-[2.25] sm:h-4 sm:w-4" />
          </div>
          <span
            className={`text-sm font-bold tracking-tight text-zinc-100 whitespace-nowrap ${
              hasVideo && stage === 'editor' ? 'hidden sm:inline' : 'inline'
            }`}
          >
            ClipCraft Studio
          </span>
        </div>

        <span
          className={`hidden h-4 w-px bg-white/10 ${
            stage === 'editor' ? '2xl:block' : 'xl:block'
          }`}
          aria-hidden="true"
        />

        <div
          className={`hidden items-center gap-2 text-xs text-zinc-400 whitespace-nowrap ${
            stage === 'editor' ? '2xl:flex' : 'xl:flex'
          }`}
        >
          <span className="font-medium text-cyan-400">Free AI</span>
          <span aria-hidden="true">·</span>
          <span>Zero Keys</span>
          <span aria-hidden="true">·</span>
          <span
            className={`font-mono text-[11px] ${
              hardwareFallbackNotice ? 'text-amber-300' : 'text-zinc-300'
            }`}
            title={hardwareFallbackNotice ?? 'Cloudflare Workers AI with offline browser fallback'}
            data-testid="hardware-mode"
          >
            {engineLabel}
          </span>
        </div>

        {hasVideo && videoName && (
          <>
            <span className="hidden h-4 w-px bg-white/10 2xl:block" aria-hidden="true" />
            <span
              className="hidden max-w-[140px] truncate text-xs text-zinc-500 2xl:block"
              title={videoName}
            >
              {videoName}
            </span>
          </>
        )}
      </div>

      {/* Zone 2: Desktop Active Cut Pill Badge + Re-Cut Clip OR Stage Switcher */}
      {hasVideo && stage === 'editor' ? (
        <div className="hidden min-w-0 items-center gap-2 lg:flex">
          <div
            data-testid="active-cut-badge"
            className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/35 bg-cyan-500/10 px-3 py-1 font-mono text-[11px] tabular-nums text-cyan-100 whitespace-nowrap"
          >
            <Scissors className="h-3 w-3 shrink-0 text-cyan-400" />
            <span className="font-sans font-medium text-cyan-300">Active Cut:</span>
            <span>
              {formatShortTime(trimStart)} → {formatShortTime(trimEnd)}
            </span>
            <span className="text-cyan-300/90">
              ({activeCutDuration.toFixed(1)}s)
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSwitchStage('cut')}
            data-testid="recut-clip-btn"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-white/15 bg-zinc-900/90 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-cyan-400/50 hover:bg-zinc-800 hover:text-white whitespace-nowrap"
          >
            <ArrowLeft className="h-3 w-3 text-cyan-400" />
            Re-Cut Clip
          </button>
        </div>
      ) : hasVideo ? (
        <nav
          aria-label="Workflow steps"
          className="hidden items-center rounded-lg border border-white/10 bg-zinc-900/75 p-0.5 sm:flex"
        >
          <button
            type="button"
            onClick={() => onSwitchStage('cut')}
            aria-current={stage === 'cut' ? 'step' : undefined}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              stage === 'cut'
                ? 'bg-cyan-500/18 text-cyan-200 border border-cyan-500/35'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>1 · Cut Clip</span>
          </button>
          <button
            type="button"
            onClick={() => onSwitchStage('editor')}
            aria-current={stage === 'editor' ? 'step' : undefined}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              stage === 'editor'
                ? 'bg-violet-500/18 text-violet-200 border border-violet-500/35'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>2 · {outputRatio} Studio</span>
          </button>
        </nav>
      ) : null}

      {/* Zone 3: Edit History, Delete Clip & Export Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {hasVideo && (
          <>
            <div className="hidden items-center rounded-lg border border-white/10 bg-zinc-900/70 p-0.5 sm:flex">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="Undo (Ctrl+Z)"
                title="Undo (Ctrl+Z)"
                className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="Redo (Ctrl+Shift+Z)"
                title="Redo (Ctrl+Shift+Z)"
                className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-300 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Delete Clip (with lightweight confirm popover if captions exist) */}
            <div className="relative" ref={deleteConfirmRef}>
              <button
                type="button"
                onClick={handleDeleteClick}
                data-testid={
                  stage === 'editor'
                    ? 'header-delete-clip-btn'
                    : 'header-cut-delete-btn'
                }
                aria-label="Delete clip"
                title="Delete current clip and free memory"
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 text-xs font-semibold text-rose-300 transition-colors hover:border-rose-400/60 hover:bg-rose-500/22 hover:text-rose-200 sm:h-8 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="sm:hidden">Delete</span>
                <span className="hidden sm:inline">Delete Clip</span>
              </button>

              <AnimatePresence>
                {confirmDelete && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={{ duration: 0.14 }}
                    role="dialog"
                    aria-label="Confirm delete clip"
                    data-testid="delete-confirm-popover"
                    className="absolute right-0 top-10 z-50 w-60 rounded-xl border border-rose-500/35 bg-zinc-900/95 p-3 shadow-2xl backdrop-blur-xl"
                  >
                    <p className="text-xs font-medium text-zinc-100">
                      Delete clip &amp; generated captions?
                    </p>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Frees video memory and returns to the upload screen.
                    </p>
                    <div className="mt-3 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-700"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDelete(false);
                          onDeleteClip();
                        }}
                        data-testid="confirm-delete-clip-btn"
                        className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                      >
                        Delete
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={onChangeVideo}
              aria-label="Upload new video"
              title="Replace source video"
              className="hidden h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-zinc-900/80 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800 hover:text-white xl:inline-flex whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>New Clip</span>
            </button>
          </>
        )}

        <PWAInstallButton
          variant="header"
          compactLabelOnMobile={hasVideo}
          testId="header-install-app-btn"
        />

        {/* Keyboard Shortcuts Popover (Desktop) */}
        <div className="relative hidden md:block" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setShowShortcuts((prev) => !prev)}
            aria-label="Keyboard shortcuts"
            aria-expanded={showShortcuts}
            title="Keyboard shortcuts"
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
              showShortcuts
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300'
                : 'border-white/10 bg-zinc-900/70 text-zinc-400 hover:border-white/20 hover:text-zinc-100'
            }`}
          >
            <HelpCircle className="h-4 w-4" />
          </button>

          <AnimatePresence>
            {showShortcuts && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.97 }}
                transition={{ duration: 0.14 }}
                role="dialog"
                aria-label="Keyboard shortcuts"
                className="absolute right-0 top-10 z-50 w-72 rounded-xl border border-white/10 bg-zinc-900/95 p-3.5 shadow-2xl backdrop-blur-xl"
              >
                <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2">
                  <span className="text-xs font-semibold text-zinc-200">
                    Keyboard Shortcuts
                  </span>
                  <span className="text-[11px] text-zinc-500">NLE Controls</span>
                </div>
                <ul className="space-y-1.5">
                  {SHORTCUTS.map((item) => (
                    <li
                      key={item.keys}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="text-zinc-400">{item.label}</span>
                      <kbd className="rounded border border-white/15 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                        {item.keys}
                      </kbd>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Settings Modal Button */}
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Studio settings"
          title="Studio Settings & Cache"
          className="hidden h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-zinc-900/70 text-zinc-400 transition-colors hover:border-white/20 hover:text-zinc-100 sm:flex"
        >
          <Settings className="h-4 w-4" />
        </button>

        {/* Export .SRT */}
        {hasVideo && (
          <motion.button
            whileTap={{ scale: 0.97 }}
            type="button"
            onClick={onExportSrt}
            disabled={!hasCaptions}
            className="hidden h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-zinc-900/80 px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40 xl:inline-flex whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5 text-cyan-400" />
            Export .SRT
          </motion.button>
        )}

        {/* Primary CTA: Export Reel */}
        <motion.button
          whileTap={{ scale: 0.97 }}
          type="button"
          onClick={onOpenExportModal}
          disabled={!hasVideo}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 px-3 text-xs font-semibold text-zinc-950 shadow-sm transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:px-3.5 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5 stroke-[2.25]" />
          <span className="sm:hidden">Export</span>
          <span className="hidden sm:inline">
            Export {outputRatio === '9:16' ? 'Reel' : `${outputRatio} Video`}
          </span>
        </motion.button>
      </div>
    </header>
  );
};
