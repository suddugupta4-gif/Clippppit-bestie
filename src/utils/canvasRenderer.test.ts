import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HD_CLARITY_FILTER,
  computeAutoFitFontScale,
  computePhraseFadeAlpha,
  computeSafeCaptionFontScale,
  computeUiScale,
  easeOutBack,
  easeOutExpo,
  hexToRgba,
  lightenHexColor,
} from './canvasRenderer';

test('computeUiScale uses short edge so 16:9 captions match 9:16, 4:5, 1:1, and 3:4 proportions', () => {
  assert.equal(computeUiScale(540, 960), 1);
  assert.equal(computeUiScale(540, 675), 1);
  assert.equal(computeUiScale(540, 540), 1);
  assert.equal(computeUiScale(540, 720), 1);
  assert.equal(computeUiScale(960, 540), 1);
  assert.equal(computeUiScale(1080, 1920), 2);
  assert.equal(computeUiScale(1920, 1080), 2);
});

test('easeOutBack starts at 0, overshoots past 1.0 mid-curve, and settles cleanly at 1.0', () => {
  assert.equal(easeOutBack(0), 0);
  assert.equal(easeOutBack(1), 1);
  const peak = easeOutBack(0.55);
  assert.ok(peak > 1.05, `expected elastic overshoot > 1.05, got ${peak}`);
});

test('easeOutExpo accelerates sharply at start and finishes at 1.0', () => {
  assert.equal(easeOutExpo(0), 0);
  assert.equal(easeOutExpo(1), 1);
  assert.ok(easeOutExpo(0.25) > 0.8, 'expected snappy initial deceleration');
});

test('computeAutoFitFontScale keeps wide lines strictly within 86% of frame width', () => {
  assert.equal(computeAutoFitFontScale(400, 540, 0.86), 1);
  const scaled = computeAutoFitFontScale(920, 540, 0.86);
  assert.ok(
    scaled * 920 <= 540 * 0.86 + 0.01,
    `expected scaled width <= 86% of 540, got ${scaled * 920}`,
  );
  assert.ok(scaled >= 0.42, 'clamps minimum scale cleanly');
});

test('computeSafeCaptionFontScale protects single long words at peak 1.28x viral burst from clipping outside 90% frame width', () => {
  const outWidth = 1080;
  // Normal word fits at scale 1.0
  assert.equal(computeSafeCaptionFontScale(450, 450, outWidth, 1.28), 1);
  // Single extra-long word at 920px raw width would be 1177px at 1.28x (>1080px) without scaling
  const burstScale = computeSafeCaptionFontScale(920, 920, outWidth, 1.28);
  assert.ok(
    burstScale * 920 * 1.28 <= outWidth * 0.9 + 0.05,
    `expected burst width <= 90% of ${outWidth}, got ${burstScale * 920 * 1.28}`,
  );
  assert.ok(burstScale >= 0.42 && burstScale < 1);
});

test('lightenHexColor blends highlight color toward white for dual-color gradients', () => {
  assert.equal(lightenHexColor('#000000', 0.5), 'rgb(128, 128, 128)');
  assert.equal(lightenHexColor('#FFE600', 0.65), 'rgb(255, 246, 166)');
});

test('computePhraseFadeAlpha produces smooth 60ms entrance/exit fades and full opacity mid-phrase', () => {
  // Phrase 1.00 -> 2.00 with 0.06s fade
  assert.ok(computePhraseFadeAlpha(1.0, 1.0, 2.0, 0.06) === 0);
  assert.ok(Math.abs(computePhraseFadeAlpha(1.03, 1.0, 2.0, 0.06) - 0.5) < 0.01);
  assert.equal(computePhraseFadeAlpha(1.5, 1.0, 2.0, 0.06), 1);
  assert.ok(Math.abs(computePhraseFadeAlpha(1.97, 1.0, 2.0, 0.06) - 0.5) < 0.01);
  assert.equal(computePhraseFadeAlpha(2.0, 1.0, 2.0, 0.06), 0);
});

test('hexToRgba formats hex colors cleanly for radial glow effects', () => {
  assert.equal(hexToRgba('#00E5FF', 0.5), 'rgba(0, 229, 255, 0.5)');
  assert.equal(hexToRgba('#FFE600', 0), 'rgba(255, 230, 0, 0)');
});

test('HD_CLARITY_FILTER applies subtle studio contrast/saturation/brightness boost', () => {
  assert.equal(
    HD_CLARITY_FILTER,
    'contrast(1.06) saturate(1.12) brightness(1.02)',
  );
});

