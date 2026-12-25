import type { AmbientGlowMode } from '../shared/types/profile';

export type RgbTuple = [number, number, number];

export interface AmbientRgbPalette {
  topLeft: RgbTuple;
  topRight: RgbTuple;
  bottomLeft: RgbTuple;
  bottomRight: RgbTuple;
  dominant: RgbTuple;
}

export interface AmbientStageStyles {
  backdropBackground: string;
  backdropOpacity: number;
  stageBoxShadow: string;
  stageBorderColor: string;
}

export const AMBIENT_SAMPLE_WIDTH = 16;
export const AMBIENT_SAMPLE_HEIGHT = 9;
export const AMBIENT_CANVAS_WIDTH = 32;
export const AMBIENT_CANVAS_HEIGHT = 18;

export interface AmbientGpuCanvasConfig {
  active: boolean;
  blendAlpha: number;
  innerOpacity: number;
  innerFilter: string;
  outerOpacity: number;
  outerFilter: string;
}

/**
 * Returns GPU-composited canvas presentation parameters for zero-readback Ambient Cinema Glow
 * (avoids synchronous 4K GPU->CPU readback stalls by blitting directly on the GPU).
 */
export function getAmbientGpuCanvasConfig(mode: AmbientGlowMode): AmbientGpuCanvasConfig {
  if (mode === 'off') {
    return {
      active: false,
      blendAlpha: 0,
      innerOpacity: 0,
      innerFilter: 'none',
      outerOpacity: 0,
      outerFilter: 'none',
    };
  }
  if (mode === 'vivid') {
    return {
      active: true,
      blendAlpha: 0.28,
      innerOpacity: 0.85,
      innerFilter: 'blur(38px) saturate(1.85) brightness(1.12)',
      outerOpacity: 0.65,
      outerFilter: 'blur(26px) saturate(1.9) brightness(1.1)',
    };
  }
  return {
    active: true,
    blendAlpha: 0.24,
    innerOpacity: 0.55,
    innerFilter: 'blur(42px) saturate(1.55) brightness(1.02)',
    outerOpacity: 0.38,
    outerFilter: 'blur(24px) saturate(1.55)',
  };
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

/**
 * Enhances an averaged edge RGB tuple for cinematic backlight aesthetics:
 * boosts chroma gently while suppressing muddy near-black letterbox noise.
 */
export function boostAmbientRgb(
  r: number,
  g: number,
  b: number,
  mode: Exclude<AmbientGlowMode, 'off'>
): RgbTuple {
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luma < 10) {
    return [0, 0, 0];
  }

  const satFactor = mode === 'vivid' ? 1.55 : 1.28;
  const gain = mode === 'vivid' ? 1.18 : 1.05;
  const maxC = mode === 'vivid' ? 245 : 220;

  let nr = (luma + (r - luma) * satFactor) * gain;
  let ng = (luma + (g - luma) * satFactor) * gain;
  let nb = (luma + (b - luma) * satFactor) * gain;

  const peak = Math.max(nr, ng, nb);
  if (peak > maxC) {
    const scale = maxC / peak;
    nr *= scale;
    ng *= scale;
    nb *= scale;
  }

  return [clampByte(nr), clampByte(ng), clampByte(nb)];
}

/**
 * Computes a 4-corner + dominant RGB palette from a tiny downscaled RGBA pixel buffer.
 * Automatically ignores pure-black letterbox/pillarbox pixels when brighter content exists
 * in the same quadrant so 2.39:1 movies and 4:3 broadcasts still glow cleanly.
 */
export function extractEdgePaletteFromPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  mode: Exclude<AmbientGlowMode, 'off'>
): AmbientRgbPalette {
  const zero: RgbTuple = [0, 0, 0];
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return {
      topLeft: zero,
      topRight: zero,
      bottomLeft: zero,
      bottomRight: zero,
      dominant: zero,
    };
  }

  const midX = Math.max(1, Math.floor(width / 2));
  const midY = Math.max(1, Math.floor(height / 2));

  const sampleRegion = (x0: number, x1: number, y0: number, y1: number): RgbTuple => {
    let rAll = 0;
    let gAll = 0;
    let bAll = 0;
    let cAll = 0;

    let rLit = 0;
    let gLit = 0;
    let bLit = 0;
    let cLit = 0;

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * width + x) * 4;
        const r = rgba[idx];
        const g = rgba[idx + 1];
        const b = rgba[idx + 2];
        rAll += r;
        gAll += g;
        bAll += b;
        cAll += 1;

        if (r + g + b >= 36) {
          rLit += r;
          gLit += g;
          bLit += b;
          cLit += 1;
        }
      }
    }

    if (cLit > 0) {
      return boostAmbientRgb(rLit / cLit, gLit / cLit, bLit / cLit, mode);
    }
    if (cAll > 0) {
      return boostAmbientRgb(rAll / cAll, gAll / cAll, bAll / cAll, mode);
    }
    return zero;
  };

  const topLeft = sampleRegion(0, midX, 0, midY);
  const topRight = sampleRegion(midX, width, 0, midY);
  const bottomLeft = sampleRegion(0, midX, midY, height);
  const bottomRight = sampleRegion(midX, width, midY, height);

  const dominant: RgbTuple = [
    clampByte((topLeft[0] + topRight[0] + bottomLeft[0] + bottomRight[0]) / 4),
    clampByte((topLeft[1] + topRight[1] + bottomLeft[1] + bottomRight[1]) / 4),
    clampByte((topLeft[2] + topRight[2] + bottomLeft[2] + bottomRight[2]) / 4),
  ];

  return { topLeft, topRight, bottomLeft, bottomRight, dominant };
}

/**
 * Smoothly interpolates between previous and target palettes to prevent jarring flash cuts.
 */
export function blendAmbientPalettes(
  prev: AmbientRgbPalette | null,
  next: AmbientRgbPalette,
  alpha = 0.28
): AmbientRgbPalette {
  if (!prev) return next;
  const a = Math.max(0.05, Math.min(1, alpha));
  const lerp = (p: RgbTuple, n: RgbTuple): RgbTuple => [
    clampByte(p[0] + (n[0] - p[0]) * a),
    clampByte(p[1] + (n[1] - p[1]) * a),
    clampByte(p[2] + (n[2] - p[2]) * a),
  ];
  return {
    topLeft: lerp(prev.topLeft, next.topLeft),
    topRight: lerp(prev.topRight, next.topRight),
    bottomLeft: lerp(prev.bottomLeft, next.bottomLeft),
    bottomRight: lerp(prev.bottomRight, next.bottomRight),
    dominant: lerp(prev.dominant, next.dominant),
  };
}

function rgbaStr(rgb: RgbTuple, alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/**
 * Builds pure GPU-composited radial gradients and outer backlight shadow (no heavy CSS filter blur).
 */
export function buildAmbientStageStyles(
  palette: AmbientRgbPalette,
  mode: AmbientGlowMode
): AmbientStageStyles {
  if (mode === 'off') {
    return {
      backdropBackground: '',
      backdropOpacity: 0,
      stageBoxShadow: '',
      stageBorderColor: '',
    };
  }

  const vivid = mode === 'vivid';
  const cornerAlpha = vivid ? 0.56 : 0.34;
  const midAlpha = vivid ? 0.2 : 0.11;
  const glowNear = vivid ? 0.52 : 0.3;
  const glowFar = vivid ? 0.3 : 0.15;
  const borderAlpha = vivid ? 0.45 : 0.26;

  const backdropBackground = [
    `radial-gradient(ellipse 68% 62% at 0% 0%, ${rgbaStr(palette.topLeft, cornerAlpha)} 0%, ${rgbaStr(palette.topLeft, midAlpha)} 44%, transparent 74%)`,
    `radial-gradient(ellipse 68% 62% at 100% 0%, ${rgbaStr(palette.topRight, cornerAlpha)} 0%, ${rgbaStr(palette.topRight, midAlpha)} 44%, transparent 74%)`,
    `radial-gradient(ellipse 68% 62% at 0% 100%, ${rgbaStr(palette.bottomLeft, cornerAlpha)} 0%, ${rgbaStr(palette.bottomLeft, midAlpha)} 44%, transparent 74%)`,
    `radial-gradient(ellipse 68% 62% at 100% 100%, ${rgbaStr(palette.bottomRight, cornerAlpha)} 0%, ${rgbaStr(palette.bottomRight, midAlpha)} 44%, transparent 74%)`,
  ].join(', ');

  const stageBoxShadow = vivid
    ? `0 0 38px -2px ${rgbaStr(palette.dominant, glowNear)}, 0 0 84px -8px ${rgbaStr(palette.topLeft, glowFar)}, inset 0 0 28px ${rgbaStr(palette.dominant, 0.14)}`
    : `0 0 26px -4px ${rgbaStr(palette.dominant, glowNear)}, 0 0 54px -10px ${rgbaStr(palette.topLeft, glowFar)}, inset 0 0 18px ${rgbaStr(palette.dominant, 0.08)}`;

  return {
    backdropBackground,
    backdropOpacity: vivid ? 1 : 0.85,
    stageBoxShadow,
    stageBorderColor: rgbaStr(palette.dominant, borderAlpha),
  };
}
