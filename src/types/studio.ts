export type StudioStage = 'landing' | 'cut' | 'editor';

export type OutputAspectRatio = '9:16' | '4:5' | '1:1' | '3:4' | '16:9';

export type CropBoxRatioMode =
  | 'auto'
  | 'free'
  | '1:1'
  | '4:5'
  | '4:3'
  | '16:9'
  | '9:16';

export type LayoutPreset =
  | 'split_50_50'
  | 'split_38_62'
  | 'floating_pip'
  | 'full_clip';

export type SeamStyle = 'none' | 'matte' | 'glow';

export type ResizeHandle =
  | 'move'
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w';

/** Normalized [0..1] crop rectangle relative to the source video frame */
export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WordToken {
  id: string;
  text: string;
  /** Start time in seconds relative to trimStart (0 = start of cut clip) */
  start: number;
  /** End time in seconds relative to trimStart */
  end: number;
  /** Optional manual emphasis highlight toggled in Word Editor */
  emphasized?: boolean;
  /** Optional custom highlight color override */
  customColor?: string;
  /** Native word confidence [0..1] (e.g. Deepgram Nova-3) for Confidence Spotter */
  confidence?: number;
  /** Segment average log-probability (Whisper) for Confidence Spotter */
  avgLogProb?: number;
}

export interface CaptionPhrase {
  id: string;
  words: WordToken[];
  start: number;
  end: number;
}

export type AnimationPreset =
  | 'ae_elastic_pop'
  | 'ae_mask_slide'
  | 'ae_viral_impact'
  | 'ae_neon_pill'
  | 'ae_karaoke_wipe'
  | 'ae_rapid_hero'
  | 'ae_glass_box'
  | 'ae_dual_hype';

export type CaptionFont =
  | 'Montserrat'
  | 'Anton'
  | 'Poppins'
  | 'Rubik'
  | 'Bangers'
  | 'Oswald';

export type WatermarkPosition =
  | 'top_left'
  | 'top_right'
  | 'above_captions'
  | 'bottom_center';

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  opacity: number; // 0.1 - 1.0
  position: WatermarkPosition;
}

export interface CaptionStyle {
  animationPreset: AnimationPreset;
  font: CaptionFont;
  fontSize: number; // 44 - 115 (1080p reference px, scaled smoothly to 540x960 preview)
  wordsPerLine: number; // 1 - 4
  allCaps: boolean;
  italicSlant: boolean; // AE Kinetic Italic Slant (-7° transform)
  activeUnderline: boolean; // Animated glowing neon underline bar under active spoken word
  gradientText: boolean; // Dual-Color vertical gradient fill on active spoken word
  textColor: string;
  activeColor: string;
  hypeColor: string;
  autoHype: boolean;
  autoEmoji: boolean;
  watermark: WatermarkConfig;
  outlineWidth: number; // 0 - 16
  extrudeDepth: number; // 0 - 12 (3D stacked offset shadow passes)
  shadowIntensity: number; // 0 - 30 (Outer Glow / Neon Bloom)
  positionY: number; // 14 - 84 (% from top, default 50)
}

export type LanguageMode = 'hinglish' | 'english' | 'hindi';

export type CloudAiEngine = 'whisper-turbo' | 'nova-3' | 'local-offline';

export type WhisperModelId =
  | 'di12355/whisper-hinglish-swift-onnx'
  | 'ishaan-g/whisper-hinglish-swift_timestamped'
  | 'onnx-community/Whisper-Hindi2Hinglish-Apex-ONNX'
  | 'onnx-community/whisper-base_timestamped'
  | 'onnx-community/whisper-small_timestamped'
  | 'onnx-community/whisper-hindi-small-ONNX';

export type VocalFocusStrength = 'balanced' | 'strong';

export interface VocalFocusOptions {
  enabled: boolean;
  strength: VocalFocusStrength;
}

export interface SlangRule {
  id: string;
  from: string;
  to: string;
}

export type ExportQuality = '1080p_30' | '1080p_60' | '1440p_30' | '720p_30';

export type HardwareMode = 'webgpu' | 'wasm' | 'detecting';

export interface ModelLoadProgress {
  status: 'idle' | 'downloading' | 'loading' | 'ready' | 'error';
  file?: string;
  progress: number; // 0 - 100
  message: string;
}

export interface TranscriptionProgress {
  stage:
    | 'idle'
    | 'decoding'
    | 'dsp'
    | 'loading_model'
    | 'transcribing'
    | 'post_processing'
    | 'done'
    | 'error';
  percent: number;
  message: string;
  error?: string;
}

export interface StudioSnapshot {
  outputRatio: OutputAspectRatio;
  facecamCropMode: CropBoxRatioMode;
  gameplayCropMode: CropBoxRatioMode;
  facecamBox: CropBox;
  gameplayBox: CropBox;
  layoutPreset: LayoutPreset;
  seamStyle: SeamStyle;
  aspectLock: boolean;
  trimStart: number;
  trimEnd: number;
  words: WordToken[];
  syncOffsetMs: number;
}

export interface VideoSourceMeta {
  name: string;
  url: string;
  file?: File;
  blob?: Blob;
  size?: number;
  duration: number;
  width: number;
  height: number;
  isDemo: boolean;
}
