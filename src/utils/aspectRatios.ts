import type { ExportQuality, OutputAspectRatio } from '../types/studio';

export interface AspectRatioSpec {
  id: OutputAspectRatio;
  label: string;
  shortLabel: string;
  platformHint: string;
  w: number;
  h: number;
  preview: { w: number; h: number };
  exportMobile: { w: number; h: number };
  exportHD: { w: number; h: number };
  export2K: { w: number; h: number };
  fileSlug: string;
  isLandscape: boolean;
}

export interface ExportPresetSpec {
  id: ExportQuality;
  title: string;
  shortTitle: string;
  fps: 30 | 60;
  bitrateBps: number;
  bitrateMbps: number;
  hint: string;
  badge?: string;
}

export const EXPORT_QUALITY_PRESETS: Record<ExportQuality, ExportPresetSpec> = {
  '1080p_30': {
    id: '1080p_30',
    title: '1080p HD · 30fps',
    shortTitle: '1080p 30fps',
    fps: 30,
    bitrateBps: 16_000_000,
    bitrateMbps: 16,
    hint: '30fps · 16 Mbps · Crisp Original',
    badge: 'Default',
  },
  '1080p_60': {
    id: '1080p_60',
    title: '1080p HD · 60fps',
    shortTitle: '1080p 60fps',
    fps: 60,
    bitrateBps: 22_000_000,
    bitrateMbps: 22,
    hint: '60fps · 22 Mbps · Smooth Gaming',
    badge: 'Gaming',
  },
  '1440p_30': {
    id: '1440p_30',
    title: '1440p 2K · 30fps',
    shortTitle: '2K 30fps',
    fps: 30,
    bitrateBps: 26_000_000,
    bitrateMbps: 26,
    hint: '30fps · 26 Mbps · Anti-Compression',
    badge: '2K Ultra',
  },
  '720p_30': {
    id: '720p_30',
    title: '720p Fast · 30fps',
    shortTitle: '720p 30fps',
    fps: 30,
    bitrateBps: 8_000_000,
    bitrateMbps: 8,
    hint: '30fps · 8 Mbps · Compact File',
  },
};

export const EXPORT_QUALITY_ORDER: ExportQuality[] = [
  '1080p_30',
  '1080p_60',
  '1440p_30',
  '720p_30',
];

export const ASPECT_RATIOS: Record<OutputAspectRatio, AspectRatioSpec> = {
  '9:16': {
    id: '9:16',
    label: '9:16',
    shortLabel: 'Reels / Shorts',
    platformHint: 'Reels · Shorts · TikTok',
    w: 9,
    h: 16,
    preview: { w: 540, h: 960 },
    exportMobile: { w: 720, h: 1280 },
    exportHD: { w: 1080, h: 1920 },
    export2K: { w: 1440, h: 2560 },
    fileSlug: '9x16',
    isLandscape: false,
  },
  '4:5': {
    id: '4:5',
    label: '4:5',
    shortLabel: 'IG / FB Portrait',
    platformHint: 'Instagram · FB Feed',
    w: 4,
    h: 5,
    preview: { w: 540, h: 675 },
    exportMobile: { w: 720, h: 900 },
    exportHD: { w: 1080, h: 1350 },
    export2K: { w: 1440, h: 1800 },
    fileSlug: '4x5',
    isLandscape: false,
  },
  '1:1': {
    id: '1:1',
    label: '1:1',
    shortLabel: 'Square Feed',
    platformHint: 'Square · Meme Post',
    w: 1,
    h: 1,
    preview: { w: 540, h: 540 },
    exportMobile: { w: 720, h: 720 },
    exportHD: { w: 1080, h: 1080 },
    export2K: { w: 1440, h: 1440 },
    fileSlug: '1x1',
    isLandscape: false,
  },
  '3:4': {
    id: '3:4',
    label: '3:4',
    shortLabel: 'Classic Portrait',
    platformHint: 'Classic Portrait',
    w: 3,
    h: 4,
    preview: { w: 540, h: 720 },
    exportMobile: { w: 720, h: 960 },
    exportHD: { w: 1080, h: 1440 },
    export2K: { w: 1440, h: 1920 },
    fileSlug: '3x4',
    isLandscape: false,
  },
  '16:9': {
    id: '16:9',
    label: '16:9',
    shortLabel: 'YouTube Wide',
    platformHint: 'YouTube Landscape',
    w: 16,
    h: 9,
    preview: { w: 960, h: 540 },
    exportMobile: { w: 1280, h: 720 },
    exportHD: { w: 1920, h: 1080 },
    export2K: { w: 2560, h: 1440 },
    fileSlug: '16x9',
    isLandscape: true,
  },
};

export const ASPECT_RATIO_ORDER: OutputAspectRatio[] = [
  '9:16',
  '4:5',
  '1:1',
  '3:4',
  '16:9',
];

export function getAspectRatioSpec(ratio: OutputAspectRatio): AspectRatioSpec {
  return ASPECT_RATIOS[ratio] ?? ASPECT_RATIOS['9:16'];
}

export function getExportPresetSpec(quality: ExportQuality): ExportPresetSpec {
  return EXPORT_QUALITY_PRESETS[quality] ?? EXPORT_QUALITY_PRESETS['1080p_30'];
}

function makeEven(n: number): number {
  const rounded = Math.round(n);
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

export function getExportDimensions(
  ratio: OutputAspectRatio,
  quality: ExportQuality,
): { w: number; h: number } {
  const spec = getAspectRatioSpec(ratio);
  let dims = spec.exportHD;
  if (quality === '1440p_30') {
    dims = spec.export2K;
  } else if (quality === '720p_30') {
    dims = spec.exportMobile;
  }
  return { w: makeEven(dims.w), h: makeEven(dims.h) };
}

export function getExportFilename(
  ratio: OutputAspectRatio,
  extension: 'mp4' | 'webm',
): string {
  const spec = getAspectRatioSpec(ratio);
  return `clipcraft-${spec.fileSlug}.${extension}`;
}
