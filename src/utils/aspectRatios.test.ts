import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT_RATIOS,
  ASPECT_RATIO_ORDER,
  EXPORT_QUALITY_PRESETS,
  getExportDimensions,
  getExportFilename,
  getExportPresetSpec,
} from './aspectRatios';

test('ASPECT_RATIOS defines exact preview, mobile export, HD, and 2K dimensions for all 5 social ratios', () => {
  assert.deepEqual(ASPECT_RATIO_ORDER, ['9:16', '4:5', '1:1', '3:4', '16:9']);

  assert.deepEqual(ASPECT_RATIOS['9:16'].preview, { w: 540, h: 960 });
  assert.deepEqual(getExportDimensions('9:16', '720p_30'), { w: 720, h: 1280 });
  assert.deepEqual(getExportDimensions('9:16', '1080p_30'), { w: 1080, h: 1920 });
  assert.deepEqual(getExportDimensions('9:16', '1080p_60'), { w: 1080, h: 1920 });
  assert.deepEqual(getExportDimensions('9:16', '1440p_30'), { w: 1440, h: 2560 });

  assert.deepEqual(ASPECT_RATIOS['4:5'].preview, { w: 540, h: 675 });
  assert.deepEqual(getExportDimensions('4:5', '720p_30'), { w: 720, h: 900 });
  assert.deepEqual(getExportDimensions('4:5', '1080p_30'), { w: 1080, h: 1350 });
  assert.deepEqual(getExportDimensions('4:5', '1440p_30'), { w: 1440, h: 1800 });

  assert.deepEqual(ASPECT_RATIOS['1:1'].preview, { w: 540, h: 540 });
  assert.deepEqual(getExportDimensions('1:1', '720p_30'), { w: 720, h: 720 });
  assert.deepEqual(getExportDimensions('1:1', '1080p_30'), { w: 1080, h: 1080 });
  assert.deepEqual(getExportDimensions('1:1', '1440p_30'), { w: 1440, h: 1440 });

  assert.deepEqual(ASPECT_RATIOS['3:4'].preview, { w: 540, h: 720 });
  assert.deepEqual(getExportDimensions('3:4', '720p_30'), { w: 720, h: 960 });
  assert.deepEqual(getExportDimensions('3:4', '1080p_30'), { w: 1080, h: 1440 });
  assert.deepEqual(getExportDimensions('3:4', '1440p_30'), { w: 1440, h: 1920 });

  assert.deepEqual(ASPECT_RATIOS['16:9'].preview, { w: 960, h: 540 });
  assert.deepEqual(getExportDimensions('16:9', '720p_30'), { w: 1280, h: 720 });
  assert.deepEqual(getExportDimensions('16:9', '1080p_60'), { w: 1920, h: 1080 });
  assert.deepEqual(getExportDimensions('16:9', '1440p_30'), { w: 2560, h: 1440 });

  for (const ratio of ASPECT_RATIO_ORDER) {
    for (const preset of Object.keys(EXPORT_QUALITY_PRESETS) as Array<keyof typeof EXPORT_QUALITY_PRESETS>) {
      const dims = getExportDimensions(ratio, preset);
      assert.equal(dims.w % 2, 0);
      assert.equal(dims.h % 2, 0);
    }
  }
});

test('getExportPresetSpec returns explicit high bitrates and target FPS', () => {
  assert.equal(getExportPresetSpec('1080p_30').fps, 30);
  assert.equal(getExportPresetSpec('1080p_30').bitrateBps, 16_000_000);
  assert.equal(getExportPresetSpec('1080p_60').fps, 60);
  assert.equal(getExportPresetSpec('1080p_60').bitrateBps, 22_000_000);
  assert.equal(getExportPresetSpec('1440p_30').fps, 30);
  assert.equal(getExportPresetSpec('1440p_30').bitrateBps, 26_000_000);
  assert.equal(getExportPresetSpec('720p_30').fps, 30);
  assert.equal(getExportPresetSpec('720p_30').bitrateBps, 8_000_000);
});

test('getExportFilename encodes output aspect ratio cleanly', () => {
  assert.equal(getExportFilename('9:16', 'mp4'), 'clipcraft-9x16.mp4');
  assert.equal(getExportFilename('4:5', 'mp4'), 'clipcraft-4x5.mp4');
  assert.equal(getExportFilename('1:1', 'webm'), 'clipcraft-1x1.webm');
  assert.equal(getExportFilename('3:4', 'mp4'), 'clipcraft-3x4.mp4');
  assert.equal(getExportFilename('16:9', 'mp4'), 'clipcraft-16x9.mp4');
});
