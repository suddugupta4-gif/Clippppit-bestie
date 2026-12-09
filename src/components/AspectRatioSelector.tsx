import React from 'react';
import type { OutputAspectRatio } from '../types/studio';
import { ASPECT_RATIOS, ASPECT_RATIO_ORDER } from '../utils/aspectRatios';

interface AspectRatioSelectorProps {
  value: OutputAspectRatio;
  onChange: (ratio: OutputAspectRatio) => void;
  compact?: boolean;
  testIdPrefix?: string;
  className?: string;
}

const RatioGlyph: React.FC<{ ratio: OutputAspectRatio; active: boolean }> = ({
  ratio,
  active,
}) => {
  const dims: Record<OutputAspectRatio, { w: number; h: number }> = {
    '9:16': { w: 7, h: 12 },
    '4:5': { w: 9, h: 11 },
    '1:1': { w: 10, h: 10 },
    '3:4': { w: 8, h: 11 },
    '16:9': { w: 13, h: 8 },
  };
  const { w, h } = dims[ratio];
  return (
    <span
      aria-hidden="true"
      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center"
    >
      <span
        style={{ width: `${w}px`, height: `${h}px` }}
        className={`rounded-[2px] border-[1.5px] transition-colors ${
          active ? 'border-cyan-300 bg-cyan-400/20' : 'border-zinc-400/75'
        }`}
      />
    </span>
  );
};

export const AspectRatioSelector: React.FC<AspectRatioSelectorProps> = ({
  value,
  onChange,
  compact = false,
  testIdPrefix = 'ratio-pill',
  className = '',
}) => {
  return (
    <div
      role="group"
      aria-label="Output aspect ratio"
      data-testid={`${testIdPrefix}-group`}
      className={`flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-white/10 bg-zinc-950/90 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
    >
      {ASPECT_RATIO_ORDER.map((id) => {
        const spec = ASPECT_RATIOS[id];
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-pressed={selected}
            title={`${spec.label} · ${spec.shortLabel} (${spec.exportHD.w}×${spec.exportHD.h})`}
            data-testid={`${testIdPrefix}-${id.replace(':', 'x')}`}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-md font-mono text-[11px] font-semibold transition-colors whitespace-nowrap ${
              compact ? 'min-h-[30px] px-2 py-1' : 'min-h-[34px] px-2.5 py-1 sm:min-h-[30px]'
            } ${
              selected
                ? 'border border-cyan-500/45 bg-cyan-500/18 text-cyan-100 shadow-sm'
                : 'border border-transparent text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
            }`}
          >
            <RatioGlyph ratio={id} active={selected} />
            <span>{spec.label}</span>
          </button>
        );
      })}
    </div>
  );
};
