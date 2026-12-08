import type { WordToken } from '../types/studio';
import { extractWaveformPeaks } from './audioProcessor';

export const DEMO_DURATION_SEC = 12;
export const DEMO_WIDTH = 1280;
export const DEMO_HEIGHT = 720;

/**
 * Deterministic demo Hinglish streamer transcript synchronized to the synthesized
 * speech-cadence audio track in the Demo Test Pattern.
 */
export function getDemoWords(): WordToken[] {
  const script: Array<{ text: string; start: number; end: number }> = [
    { text: 'Bhai', start: 0.35, end: 0.78 },
    { text: 'yeh', start: 0.8, end: 1.08 },
    { text: 'clutch', start: 1.12, end: 1.65 },
    { text: 'dekho', start: 1.68, end: 2.15 },
    { text: 'abhi', start: 2.42, end: 2.82 },
    { text: 'one', start: 2.86, end: 3.18 },
    { text: 'HP', start: 3.22, end: 3.62 },
    { text: 'pe', start: 3.65, end: 3.92 },
    { text: 'hoon', start: 3.95, end: 4.35 },
    { text: 'yaar!', start: 4.38, end: 4.88 },
    { text: 'Oye', start: 5.2, end: 5.56 },
    { text: 'banda', start: 5.6, end: 6.04 },
    { text: 'saamne', start: 6.08, end: 6.56 },
    { text: 'aaya', start: 6.6, end: 7.04 },
    { text: 'INSANE', start: 7.3, end: 7.95 },
    { text: 'HEADSHOT', start: 8.0, end: 8.72 },
    { text: 'maar', start: 8.76, end: 9.16 },
    { text: 'diya', start: 9.2, end: 9.62 },
    { text: 'OP', start: 9.92, end: 10.35 },
    { text: 'squad', start: 10.4, end: 10.88 },
    { text: 'wipe', start: 10.92, end: 11.32 },
    { text: 'GG!', start: 11.36, end: 11.82 },
  ];

  return script.map((item, idx) => ({
    id: `demo-w-${idx}`,
    text: item.text,
    start: item.start,
    end: item.end,
  }));
}

/**
 * Generates a realistic 16:9 Streamer + Gameplay animated canvas frame at timestamp `t` (seconds).
 * Top-left quadrant (x: 3..31%, y: 6..48%) renders an expressive studio Facecam feed;
 * main area renders tactical FPS gameplay telemetry, moving targets, crosshair & killfeed.
 */
export function renderDemoFrameAtTime(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number,
): void {
  ctx.save();

  // 1. Tactical dark arena gameplay background
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0C1220');
  bg.addColorStop(0.55, '#131629');
  bg.addColorStop(1, '#090A12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Perspective floor grid lines (moving smoothly with camera strafe)
  const strafe = Math.sin(t * 1.1) * 48;
  ctx.strokeStyle = 'rgba(139, 92, 246, 0.16)';
  ctx.lineWidth = 1.5;
  const horizonY = height * 0.44;
  for (let i = -8; i <= 8; i++) {
    const xTop = width * 0.5 + i * 55 + strafe * 0.25;
    const xBot = width * 0.5 + i * 190 + strafe;
    ctx.beginPath();
    ctx.moveTo(xTop, horizonY);
    ctx.lineTo(xBot, height);
    ctx.stroke();
  }
  for (let r = 0; r < 8; r++) {
    const progress = ((r / 8 + (t * 0.25) % (1 / 8)) % 1);
    const y = horizonY + Math.pow(progress, 1.8) * (height - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Horizon atmospheric glow
  const horizonGlow = ctx.createRadialGradient(
    width * 0.55 + strafe * 0.3,
    horizonY,
    20,
    width * 0.55 + strafe * 0.3,
    horizonY,
    width * 0.45,
  );
  horizonGlow.addColorStop(0, 'rgba(6, 182, 212, 0.24)');
  horizonGlow.addColorStop(0.5, 'rgba(139, 92, 246, 0.12)');
  horizonGlow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = horizonGlow;
  ctx.fillRect(0, 0, width, height);

  // Moving target silhouette in center gameplay viewport
  const targetX = width * 0.56 + Math.sin(t * 1.8) * 115;
  const targetY = height * 0.52 + Math.cos(t * 2.4) * 16;
  const isHeadshotFlash = t >= 7.5 && t <= 8.9;

  ctx.save();
  ctx.fillStyle = isHeadshotFlash ? '#FF3B6B' : '#38BDF8';
  ctx.globalAlpha = 0.88;
  // Body + Head silhouette
  ctx.beginPath();
  ctx.arc(targetX, targetY - 46, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(targetX - 28, targetY - 20, 56, 86);
  ctx.restore();

  // Dynamic crosshair locking onto target
  const aimX = width * 0.56 + Math.sin(t * 1.72) * 102;
  const aimY = height * 0.49 + Math.cos(t * 2.1) * 14;
  ctx.save();
  ctx.strokeStyle = isHeadshotFlash ? '#FFE600' : '#00FF66';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(aimX, aimY, isHeadshotFlash ? 24 : 18, 0, Math.PI * 2);
  ctx.moveTo(aimX - 30, aimY);
  ctx.lineTo(aimX - 10, aimY);
  ctx.moveTo(aimX + 10, aimY);
  ctx.lineTo(aimX + 30, aimY);
  ctx.moveTo(aimX, aimY - 30);
  ctx.lineTo(aimX, aimY - 10);
  ctx.moveTo(aimX, aimY + 10);
  ctx.lineTo(aimX, aimY + 30);
  ctx.stroke();

  if (isHeadshotFlash) {
    ctx.font = '900 32px "Montserrat", sans-serif';
    ctx.fillStyle = '#FFE600';
    ctx.textAlign = 'center';
    ctx.fillText('HEADSHOT +200', aimX, aimY - 52);
  }
  ctx.restore();

  // Minimal gameplay HUD bottom strip (HP + Ammo + Score)
  ctx.save();
  ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
  ctx.fillRect(width * 0.36, height - 86, width * 0.38, 56);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(width * 0.36, height - 86, width * 0.38, 56);
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.fillStyle = t > 2.4 && t < 5.0 ? '#F43F5E' : '#34D399';
  ctx.fillText(t > 2.4 && t < 5.0 ? 'HP 01' : 'HP 100', width * 0.39, height - 51);
  ctx.fillStyle = '#E4E4E7';
  ctx.fillText(`SQUAD WIPE · ${Math.min(4, Math.floor(t / 2.6) + 1)}/4`, width * 0.50, height - 51);
  ctx.restore();

  // 2. Top-Left Streamer Facecam Overlay (Matches default FACECAM crop box)
  const camX = Math.round(width * 0.03);
  const camY = Math.round(height * 0.06);
  const camW = Math.round(width * 0.30);
  const camH = Math.round(height * 0.44);

  ctx.save();
  // Studio room backdrop inside Facecam
  const roomGrad = ctx.createLinearGradient(camX, camY, camX + camW, camY + camH);
  roomGrad.addColorStop(0, '#181826');
  roomGrad.addColorStop(0.55, '#1F1B33');
  roomGrad.addColorStop(1, '#0F172A');
  ctx.fillStyle = roomGrad;
  ctx.fillRect(camX, camY, camW, camH);

  // Subtle rim lights in streamer background
  ctx.fillStyle = 'rgba(6, 182, 212, 0.28)';
  ctx.fillRect(camX + 18, camY + 24, 10, camH - 48);
  ctx.fillStyle = 'rgba(139, 92, 246, 0.28)';
  ctx.fillRect(camX + camW - 28, camY + 24, 10, camH - 48);

  // Stylized animated streamer silhouette + headset + reactive audio mic ring
  const headBob = Math.sin(t * 5.2) * 4;
  const cx = camX + camW * 0.5;
  const cy = camY + camH * 0.54 + headBob;

  // Shoulders / hoodie
  ctx.fillStyle = '#27272A';
  ctx.beginPath();
  ctx.ellipse(cx, camY + camH + 14, camW * 0.34, camH * 0.38, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  // Face
  ctx.fillStyle = '#E2B49A';
  ctx.beginPath();
  ctx.ellipse(cx, cy - 18, 44, 52, 0, 0, Math.PI * 2);
  ctx.fill();

  // Hair
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.arc(cx, cy - 36, 46, Math.PI * 1.05, Math.PI * 1.95);
  ctx.fill();

  // Studio Headphones arc + earcups
  ctx.strokeStyle = '#06B6D4';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cx, cy - 22, 54, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();
  ctx.fillStyle = '#18181B';
  ctx.fillRect(cx - 58, cy - 34, 16, 42);
  ctx.fillRect(cx + 42, cy - 34, 16, 42);

  // Expressive eyes + animated mouth talking on demo word beats
  const isSpeaking = getDemoWords().some((w) => t >= w.start && t <= w.end);
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.arc(cx - 16, cy - 22, 4.5, 0, Math.PI * 2);
  ctx.arc(cx + 16, cy - 22, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#7F1D1D';
  ctx.beginPath();
  ctx.ellipse(
    cx,
    cy + 6,
    isSpeaking ? 13 : 8,
    isSpeaking ? 7 + Math.abs(Math.sin(t * 28)) * 5 : 2.5,
    0,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // Boom mic & live vocal meter bar at bottom of facecam
  ctx.fillStyle = '#09090B';
  ctx.fillRect(camX + 14, camY + camH - 36, 128, 22);
  ctx.font = '600 12px "JetBrains Mono", monospace';
  ctx.fillStyle = '#22D3EE';
  ctx.fillText('CAM · 1080p60', camX + 24, camY + camH - 21);

  ctx.strokeStyle = 'rgba(6, 182, 212, 0.65)';
  ctx.lineWidth = 2;
  ctx.strokeRect(camX, camY, camW, camH);
  ctx.restore();

  ctx.restore();
}

/**
 * Generates a realistic AudioBuffer (speech-like formant pulses synchronized to demo words
 * + subtle background synth bed) so the NLE waveform timeline, vocal-focus DSP, and export audio
 * all work deterministically in Demo Test Pattern mode.
 */
export function createDemoAudioBuffer(): {
  audioBuffer: AudioBuffer;
  waveformPeaks: Float32Array;
} {
  const sampleRate = 16000;
  const length = sampleRate * DEMO_DURATION_SEC;
  const offline = new OfflineAudioContext(1, length, sampleRate);
  const buffer = offline.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  const words = getDemoWords();

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    // Soft low background music bed (110Hz bass + 220Hz pad)
    const bgBed =
      0.06 * Math.sin(2 * Math.PI * 110 * t) +
      0.03 * Math.sin(2 * Math.PI * 220 * t + Math.sin(t * 2));

    // Check if inside a spoken word for realistic speech waveform bursts
    let vocal = 0;
    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      if (t >= word.start && t <= word.end) {
        const local = (t - word.start) / Math.max(0.05, word.end - word.start);
        const env = Math.sin(Math.PI * local);
        // Pitch contour + speech formants (180Hz fundamental + 750Hz + 1850Hz)
        const f0 = 165 + 45 * Math.sin(t * 7 + w);
        vocal =
          env *
          (0.36 * Math.sin(2 * Math.PI * f0 * t) +
            0.22 * Math.sin(2 * Math.PI * 780 * t) +
            0.14 * Math.sin(2 * Math.PI * 1820 * t));
        break;
      }
    }

    data[i] = Math.max(-0.95, Math.min(0.95, bgBed + vocal));
  }

  return {
    audioBuffer: buffer,
    waveformPeaks: extractWaveformPeaks(data, 360),
  };
}
