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
  fileSlug: string;
  isLandscape: boolean;
}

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

export function getExportDimensions(
  ratio: OutputAspectRatio,
  quality: ExportQuality,
): { w: number; h: number } {
  const spec = getAspectRatioSpec(ratio);
  return quality === '1080p' ? spec.exportHD : spec.exportMobile;
}

export function getExportFilename(
  ratio: OutputAspectRatio,
  extension: 'mp4' | 'webm',
): string {
  const spec = getAspectRatioSpec(ratio);
  return `clipcraft-${spec.fileSlug}.${extension}`;
}
