import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Cpu, HardDrive, ShieldCheck, Trash2, X } from 'lucide-react';
import type { HardwareMode } from '../types/studio';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  hardwareMode: HardwareMode;
  hardwareFallbackNotice?: string | null;
  onClearModelCache: () => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  hardwareMode,
  hardwareFallbackNotice,
  onClearModelCache,
}) => {
  const [clearing, setClearing] = useState(false);
  const [clearedMsg, setClearedMsg] = useState<string | null>(null);

  const handleClearCache = async () => {
    setClearing(true);
    try {
      await onClearModelCache();
      setClearedMsg('Browser AI model cache cleared.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Studio Settings"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md rounded-2xl border border-white/10 bg-zinc-900/95 p-6 shadow-2xl backdrop-blur-xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Studio Engine Settings
                </h2>
                <p className="text-xs text-zinc-400">
                  Cloudflare Workers AI + Offline Browser Whisper Cache
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Workers AI + Local Fallback */}
              <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <Cpu className="h-4 w-4 text-cyan-400" />
                    <span>Zero-API-Key AI Engine</span>
                  </div>
                  <span className="font-mono text-[11px] text-cyan-400">
                    {hardwareMode === 'webgpu' ? 'Workers AI / WebGPU' : 'Workers AI / WASM'}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                  Uses Cloudflare Workers native AI binding for 2-stage Hinglish
                  captions, with automatic offline browser Whisper ONNX fallback
                  when offline or daily free Neurons are reached.
                </p>
                {hardwareFallbackNotice && (
                  <p className="mt-2 rounded-md border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                    {hardwareFallbackNotice}
                  </p>
                )}
              </div>

              {/* Client-Side Video Engine */}
              <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    <span>Zero-Render-Farm Video Engine</span>
                  </div>
                  <span className="font-mono text-[11px] text-emerald-400">
                    Private
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                  Full video files and 1080p renders stay locally on your device
                  using HTML5 Canvas and MediaRecorder—only trimmed 16kHz audio is
                  sent to Workers AI when Cloud AI is active.
                </p>
              </div>

              {/* Browser Model Cache Management */}
              <div className="rounded-xl border border-white/10 bg-zinc-950/70 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                    <HardDrive className="h-4 w-4 text-zinc-400" />
                    <span>Browser Cache API Storage</span>
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                  Downloaded Whisper models are cached permanently in your
                  browser so future clips transcribe instantly offline.
                </p>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={handleClearCache}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {clearing ? 'Clearing...' : 'Clear Cached Models'}
                  </button>
                  {clearedMsg && (
                    <span className="text-[11px] text-emerald-400">
                      {clearedMsg}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
