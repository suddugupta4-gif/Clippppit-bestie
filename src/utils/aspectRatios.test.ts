import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASPECT_RATIOS,
  ASPECT_RATIO_ORDER,
  getExportDimensions,
  getExportFilename,
} from './aspectRatios';

test('ASPECT_RATIOS defines exact preview, mobile export, and HD export dimensions for all 5 social ratios', () => {
  assert.deepEqual(ASPECT_RATIO_ORDER, ['9:16', '4:5', '1:1', '3:4', '16:9']);

  assert.deepEqual(ASPECT_RATIOS['9:16'].preview, { w: 540, h: 960 });
  assert.deepEqual(getExportDimensions('9:16', '720p'), { w: 720, h: 1280 });
  assert.deepEqual(getExportDimensions('9:16', '1080p'), { w: 1080, h: 1920 });

  assert.deepEqual(ASPECT_RATIOS['4:5'].preview, { w: 540, h: 675 });
  assert.deepEqual(getExportDimensions('4:5', '720p'), { w: 720, h: 900 });
  assert.deepEqual(getExportDimensions('4:5', '1080p'), { w: 1080, h: 1350 });

  assert.deepEqual(ASPECT_RATIOS['1:1'].preview, { w: 540, h: 540 });
  assert.deepEqual(getExportDimensions('1:1', '720p'), { w: 720, h: 720 });
  assert.deepEqual(getExportDimensions('1:1', '1080p'), { w: 1080, h: 1080 });

  assert.deepEqual(ASPECT_RATIOS['3:4'].preview, { w: 540, h: 720 });
  assert.deepEqual(getExportDimensions('3:4', '720p'), { w: 720, h: 960 });
  assert.deepEqual(getExportDimensions('3:4', '1080p'), { w: 1080, h: 1440 });

  assert.deepEqual(ASPECT_RATIOS['16:9'].preview, { w: 960, h: 540 });
  assert.deepEqual(getExportDimensions('16:9', '720p'), { w: 1280, h: 720 });
  assert.deepEqual(getExportDimensions('16:9', '1080p'), { w: 1920, h: 1080 });
});

test('getExportFilename encodes output aspect ratio cleanly', () => {
  assert.equal(getExportFilename('9:16', 'mp4'), 'clipcraft-9x16.mp4');
  assert.equal(getExportFilename('4:5', 'mp4'), 'clipcraft-4x5.mp4');
  assert.equal(getExportFilename('1:1', 'webm'), 'clipcraft-1x1.webm');
  assert.equal(getExportFilename('3:4', 'mp4'), 'clipcraft-3x4.mp4');
  assert.equal(getExportFilename('16:9', 'mp4'), 'clipcraft-16x9.mp4');
});
