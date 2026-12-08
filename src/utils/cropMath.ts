import type { CropBox, LayoutPreset, ResizeHandle } from '../types/studio';

export interface RectPx {
  x: number;
  y: number;
  w: number;
  h: number;
  radius?: number;
}

export interface LayoutTargetRects {
  facecam: RectPx | null;
  gameplay: RectPx;
  seamY: number | null;
  isPip: boolean;
}

/**
 * Returns the exact destination pixel rectangles on the 9:16 output canvas
 * (e.g. 1080x1920 or 720x1280) for each of the 4 pro vertical layout presets.
 */
export function getLayoutTargetRects(
  preset: LayoutPreset,
  outWidth: number,
  outHeight: number,
): LayoutTargetRects {
  switch (preset) {
    case 'split_50_50': {
      const topH = Math.round(outHeight * 0.5);
      return {
        facecam: { x: 0, y: 0, w: outWidth, h: topH },
        gameplay: { x: 0, y: topH, w: outWidth, h: outHeight - topH },
        seamY: topH,
        isPip: false,
      };
    }
    case 'split_38_62': {
      const topH = Math.round(outHeight * 0.38);
      return {
        facecam: { x: 0, y: 0, w: outWidth, h: topH },
        gameplay: { x: 0, y: topH, w: outWidth, h: outHeight - topH },
        seamY: topH,
        isPip: false,
      };
    }
    case 'floating_pip': {
      const pipW = Math.round(outWidth * 0.56);
      const pipH = Math.round(pipW * (9 / 16));
      const pipX = Math.round((outWidth - pipW) / 2);
      const pipY = Math.round(outHeight * 0.055);
      return {
        facecam: {
          x: pipX,
          y: pipY,
          w: pipW,
          h: pipH,
          radius: Math.round(outWidth * 0.032),
        },
        gameplay: { x: 0, y: 0, w: outWidth, h: outHeight },
        seamY: null,
        isPip: true,
      };
    }
    case 'full_clip':
    default:
      return {
        facecam: null,
        gameplay: { x: 0, y: 0, w: outWidth, h: outHeight },
        seamY: null,
        isPip: false,
      };
  }
}

/**
 * Computes the desired width/height pixel aspect ratio for a crop box
 * so its source pixels map cleanly to its destination region on 9:16 with zero stretch.
 */
export function getTargetBoxAspectRatio(
  preset: LayoutPreset,
  role: 'facecam' | 'gameplay',
): number {
  const rects = getLayoutTargetRects(preset, 1080, 1920);
  const target = role === 'facecam' ? rects.facecam : rects.gameplay;
  if (!target || target.h === 0) return 16 / 9;
  return target.w / target.h;
}

/**
 * Fits a normalized CropBox around its current center to match targetPixelAspect
 * on a video of dimensions (videoWidth x videoHeight), clamped strictly inside [0..1].
 */
export function lockBoxToTargetAspect(
  box: CropBox,
  targetPixelAspect: number,
  videoWidth: number,
  videoHeight: number,
): CropBox {
  const sourceAspect = videoWidth / Math.max(1, videoHeight);
  // In normalized coordinates, (w * videoWidth) / (h * videoHeight) = targetPixelAspect
  // => w / h = targetPixelAspect / sourceAspect
  const normRatio = targetPixelAspect / sourceAspect;

  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;

  let h = box.h;
  let w = h * normRatio;

  if (w > 1) {
    w = 1;
    h = w / normRatio;
  }
  if (h > 1) {
    h = 1;
    w = h * normRatio;
  }

  const minSize = 0.08;
  if (w < minSize) {
    w = minSize;
    h = Math.min(1, w / normRatio);
  }
  if (h < minSize) {
    h = minSize;
    w = Math.min(1, h * normRatio);
  }

  const x = clamp(cx - w / 2, 0, 1 - w);
  const y = clamp(cy - h / 2, 0, 1 - h);
  return { x, y, w, h };
}

export function getDefaultCropBoxes(
  preset: LayoutPreset,
  videoWidth = 1920,
  videoHeight = 1080,
): { facecam: CropBox; gameplay: CropBox } {
  // Typical streamer layout: facecam in bottom-left or top-left, gameplay centered
  const rawFacecam: CropBox = { x: 0.03, y: 0.06, w: 0.28, h: 0.42 };
  const rawGameplay: CropBox = { x: 0.22, y: 0.05, w: 0.56, h: 0.9 };

  return {
    facecam: lockBoxToTargetAspect(
      rawFacecam,
      getTargetBoxAspectRatio(preset, 'facecam'),
      videoWidth,
      videoHeight,
    ),
    gameplay: lockBoxToTargetAspect(
      rawGameplay,
      getTargetBoxAspectRatio(preset, 'gameplay'),
      videoWidth,
      videoHeight,
    ),
  };
}

export interface SnapGuides {
  verticalCenter: boolean;
  horizontalCenter: boolean;
  leftEdge: boolean;
  rightEdge: boolean;
  topEdge: boolean;
  bottomEdge: boolean;
}

export interface TransformResult {
  box: CropBox;
  guides: SnapGuides;
}

const MIN_BOX_NORM = 0.08;

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Transforms a CropBox by normalized pointer delta (dx, dy) for any of the 8 resize handles
 * or 'move', applying optional magnetic edge/center snapping (within snapPx in viewport coords)
 * and optional aspect-ratio locking.
 */
export function transformCropBox(params: {
  initialBox: CropBox;
  handle: ResizeHandle;
  dxNorm: number;
  dyNorm: number;
  containerWidth: number;
  containerHeight: number;
  videoWidth: number;
  videoHeight: number;
  aspectLock: boolean;
  targetPixelAspect: number;
  snapPx?: number;
}): TransformResult {
  const {
    initialBox,
    handle,
    dxNorm,
    dyNorm,
    containerWidth,
    containerHeight,
    videoWidth,
    videoHeight,
    aspectLock,
    targetPixelAspect,
    snapPx = 8,
  } = params;

  const snapX = snapPx / Math.max(1, containerWidth);
  const snapY = snapPx / Math.max(1, containerHeight);

  const guides: SnapGuides = {
    verticalCenter: false,
    horizontalCenter: false,
    leftEdge: false,
    rightEdge: false,
    topEdge: false,
    bottomEdge: false,
  };

  let { x, y, w, h } = initialBox;

  if (handle === 'move') {
    x = clamp(initialBox.x + dxNorm, 0, 1 - w);
    y = clamp(initialBox.y + dyNorm, 0, 1 - h);

    // Magnetic snapping to edges & center axis
    if (Math.abs(x) <= snapX) {
      x = 0;
      guides.leftEdge = true;
    } else if (Math.abs(x + w - 1) <= snapX) {
      x = 1 - w;
      guides.rightEdge = true;
    } else if (Math.abs(x + w / 2 - 0.5) <= snapX) {
      x = 0.5 - w / 2;
      guides.verticalCenter = true;
    }

    if (Math.abs(y) <= snapY) {
      y = 0;
      guides.topEdge = true;
    } else if (Math.abs(y + h - 1) <= snapY) {
      y = 1 - h;
      guides.bottomEdge = true;
    } else if (Math.abs(y + h / 2 - 0.5) <= snapY) {
      y = 0.5 - h / 2;
      guides.horizontalCenter = true;
    }

    return { box: { x, y, w, h }, guides };
  }

  let left = initialBox.x;
  let top = initialBox.y;
  let right = initialBox.x + initialBox.w;
  let bottom = initialBox.y + initialBox.h;

  const affectsLeft = handle.includes('w');
  const affectsRight = handle.includes('e');
  const affectsTop = handle.includes('n');
  const affectsBottom = handle.includes('s');

  if (affectsLeft) {
    left = clamp(initialBox.x + dxNorm, 0, right - MIN_BOX_NORM);
    if (Math.abs(left) <= snapX) {
      left = 0;
      guides.leftEdge = true;
    } else if (Math.abs(left - 0.5) <= snapX) {
      left = 0.5;
      guides.verticalCenter = true;
    }
  }
  if (affectsRight) {
    right = clamp(initialBox.x + initialBox.w + dxNorm, left + MIN_BOX_NORM, 1);
    if (Math.abs(right - 1) <= snapX) {
      right = 1;
      guides.rightEdge = true;
    } else if (Math.abs(right - 0.5) <= snapX) {
      right = 0.5;
      guides.verticalCenter = true;
    }
  }
  if (affectsTop) {
    top = clamp(initialBox.y + dyNorm, 0, bottom - MIN_BOX_NORM);
    if (Math.abs(top) <= snapY) {
      top = 0;
      guides.topEdge = true;
    } else if (Math.abs(top - 0.5) <= snapY) {
      top = 0.5;
      guides.horizontalCenter = true;
    }
  }
  if (affectsBottom) {
    bottom = clamp(initialBox.y + initialBox.h + dyNorm, top + MIN_BOX_NORM, 1);
    if (Math.abs(bottom - 1) <= snapY) {
      bottom = 1;
      guides.bottomEdge = true;
    } else if (Math.abs(bottom - 0.5) <= snapY) {
      bottom = 0.5;
      guides.horizontalCenter = true;
    }
  }

  w = right - left;
  h = bottom - top;

  if (aspectLock) {
    const sourceAspect = videoWidth / Math.max(1, videoHeight);
    const normRatio = targetPixelAspect / sourceAspect;

    const horizontalPrimary =
      handle === 'e' || handle === 'w' || Math.abs(dxNorm) >= Math.abs(dyNorm);

    if (horizontalPrimary) {
      h = w / normRatio;
      if (affectsTop && !affectsBottom) {
        top = bottom - h;
      } else if (!affectsTop && !affectsBottom) {
        const cy = initialBox.y + initialBox.h / 2;
        top = cy - h / 2;
      }
      if (top < 0) {
        top = 0;
        h = Math.min(h, 1);
        w = h * normRatio;
      }
      if (top + h > 1) {
        h = 1 - top;
        w = h * normRatio;
        if (affectsLeft) left = right - w;
      }
    } else {
      w = h * normRatio;
      if (affectsLeft && !affectsRight) {
        left = right - w;
      } else if (!affectsLeft && !affectsRight) {
        const cx = initialBox.x + initialBox.w / 2;
        left = cx - w / 2;
      }
      if (left < 0) {
        left = 0;
        w = Math.min(w, 1);
        h = w / normRatio;
      }
      if (left + w > 1) {
        w = 1 - left;
        h = w / normRatio;
        if (affectsTop) top = bottom - h;
      }
    }

    left = clamp(left, 0, Math.max(0, 1 - w));
    top = clamp(top, 0, Math.max(0, 1 - h));
  }

  return {
    box: {
      x: clamp(left, 0, 1 - MIN_BOX_NORM),
      y: clamp(top, 0, 1 - MIN_BOX_NORM),
      w: clamp(w, MIN_BOX_NORM, 1 - clamp(left, 0, 1 - MIN_BOX_NORM)),
      h: clamp(h, MIN_BOX_NORM, 1 - clamp(top, 0, 1 - MIN_BOX_NORM)),
    },
    guides,
  };
}

export function getBoxPixelMetrics(
  box: CropBox,
  videoWidth: number,
  videoHeight: number,
): { x: number; y: number; w: number; h: number; ratioLabel: string } {
  const x = Math.round(box.x * videoWidth);
  const y = Math.round(box.y * videoHeight);
  const w = Math.max(1, Math.round(box.w * videoWidth));
  const h = Math.max(1, Math.round(box.h * videoHeight));
  const ratio = w / h;
  return { x, y, w, h, ratioLabel: `${ratio.toFixed(2)}:1` };
}
