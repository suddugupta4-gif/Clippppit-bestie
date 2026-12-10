import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSampleSink,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';
import type {
  CaptionStyle,
  CropBox,
  ExportQuality,
  LayoutPreset,
  OutputAspectRatio,
  SeamStyle,
  WordToken,
} from '../types/studio';
import {
  getExportDimensions,
  getExportFilename,
  getExportPresetSpec,
} from './aspectRatios';
import {
  computeInterpolatedMediaTime,
  type TimestampedAudioChunk,
} from './audioProcessor';
import { createCaptionAnimState, renderReelFrame } from './canvasRenderer';
import { renderDemoFrameAtTime } from './demoGenerator';

export interface ExportReelOptions {
  isDemo: boolean;
  videoFile?: File | Blob | null;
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
  hdClarity?: boolean;
  useCleanedVocalAudio: boolean;
  cleanedAudioBuffer: AudioBuffer | null;
  demoAudioBuffer: AudioBuffer | null;
  decodedAudioBuffer?: AudioBuffer | null;
  onProgress: (info: {
    percent: number;
    etaSeconds: number;
    message: string;
  }) => void;
  signal: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  previewUrl: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  filename: string;
  width: number;
  height: number;
  fps: number;
  codecLabel: string;
  engine: 'webcodecs' | 'mediarecorder';
}

interface MasterAudioRouting {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  dest: MediaStreamAudioDestinationNode;
}

/**
 * Singleton WeakMap audio routing cache for fallback MediaRecorder on browsers where
 * `HTMLVideoElement.captureStream()` does not return audio tracks.
 */
const masterAudioRoutingCache = new WeakMap<
  HTMLVideoElement,
  MasterAudioRouting
>();

const MIME_CANDIDATES_AV = [
  'video/mp4;codecs=avc1.64002a,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

const MIME_CANDIDATES_VIDEO_ONLY = [
  'video/mp4;codecs=avc1.64002a',
  'video/mp4;codecs=avc1.42E01E',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function supportsWebCodecsExport(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'
  );
}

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

async function probeSystemAudioClock(
  AudioCtx: typeof AudioContext,
): Promise<boolean> {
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
 * Places decoded stereo/mono packets from `mediabunny` AudioBufferSink into a contiguous
 * 2-channel Float32Array pair anchored to each packet's exact MP4 PTS (`timestamp - trimStart`)
 * so AAC/Opus priming delay never drifts relative to video frames.
 */
export function assembleTimestampedChunksToStereoChannels(
  chunks: TimestampedAudioChunk[],
  trimStart: number,
  clipDuration: number,
): { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; sampleRate: number } {
  const safeStart = Math.max(0, trimStart);
  const safeDur = Math.max(0.1, clipDuration);
  const sourceSampleRate = Math.max(8000, chunks[0]?.buffer?.sampleRate || 48000);
  const outLen = Math.max(1, Math.round(safeDur * sourceSampleRate));
  const left = new Float32Array(new ArrayBuffer(outLen * 4));
  const right = new Float32Array(new ArrayBuffer(outLen * 4));

  for (const chunk of chunks) {
    const buf = chunk.buffer;
    const chCount = Math.max(1, buf.numberOfChannels);
    const ch0 = buf.getChannelData(0);
    const ch1 = chCount > 1 ? buf.getChannelData(1) : ch0;
    const packetStartSample = Math.round(
      (chunk.timestamp - safeStart) * sourceSampleRate,
    );
    const iStart = Math.max(0, -packetStartSample);
    const iEnd = Math.min(buf.length, outLen - packetStartSample);
    for (let i = iStart; i < iEnd; i++) {
      const dst = packetStartSample + i;
      left[dst] = ch0[i];
      right[dst] = ch1[i];
    }
  }

  return { left, right, sampleRate: sourceSampleRate };
}

/**
 * Normalizes any trimmed clip audio segment (source AudioBuffer or array of decoded chunks)
 * to crisp 48kHz Stereo for 192 kbps AAC WebCodecs encoding with 0ms sync drift.
 */
async function renderTrimmed48kStereoAudio(params: {
  clipDuration: number;
  trimStart: number;
  singleBuffer?: AudioBuffer | null;
  singleStartsAtClipZero?: boolean;
  chunks?: Array<{ buffer: AudioBuffer; timestamp: number }>;
}): Promise<AudioBuffer | null> {
  const {
    clipDuration,
    trimStart,
    singleBuffer,
    singleStartsAtClipZero = false,
    chunks,
  } = params;
  const sampleRate = 48000;
  const frameCount = Math.max(1, Math.round(clipDuration * sampleRate));

  if (typeof OfflineAudioContext === 'undefined') {
    return singleBuffer ?? null;
  }

  if (singleBuffer) {
    const offline = new OfflineAudioContext(2, frameCount, sampleRate);
    const src = offline.createBufferSource();
    src.buffer = singleBuffer;
    src.connect(offline.destination);
    const offset = singleStartsAtClipZero ? 0 : Math.max(0, trimStart);
    src.start(0, offset, clipDuration);
    return offline.startRendering();
  }

  if (chunks && chunks.length > 0) {
    const assembled = assembleTimestampedChunksToStereoChannels(
      chunks,
      trimStart,
      clipDuration,
    );
    const offline = new OfflineAudioContext(2, frameCount, sampleRate);
    const nativeBuf = offline.createBuffer(
      2,
      assembled.left.length,
      assembled.sampleRate,
    );
    nativeBuf.copyToChannel(assembled.left, 0);
    nativeBuf.copyToChannel(assembled.right, 1);

    if (assembled.sampleRate === sampleRate && assembled.left.length === frameCount) {
      return nativeBuf;
    }

    const src = offline.createBufferSource();
    src.buffer = nativeBuf;
    src.connect(offline.destination);
    src.start(0);
    return offline.startRendering();
  }

  return null;
}

async function prepareAudioBufferForWebCodecs(params: {
  input: Input | null;
  isDemo: boolean;
  trimStart: number;
  trimEnd: number;
  clipDuration: number;
  useCleanedVocalAudio: boolean;
  cleanedAudioBuffer: AudioBuffer | null;
  demoAudioBuffer: AudioBuffer | null;
  decodedAudioBuffer?: AudioBuffer | null;
  signal: AbortSignal;
}): Promise<AudioBuffer | null> {
  const {
    input,
    isDemo,
    trimStart,
    trimEnd,
    clipDuration,
    useCleanedVocalAudio,
    cleanedAudioBuffer,
    demoAudioBuffer,
    decodedAudioBuffer,
    signal,
  } = params;

  if (useCleanedVocalAudio && cleanedAudioBuffer) {
    return renderTrimmed48kStereoAudio({
      clipDuration,
      trimStart,
      singleBuffer: cleanedAudioBuffer,
      singleStartsAtClipZero: true,
    });
  }

  if (isDemo) {
    if (!demoAudioBuffer) return null;
    return renderTrimmed48kStereoAudio({
      clipDuration,
      trimStart,
      singleBuffer: demoAudioBuffer,
      singleStartsAtClipZero: false,
    });
  }

  if (input) {
    try {
      const audioTrack = await input.getPrimaryAudioTrack();
      if (!audioTrack) return null;

      const chunks: Array<{ buffer: AudioBuffer; timestamp: number }> = [];
      const audioSink = new AudioBufferSink(audioTrack);
      for await (const wrapped of audioSink.buffers(
        Math.max(0, trimStart - 0.1),
        trimEnd + 0.05,
      )) {
        if (signal.aborted) {
          throw new DOMException('Export cancelled', 'AbortError');
        }
        chunks.push({ buffer: wrapped.buffer, timestamp: wrapped.timestamp });
      }
      if (chunks.length > 0) {
        return renderTrimmed48kStereoAudio({
          clipDuration,
          trimStart,
          chunks,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Fallback to pre-decoded AudioBuffer if AudioBufferSink encounters an exotic codec
    }
  }

  if (decodedAudioBuffer) {
    return renderTrimmed48kStereoAudio({
      clipDuration,
      trimStart,
      singleBuffer: decodedAudioBuffer,
      singleStartsAtClipZero: false,
    });
  }

  return null;
}

/**
 * Hardware-accelerated frame-by-frame WebCodecs MP4 Exporter powered by `mediabunny`.
 * Produces true Full HD / 2K MP4 downloads with explicit bitrate, keyFrameInterval: 2,
 * 48kHz stereo 192kbps AAC audio, and zero mobile frame drops or bitrate throttling.
 */
async function exportWithWebCodecs(
  options: ExportReelOptions,
): Promise<ExportResult> {
  const {
    isDemo,
    videoFile,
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
    hdClarity = false,
    useCleanedVocalAudio,
    cleanedAudioBuffer,
    demoAudioBuffer,
    decodedAudioBuffer,
    onProgress,
    signal,
  } = options;

  const dims = getExportDimensions(outputRatio, quality);
  const preset = getExportPresetSpec(quality);
  const outWidth = dims.w;
  const outHeight = dims.h;
  const targetFps = preset.fps;
  const targetBitrateBps = preset.bitrateBps;
  const clipDuration = Math.max(0.25, trimEnd - trimStart);

  if (!isDemo && !videoFile) {
    throw new Error('Source video file is unavailable for WebCodecs export.');
  }

  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], {
    width: outWidth,
    height: outHeight,
    bitrate: targetBitrateBps,
  });
  if (!videoCodec) {
    throw new Error(
      `No WebCodecs video encoder available for ${outWidth}×${outHeight}.`,
    );
  }

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = outWidth;
  exportCanvas.height = outHeight;
  const ctx = exportCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D canvas context for MP4 export.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  let demoCanvas: HTMLCanvasElement | null = null;
  let demoCtx: CanvasRenderingContext2D | null = null;
  if (isDemo) {
    demoCanvas = document.createElement('canvas');
    demoCanvas.width = sourceWidth || 1280;
    demoCanvas.height = sourceHeight || 720;
    demoCtx = demoCanvas.getContext('2d');
  }

  let input: Input | null = null;
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
  let videoSource: CanvasSource | null = null;
  let audioSource: AudioBufferSource | null = null;

  try {
    if (signal.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }

    onProgress({
      percent: 2,
      etaSeconds: Math.max(1, Number((clipDuration * 0.6).toFixed(1))),
      message: `Initializing hardware ${videoCodec === 'avc' ? 'H.264' : videoCodec.toUpperCase()} MP4 encoder (${outWidth}×${outHeight} @ ${targetFps}fps)...`,
    });

    if (!isDemo && videoFile) {
      input = new Input({
        source: new BlobSource(videoFile),
        formats: ALL_FORMATS,
      });
    }

    // Prepare trimmed 48kHz stereo audio upfront while demuxer is warm
    const trimmedAudioBuffer = await prepareAudioBufferForWebCodecs({
      input,
      isDemo,
      trimStart,
      trimEnd,
      clipDuration,
      useCleanedVocalAudio,
      cleanedAudioBuffer,
      demoAudioBuffer,
      decodedAudioBuffer,
      signal,
    });

    let selectedAudioCodec: Awaited<
      ReturnType<typeof getFirstEncodableAudioCodec>
    > = null;
    if (trimmedAudioBuffer) {
      selectedAudioCodec = await getFirstEncodableAudioCodec(
        ['aac', 'opus'],
        {
          numberOfChannels: 2,
          sampleRate: 48000,
          bitrate: 192_000,
        },
      );
    }

    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });

    videoSource = new CanvasSource(exportCanvas, {
      codec: videoCodec,
      bitrate: targetBitrateBps,
      bitrateMode: 'variable',
      keyFrameInterval: 2,
      latencyMode: 'quality',
    });
    output.addVideoTrack(videoSource, { frameRate: targetFps });

    if (trimmedAudioBuffer && selectedAudioCodec) {
      audioSource = new AudioBufferSource({
        codec: selectedAudioCodec,
        bitrate: 192_000,
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    const frameCount = Math.max(1, Math.round(clipDuration * targetFps));
    const frameDurationSec = 1 / targetFps;
    const animState = createCaptionAnimState();
    const encodeStartPerf = performance.now();
    let lastProgressPerf = 0;

    if (isDemo && demoCanvas && demoCtx) {
      for (let i = 0; i < frameCount; i++) {
        if (signal.aborted) {
          throw new DOMException('Export cancelled', 'AbortError');
        }
        const clipTimeSec = i * frameDurationSec;
        renderDemoFrameAtTime(
          demoCtx,
          demoCanvas.width,
          demoCanvas.height,
          trimStart + clipTimeSec,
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
          clipTimeSec,
          syncOffsetMs,
          hdClarity,
          animState,
        });
        await videoSource.add(clipTimeSec, frameDurationSec);

        const now = performance.now();
        if (now - lastProgressPerf >= 120 || i === frameCount - 1) {
          lastProgressPerf = now;
          const elapsedWallSec = Math.max(0.05, (now - encodeStartPerf) / 1000);
          const frac = (i + 1) / frameCount;
          const eta = Math.max(0, (elapsedWallSec / frac) * (1 - frac));
          onProgress({
            percent: Math.min(95, Math.round(frac * 92) + 3),
            etaSeconds: Number(eta.toFixed(1)),
            message: `Encoding frame ${i + 1}/${frameCount} · ${outWidth}×${outHeight} @ ${targetFps}fps`,
          });
        }
      }
    } else if (input) {
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) {
        throw new Error('Selected video contains no primary video track.');
      }
      const firstVideoTs = Math.max(0, await videoTrack.getFirstTimestamp());
      const videoSink = new VideoSampleSink(videoTrack);

      const timestamps: number[] = [];
      for (let i = 0; i < frameCount; i++) {
        timestamps.push(Math.max(firstVideoTs + 0.001, trimStart + i * frameDurationSec));
      }

      let frameIdx = 0;
      for await (const sample of videoSink.samplesAtTimestamps(timestamps)) {
        try {
          if (signal.aborted) {
            throw new DOMException('Export cancelled', 'AbortError');
          }
          const clipTimeSec = frameIdx * frameDurationSec;
          if (sample) {
            renderReelFrame({
              ctx,
              source: sample,
              sourceWidth: sample.displayWidth || sourceWidth,
              sourceHeight: sample.displayHeight || sourceHeight,
              outWidth,
              outHeight,
              layoutPreset,
              seamStyle,
              facecamBox,
              gameplayBox,
              words,
              captionStyle,
              clipTimeSec,
              syncOffsetMs,
              hdClarity,
              animState,
            });
            await videoSource.add(clipTimeSec, frameDurationSec);
          } else {
            // If decoder returned null for an edge timestamp, still advance canvas timeline cleanly
            await videoSource.add(clipTimeSec, frameDurationSec);
          }
        } finally {
          // Critical: always release hardware VideoFrame immediately so mobile RAM never leaks
          sample?.close();
        }

        frameIdx += 1;
        const now = performance.now();
        if (now - lastProgressPerf >= 120 || frameIdx === frameCount) {
          lastProgressPerf = now;
          const elapsedWallSec = Math.max(0.05, (now - encodeStartPerf) / 1000);
          const frac = Math.min(1, frameIdx / frameCount);
          const eta = Math.max(0, (elapsedWallSec / Math.max(0.01, frac)) * (1 - frac));
          onProgress({
            percent: Math.min(95, Math.round(frac * 92) + 3),
            etaSeconds: Number(eta.toFixed(1)),
            message: `Encoding frame ${frameIdx}/${frameCount} · ${outWidth}×${outHeight} @ ${targetFps}fps`,
          });
        }
      }
    }

    videoSource.close();

    if (audioSource && trimmedAudioBuffer) {
      onProgress({
        percent: 96,
        etaSeconds: 0.4,
        message: 'Encoding 48kHz stereo 192 kbps audio...',
      });
      await audioSource.add(trimmedAudioBuffer);
      audioSource.close();
    }

    onProgress({
      percent: 98,
      etaSeconds: 0.2,
      message: `Writing FastStart MP4 (${outWidth}×${outHeight})...`,
    });

    await output.finalize();
    if (signal.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }

    const mp4Buffer = output.target.buffer;
    if (!mp4Buffer || mp4Buffer.byteLength === 0) {
      throw new Error('MP4 muxer produced an empty buffer.');
    }

    const mimeType =
      videoCodec === 'avc'
        ? 'video/mp4; codecs="avc1.64002a, mp4a.40.2"'
        : 'video/mp4';
    const blob = new Blob([mp4Buffer], { type: mimeType });
    const filename = getExportFilename(outputRatio, 'mp4');
    const previewUrl = URL.createObjectURL(blob);
    const codecLabel =
      videoCodec === 'avc'
        ? 'H.264 MP4'
        : `${videoCodec.toUpperCase()} MP4`;

    onProgress({
      percent: 100,
      etaSeconds: 0,
      message: `Ready · ${outWidth}×${outHeight} ${codecLabel}`,
    });

    return {
      blob,
      previewUrl,
      mimeType,
      extension: 'mp4',
      filename,
      width: outWidth,
      height: outHeight,
      fps: targetFps,
      codecLabel,
      engine: 'webcodecs',
    };
  } finally {
    try {
      videoSource?.close();
    } catch {
      // ignore
    }
    try {
      audioSource?.close();
    } catch {
      // ignore
    }
    try {
      input?.dispose();
    } catch {
      // ignore
    }
  }
}

/**
 * Fallback single-<video> MediaRecorder exporter at full target resolution (never downgraded to 720p)
 * for legacy browsers that lack WebCodecs VideoEncoder/VideoDecoder support.
 */
async function exportWithMediaRecorder(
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
    hdClarity = false,
    useCleanedVocalAudio,
    cleanedAudioBuffer,
    demoAudioBuffer,
    onProgress,
    signal,
  } = options;

  const dims = getExportDimensions(outputRatio, quality);
  const preset = getExportPresetSpec(quality);
  const outWidth = dims.w;
  const outHeight = dims.h;
  const targetFps = preset.fps;
  const fallbackBitrateBps = Math.max(18_000_000, preset.bitrateBps);
  const effectiveBitrateBps =
    quality === '720p_30' ? preset.bitrateBps : fallbackBitrateBps;
  const clipDuration = Math.max(0.25, trimEnd - trimStart);

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  canvas.style.cssText =
    'position:fixed;left:0;top:0;width:4px;height:4px;opacity:0.05;pointer-events:none;z-index:45;';
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    throw new Error('Unable to acquire 2D canvas context for export.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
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
          hdClarity,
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
          hdClarity,
          animState,
        });
      }
    };

    const combinedStream = new MediaStream();
    let masterAlreadyPlaying = false;

    if (!useRealMaster) {
      demoCanvas = document.createElement('canvas');
      demoCanvas.width = sourceWidth || 1280;
      demoCanvas.height = sourceHeight || 720;
      demoCtx = demoCanvas.getContext('2d');

      drawFrameAt(0);
      videoStream = canvas.captureStream(targetFps);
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

      if (
        masterVideo.ended ||
        Math.abs(masterVideo.currentTime - trimStart) > 0.05
      ) {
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

      drawFrameAt(0);
      videoStream = canvas.captureStream(targetFps);
      videoStream.getVideoTracks().forEach((t) => combinedStream.addTrack(t));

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
            await masterVideo.play();
            masterAlreadyPlaying = true;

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
      videoBitsPerSecond: effectiveBitrateBps,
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
      recorder.onerror = () =>
        reject(new Error('MediaRecorder encoding error.'));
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

    const effectiveStopTime =
      useRealMaster &&
      masterVideo &&
      Number.isFinite(masterVideo.duration) &&
      masterVideo.duration > trimStart + 0.25
        ? Math.min(trimEnd, masterVideo.duration - 0.04)
        : trimEnd;

    const frameIntervalMs = Math.max(15, Math.round(1000 / targetFps));
    const minFrames = useRealMaster
      ? 4
      : Math.min(12, Math.max(8, Math.round(clipDuration * 8)));
    const maxWallTimeoutMs = Math.max(15000, clipDuration * 4000);

    await new Promise<void>((resolve, reject) => {
      let framesRendered = 0;
      let lastProgressPerf = 0;
      let clockState = {
        mediaTime: trimStart,
        perfTime: performance.now(),
        lastRawTime: trimStart,
      };

      const tick = () => {
        try {
          if (signal.aborted) {
            reject(new DOMException('Export cancelled', 'AbortError'));
            return;
          }

          const frameStartPerf = performance.now();
          const wallElapsedMs = frameStartPerf - exportStartPerf;
          let rawElapsedSec = wallElapsedMs / 1000;

          if (useRealMaster && masterVideo) {
            const nextClock = computeInterpolatedMediaTime({
              mediaTime: clockState.mediaTime,
              perfTime: clockState.perfTime,
              nowPerf: frameStartPerf,
              playbackRate: masterVideo.playbackRate || 1,
              isPlaying: !masterVideo.paused && !masterVideo.ended,
              rawCurrentTime: masterVideo.currentTime,
              lastRawTime: clockState.lastRawTime,
            });
            clockState = {
              mediaTime: nextClock.nextMediaTime,
              perfTime: nextClock.nextPerfTime,
              lastRawTime: nextClock.nextLastRawTime,
            };
            rawElapsedSec = Math.max(0, nextClock.preciseVideoTime - trimStart);
          }

          const minFrameProgressSec =
            !useRealMaster && framesRendered < minFrames
              ? (framesRendered / Math.max(1, minFrames - 1)) * clipDuration
              : rawElapsedSec;
          const effectiveElapsedSec = !useRealMaster
            ? Math.min(
                clipDuration,
                Math.min(rawElapsedSec, minFrameProgressSec),
              )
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
              message: `Recording ${outWidth}×${outHeight} @ ${targetFps}fps (${effectiveElapsedSec.toFixed(1)}s / ${clipDuration.toFixed(1)}s)`,
            });
          }

          if (reachedEnd) {
            resolve();
            return;
          }

          const drawDurationMs = now - frameStartPerf;
          const delayMs = Math.max(12, frameIntervalMs - drawDurationMs);
          loopTimerId = window.setTimeout(tick, delayMs);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      };

      loopTimerId = window.setTimeout(tick, frameIntervalMs);
    });

    if (useRealMaster && masterVideo) {
      masterVideo.pause();
    }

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
    const codecLabel =
      extension === 'mp4'
        ? 'H.264 MP4'
        : mimeType.includes('vp9')
          ? 'VP9 WebM'
          : 'WebM';

    return {
      blob,
      previewUrl,
      mimeType,
      extension,
      filename,
      width: outWidth,
      height: outHeight,
      fps: targetFps,
      codecLabel,
      engine: 'mediarecorder',
    };
  } finally {
    cleanup();
  }
}

/**
 * Exports the trimmed multi-aspect reel/video cleanly at true Full HD (1080p) / 60fps / 2K:
 * 1. Primary path: Hardware WebCodecs MP4 frame-by-frame encoder via `mediabunny` (`avc` H.264 + 192 kbps AAC).
 * 2. Fallback path: High-bitrate (`18–26 Mbps`) single-`<video>` `MediaRecorder` if WebCodecs is unsupported/unavailable.
 */
export async function exportReelVideo(
  masterVideo: HTMLVideoElement | null,
  options: ExportReelOptions,
): Promise<ExportResult> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const canAttemptWebCodecs =
    supportsWebCodecsExport() && (options.isDemo || Boolean(options.videoFile));

  if (canAttemptWebCodecs) {
    try {
      return await exportWithWebCodecs(options);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      console.warn(
        '[ClipCraft Export] WebCodecs MP4 export failed, falling back to high-bitrate MediaRecorder:',
        err,
      );
    }
  }

  return exportWithMediaRecorder(masterVideo, options);
}
