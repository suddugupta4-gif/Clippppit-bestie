import type {
  CaptionPhrase,
  CaptionStyle,
  CropBox,
  LayoutPreset,
  SeamStyle,
  WordToken,
} from '../types/studio';
import { getLayoutTargetRects } from './cropMath';
import {
  getAutoEmojiForWord,
  groupWordsIntoPhrases,
  isHypeWord,
} from './hinglishEngine';

export interface DrawableVideoSample {
  draw(
    context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    sx: number,
    sy: number,
    sWidth: number,
    sHeight: number,
    dx: number,
    dy: number,
    dWidth?: number,
    dHeight?: number,
  ): void;
}

export type VideoDrawable =
  | HTMLVideoElement
  | HTMLCanvasElement
  | DrawableVideoSample;

export const HD_CLARITY_FILTER = 'contrast(1.06) saturate(1.12) brightness(1.02)';

/** Mutable ref-friendly state for smooth frame-to-frame AE Neon Glow Pill fluid morphing */
export interface CaptionAnimState {
  pillX: number | null;
  pillW: number | null;
  lastPhraseId: string | null;
  lastTimeSec: number;
}

export function createCaptionAnimState(): CaptionAnimState {
  return {
    pillX: null,
    pillW: null,
    lastPhraseId: null,
    lastTimeSec: -1,
  };
}

export interface RenderFrameParams {
  ctx: CanvasRenderingContext2D;
  source: VideoDrawable;
  sourceWidth: number;
  sourceHeight: number;
  outWidth: number;
  outHeight: number;
  layoutPreset: LayoutPreset;
  seamStyle: SeamStyle;
  facecamBox: CropBox;
  gameplayBox: CropBox;
  words: WordToken[];
  captionStyle: CaptionStyle;
  /** Time relative to trimStart (in seconds) */
  clipTimeSec: number;
  syncOffsetMs: number;
  /** Optional subtle video-only clarity boost (never touches caption colors) */
  hdClarity?: boolean;
  animState?: CaptionAnimState;
}

/**
 * Authentic After Effects `easeOutBack` curve:
 * Starts snappy, overshoots smoothly past 1.0, and settles cleanly to 1.0.
 */
export function easeOutBack(x: number, overshoot = 2.15): number {
  const t = Math.max(0, Math.min(1, x));
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * Authentic After Effects `easeOutExpo` curve:
 * Razor-sharp initial motion with silky decelerating settle (ideal for track-matte slide-ups).
 */
export function easeOutExpo(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

export function computeUiScale(outWidth: number, outHeight: number): number {
  return Math.min(outWidth, outHeight) / 540;
}

/**
 * Computes auto-fit font scale factor so measured caption lines NEVER exceed 86% of frame width.
 */
export function computeAutoFitFontScale(
  rawTotalWidth: number,
  outWidth: number,
  maxRatio = 0.86,
): number {
  const maxAllowed = Math.max(1, outWidth * maxRatio);
  if (rawTotalWidth <= maxAllowed || rawTotalWidth <= 0) return 1;
  return Math.max(0.42, maxAllowed / rawTotalWidth);
}

/**
 * Computes safe font scale accounting for BOTH full line width (<= 86% of frame)
 * AND the widest single word at peak AE kinetic pop scale (e.g. 1.28x Viral Impact <= 90% of frame)
 * so long words never clip off the left/right edges of a 9:16 Reel.
 */
export function computeSafeCaptionFontScale(
  rawTotalWidth: number,
  maxWordWidth: number,
  outWidth: number,
  peakActiveScale = 1.22,
): number {
  const lineScale = computeAutoFitFontScale(rawTotalWidth, outWidth, 0.86);
  const maxAllowedActiveWord = Math.max(1, outWidth * 0.9);
  const peakWidth = maxWordWidth * Math.max(1, peakActiveScale);
  const wordScale =
    peakWidth > maxAllowedActiveWord && peakWidth > 0
      ? Math.max(0.38, maxAllowedActiveWord / peakWidth)
      : 1;
  return Math.min(lineScale, wordScale);
}

/**
 * Blends a hex color toward crisp white for Dual-Color Gradient vertical highlights.
 */
export function lightenHexColor(hex: string, amount = 0.58): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#FFFFFF';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const mix = (c: number) => Math.min(255, Math.round(c + (255 - c) * amount));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/**
 * Converts a 6-digit hex color to an rgba() string for soft radial glows and bloom effects.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  const a = Math.max(0, Math.min(1, alpha));
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(255, 230, 0, ${a})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * Computes smooth 60ms phrase entrance and exit alpha fades so phrases never snap harshly on/off.
 */
export function computePhraseFadeAlpha(
  timeSec: number,
  phraseStart: number,
  visualEnd: number,
  fadeSec = 0.06,
): number {
  const safeDur = Math.max(0.02, visualEnd - phraseStart);
  const effectiveFade = Math.min(fadeSec, safeDur * 0.35);
  if (effectiveFade <= 0.001) return 1;

  const sinceStart = timeSec - phraseStart;
  const untilEnd = visualEnd - timeSec;

  const fadeIn =
    sinceStart < 0
      ? Math.max(0.15, 1 + sinceStart / Math.max(0.02, effectiveFade))
      : Math.min(1, sinceStart / effectiveFade);
  const fadeOut =
    untilEnd <= 0
      ? 0
      : Math.min(1, untilEnd / effectiveFade);

  return Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut)));
}

/** -7 degree kinetic italic horizontal skew factor: -tan(7°) ≈ -0.1228 */
const KINETIC_ITALIC_SKEW = -Math.tan((7 * Math.PI) / 180);

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function isDrawableVideoSample(
  source: VideoDrawable,
): source is DrawableVideoSample {
  return (
    typeof source === 'object' &&
    source !== null &&
    'draw' in source &&
    typeof source.draw === 'function'
  );
}

/**
 * Draws the source crop rectangle mapped cleanly with cover-aspect fitting
 * so frames never stretch even when aspect lock is toggled off.
 * Applies optional HD Clarity studio color/contrast pop strictly inside a save/restore block.
 */
function drawCroppedRegion(
  ctx: CanvasRenderingContext2D,
  source: VideoDrawable,
  sourceWidth: number,
  sourceHeight: number,
  crop: CropBox,
  destX: number,
  destY: number,
  destW: number,
  destH: number,
  hdClarity = false,
): void {
  const sx = Math.max(0, crop.x * sourceWidth);
  const sy = Math.max(0, crop.y * sourceHeight);
  const sw = Math.max(1, Math.min(sourceWidth - sx, crop.w * sourceWidth));
  const sh = Math.max(1, Math.min(sourceHeight - sy, crop.h * sourceHeight));

  const srcAspect = sw / sh;
  const dstAspect = destW / destH;

  let drawSx = sx;
  let drawSy = sy;
  let drawSw = sw;
  let drawSh = sh;

  if (Math.abs(srcAspect - dstAspect) > 0.01) {
    if (srcAspect > dstAspect) {
      drawSw = sh * dstAspect;
      drawSx = sx + (sw - drawSw) / 2;
    } else {
      drawSh = sw / dstAspect;
      drawSy = sy + (sh - drawSh) / 2;
    }
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (hdClarity && 'filter' in ctx) {
    ctx.filter = HD_CLARITY_FILTER;
  }

  if (isDrawableVideoSample(source)) {
    source.draw(ctx, drawSx, drawSy, drawSw, drawSh, destX, destY, destW, destH);
  } else {
    ctx.drawImage(source, drawSx, drawSy, drawSw, drawSh, destX, destY, destW, destH);
  }

  ctx.restore();
}

function getFontDeclaration(font: CaptionStyle['font'], sizePx: number): string {
  switch (font) {
    case 'Anton':
      return `400 ${sizePx}px "Anton", Impact, sans-serif`;
    case 'Bangers':
      return `400 ${sizePx}px "Bangers", Impact, sans-serif`;
    case 'Poppins':
      return `800 ${sizePx}px "Poppins", sans-serif`;
    case 'Rubik':
      return `900 ${sizePx}px "Rubik", sans-serif`;
    case 'Oswald':
      return `700 ${sizePx}px "Oswald", sans-serif`;
    case 'Montserrat':
    default:
      return `900 ${sizePx}px "Montserrat", sans-serif`;
  }
}

function findActivePhrase(
  phrases: CaptionPhrase[],
  t: number,
): { phrase: CaptionPhrase; phraseIdx: number; activeWordIdx: number; visualEnd: number } | null {
  for (let p = 0; p < phrases.length; p++) {
    const phrase = phrases[p];
    const nextPhraseStart = phrases[p + 1]?.start ?? Infinity;
    const visualEnd = Math.min(phrase.end + 0.06, nextPhraseStart);

    if (t >= phrase.start - 0.02 && t <= visualEnd) {
      let activeIdx = -1;
      for (let i = 0; i < phrase.words.length; i++) {
        const w = phrase.words[i];
        const nextWordStart = phrase.words[i + 1]?.start ?? visualEnd;
        if (t >= w.start && t < nextWordStart) {
          activeIdx = i;
          break;
        }
      }
      if (activeIdx === -1 && t >= phrase.words[phrase.words.length - 1].start) {
        activeIdx = phrase.words.length - 1;
      }
      return {
        phrase,
        phraseIdx: p,
        activeWordIdx: Math.max(0, activeIdx),
        visualEnd,
      };
    }
  }
  return null;
}

/**
 * Renders one full 9:16 vertical reel frame (layout + seam + watermark + 60fps AE kinetic captions)
 * onto the target 2D canvas context. All typography, outlines, shadows, glows, masks, and motion
 * offsets scale proportionally by `outWidth / 540` so 540x960 preview and 1080x1920 export match pixel-for-pixel.
 */
export function renderReelFrame(params: RenderFrameParams): void {
  const {
    ctx,
    source,
    sourceWidth,
    sourceHeight,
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
    hdClarity = false,
    animState,
  } = params;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Obsidian base fill
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, outWidth, outHeight);

  const rects = getLayoutTargetRects(layoutPreset, outWidth, outHeight);
  // Canonical short-edge scale multiplier (1.0 on 540px preview short edge, 2.0 on 1080px HD export short edge)
  const uiScale = computeUiScale(outWidth, outHeight);
  const previewScale = uiScale;

  // 1. Draw Gameplay / Clip region first
  drawCroppedRegion(
    ctx,
    source,
    sourceWidth,
    sourceHeight,
    gameplayBox,
    rects.gameplay.x,
    rects.gameplay.y,
    rects.gameplay.w,
    rects.gameplay.h,
    hdClarity,
  );

  // 2. Draw Facecam region (Split or Floating PiP rounded card)
  if (rects.facecam) {
    if (rects.isPip) {
      const { x, y, w, h, radius = Math.round(17 * previewScale) } = rects.facecam;
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = Math.round(20 * previewScale);
      ctx.shadowOffsetY = Math.round(9 * previewScale);
      drawRoundedRectPath(ctx, x, y, w, h, radius);
      ctx.fillStyle = '#09090B';
      ctx.fill();
      ctx.restore();

      ctx.save();
      drawRoundedRectPath(ctx, x, y, w, h, radius);
      ctx.clip();
      drawCroppedRegion(
        ctx,
        source,
        sourceWidth,
        sourceHeight,
        facecamBox,
        x,
        y,
        w,
        h,
        hdClarity,
      );
      ctx.restore();

      ctx.save();
      drawRoundedRectPath(ctx, x, y, w, h, radius);
      ctx.lineWidth = Math.max(2, Math.round(2.2 * previewScale));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.stroke();
      ctx.restore();
    } else {
      drawCroppedRegion(
        ctx,
        source,
        sourceWidth,
        sourceHeight,
        facecamBox,
        rects.facecam.x,
        rects.facecam.y,
        rects.facecam.w,
        rects.facecam.h,
        hdClarity,
      );
    }
  }

  // 3. Draw Seam Divider Polish (Horizontal for portrait/square stacks, Vertical for 16:9 side-by-side splits)
  if (seamStyle !== 'none' && (rects.seamY !== null || rects.seamX !== null)) {
    const seamThickness = Math.max(2, Math.round(2 * previewScale));
    ctx.save();

    if (rects.seamY !== null) {
      const y = Math.round(rects.seamY - seamThickness / 2);
      if (seamStyle === 'matte') {
        ctx.fillStyle = '#09090B';
        ctx.fillRect(0, y, outWidth, seamThickness);
      } else if (seamStyle === 'glow') {
        const grad = ctx.createLinearGradient(0, 0, outWidth, 0);
        grad.addColorStop(0, '#06B6D4');
        grad.addColorStop(0.5, '#E4E4E7');
        grad.addColorStop(1, '#8B5CF6');
        ctx.shadowColor = 'rgba(6, 182, 212, 0.65)';
        ctx.shadowBlur = Math.round(8 * previewScale);
        ctx.fillStyle = grad;
        ctx.fillRect(0, y, outWidth, seamThickness);
      }
    } else if (rects.seamX !== null) {
      const x = Math.round(rects.seamX - seamThickness / 2);
      if (seamStyle === 'matte') {
        ctx.fillStyle = '#09090B';
        ctx.fillRect(x, 0, seamThickness, outHeight);
      } else if (seamStyle === 'glow') {
        const grad = ctx.createLinearGradient(0, 0, 0, outHeight);
        grad.addColorStop(0, '#06B6D4');
        grad.addColorStop(0.5, '#E4E4E7');
        grad.addColorStop(1, '#8B5CF6');
        ctx.shadowColor = 'rgba(6, 182, 212, 0.65)';
        ctx.shadowBlur = Math.round(8 * previewScale);
        ctx.fillStyle = grad;
        ctx.fillRect(x, 0, seamThickness, outHeight);
      }
    }

    ctx.restore();
  }

  // 4. Draw Creator Watermark / @Handle Overlay (Preview + Export)
  if (captionStyle.watermark?.enabled && captionStyle.watermark.text.trim()) {
    renderWatermarkLayer({
      ctx,
      outWidth,
      outHeight,
      previewScale,
      style: captionStyle,
    });
  }

  // 5. Draw 60fps After Effects Kinetic Captions
  if (words.length > 0) {
    renderCaptionsLayer({
      ctx,
      outWidth,
      outHeight,
      previewScale,
      words,
      style: captionStyle,
      timeSec: clipTimeSec - syncOffsetMs / 1000,
      animState,
    });
  }

  ctx.restore();
}

function renderWatermarkLayer(params: {
  ctx: CanvasRenderingContext2D;
  outWidth: number;
  outHeight: number;
  previewScale: number;
  style: CaptionStyle;
}): void {
  const { ctx, outWidth, outHeight, previewScale, style } = params;
  const { text, opacity, position } = style.watermark;
  const handle = text.trim();
  if (!handle) return;

  const fontSize = Math.round(16 * previewScale);
  const padX = Math.round(22 * previewScale);
  const padTop = Math.round(42 * previewScale);

  ctx.save();
  ctx.globalAlpha = Math.max(0.1, Math.min(1, opacity));
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", "Montserrat", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = Math.round(6 * previewScale);
  ctx.shadowOffsetY = Math.round(2 * previewScale);

  let x = outWidth / 2;
  let y = outHeight - Math.round(48 * previewScale);

  switch (position) {
    case 'top_left':
      ctx.textAlign = 'left';
      x = padX;
      y = padTop;
      break;
    case 'top_right':
      ctx.textAlign = 'right';
      x = outWidth - padX;
      y = padTop;
      break;
    case 'above_captions': {
      ctx.textAlign = 'center';
      x = outWidth / 2;
      const captionY = (style.positionY / 100) * outHeight;
      const captionHalfH = style.fontSize * 0.5 * previewScale * 0.85;
      y = Math.max(padTop, captionY - captionHalfH - Math.round(22 * previewScale));
      break;
    }
    case 'bottom_center':
    default:
      ctx.textAlign = 'center';
      x = outWidth / 2;
      y = outHeight - Math.round(48 * previewScale);
      break;
  }

  ctx.lineWidth = Math.max(1.5, 2.5 * previewScale);
  ctx.strokeStyle = 'rgba(9, 9, 11, 0.72)';
  ctx.strokeText(handle, x, y);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(handle, x, y);
  ctx.restore();
}

function buildTextFillStyle(
  ctx: CanvasRenderingContext2D,
  baseColor: string,
  fontSize: number,
  useGradient: boolean,
): string | CanvasGradient {
  if (!useGradient) return baseColor;
  const halfH = fontSize * 0.55;
  const grad = ctx.createLinearGradient(0, -halfH, 0, halfH);
  grad.addColorStop(0, lightenHexColor(baseColor, 0.65));
  grad.addColorStop(0.45, baseColor);
  grad.addColorStop(1, baseColor);
  return grad;
}

function drawStyledWordAtOrigin(params: {
  ctx: CanvasRenderingContext2D;
  text: string;
  fontSize: number;
  fillStyle: string | CanvasGradient;
  glowColor: string;
  outlinePx: number;
  dualOutline: boolean;
  extrudeDepthPx: number;
  glowBlurPx: number;
  previewScale: number;
  skipOutline?: boolean;
}): void {
  const {
    ctx,
    text,
    fillStyle,
    glowColor,
    outlinePx,
    dualOutline,
    extrudeDepthPx,
    glowBlurPx,
    previewScale,
    skipOutline = false,
  } = params;

  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  // 1. 3D Extruded Stacked Shadow Passes (real AE depth over bright gameplay/webcam)
  if (extrudeDepthPx > 0.5 && !skipOutline) {
    const passes = Math.max(2, Math.min(10, Math.round(extrudeDepthPx / Math.max(1, previewScale))));
    ctx.save();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#09090B';
    ctx.strokeStyle = '#09090B';
    ctx.lineWidth = Math.max(outlinePx, 2 * previewScale);
    for (let s = passes; s >= 1; s--) {
      const stepPx = (s / passes) * extrudeDepthPx;
      const dx = stepPx * 0.45;
      const dy = stepPx;
      if (outlinePx > 0) {
        ctx.strokeText(text, dx, dy);
      }
      ctx.fillText(text, dx, dy);
    }
    ctx.restore();
  }

  // 2. Outer Glow / Neon Bloom (rendered cleanly behind the stroke/fill)
  if (glowBlurPx > 0) {
    ctx.save();
    ctx.shadowColor = glowColor;
    ctx.shadowBlur = glowBlurPx;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.round(1.5 * previewScale);
    ctx.fillStyle = glowColor;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // 3. Crisp Spike-Free Outline Stroke (dual-layer heavy outline for AE Viral Impact)
  if (outlinePx > 0 && !skipOutline) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = Math.round(3 * previewScale);
    ctx.shadowOffsetY = Math.round(2 * previewScale);
    if (dualOutline) {
      ctx.lineWidth = outlinePx * 1.55;
      ctx.strokeStyle = '#000000';
      ctx.strokeText(text, 0, 0);
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = outlinePx * 0.95;
      ctx.strokeStyle = '#18181B';
      ctx.strokeText(text, 0, 0);
    } else {
      ctx.lineWidth = outlinePx;
      ctx.strokeStyle = '#09090B';
      ctx.strokeText(text, 0, 0);
    }
    ctx.restore();
  }

  // 4. Primary Solid or Dual-Color Vertical Gradient Fill
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, 0, 0);
}

function renderCaptionsLayer(params: {
  ctx: CanvasRenderingContext2D;
  outWidth: number;
  outHeight: number;
  previewScale: number;
  words: WordToken[];
  style: CaptionStyle;
  timeSec: number;
  animState?: CaptionAnimState;
}): void {
  const {
    ctx,
    outWidth,
    outHeight,
    previewScale,
    words,
    style,
    timeSec,
    animState,
  } = params;
  const effectiveWordsPerLine =
    style.animationPreset === 'ae_rapid_hero' ? 1 : style.wordsPerLine;
  const phrases = groupWordsIntoPhrases(words, effectiveWordsPerLine);
  const active = findActivePhrase(phrases, timeSec);
  if (!active) return;

  const { phrase, phraseIdx, activeWordIdx, visualEnd } = active;
  const phraseFadeAlpha = computePhraseFadeAlpha(
    timeSec,
    phrase.start,
    visualEnd,
    0.06,
  );
  if (phraseFadeAlpha <= 0.01) return;

  // Convert 1080p-reference fontSize strictly via `0.5 * previewScale` (= outWidth / 1080)
  const unitScale = 0.5 * previewScale;
  const heroBoost = style.animationPreset === 'ae_rapid_hero' ? 1.24 : 1;
  const baseFontSize = Math.round(style.fontSize * heroBoost * unitScale);

  ctx.save();
  ctx.globalAlpha = phraseFadeAlpha;
  ctx.font = getFontDeclaration(style.font, baseFontSize);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const displayTexts = phrase.words.map((w) =>
    style.allCaps ? w.text.toUpperCase() : w.text,
  );

  // Auto-Fit Width Protection: measure full phrase AND widest word at peak AE pop scale
  const rawWidths = displayTexts.map((t) => ctx.measureText(t).width);
  const maxRawWordWidth = rawWidths.reduce((m, w) => (w > m ? w : m), 0);
  const spaceW = Math.max(baseFontSize * 0.42, ctx.measureText(' ').width * 1.35);
  const slantPadding = style.italicSlant ? baseFontSize * 0.22 : 0;
  const cardPadding =
    style.animationPreset === 'ae_glass_box' ? 36 * previewScale : 0;
  const rawTotalWidth =
    rawWidths.reduce((a, b) => a + b, 0) +
    Math.max(0, displayTexts.length - 1) * spaceW +
    slantPadding +
    cardPadding;
  const peakActiveScale =
    style.animationPreset === 'ae_viral_impact'
      ? 1.28
      : style.animationPreset === 'ae_elastic_pop' ||
          style.animationPreset === 'ae_rapid_hero'
        ? 1.22
        : style.animationPreset === 'ae_dual_hype'
          ? 1.16
          : 1.1;

  const fontScale = computeSafeCaptionFontScale(
    rawTotalWidth,
    maxRawWordWidth + slantPadding,
    outWidth,
    peakActiveScale,
  );
  const finalFontSize = Math.round(baseFontSize * fontScale);
  ctx.font = getFontDeclaration(style.font, finalFontSize);

  const wordWidths = displayTexts.map((t) => ctx.measureText(t).width);
  const gap = Math.max(finalFontSize * 0.42, ctx.measureText(' ').width * 1.35);
  const totalWidth =
    wordWidths.reduce((a, b) => a + b, 0) +
    Math.max(0, displayTexts.length - 1) * gap;

  const centerY = (style.positionY / 100) * outHeight;
  let startX = (outWidth - totalWidth) / 2;

  // Compute global word index offset for Dual-Color Alternating Hype so consecutive single words also alternate
  let phraseWordOffset = 0;
  for (let p = 0; p < phraseIdx; p++) {
    phraseWordOffset += phrases[p].words.length;
  }

  const wordBoxes = displayTexts.map((text, i) => {
    const w = wordWidths[i];
    const cx = startX + w / 2;
    const x = startX;
    startX += w + gap;
    return {
      text,
      x,
      cx,
      w,
      globalIdx: phraseWordOffset + i,
      token: phrase.words[i],
    };
  });

  const outlinePx = style.outlineWidth * unitScale * fontScale;
  const glowPx = style.shadowIntensity * unitScale;
  const extrudePx = (style.extrudeDepth ?? 4) * previewScale * fontScale;
  const phraseElapsed = Math.max(0, timeSec - phrase.start);

  // Compute contrasting alternating secondary neon color for Preset 8 (Dual-Color Alternating Hype)
  const dualAltColor =
    style.hypeColor.toLowerCase() !== style.activeColor.toLowerCase()
      ? style.hypeColor
      : style.activeColor.toLowerCase() === '#00e5ff'
        ? '#FFE600'
        : '#00E5FF';

  // Preset 6: Rapid-Fire 1-Word Hero Pop — subtle radial glow aura behind dead-center hero word
  if (style.animationPreset === 'ae_rapid_hero' && wordBoxes[activeWordIdx]) {
    const heroBox = wordBoxes[activeWordIdx];
    const heroElapsed = Math.max(0, timeSec - heroBox.token.start);
    const heroPop = easeOutBack(Math.min(1, heroElapsed / 0.19), 2.1);
    const heroIsHype =
      style.autoHype &&
      isHypeWord(heroBox.token.text, wordBoxes[activeWordIdx + 1]?.token.text);
    const heroColor =
      heroBox.token.customColor ||
      (heroBox.token.emphasized || heroIsHype ? style.hypeColor : style.activeColor);
    const radius = Math.max(heroBox.w * 0.85, finalFontSize * 1.45) * (0.85 + 0.18 * Math.min(1.1, heroPop));

    ctx.save();
    const radial = ctx.createRadialGradient(
      heroBox.cx,
      centerY,
      radius * 0.08,
      heroBox.cx,
      centerY,
      radius,
    );
    radial.addColorStop(0, hexToRgba(heroColor, 0.36));
    radial.addColorStop(0.55, hexToRgba(heroColor, 0.12));
    radial.addColorStop(1, hexToRgba(heroColor, 0));
    ctx.fillStyle = radial;
    ctx.beginPath();
    ctx.arc(heroBox.cx, centerY, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Preset 7: Clean Glass Creator Box — translucent frosted dark rounded card + subtle 1px white/15 border
  if (style.animationPreset === 'ae_glass_box' && wordBoxes.length > 0) {
    const padX = Math.round(18 * previewScale * fontScale);
    const padY = Math.round(11 * previewScale * fontScale);
    const cardW = Math.min(outWidth * 0.92, totalWidth + padX * 2);
    const cardH = finalFontSize * 1.38 + padY * 2;
    const cardX = (outWidth - cardW) / 2;
    const cardY = centerY - cardH / 2;
    const cardR = Math.round(14 * previewScale);
    const cardPop = easeOutExpo(Math.min(1, phraseElapsed / 0.14));
    const cardScale = 0.96 + 0.04 * cardPop;

    ctx.save();
    ctx.translate(outWidth / 2, centerY);
    ctx.scale(cardScale, cardScale);
    ctx.translate(-outWidth / 2, -centerY);

    ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
    ctx.shadowBlur = Math.round(16 * previewScale);
    ctx.shadowOffsetY = Math.round(6 * previewScale);
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, cardR);
    ctx.fillStyle = 'rgba(10, 10, 15, 0.68)';
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(1, 1.15 * previewScale);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.stroke();
    ctx.restore();
  }

  // Preset 4: AE Neon Glow Pill (Fluid Morph) — silky lerped X + width + layered neon outer bloom
  if (style.animationPreset === 'ae_neon_pill' && wordBoxes[activeWordIdx]) {
    const activeBox = wordBoxes[activeWordIdx];
    const prevBox = wordBoxes[Math.max(0, activeWordIdx - 1)];
    const wordElapsed = Math.max(0, timeSec - activeBox.token.start);

    let interpX = activeBox.x;
    let interpW = activeBox.w;

    if (animState) {
      const dt = Math.abs(timeSec - animState.lastTimeSec);
      const isContinuousPlayback =
        animState.lastPhraseId === phrase.id &&
        animState.pillX !== null &&
        animState.pillW !== null &&
        dt > 0 &&
        dt < 0.25;

      if (isContinuousPlayback) {
        const alpha = 1 - Math.exp(-24 * dt);
        interpX = animState.pillX! + (activeBox.x - animState.pillX!) * alpha;
        interpW = animState.pillW! + (activeBox.w - animState.pillW!) * alpha;
      } else {
        const glideT = easeOutExpo(Math.min(1, wordElapsed / 0.16));
        interpX =
          activeWordIdx === 0
            ? activeBox.x
            : prevBox.x + (activeBox.x - prevBox.x) * glideT;
        interpW =
          activeWordIdx === 0
            ? activeBox.w
            : prevBox.w + (activeBox.w - prevBox.w) * glideT;
      }

      animState.pillX = interpX;
      animState.pillW = interpW;
      animState.lastPhraseId = phrase.id;
      animState.lastTimeSec = timeSec;
    } else {
      const glideT = easeOutExpo(Math.min(1, wordElapsed / 0.16));
      interpX =
        activeWordIdx === 0
          ? activeBox.x
          : prevBox.x + (activeBox.x - prevBox.x) * glideT;
      interpW =
        activeWordIdx === 0
          ? activeBox.w
          : prevBox.w + (activeBox.w - prevBox.w) * glideT;
    }

    const padX = Math.round(10 * previewScale * fontScale);
    const padY = Math.round(7 * previewScale * fontScale);
    const pillX = interpX - padX;
    const pillW = interpW + padX * 2;
    const pillH = finalFontSize * 1.24 + padY;
    const pillY = centerY - pillH / 2;
    const pillR = Math.round(10 * previewScale);

    const isHype =
      style.autoHype &&
      isHypeWord(activeBox.token.text, wordBoxes[activeWordIdx + 1]?.token.text);
    const pillColor =
      activeBox.token.customColor ||
      (activeBox.token.emphasized || isHype ? style.hypeColor : style.activeColor);

    ctx.save();
    if (style.italicSlant) {
      const pcx = pillX + pillW / 2;
      ctx.translate(pcx, centerY);
      ctx.transform(1, 0, KINETIC_ITALIC_SKEW, 1, 0, 0);
      ctx.translate(-pcx, -centerY);
    }
    // Dual-pass layered outer neon bloom
    ctx.shadowColor = pillColor;
    ctx.shadowBlur = Math.max(Math.round(12 * previewScale), glowPx * 1.6);
    drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillR);
    ctx.fillStyle = pillColor;
    ctx.fill();

    ctx.shadowBlur = Math.round(6 * previewScale);
    ctx.fill();
    ctx.restore();
  }

  // Render each word in the active phrase
  wordBoxes.forEach((item, idx) => {
    const isActive = idx === activeWordIdx;
    const isSpoken = idx < activeWordIdx;
    const nextTokenText = wordBoxes[idx + 1]?.token.text;
    const hypeMatch = style.autoHype && isHypeWord(item.token.text, nextTokenText);
    const hasEmphasis = Boolean(item.token.emphasized || hypeMatch);

    const wordElapsed = Math.max(0, timeSec - item.token.start);
    const wordDur = Math.max(0.06, item.token.end - item.token.start);
    const wordProgress = Math.max(0, Math.min(1, wordElapsed / wordDur));

    const highlightHex =
      item.token.customColor ||
      (style.animationPreset === 'ae_dual_hype'
        ? item.globalIdx % 2 === 0
          ? style.activeColor
          : dualAltColor
        : hasEmphasis
          ? style.hypeColor
          : style.activeColor);

    let scale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let tiltRad = 0;
    let wordAlpha = 1;
    let fillColor = style.textColor;
    let useGradientOnWord = false;
    let dualOutline = false;
    let wordExtrudePx = extrudePx;
    let wordGlowPx = isActive ? glowPx : 0;
    let glowColor = highlightHex;

    // Preset-specific After Effects kinetic transforms
    switch (style.animationPreset) {
      case 'ae_elastic_pop': {
        if (isActive) {
          // Elastic overshoot: 0.65x -> ~1.22x peak -> settles to 1.04x
          const tNorm = Math.min(1, wordElapsed / 0.22);
          const eased = easeOutBack(tNorm, 2.35);
          scale = 0.65 + (1.04 - 0.65) * eased;
          fillColor = highlightHex;
          useGradientOnWord = style.gradientText;
          wordGlowPx = Math.max(glowPx, Math.round(8 * previewScale));
          glowColor = highlightHex;
        } else {
          const phraseSettle = easeOutExpo(Math.min(1, phraseElapsed / 0.14));
          scale = 0.94 + 0.06 * phraseSettle;
          if (item.token.customColor) fillColor = item.token.customColor;
          else if (hasEmphasis) fillColor = style.hypeColor;
          wordGlowPx = 0;
        }
        break;
      }

      case 'ae_mask_slide': {
        // Track-matte horizontal clip reveal: words glide upward (+28px -> 0px) via easeOutExpo
        const entranceT = isActive
          ? easeOutExpo(Math.min(1, wordElapsed / 0.18))
          : isSpoken
            ? 1
            : easeOutExpo(Math.min(1, phraseElapsed / 0.2));
        offsetY = (1 - entranceT) * 28 * previewScale;
        scale = isActive
          ? 1 + 0.08 * easeOutBack(Math.min(1, wordElapsed / 0.18), 1.4)
          : 1;
        wordAlpha = isActive || isSpoken ? 1 : 0.78;
        if (isActive) {
          fillColor = highlightHex;
          useGradientOnWord = style.gradientText;
          wordGlowPx = glowPx;
          glowColor = highlightHex;
        } else if (hasEmphasis) {
          fillColor = style.hypeColor;
        }
        break;
      }

      case 'ae_viral_impact': {
        dualOutline = true;
        wordExtrudePx = Math.max(extrudePx, Math.round(5.5 * previewScale * fontScale));
        if (isActive) {
          // Burst 1.28x + 3-frame (~55ms) micro impact shake (±2.5px) + playful tilt (±2.5°)
          const popT = easeOutBack(Math.min(1, wordElapsed / 0.18), 2.1);
          scale = 0.78 + (1.28 - 0.78) * Math.min(1.06, popT);
          const sign = idx % 2 === 0 ? -1 : 1;
          tiltRad = ((sign * 2.5 * Math.PI) / 180) * Math.min(1, popT);
          if (wordElapsed < 0.06) {
            const shakeDecay = 1 - wordElapsed / 0.06;
            const shakePhase = wordElapsed * 140;
            offsetX = Math.sin(shakePhase) * 2.5 * previewScale * shakeDecay;
            offsetY = Math.cos(shakePhase * 1.3) * 2.5 * previewScale * shakeDecay;
          }
          fillColor = highlightHex;
          useGradientOnWord = style.gradientText;
          wordGlowPx = Math.max(glowPx, Math.round(10 * previewScale));
          glowColor = highlightHex;
        } else {
          if (item.token.customColor) fillColor = item.token.customColor;
          else if (hasEmphasis) fillColor = style.hypeColor;
          wordGlowPx = 0;
        }
        break;
      }

      case 'ae_neon_pill': {
        const popT = isActive ? easeOutBack(Math.min(1, wordElapsed / 0.18), 1.6) : 1;
        scale = isActive ? 1 + 0.07 * Math.min(1.08, popT) : 1;
        fillColor = isActive ? '#09090B' : style.textColor;
        useGradientOnWord = false;
        wordGlowPx = 0;
        wordExtrudePx = isActive ? 0 : extrudePx * 0.65;
        break;
      }

      case 'ae_karaoke_wipe': {
        const popT = isActive ? easeOutExpo(Math.min(1, wordElapsed / 0.14)) : 1;
        scale = isActive ? 1 + 0.09 * popT : 1;
        if (isSpoken) {
          fillColor = highlightHex;
          useGradientOnWord = style.gradientText;
          wordGlowPx = glowPx * 0.4;
          glowColor = highlightHex;
        } else if (isActive) {
          fillColor = 'rgba(255, 255, 255, 0.56)';
          wordGlowPx = 0;
        } else {
          fillColor = 'rgba(255, 255, 255, 0.48)';
          wordGlowPx = 0;
        }
        break;
      }

      case 'ae_rapid_hero': {
        // Preset 6: Massive bold single-word focus dead-center with punchy zoom-in
        dualOutline = true;
        const popT = easeOutBack(Math.min(1, wordElapsed / 0.19), 2.15);
        scale = 0.58 + (1.06 - 0.58) * popT;
        fillColor = highlightHex;
        useGradientOnWord = style.gradientText;
        wordExtrudePx = Math.max(extrudePx, Math.round(5 * previewScale * fontScale));
        wordGlowPx = Math.max(glowPx, Math.round(12 * previewScale));
        glowColor = highlightHex;
        break;
      }

      case 'ae_glass_box': {
        // Preset 7: Crisp animated podcast/explainer text inside frosted dark glass card
        const popT = isActive ? easeOutBack(Math.min(1, wordElapsed / 0.16), 1.5) : 1;
        scale = isActive ? 1 + 0.08 * Math.min(1.06, popT) : 1;
        wordExtrudePx = Math.min(extrudePx, Math.round(2 * previewScale));
        if (isActive) {
          fillColor = highlightHex;
          useGradientOnWord = style.gradientText;
          wordGlowPx = Math.max(glowPx * 0.7, Math.round(6 * previewScale));
          glowColor = highlightHex;
        } else {
          wordAlpha = isSpoken ? 0.96 : 0.76;
          if (item.token.customColor) fillColor = item.token.customColor;
          else if (hasEmphasis) fillColor = style.hypeColor;
          wordGlowPx = 0;
        }
        break;
      }

      case 'ae_dual_hype': {
        // Preset 8: Dual-Color Alternating Hype (#FFE600 <-> #00E5FF / hypeColor) with spring pop + crisp outline
        if (isActive) {
          const popT = easeOutBack(Math.min(1, wordElapsed / 0.18), 2.0);
          scale = 0.8 + (1.08 - 0.8) * popT;
          fillColor = highlightHex;
          useGradientOnWord = style.gradientText;
          wordGlowPx = Math.max(glowPx, Math.round(10 * previewScale));
          glowColor = highlightHex;
        } else {
          const phraseSettle = easeOutExpo(Math.min(1, phraseElapsed / 0.14));
          scale = 0.95 + 0.05 * phraseSettle;
          fillColor = isSpoken ? style.textColor : 'rgba(255, 255, 255, 0.85)';
          wordGlowPx = 0;
        }
        break;
      }
    }

    // Optional horizontal track-matte clip mask for AE Mask Slide-Up Reveal
    ctx.save();
    if (style.animationPreset === 'ae_mask_slide') {
      const maskH = finalFontSize * 1.48;
      const maskW = item.w + finalFontSize * 0.9;
      ctx.beginPath();
      ctx.rect(item.cx - maskW / 2, centerY - maskH / 2, maskW, maskH);
      ctx.clip();
    }

    // AE Elastic Pop: 2-pass translucent motion-blur ghost trail during first 90ms of entrance
    if (
      style.animationPreset === 'ae_elastic_pop' &&
      isActive &&
      wordElapsed < 0.09
    ) {
      const blurFade = 1 - wordElapsed / 0.09;
      const ghostPasses = [
        { scaleOffset: 0.13 * blurFade, dy: -4 * previewScale * blurFade, a: 0.24 * blurFade },
        { scaleOffset: 0.24 * blurFade, dy: -8 * previewScale * blurFade, a: 0.13 * blurFade },
      ];
      for (const g of ghostPasses) {
        ctx.save();
        ctx.translate(item.cx, centerY + g.dy);
        if (style.italicSlant) ctx.transform(1, 0, KINETIC_ITALIC_SKEW, 1, 0, 0);
        ctx.scale(scale + g.scaleOffset, scale + g.scaleOffset);
        ctx.globalAlpha = phraseFadeAlpha * g.a;
        ctx.fillStyle = highlightHex;
        ctx.shadowColor = highlightHex;
        ctx.shadowBlur = Math.round(14 * previewScale);
        ctx.fillText(item.text, 0, 0);
        ctx.restore();
      }
    }

    // Main word draw transform
    ctx.save();
    ctx.translate(item.cx + offsetX, centerY + offsetY);
    if (tiltRad !== 0) ctx.rotate(tiltRad);
    if (style.italicSlant) ctx.transform(1, 0, KINETIC_ITALIC_SKEW, 1, 0, 0);
    ctx.scale(scale, scale);
    ctx.globalAlpha = phraseFadeAlpha * wordAlpha;

    const skipOutline = style.animationPreset === 'ae_neon_pill' && isActive;
    const effectiveOutlinePx =
      style.animationPreset === 'ae_glass_box'
        ? Math.min(outlinePx, 4 * unitScale * fontScale)
        : outlinePx;

    if (style.animationPreset === 'ae_karaoke_wipe' && isActive) {
      // Base unspoken pass first
      drawStyledWordAtOrigin({
        ctx,
        text: item.text,
        fontSize: finalFontSize,
        fillStyle: 'rgba(255, 255, 255, 0.56)',
        glowColor: 'transparent',
        outlinePx: effectiveOutlinePx,
        dualOutline: false,
        extrudeDepthPx: wordExtrudePx,
        glowBlurPx: 0,
        previewScale,
        skipOutline: false,
      });

      // Exact left-to-right clip-rect wipe synchronized to [word.start, word.end] progress
      const halfW = item.w / 2 + finalFontSize * 0.2;
      const totalClipW = halfW * 2;
      const wipeW = totalClipW * wordProgress;
      ctx.save();
      ctx.beginPath();
      ctx.rect(-halfW, -finalFontSize, wipeW, finalFontSize * 2);
      ctx.clip();
      const wipeFill = buildTextFillStyle(
        ctx,
        highlightHex,
        finalFontSize,
        style.gradientText,
      );
      drawStyledWordAtOrigin({
        ctx,
        text: item.text,
        fontSize: finalFontSize,
        fillStyle: wipeFill,
        glowColor: highlightHex,
        outlinePx: effectiveOutlinePx,
        dualOutline: false,
        extrudeDepthPx: 0,
        glowBlurPx: Math.max(glowPx, Math.round(8 * previewScale)),
        previewScale,
        skipOutline: false,
      });
      ctx.restore();
    } else {
      const resolvedFill = buildTextFillStyle(
        ctx,
        fillColor,
        finalFontSize,
        useGradientOnWord,
      );
      drawStyledWordAtOrigin({
        ctx,
        text: item.text,
        fontSize: finalFontSize,
        fillStyle: resolvedFill,
        glowColor,
        outlinePx: effectiveOutlinePx,
        dualOutline,
        extrudeDepthPx: wordExtrudePx,
        glowBlurPx: wordGlowPx,
        previewScale,
        skipOutline,
      });
    }

    ctx.restore();
    ctx.restore();

    // Extra Pro FX: Active Word Neon Underline — animated glowing bar directly under active spoken word
    if (style.activeUnderline && isActive) {
      const barExpand = easeOutExpo(Math.min(1, wordElapsed / 0.14));
      const barW = Math.max(12 * previewScale, item.w * scale * 0.96) * barExpand;
      const barH = Math.max(2.5, Math.round(3.6 * previewScale * fontScale));
      const barX = item.cx + offsetX - barW / 2;
      const barY = centerY + offsetY + finalFontSize * 0.62;
      const barR = barH / 2;

      ctx.save();
      ctx.globalAlpha = phraseFadeAlpha;
      ctx.shadowColor = highlightHex;
      ctx.shadowBlur = Math.max(Math.round(10 * previewScale), glowPx * 1.15);
      drawRoundedRectPath(ctx, barX, barY, barW, barH, barR);
      ctx.fillStyle = highlightHex;
      ctx.fill();
      ctx.restore();
    }

    // Auto-Emoji Pop directly above active hype words (unclipped so it floats cleanly above track-matte!)
    if (style.autoEmoji && isActive) {
      const emoji = getAutoEmojiForWord(item.token.text);
      if (emoji) {
        const emojiPop = easeOutBack(Math.min(1, wordElapsed / 0.2), 2.0);
        const emojiSize = Math.round(finalFontSize * 0.94);
        const liftY =
          centerY -
          finalFontSize * 0.98 -
          emojiPop * Math.round(7 * previewScale);
        const emojiScale = 0.6 + 0.46 * emojiPop;
        ctx.save();
        ctx.globalAlpha = phraseFadeAlpha;
        ctx.translate(item.cx, liftY);
        ctx.scale(emojiScale, emojiScale);
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = Math.round(10 * previewScale);
        ctx.shadowOffsetY = Math.round(3 * previewScale);
        ctx.font = `${emojiSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(emoji, 0, 0);
        ctx.restore();
      }
    }
  });

  ctx.restore();
}
