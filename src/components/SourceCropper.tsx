import React, { useEffect, useRef, useState } from 'react';
import {
  Lock,
  Unlock,
  Layers,
  SplitSquareVertical,
  PictureInPicture2,
  Maximize2,
  Minus,
} from 'lucide-react';
import type {
  CropBox,
  LayoutPreset,
  ResizeHandle,
  SeamStyle,
} from '../types/studio';
import {
  getBoxPixelMetrics,
  getTargetBoxAspectRatio,
  transformCropBox,
  type SnapGuides,
} from '../utils/cropMath';

interface SourceCropperProps {
  videoSlotRef: React.RefObject<HTMLDivElement | null>;
  demoCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  isDemo: boolean;
  videoWidth: number;
  videoHeight: number;
  layoutPreset: LayoutPreset;
  seamStyle: SeamStyle;
  aspectLock: boolean;
  facecamBox: CropBox;
  gameplayBox: CropBox;
  onLayoutPresetChange: (preset: LayoutPreset) => void;
  onSeamStyleChange: (seam: SeamStyle) => void;
  onAspectLockChange: (locked: boolean) => void;
  onCropChange: (
    role: 'facecam' | 'gameplay',
    box: CropBox,
    commitHistory: boolean,
  ) => void;
}

const PRESET_OPTIONS: Array<{
  id: LayoutPreset;
  label: string;
  shortDesc: string;
  icon: React.ReactNode;
}> = [
  {
    id: 'split_50_50',
    label: '50 / 50 Split',
    shortDesc: 'Half Cam · Half Clip',
    icon: <SplitSquareVertical className="h-3.5 w-3.5" />,
  },
  {
    id: 'split_38_62',
    label: '38 / 62 Split',
    shortDesc: 'Compact Cam · Wide Clip',
    icon: <Layers className="h-3.5 w-3.5" />,
  },
  {
    id: 'floating_pip',
    label: 'Floating PiP',
    shortDesc: 'Full Clip + Rounded Cam',
    icon: <PictureInPicture2 className="h-3.5 w-3.5" />,
  },
  {
    id: 'full_clip',
    label: 'Full Clip Only',
    shortDesc: '100% Vertical Crop',
    icon: <Maximize2 className="h-3.5 w-3.5" />,
  },
];

const HANDLE_DEFS: Array<{
  id: Exclude<ResizeHandle, 'move'>;
  className: string;
  cursor: string;
}> = [
  { id: 'nw', className: '-left-2 -top-2', cursor: 'nwse-resize' },
  { id: 'n', className: 'left-1/2 -top-2 -translate-x-1/2', cursor: 'ns-resize' },
  { id: 'ne', className: '-right-2 -top-2', cursor: 'nesw-resize' },
  { id: 'e', className: '-right-2 top-1/2 -translate-y-1/2', cursor: 'ew-resize' },
  { id: 'se', className: '-bottom-2 -right-2', cursor: 'nwse-resize' },
  { id: 's', className: 'left-1/2 -bottom-2 -translate-x-1/2', cursor: 'ns-resize' },
  { id: 'sw', className: '-bottom-2 -left-2', cursor: 'nesw-resize' },
  { id: 'w', className: '-left-2 top-1/2 -translate-y-1/2', cursor: 'ew-resize' },
];

interface ActiveDragState {
  pointerId: number;
  role: 'facecam' | 'gameplay';
  handle: ResizeHandle;
  startX: number;
  startY: number;
  initialBox: CropBox;
  latestBox: CropBox;
  targetAspect: number;
}

export const SourceCropper: React.FC<SourceCropperProps> = ({
  videoSlotRef,
  demoCanvasRef,
  isDemo,
  videoWidth,
  videoHeight,
  layoutPreset,
  seamStyle,
  aspectLock,
  facecamBox,
  gameplayBox,
  onLayoutPresetChange,
  onSeamStyleChange,
  onAspectLockChange,
  onCropChange,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const stageBoundsRef = useRef<{ width: number; height: number }>({
    width: 640,
    height: 360,
  });
  const dragRef = useRef<ActiveDragState | null>(null);

  const [activeBox, setActiveBox] = useState<'facecam' | 'gameplay'>('facecam');
  const [draggingRole, setDraggingRole] = useState<'facecam' | 'gameplay' | null>(
    null,
  );
  const [snapGuides, setSnapGuides] = useState<SnapGuides>({
    verticalCenter: false,
    horizontalCenter: false,
    leftEdge: false,
    rightEdge: false,
    topEdge: false,
    bottomEdge: false,
  });

  // Keep live container pixel dimensions synced on any viewport resize so normalized 0..1 boxes never drift
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const syncBounds = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        stageBoundsRef.current = { width: rect.width, height: rect.height };
      }
    };
    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    return () => ro.disconnect();
  }, [videoWidth, videoHeight]);

  const handleBoxPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    role: 'facecam' | 'gameplay',
    handle: ResizeHandle,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    stageBoundsRef.current = { width: rect.width, height: rect.height };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if synthetic pointer
    }

    const initialBox = role === 'facecam' ? facecamBox : gameplayBox;
    const targetAspect = getTargetBoxAspectRatio(layoutPreset, role);

    dragRef.current = {
      pointerId: e.pointerId,
      role,
      handle,
      startX: e.clientX,
      startY: e.clientY,
      initialBox,
      latestBox: initialBox,
      targetAspect,
    };

    setActiveBox(role);
    setDraggingRole(role);
  };

  const handleBoxPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const { width, height } = stageBoundsRef.current;
    const dxNorm = (e.clientX - drag.startX) / Math.max(1, width);
    const dyNorm = (e.clientY - drag.startY) / Math.max(1, height);
    const result = transformCropBox({
      initialBox: drag.initialBox,
      handle: drag.handle,
      dxNorm,
      dyNorm,
      containerWidth: width,
      containerHeight: height,
      videoWidth,
      videoHeight,
      aspectLock,
      targetPixelAspect: drag.targetAspect,
      snapPx: 8,
    });
    drag.latestBox = result.box;
    setSnapGuides(result.guides);
    onCropChange(drag.role, result.box, false);
  };

  const finishBoxPointerDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    dragRef.current = null;
    setDraggingRole(null);
    setSnapGuides({
      verticalCenter: false,
      horizontalCenter: false,
      leftEdge: false,
      rightEdge: false,
      topEdge: false,
      bottomEdge: false,
    });
    onCropChange(drag.role, drag.latestBox, true);
  };

  const renderSelectionBox = (role: 'facecam' | 'gameplay', box: CropBox) => {
    const isCyan = role === 'facecam';
    const isSelected = activeBox === role;
    const isDragging = draggingRole === role;
    const metrics = getBoxPixelMetrics(box, videoWidth, videoHeight);

    return (
      <div
        key={role}
        data-testid={`crop-box-${role}`}
        onPointerDown={(e) => handleBoxPointerDown(e, role, 'move')}
        onPointerMove={handleBoxPointerMove}
        onPointerUp={finishBoxPointerDrag}
        onPointerCancel={finishBoxPointerDrag}
        style={{
          left: `${box.x * 100}%`,
          top: `${box.y * 100}%`,
          width: `${box.w * 100}%`,
          height: `${box.h * 100}%`,
          touchAction: 'none',
        }}
        className={`absolute select-none touch-none transition-shadow ${
          isCyan
            ? isSelected
              ? 'z-30 border-2 border-cyan-400 bg-cyan-500/12 shadow-[0_0_0_1px_rgba(6,182,212,0.4)]'
              : 'z-20 border-[1.5px] border-cyan-400/75 bg-cyan-500/8'
            : isSelected
              ? 'z-30 border-2 border-violet-400 bg-violet-500/12 shadow-[0_0_0_1px_rgba(139,92,246,0.4)]'
              : 'z-20 border-[1.5px] border-violet-400/75 bg-violet-500/8'
        } cursor-move`}
      >
        {/* Subtle frosted label */}
        <div
          className={`pointer-events-none absolute top-1.5 flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide backdrop-blur-md whitespace-nowrap ${
            isCyan
              ? 'left-1.5 bg-cyan-950/85 text-cyan-200 border border-cyan-400/30'
              : 'right-1.5 bg-violet-950/85 text-violet-200 border border-violet-400/30'
          }`}
        >
          <span>{isCyan ? 'FACECAM' : 'CLIP / GAMEPLAY'}</span>
        </div>

        {/* Live pixel coordinate & aspect-ratio readout on active box */}
        {(isSelected || isDragging) && (
          <div className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded bg-zinc-950/90 px-1.5 py-0.5 font-mono text-[9px] tabular-nums text-zinc-200 border border-white/10 whitespace-nowrap">
            {metrics.x},{metrics.y} · {metrics.w}×{metrics.h}
          </div>
        )}

        {/* Rule-of-Thirds grid lines visible while dragging or resizing */}
        {isDragging && (
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/30" />
            <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/30" />
            <div className="absolute top-1/3 left-0 right-0 h-px bg-white/30" />
            <div className="absolute top-2/3 left-0 right-0 h-px bg-white/30" />
          </div>
        )}

        {/* 8 Precision Resize Handles with Touch Capture */}
        {HANDLE_DEFS.map((h) => (
          <button
            key={h.id}
            type="button"
            aria-label={`Resize ${role} ${h.id}`}
            onPointerDown={(e) => handleBoxPointerDown(e, role, h.id)}
            onPointerMove={handleBoxPointerMove}
            onPointerUp={finishBoxPointerDrag}
            onPointerCancel={finishBoxPointerDrag}
            style={{ cursor: h.cursor, touchAction: 'none' }}
            className={`absolute flex h-4 w-4 touch-none items-center justify-center rounded-sm border border-zinc-950 transition-transform hover:scale-125 sm:h-3.5 sm:w-3.5 ${h.className} ${
              isCyan ? 'bg-cyan-400' : 'bg-violet-400'
            }`}
          />
        ))}
      </div>
    );
  };

  const showFacecam = layoutPreset !== 'full_clip';
  const showSeamOptions =
    layoutPreset === 'split_50_50' || layoutPreset === 'split_38_62';
  const safeW = Math.max(1, videoWidth);
  const safeH = Math.max(1, videoHeight);

  return (
    <section
      aria-label="Source Cropper"
      className="flex h-full min-h-0 flex-col bg-zinc-900/50 lg:border-r lg:border-white/10"
    >
      {/* Panel Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          <h2 className="font-semibold text-zinc-100">Source Cropper</h2>
          <span className="text-zinc-600" aria-hidden="true">·</span>
          <span className="font-mono text-[11px] tabular-nums text-zinc-400">
            {videoWidth}×{videoHeight}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onAspectLockChange(!aspectLock)}
          aria-pressed={aspectLock}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-[28px] ${
            aspectLock
              ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
              : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
          }`}
        >
          {aspectLock ? (
            <Lock className="h-3 w-3" />
          ) : (
            <Unlock className="h-3 w-3" />
          )}
          Aspect Lock
        </button>
      </div>

      {/* Exact-Aspect Source Viewport + Interactive Selection Overlay */}
      <div
        data-video-scroll-container="true"
        className="flex flex-1 flex-col gap-4 overflow-y-auto p-3.5 sm:p-4"
      >
        <div className="flex flex-col gap-2">
          <div className="flex w-full items-center justify-center rounded-lg bg-black/50 p-0.5">
            <div
              ref={(node) => {
                stageRef.current = node;
                videoSlotRef.current = node;
              }}
              data-testid="source-crop-stage"
              style={{ aspectRatio: `${safeW} / ${safeH}` }}
              className="relative mx-auto max-h-[46dvh] w-full max-w-full overflow-hidden rounded-lg border border-white/10 bg-black"
            >
              {isDemo && (
                <canvas
                  ref={demoCanvasRef}
                  width={videoWidth}
                  height={videoHeight}
                  data-testid="source-demo-canvas"
                  className="block h-full w-full object-fill"
                />
              )}

              {/* Magnetic Center / Edge Snap Guide Lines */}
              {snapGuides.verticalCenter && (
                <div className="pointer-events-none absolute bottom-0 left-1/2 top-0 z-30 w-px bg-amber-400/90" />
              )}
              {snapGuides.horizontalCenter && (
                <div className="pointer-events-none absolute left-0 right-0 top-1/2 z-30 h-px bg-amber-400/90" />
              )}
              {snapGuides.leftEdge && (
                <div className="pointer-events-none absolute bottom-0 left-0 top-0 z-30 w-0.5 bg-cyan-400" />
              )}
              {snapGuides.rightEdge && (
                <div className="pointer-events-none absolute bottom-0 right-0 top-0 z-30 w-0.5 bg-cyan-400" />
              )}
              {snapGuides.topEdge && (
                <div className="pointer-events-none absolute left-0 right-0 top-0 z-30 h-0.5 bg-cyan-400" />
              )}
              {snapGuides.bottomEdge && (
                <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-30 h-0.5 bg-cyan-400" />
              )}

              {/* Crop Overlay Boxes */}
              {renderSelectionBox('gameplay', gameplayBox)}
              {showFacecam && renderSelectionBox('facecam', facecamBox)}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
            <span>Drag boxes or 8 handles · Magnetic 8px snap</span>
            <div className="flex items-center gap-2.5">
              {showFacecam && (
                <button
                  type="button"
                  onClick={() => setActiveBox('facecam')}
                  className={`min-h-[32px] px-1 font-medium transition-colors sm:min-h-0 ${
                    activeBox === 'facecam' ? 'text-cyan-400' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Facecam
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveBox('gameplay')}
                className={`min-h-[32px] px-1 font-medium transition-colors sm:min-h-0 ${
                  activeBox === 'gameplay' ? 'text-violet-400' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Gameplay
              </button>
            </div>
          </div>
        </div>

        {/* 4 Pro Vertical Layout Presets */}
        <div className="space-y-3 border-t border-white/10 pt-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-300">
              Vertical Layout Preset
            </span>
            <span className="text-[11px] text-zinc-500">9:16 Target Mapping</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {PRESET_OPTIONS.map((preset) => {
              const selected = layoutPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onLayoutPresetChange(preset.id)}
                  aria-pressed={selected}
                  className={`flex min-h-[48px] flex-col items-start justify-center rounded-lg border px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'border-cyan-500/50 bg-cyan-500/12 text-zinc-50'
                      : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:border-white/20 hover:bg-zinc-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span className={selected ? 'text-cyan-400' : 'text-zinc-400'}>
                      {preset.icon}
                    </span>
                    <span className="whitespace-nowrap">{preset.label}</span>
                  </div>
                  <span className="mt-0.5 text-[11px] text-zinc-500">
                    {preset.shortDesc}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Seam Divider Polish */}
          {showSeamOptions && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Minus className="h-3.5 w-3.5 text-zinc-500" />
                <span>Seam Divider</span>
              </div>
              <div className="flex items-center rounded-lg border border-white/10 bg-zinc-950 p-0.5">
                {(
                  [
                    { id: 'none', label: 'Off' },
                    { id: 'matte', label: 'Matte Black' },
                    { id: 'glow', label: 'Cyan Glow' },
                  ] as Array<{ id: SeamStyle; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSeamStyleChange(opt.id)}
                    aria-pressed={seamStyle === opt.id}
                    className={`min-h-[34px] rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-[26px] whitespace-nowrap ${
                      seamStyle === opt.id
                        ? 'bg-zinc-800 text-zinc-100'
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
