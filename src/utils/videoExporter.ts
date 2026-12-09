import type {
  CaptionStyle,
  CropBox,
  ExportQuality,
  LayoutPreset,
  OutputAspectRatio,
  SeamStyle,
  WordToken,
} from '../types/studio';
import { getExportDimensions, getExportFilename } from './aspectRatios';
import { createCaptionAnimState, renderReelFrame } from './canvasRenderer';
import { renderDemoFrameAtTime } from './demoGenerator';

export interface ExportReelOptions {
  isDemo: boolean;
  sourceWidth: number;
  sourceHeight: number;
  trimStart: number;
  trimEnd: number;
  outputRatio: OutputAspectRatio;
  layoutPreset: LayoutPreset;
  seamStyle: SeamStyle;
  facecamBox: CropBox;
  gameplayBox: CropBox;
  words: WordToken[];
  captionStyle: CaptionStyle;
  syncOffsetMs: number;
  quality: ExportQuality;
  useCleanedVocalAudio: boolean;
  cleanedAudioBuffer: AudioBuffer | null;
  demoAudioBuffer: AudioBuffer | null;
  onProgress: (info: { percent: number; etaSeconds: number; message: string }) => void;
  signal: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  previewUrl: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  filename: string;
}

interface MasterAudioRouting {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  dest: MediaStreamAudioDestinationNode;
}

/**
 * Singleton WeakMap audio routing cache for fallback browsers (e.g. Safari) where
 * `HTMLVideoElement.captureStream()` does not return audio tracks.
 * Guarantees `createMediaElementSource(masterVideo)` is called AT MOST ONCE ever
 * and keeps `source -> ctx.destination` AND `source -> dest` connected across unlimited exports.
 */
const masterAudioRoutingCache = new WeakMap<HTMLVideoElement, MasterAudioRouting>();

const MIME_CANDIDATES_AV = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9,opus',
  'video/webm',
];

const MIME_CANDIDATES_VIDEO_ONLY = [
  'video/mp4;codecs=avc1.42E01E',
  'video/webm;codecs=vp8',
  'video/webm;codecs=vp9',
  'video/webm',
];

export function pickSupportedRecorderMime(hasAudio = true): {
  mimeType: string;
  extension: 'mp4' | 'webm';
} {
  const candidates = hasAudio ? MIME_CANDIDATES_AV : MIME_CANDIDATES_VIDEO_ONLY;
  if (typeof MediaRecorder !== 'undefined') {
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) {
        return {
          mimeType: mime,
          extension: mime.startsWith('video/mp4') ? 'mp4' : 'webm',
        };
      }
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function isAudioContextClockAdvancing(ctx: AudioContext): Promise<boolean> {
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => undefined);
  }
  if (ctx.state !== 'running') return false;
  const t0 = ctx.currentTime;
  await new Promise((r) => window.setTimeout(r, 45));
  return ctx.currentTime > t0;
}

async function probeSystemAudioClock(AudioCtx: typeof AudioContext): Promise<boolean> {
  let probe: AudioContext | null = null;
  try {
    probe = new AudioCtx();
    return await isAudioContextClockAdvancing(probe);
  } catch {
    return false;
  } finally {
    if (probe) {
      probe.close().catch(() => undefined);
    }
  }
}

/**
 * Exports the trimmed 9:16 vertical reel (1080x1920 @ 10Mbps or 720x1280 @ 6Mbps) 100% locally
 * by REUSING the single App-level `masterVideo` element (ZERO hidden `<video>` creation,
 * preventing Android Chrome hardware decoder exhaustion and MEDIA_ELEMENT_ERROR code 4).
 */
export async function exportReelVideo(
  masterVideo: HTMLVideoElement | null,
  options: ExportReelOptions,
): Promise<ExportResult> {
  const {
    isDemo,
    sourceWidth,
    sourceHeight,
    trimStart,
    trimEnd,
    outputRatio,
    layoutPreset,
    seamStyle,
    facecamBox,
    gameplayBox,
    words,
    captionStyle,
    syncOffsetMs,
    quality,
    useCleanedVocalAudio,
    cleanedAudioBuffer,
    demoAudioBuffer,
    onProgress,
    signal,
  } = options;

  const dims = getExportDimensions(outputRatio, quality);
  const outWidth = dims.w;
  const outHeight = dims.h;
  const clipDuration = Math.max(0.25, trimEnd - trimStart);

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  // Keep export canvas strictly underneath the z-50 ExportModal at non-zero 8-bit opacity so Chromium never culls captureStream(30) frames
  canvas.style.cssText =
    'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0.05;pointer-events:none;z-index:45;';
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    throw new Error('Unable to acquire 2D canvas context for export.');
  }
  // Prime canvas backing store
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, outWidth, outHeight);

  const animState = createCaptionAnimState();

  const useRealMaster = !isDemo && Boolean(masterVideo);
  if (!isDemo && !masterVideo) {
    canvas.remove();
    throw new Error('Master video element is not ready for export.');
  }

  const prevMuted = masterVideo ? masterVideo.muted : false;
  const prevPlaybackRate = masterVideo ? masterVideo.playbackRate : 1;
  const prevLoop = masterVideo ? masterVideo.loop : false;

  // Temporary AudioContext used ONLY for Demo or Cleaned Vocal AudioBuffer playback (never owns masterVideo!)
  let tempAudioCtx: AudioContext | null = null;
  let bufferSourceNode: AudioBufferSourceNode | null = null;
  let keepAliveOsc: OscillatorNode | null = null;
  let demoCanvas: HTMLCanvasElement | null = null;
  let demoCtx: CanvasRenderingContext2D | null = null;
  let videoStream: MediaStream | null = null;
  let loopTimerId = 0;

  const cleanup = () => {
    if (loopTimerId) {
      window.clearTimeout(loopTimerId);
      loopTimerId = 0;
    }
    if (keepAliveOsc) {
      try {
        keepAliveOsc.stop();
      } catch {
        // already stopped
      }
      keepAliveOsc.disconnect();
      keepAliveOsc = null;
    }
    if (bufferSourceNode) {
      try {
        bufferSourceNode.stop();
      } catch {
        // already stopped
      }
      bufferSourceNode.disconnect();
      bufferSourceNode = null;
    }
    if (useRealMaster && masterVideo) {
      masterVideo.pause();
      masterVideo.muted = prevMuted;
      masterVideo.playbackRate = prevPlaybackRate;
      masterVideo.loop = prevLoop;
    }
    if (tempAudioCtx) {
      tempAudioCtx.close().catch(() => undefined);
      tempAudioCtx = null;
    }
    if (videoStream) {
      videoStream.getTracks().forEach((t) => t.stop());
      videoStream = null;
    }
    canvas.remove();
  };

  try {
    if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;

    const drawFrameAt = (clipTimeSec: number) => {
      const clampedT = Math.max(0, Math.min(clipDuration, clipTimeSec));
      if (isDemo && demoCanvas && demoCtx) {
        renderDemoFrameAtTime(
          demoCtx,
          demoCanvas.width,
          demoCanvas.height,
          trimStart + clampedT,
        );
        renderReelFrame({
          ctx,
          source: demoCanvas,
          sourceWidth: demoCanvas.width,
          sourceHeight: demoCanvas.height,
          outWidth,
          outHeight,
          layoutPreset,
          seamStyle,
          facecamBox,
          gameplayBox,
          words,
          captionStyle,
          clipTimeSec: clampedT,
          syncOffsetMs,
          animState,
        });
      } else if (masterVideo && masterVideo.readyState >= 2) {
        renderReelFrame({
          ctx,
          source: masterVideo,
          sourceWidth: masterVideo.videoWidth || sourceWidth,
          sourceHeight: masterVideo.videoHeight || sourceHeight,
          outWidth,
          outHeight,
          layoutPreset,
          seamStyle,
          facecamBox,
          gameplayBox,
          words,
          captionStyle,
          clipTimeSec: clampedT,
          syncOffsetMs,
          animState,
        });
      }
    };

    const combinedStream = new MediaStream();
    let masterAlreadyPlaying = false;

    if (!useRealMaster) {
      // Demo test pattern export
      demoCanvas = document.createElement('canvas');
      demoCanvas.width = sourceWidth || 1280;
      demoCanvas.height = sourceHeight || 720;
      demoCtx = demoCanvas.getContext('2d');

      // Paint real frame 0 BEFORE creating canvas.captureStream(30) so keyframe 0 is never black
      drawFrameAt(0);
      videoStream = canvas.captureStream(30);
      videoStream.getVideoTracks().forEach((t) => combinedStream.addTrack(t));

      const bufToPlay =
        useCleanedVocalAudio && cleanedAudioBuffer
          ? cleanedAudioBuffer
          : demoAudioBuffer;

      if (bufToPlay) {
        tempAudioCtx = new AudioCtx();
        const audioDest = tempAudioCtx.createMediaStreamDestination();
        const canAttachAudio = await isAudioContextClockAdvancing(tempAudioCtx);
        if (canAttachAudio) {
          const silentGain = tempAudioCtx.createGain();
          silentGain.gain.value = 0;
          keepAliveOsc = tempAudioCtx.createOscillator();
          keepAliveOsc.connect(silentGain);
          silentGain.connect(audioDest);
          keepAliveOsc.start();

          bufferSourceNode = tempAudioCtx.createBufferSource();
          bufferSourceNode.buffer = bufToPlay;
          bufferSourceNode.connect(audioDest);
          audioDest.stream
            .getAudioTracks()
            .forEach((t) => combinedStream.addTrack(t));
        }
      }
    } else if (masterVideo) {
      // 1. Ensure the single mounted masterVideo is decoded and ready (never call load() or create a new <video>!)
      masterVideo.pause();
      masterVideo.loop = false;
      masterVideo.playbackRate = 1;

      const waitForDecodedFrame = async (timeoutMs = 5000) => {
        if (masterVideo.readyState >= 2) return;
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = (err?: Error) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            masterVideo.removeEventListener('loadeddata', onReady);
            masterVideo.removeEventListener('canplay', onReady);
            masterVideo.removeEventListener('error', onErr);
            if (err) reject(err);
            else resolve();
          };
          const onReady = () => finish();
          const onErr = () =>
            finish(
              new Error(
                'Master video could not be decoded. Please re-upload a standard MP4 or WebM clip.',
              ),
            );
          const timer = window.setTimeout(() => finish(), timeoutMs);
          masterVideo.addEventListener('loadeddata', onReady);
          masterVideo.addEventListener('canplay', onReady);
          masterVideo.addEventListener('error', onErr);
          if (masterVideo.readyState >= 2) finish();
        });
      };

      await waitForDecodedFrame(8000);

      // 2. Seek masterVideo to trimStart and wait for seeked (ONLY if > 0.05s away or ended)
      if (masterVideo.ended || Math.abs(masterVideo.currentTime - trimStart) > 0.05) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            masterVideo.removeEventListener('seeked', onSeeked);
            resolve();
          }, 1500);
          const onSeeked = () => {
            window.clearTimeout(timer);
            masterVideo.removeEventListener('seeked', onSeeked);
            resolve();
          };
          masterVideo.addEventListener('seeked', onSeeked);
          masterVideo.currentTime = trimStart;
        });
        await waitForDecodedFrame(1500);
      }

      // Paint real frame 0 BEFORE creating canvas.captureStream(30) so keyframe 0 is never black
      drawFrameAt(0);
      videoStream = canvas.captureStream(30);
      videoStream.getVideoTracks().forEach((t) => combinedStream.addTrack(t));

      // 3. Capture audio WITHOUT creating a second <video> or crashing on 2nd+ export
      if (useCleanedVocalAudio && cleanedAudioBuffer) {
        masterVideo.muted = true;
        tempAudioCtx = new AudioCtx();
        const audioDest = tempAudioCtx.createMediaStreamDestination();
        const canAttachAudio = await isAudioContextClockAdvancing(tempAudioCtx);
        if (canAttachAudio) {
          const silentGain = tempAudioCtx.createGain();
          silentGain.gain.value = 0;
          keepAliveOsc = tempAudioCtx.createOscillator();
          keepAliveOsc.connect(silentGain);
          silentGain.connect(audioDest);
          keepAliveOsc.start();

          bufferSourceNode = tempAudioCtx.createBufferSource();
          bufferSourceNode.buffer = cleanedAudioBuffer;
          bufferSourceNode.connect(audioDest);
          audioDest.stream
            .getAudioTracks()
            .forEach((t) => combinedStream.addTrack(t));
        }
      } else {
        const audioClockLive = await probeSystemAudioClock(AudioCtx);

        if (audioClockLive) {
          masterVideo.muted = false;

          // Path A: Already bound to singleton WeakMap routing (unlimited sequential exports!)
          const existingRouting = masterAudioRoutingCache.get(masterVideo);
          if (existingRouting) {
            const clockReady = await isAudioContextClockAdvancing(
              existingRouting.ctx,
            );
            if (clockReady) {
              existingRouting.dest.stream
                .getAudioTracks()
                .forEach((t) => combinedStream.addTrack(t));
            }
          } else {
            // Start playback BEFORE captureStream() so Chromium attaches active, flowing audio tracks on Export #1, #2, #3+
            await masterVideo.play();
            masterAlreadyPlaying = true;

            // Path B: Preferred zero-AudioContext captureStream() / mozCaptureStream() on Chrome & Android
            const capEl = masterVideo as HTMLVideoElement & {
              captureStream?: () => MediaStream;
              mozCaptureStream?: () => MediaStream;
            };
            let nativeAudioTracks: MediaStreamTrack[] = [];
            try {
              const mediaStream =
                capEl.captureStream?.() || capEl.mozCaptureStream?.();
              nativeAudioTracks = (mediaStream?.getAudioTracks() ?? []).filter(
                (t) => t.readyState === 'live',
              );
            } catch {
              nativeAudioTracks = [];
            }

            if (nativeAudioTracks.length > 0) {
              nativeAudioTracks.forEach((t) => combinedStream.addTrack(t));
            } else {
              // Path C: Fallback singleton WeakMap MediaElementAudioSourceNode (called AT MOST ONCE ever!)
              const probeCtx = new AudioCtx();
              const clockReady = await isAudioContextClockAdvancing(probeCtx);
              if (clockReady) {
                try {
                  const source = probeCtx.createMediaElementSource(masterVideo);
                  const dest = probeCtx.createMediaStreamDestination();
                  const silentGain = probeCtx.createGain();
                  silentGain.gain.value = 0;
                  const osc = probeCtx.createOscillator();
                  osc.connect(silentGain);
                  silentGain.connect(dest);
                  osc.start();

                  source.connect(probeCtx.destination);
                  source.connect(dest);
                  masterAudioRoutingCache.set(masterVideo, {
                    ctx: probeCtx,
                    source,
                    dest,
                  });
                  dest.stream
                    .getAudioTracks()
                    .forEach((t) => combinedStream.addTrack(t));
                } catch {
                  probeCtx.close().catch(() => undefined);
                }
              } else {
                probeCtx.close().catch(() => undefined);
              }
            }
          }
        } else {
          masterVideo.muted = true;
        }
      }
    }

    const hasAudio = combinedStream.getAudioTracks().length > 0;
    const { mimeType, extension } = pickSupportedRecorderMime(hasAudio);

    const chunks: Blob[] = [];
    const recorderOptions: MediaRecorderOptions = {
      mimeType,
      videoBitsPerSecond: quality === '1080p' ? 10_000_000 : 6_000_000,
    };
    if (hasAudio) {
      recorderOptions.audioBitsPerSecond = 192_000;
    }
    const recorder = new MediaRecorder(combinedStream, recorderOptions);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    const recordingStopped = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new Error('MediaRecorder encoding error.'));
    });

    const onAbort = () => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      cleanup();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    drawFrameAt(0);
    recorder.start(100);
    const exportStartPerf = performance.now();

    if (bufferSourceNode) {
      if (useCleanedVocalAudio && cleanedAudioBuffer) {
        bufferSourceNode.start(0, 0, clipDuration);
      } else {
        bufferSourceNode.start(0, trimStart, clipDuration);
      }
    }

    if (useRealMaster && masterVideo && !masterAlreadyPlaying) {
      await masterVideo.play();
    }

    // Stop ~35ms before absolute media EOF so Chromium's video.captureStream() audio track stays live for Export #2, #3...
    const effectiveStopTime =
      useRealMaster &&
      masterVideo &&
      Number.isFinite(masterVideo.duration) &&
      masterVideo.duration > trimStart + 0.25
        ? Math.min(trimEnd, masterVideo.duration - 0.04)
        : trimEnd;

    // Timer-paced 30fps loop ensures reliable frames even on mobile or software CPUs
    const minFrames = useRealMaster
      ? 4
      : Math.min(12, Math.max(8, Math.round(clipDuration * 8)));
    const maxWallTimeoutMs = Math.max(15000, clipDuration * 4000);

    await new Promise<void>((resolve, reject) => {
      let framesRendered = 0;
      let lastProgressPerf = 0;

      const tick = () => {
        try {
          if (signal.aborted) {
            reject(new DOMException('Export cancelled', 'AbortError'));
            return;
          }

          const frameStartPerf = performance.now();
          const wallElapsedMs = frameStartPerf - exportStartPerf;
          const rawElapsedSec =
            useRealMaster && masterVideo
              ? Math.max(0, masterVideo.currentTime - trimStart)
              : wallElapsedMs / 1000;

          const minFrameProgressSec =
            !useRealMaster && framesRendered < minFrames
              ? (framesRendered / Math.max(1, minFrames - 1)) * clipDuration
              : rawElapsedSec;
          const effectiveElapsedSec = !useRealMaster
            ? Math.min(clipDuration, Math.min(rawElapsedSec, minFrameProgressSec))
            : Math.min(clipDuration, rawElapsedSec);

          drawFrameAt(effectiveElapsedSec);
          framesRendered += 1;

          const now = performance.now();
          const reachedEnd =
            useRealMaster && masterVideo
              ? (masterVideo.currentTime >= effectiveStopTime &&
                  framesRendered >= minFrames) ||
                (masterVideo.ended && framesRendered >= minFrames) ||
                wallElapsedMs > maxWallTimeoutMs
              : rawElapsedSec >= clipDuration && framesRendered >= minFrames;

          if (now - lastProgressPerf >= 150 || reachedEnd) {
            lastProgressPerf = now;
            const pct = Math.min(
              99,
              Math.round((effectiveElapsedSec / clipDuration) * 100),
            );
            const remaining = Math.max(0, clipDuration - effectiveElapsedSec);
            onProgress({
              percent: pct,
              etaSeconds: Number(remaining.toFixed(1)),
              message: `Encoding ${outWidth}×${outHeight} (${effectiveElapsedSec.toFixed(1)}s / ${clipDuration.toFixed(1)}s)`,
            });
          }

          if (reachedEnd) {
            resolve();
            return;
          }

          const drawDurationMs = now - frameStartPerf;
          const delayMs = Math.max(16, 33 - drawDurationMs);
          loopTimerId = window.setTimeout(tick, delayMs);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };

      loopTimerId = window.setTimeout(tick, 33);
    });

    if (useRealMaster && masterVideo) {
      masterVideo.pause();
    }

    // Brief flush window so captureStream(30) commits the final painted frame before stop()
    await new Promise((r) => window.setTimeout(r, 150));

    if (recorder.state === 'recording') {
      try {
        recorder.requestData();
      } catch {
        // ignore if unsupported
      }
      recorder.stop();
    }
    await Promise.race([
      recordingStopped,
      new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
    ]);

    if (signal.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }

    const blob = new Blob(chunks, { type: mimeType });
    if (blob.size === 0) {
      throw new Error(
        'Browser encoder produced an empty file. Please try exporting again in Chrome or Edge.',
      );
    }

    onProgress({
      percent: 100,
      etaSeconds: 0,
      message: `Finalizing ${outputRatio} video...`,
    });

    const previewUrl = URL.createObjectURL(blob);
    const filename = getExportFilename(outputRatio, extension);

    return { blob, previewUrl, mimeType, extension, filename };
  } finally {
    cleanup();
  }
}
