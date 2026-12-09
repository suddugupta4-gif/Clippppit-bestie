import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'dropzone';
  compactLabelOnMobile?: boolean;
  testId?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  compactLabelOnMobile = false,
  testId = 'pwa-install-btn',
}) => {
  const { isInstallable, isInstalled, isIOS, canShowInstall, install } =
    usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || !canShowInstall) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  const buttonClasses =
    variant === 'dropzone'
      ? 'inline-flex h-10 items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-4 text-sm font-semibold text-cyan-200 transition-colors hover:border-cyan-400/60 hover:bg-cyan-500/20 hover:text-white whitespace-nowrap'
      : 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-2.5 text-xs font-semibold text-cyan-200 transition-colors hover:border-cyan-400/60 hover:bg-cyan-500/20 hover:text-white sm:h-8 whitespace-nowrap';

  const modalPortal =
    typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {showIOSGuide && (
              <div
                className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-4 backdrop-blur-sm sm:items-center"
                role="dialog"
                aria-modal="true"
                aria-label="Install ClipCraft AI on iPhone or iPad"
                data-testid="ios-install-guide-modal"
              >
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.97 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="safe-area-bottom w-full max-w-sm rounded-2xl border border-white/15 bg-zinc-900/95 p-5 shadow-2xl backdrop-blur-xl"
                >
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500/20 to-violet-500/20 text-cyan-300">
                        <Smartphone className="h-4 w-4" />
                      </div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        Install ClipCraft AI on iPhone
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowIOSGuide(false)}
                      aria-label="Close install instructions"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <ol className="space-y-2.5 rounded-xl border border-white/10 bg-zinc-950/75 p-3.5 text-xs text-zinc-300">
                    <li className="flex items-start gap-2.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 font-mono text-[11px] font-bold text-cyan-300">
                        1
                      </span>
                      <span className="leading-relaxed">
                        Tap{' '}
                        <strong className="inline-flex items-center gap-1 text-zinc-100">
                          Share (<Share className="inline h-3.5 w-3.5 text-cyan-400" /> ↑)
                        </strong>{' '}
                        in Safari&apos;s toolbar.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-500/20 font-mono text-[11px] font-bold text-violet-300">
                        2
                      </span>
                      <span className="leading-relaxed">
                        Tap <strong className="text-zinc-100">&apos;Add to Home Screen&apos;</strong> to launch ClipCraft Studio full-screen.
                      </span>
                    </li>
                  </ol>

                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    className="mt-4 flex h-10 w-full items-center justify-center rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-95"
                  >
                    Got it
                  </button>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        data-testid={testId}
        aria-label="Install App"
        className={buttonClasses}
      >
        <Smartphone className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
        {compactLabelOnMobile ? (
          <>
            <span className="sm:hidden">Install</span>
            <span className="hidden sm:inline">Install App</span>
          </>
        ) : (
          <span>Install App</span>
        )}
      </button>
      {modalPortal}
    </>
  );
};
