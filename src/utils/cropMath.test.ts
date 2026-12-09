import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getDefaultCropBoxes,
  getLayoutTargetRects,
  getTargetBoxAspectRatio,
  lockBoxToTargetAspect,
  resolveCropBoxTargetAspect,
  transformCropBox,
} from './cropMath';

test('getLayoutTargetRects produces exact 9:16 coordinates for all 4 presets', () => {
  const s50 = getLayoutTargetRects('split_50_50', 1080, 1920);
  assert.equal(s50.facecam?.h, 960);
  assert.equal(s50.gameplay.y, 960);
  assert.equal(s50.seamY, 960);
  assert.equal(s50.seamX, null);

  const s38 = getLayoutTargetRects('split_38_62', 1080, 1920);
  assert.equal(s38.facecam?.h, 730);
  assert.equal(s38.gameplay.h, 1190);

  const pip = getLayoutTargetRects('floating_pip', 1080, 1920);
  assert.equal(pip.isPip, true);
  assert.equal(pip.gameplay.h, 1920);
  assert.ok(pip.facecam && pip.facecam.radius && pip.facecam.radius > 0);

  const full = getLayoutTargetRects('full_clip', 1080, 1920);
  assert.equal(full.facecam, null);
  assert.equal(full.gameplay.h, 1920);
});

test('getLayoutTargetRects adapts 16:9 landscape to side-by-side splits and top-right PiP', () => {
  const s50 = getLayoutTargetRects('split_50_50', 1920, 1080);
  assert.equal(s50.facecam?.x, 0);
  assert.equal(s50.facecam?.w, 960);
  assert.equal(s50.facecam?.h, 1080);
  assert.equal(s50.gameplay.x, 960);
  assert.equal(s50.gameplay.w, 960);
  assert.equal(s50.seamX, 960);
  assert.equal(s50.seamY, null);

  const s38 = getLayoutTargetRects('split_38_62', 1920, 1080);
  assert.equal(s38.facecam?.w, 730);
  assert.equal(s38.gameplay.x, 730);
  assert.equal(s38.gameplay.w, 1190);
  assert.equal(s38.seamX, 730);

  const pip = getLayoutTargetRects('floating_pip', 1920, 1080);
  assert.equal(pip.isPip, true);
  assert.ok(pip.facecam && pip.facecam.x > 1920 / 2 && pip.facecam.y < 100);
});

test('resolveCropBoxTargetAspect handles Auto, Free, and explicit preset modes', () => {
  const auto916 = resolveCropBoxTargetAspect({
    mode: 'auto',
    preset: 'split_50_50',
    role: 'facecam',
    outputRatio: '9:16',
    aspectLock: true,
  });
  assert.ok(auto916 && Math.abs(auto916 - 1080 / 960) < 0.001);

  const auto45 = resolveCropBoxTargetAspect({
    mode: 'auto',
    preset: 'split_50_50',
    role: 'facecam',
    outputRatio: '4:5',
    aspectLock: true,
  });
  assert.ok(auto45 && Math.abs(auto45 - 1080 / 675) < 0.001);

  assert.equal(
    resolveCropBoxTargetAspect({
      mode: 'free',
      preset: 'split_50_50',
      role: 'facecam',
      outputRatio: '9:16',
      aspectLock: true,
    }),
    null,
  );
  assert.equal(
    resolveCropBoxTargetAspect({
      mode: '1:1',
      preset: 'split_50_50',
      role: 'facecam',
      outputRatio: '9:16',
      aspectLock: false,
    }),
    1,
  );
});

test('lockBoxToTargetAspect matches target pixel ratio without distortion', () => {
  const targetRatio = getTargetBoxAspectRatio('split_50_50', 'facecam', '9:16');
  const locked = lockBoxToTargetAspect(
    { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
    targetRatio,
    1920,
    1080,
  );
  const actualPixelRatio = (locked.w * 1920) / (locked.h * 1080);
  assert.ok(Math.abs(actualPixelRatio - targetRatio) < 0.01);
});

test('magnetic edge and center snapping activates within 8px threshold', () => {
  const resEdge = transformCropBox({
    initialBox: { x: 0.02, y: 0.2, w: 0.3, h: 0.3 },
    handle: 'move',
    dxNorm: -0.015,
    dyNorm: 0,
    containerWidth: 800,
    containerHeight: 450,
    videoWidth: 1920,
    videoHeight: 1080,
    aspectLock: false,
    targetPixelAspect: 1.125,
    snapPx: 8,
  });
  assert.equal(resEdge.box.x, 0);
  assert.equal(resEdge.guides.leftEdge, true);

  const resCenter = transformCropBox({
    initialBox: { x: 0.3, y: 0.2, w: 0.3, h: 0.3 },
    handle: 'move',
    dxNorm: 0.048,
    dyNorm: 0,
    containerWidth: 800,
    containerHeight: 450,
    videoWidth: 1920,
    videoHeight: 1080,
    aspectLock: false,
    targetPixelAspect: 1.125,
    snapPx: 8,
  });
  assert.ok(Math.abs(resCenter.box.x + resCenter.box.w / 2 - 0.5) < 1e-6);
  assert.equal(resCenter.guides.verticalCenter, true);
});

test('default crop boxes stay strictly inside [0, 1] bounds across all ratios', () => {
  for (const ratio of ['9:16', '4:5', '1:1', '3:4', '16:9'] as const) {
    const defaults = getDefaultCropBoxes('split_38_62', 1920, 1080, ratio);
    assert.ok(defaults.facecam.x >= 0 && defaults.facecam.x + defaults.facecam.w <= 1);
    assert.ok(defaults.gameplay.y >= 0 && defaults.gameplay.y + defaults.gameplay.h <= 1);
  }
});
