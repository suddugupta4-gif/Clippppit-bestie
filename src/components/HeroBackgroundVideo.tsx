import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

const DESKTOP_MQ = '(min-width: 768px)';
const REDUCED_MOTION_MQ = '(prefers-reduced-motion: reduce)';

export const HeroBackgroundVideo: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return true;
    return window.matchMedia(DESKTOP_MQ).matches;
  });

  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(REDUCED_MOTION_MQ).matches;
  });

  const [isPaused, setIsPaused] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia(REDUCED_MOTION_MQ).matches;
  });

  const [hasError, setHasError] = useState(false);

  // Switch between single mobile (9:16) and desktop (16:9) video source at 768px
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(DESKTOP_MQ);
    const syncDesktop = (matches: boolean) => {
      setIsDesktop(matches);
      setHasError(false);
    };
    syncDesktop(mq.matches);

    const onChange = (e: MediaQueryListEvent) => syncDesktop(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Respect OS prefers-reduced-motion: reduce
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(REDUCED_MOTION_MQ);
    const onChange = (e: MediaQueryListEvent) => {
      setPrefersReducedMotion(e.matches);
      if (e.matches) {
        setIsPaused(true);
      }
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const videoSrc = isDesktop ? '/videos/bg-desktop.mp4' : '/videos/bg-mobile.mp4';

  // Enforce silent playback & release hardware decoder resources immediately on unmount
  useEffect(() => {
    const video = videoRef.current;
    if (!video || hasError) return;

    video.muted = true;
    video.defaultMuted = true;
    video.volume = 0;

    if (isPaused) {
      video.pause();
    } else {
      video.play().catch(() => {});
    }
  }, [isPaused, videoSrc, hasError]);

  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (!video) return;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore teardown errors
      }
    };
  }, []);

  return (
    <>
      {!hasError && (
        <video
          key={videoSrc}
          ref={videoRef}
          src={videoSrc}
          autoPlay={!prefersReducedMotion && !isPaused}
          loop
          muted
          playsInline
          preload="auto"
          aria-hidden="true"
          data-testid="hero-bg-video"
          data-variant={isDesktop ? 'desktop' : 'mobile'}
          onLoadedData={(e) => {
            const v = e.currentTarget;
            v.muted = true;
            v.defaultMuted = true;
            v.volume = 0;
            if (!isPaused) {
              v.play().catch(() => {});
            }
          }}
          onError={() => setHasError(true)}
          className="pointer-events-none fixed inset-0 z-0 h-full w-full object-cover"
        />
      )}

      {/* Sleek dark gradient scrim keeping hero typography & dropzone legible */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-gradient-to-b from-[#09090B]/70 via-[#09090B]/55 to-[#09090B]/90 backdrop-blur-[1px]"
      />

      {/* Subtle bottom-right Pause / Play BG toggle */}
      {!hasError && (
        <button
          type="button"
          onClick={() => setIsPaused((prev) => !prev)}
          aria-pressed={isPaused}
          aria-label={isPaused ? 'Play background video' : 'Pause background video'}
          title={isPaused ? 'Play background video' : 'Pause background video'}
          data-testid="hero-bg-toggle-btn"
          className="safe-area-bottom fixed bottom-4 right-4 z-20 inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-zinc-950/75 px-2.5 text-[11px] font-medium text-zinc-300 shadow-lg backdrop-blur-md transition-colors hover:border-cyan-400/50 hover:text-white"
        >
          {isPaused ? (
            <>
              <Play className="h-3 w-3 fill-current text-cyan-400" />
              <span>Play BG</span>
            </>
          ) : (
            <>
              <Pause className="h-3 w-3 text-zinc-300" />
              <span>Pause BG</span>
            </>
          )}
        </button>
      )}
    </>
  );
};
