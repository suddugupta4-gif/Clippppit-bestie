import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Film, FolderOpen, Loader2, Play, Upload } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface LandingDropzoneProps {
  onFileSelected: (file: File) => Promise<void> | void;
  onLoadDemo: () => void;
  uploadError?: string | null;
  isLoadingClip?: boolean;
}

const ACCEPTED_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];

export const LandingDropzone: React.FC<LandingDropzoneProps> = ({
  onFileSelected,
  onLoadDemo,
  uploadError,
  isLoadingClip = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const validateAndEmit = async (file: File | undefined) => {
    if (!file) return;
    const isVideo =
      file.type.startsWith('video/') ||
      /\.(mp4|mov|webm|mkv)$/i.test(file.name);
    if (!isVideo) {
      setLocalError('Please select a valid video file (MP4, MOV, or WebM).');
      return;
    }
    setLocalError(null);
    await onFileSelected(file);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    await validateAndEmit(e.dataTransfer.files?.[0]);
  };

  const displayError = uploadError || localError;
  const isAccessLostError = Boolean(
    displayError && /Re-select Clip|lost access/i.test(displayError),
  );

  return (
    <main className="safe-area-bottom safe-area-x relative z-10 flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-12">
      {/* Subtle restrained ambient backdrop glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div className="absolute left-1/2 top-1/3 h-[420px] w-[680px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-r from-cyan-500/8 via-violet-500/8 to-transparent blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 w-full max-w-2xl"
      >
        {/* Clean editorial heading */}
        <div className="mb-8 text-center">
          <p className="mb-2.5 text-xs font-medium tracking-wide text-cyan-400">
            Zero-API-Key Cloudflare Workers AI · Offline Browser Fallback
          </p>
          <h1
            className="mx-auto max-w-xl text-3xl font-bold tracking-tight text-zinc-50 sm:text-4xl"
            style={{ textWrap: 'balance' }}
          >
            Turn 16:9 Streams into Viral 9:16 Hinglish Reels
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-zinc-400">
            Precision facecam and gameplay cropping, 2-stage Hinglish AI captions
            with vocal clarity DSP, and 60fps After Effects motion typography—free
            with automatic offline fallback.
          </p>
        </div>

        {/* Animated gradient border dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`group relative rounded-2xl p-[1px] transition-all duration-200 ${
            isDragging
              ? 'bg-gradient-to-r from-cyan-400 via-violet-400 to-cyan-400 shadow-[0_0_40px_rgba(6,182,212,0.22)]'
              : 'bg-gradient-to-r from-white/15 via-cyan-500/35 to-violet-500/35 hover:from-cyan-400/60 hover:via-violet-400/60 hover:to-cyan-400/60'
          }`}
        >
          <div className="flex flex-col items-center rounded-[15px] border border-white/15 bg-zinc-950/70 px-8 py-12 text-center shadow-2xl backdrop-blur-xl">
            <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-zinc-900 text-cyan-400 transition-transform duration-200 group-hover:scale-105">
              {isLoadingClip ? (
                <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
              ) : (
                <Upload className="h-6 w-6" />
              )}
            </div>

            <h2 className="text-base font-semibold text-zinc-100">
              {isLoadingClip
                ? 'Preparing clip...'
                : 'Drop your horizontal stream clip here'}
            </h2>
            <p className="mt-1.5 text-xs text-zinc-400">
              {isLoadingClip
                ? 'Securing browser-owned video bytes so playback and captions stay locked cleanly'
                : 'Supports MP4, MOV, WebM · Up to 60s full Hinglish & English sync with zero lag'}
            </p>

            <input
              ref={inputRef}
              type="file"
              accept={[...ACCEPTED_MIME_TYPES, '.mp4', '.mov', '.webm'].join(',')}
              onChange={async (e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                if (file) {
                  await validateAndEmit(file);
                }
                // Reset ONLY AFTER safeFile bytes have been detached into browser memory
                input.value = '';
              }}
              className="sr-only"
              id="video-upload-input"
              aria-label="Upload horizontal video clip"
            />

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={isLoadingClip}
                onClick={() => inputRef.current?.click()}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 px-5 text-sm font-semibold text-zinc-950 shadow-sm transition-opacity hover:opacity-95 disabled:cursor-wait disabled:opacity-60"
              >
                {isLoadingClip ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Film className="h-4 w-4" />
                )}
                {isLoadingClip ? 'Preparing clip...' : 'Choose Video File'}
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={isLoadingClip}
                onClick={onLoadDemo}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/15 bg-zinc-900/90 px-4 text-sm font-medium text-zinc-200 transition-colors hover:border-cyan-500/40 hover:bg-zinc-800 hover:text-white disabled:opacity-50"
              >
                <Play className="h-4 w-4 text-cyan-400" />
                Load Demo Test Pattern
              </motion.button>

              <PWAInstallButton
                variant="dropzone"
                testId="landing-install-app-btn"
              />
            </div>

            {displayError && (
              <div
                role="alert"
                data-testid="landing-upload-error"
                className="mt-4 flex flex-col items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 text-xs font-medium text-rose-300"
              >
                <span>{displayError}</span>
                {isAccessLostError && (
                  <button
                    type="button"
                    data-testid="landing-reselect-clip-btn"
                    onClick={() => inputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Re-select Clip
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Clean unboxed capabilities row (Zero-Pill discipline) */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-xs text-zinc-400">
          <span className="font-medium text-zinc-200">Free Cloudflare AI</span>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span>Hinglish + English</span>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span>60s Full Sync</span>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span>8 AE Animations</span>
        </div>
      </motion.div>
    </main>
  );
};
