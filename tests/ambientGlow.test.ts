import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileStore } from '../electron/services/profileStore';
import {
  AMBIENT_CANVAS_HEIGHT,
  AMBIENT_CANVAS_WIDTH,
  AMBIENT_SAMPLE_HEIGHT,
  AMBIENT_SAMPLE_WIDTH,
  blendAmbientPalettes,
  boostAmbientRgb,
  buildAmbientStageStyles,
  extractEdgePaletteFromPixels,
  getAmbientGpuCanvasConfig,
} from '../src/core/ambientGlow';

const cleanupFns: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanupFns.length > 0) {
    const fn = cleanupFns.pop();
    if (fn) await fn();
  }
});

describe('Ambient Cinema Glow (Dynamic Edge Backlight)', () => {
  it('boosts chroma gently, suppresses near-black noise, and caps peak brightness', () => {
    expect(boostAmbientRgb(4, 4, 4, 'subtle')).toEqual([0, 0, 0]);
    const subtle = boostAmbientRgb(180, 70, 40, 'subtle');
    const vivid = boostAmbientRgb(180, 70, 40, 'vivid');
    expect(subtle[0]).toBeGreaterThan(subtle[2]);
    expect(vivid[0]).toBeGreaterThanOrEqual(subtle[0]);
    expect(Math.max(...subtle)).toBeLessThanOrEqual(220);
    expect(Math.max(...vivid)).toBeLessThanOrEqual(245);
  });

  it('extracts 4-corner edge palettes while ignoring black letterbox bars', () => {
    const w = AMBIENT_SAMPLE_WIDTH;
    const h = AMBIENT_SAMPLE_HEIGHT;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        // Simulate 2.39:1 black letterbox on top & bottom rows
        if (y === 0 || y === h - 1) {
          rgba[idx] = 0;
          rgba[idx + 1] = 0;
          rgba[idx + 2] = 0;
          rgba[idx + 3] = 255;
          continue;
        }
        // Left half: warm red-orange; right half: cool cyan-blue
        if (x < w / 2) {
          rgba[idx] = 200;
          rgba[idx + 1] = 60;
          rgba[idx + 2] = 30;
        } else {
          rgba[idx] = 30;
          rgba[idx + 1] = 140;
          rgba[idx + 2] = 210;
        }
        rgba[idx + 3] = 255;
      }
    }

    const pal = extractEdgePaletteFromPixels(rgba, w, h, 'vivid');
    expect(pal.topLeft[0]).toBeGreaterThan(180);
    expect(pal.topLeft[2]).toBeLessThan(40);
    expect(pal.topRight[2]).toBeGreaterThan(180);
    expect(pal.topRight[0]).toBeLessThan(40);
    expect(pal.bottomLeft[0]).toBeGreaterThan(180);
    expect(pal.bottomRight[2]).toBeGreaterThan(180);

    const blended = blendAmbientPalettes(
      {
        topLeft: [0, 0, 0],
        topRight: [0, 0, 0],
        bottomLeft: [0, 0, 0],
        bottomRight: [0, 0, 0],
        dominant: [0, 0, 0],
      },
      pal,
      0.5
    );
    expect(blended.topLeft[0]).toBeGreaterThan(80);
    expect(blended.topLeft[0]).toBeLessThan(pal.topLeft[0]);
  });

  it('generates clean CSS radial gradients and outer shadows for off, subtle, and vivid modes', () => {
    const sample = {
      topLeft: [210, 60, 40] as [number, number, number],
      topRight: [40, 140, 220] as [number, number, number],
      bottomLeft: [180, 90, 50] as [number, number, number],
      bottomRight: [50, 120, 200] as [number, number, number],
      dominant: [120, 102, 128] as [number, number, number],
    };

    const off = buildAmbientStageStyles(sample, 'off');
    expect(off.backdropOpacity).toBe(0);
    expect(off.backdropBackground).toBe('');
    expect(off.stageBoxShadow).toBe('');

    const subtle = buildAmbientStageStyles(sample, 'subtle');
    const vivid = buildAmbientStageStyles(sample, 'vivid');
    expect(subtle.backdropOpacity).toBe(0.85);
    expect(vivid.backdropOpacity).toBe(1);
    expect(subtle.backdropBackground).toContain('radial-gradient');
    expect(vivid.stageBoxShadow).toContain('rgba(120, 102, 128,');
  });

  it('persists ambientGlow setting and rejects invalid values in ProfileStore', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-ambient-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined));

    const store = new ProfileStore(tmpDir);
    expect((await store.getSettings()).ambientGlow).toBe('subtle');

    expect((await store.updateSettings({ ambientGlow: 'vivid' })).ambientGlow).toBe('vivid');
    expect((await store.updateSettings({ ambientGlow: 'off' })).ambientGlow).toBe('off');
    expect(
      (await store.updateSettings({ ambientGlow: 'invalid' as unknown as 'off' })).ambientGlow
    ).toBe('off');

    const reloaded = new ProfileStore(tmpDir);
    expect((await reloaded.getSettings()).ambientGlow).toBe('off');
  });

  it('returns zero-readback GPU canvas configs for off, subtle, and vivid modes', () => {
    expect(AMBIENT_CANVAS_WIDTH).toBe(32);
    expect(AMBIENT_CANVAS_HEIGHT).toBe(18);
    expect(getAmbientGpuCanvasConfig('off').active).toBe(false);
    expect(getAmbientGpuCanvasConfig('off').innerOpacity).toBe(0);

    const subtle = getAmbientGpuCanvasConfig('subtle');
    const vivid = getAmbientGpuCanvasConfig('vivid');
    expect(subtle.active).toBe(true);
    expect(vivid.active).toBe(true);
    expect(vivid.innerOpacity).toBeGreaterThan(subtle.innerOpacity);
    expect(vivid.outerOpacity).toBeGreaterThan(subtle.outerOpacity);
    expect(subtle.innerFilter).toContain('blur(');
  });
});
