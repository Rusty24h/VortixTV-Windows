import { nativeImage, type BrowserWindow, type ThumbarButton } from 'electron';
import type {
  WindowMediaControlAction,
  WindowMediaControlsState,
} from '../../src/shared/types/ipc';

export type TaskbarGlyphKind = 'prev' | 'play' | 'pause' | 'next';

/**
 * Generates a crisp pure-white BGRA/RGBA bitmap (white is identical in both byte orders)
 * for Windows Taskbar thumbnail toolbar buttons (`BrowserWindow.setThumbarButtons`).
 */
export function createGlyphRgbaBitmap(kind: TaskbarGlyphKind, size = 24): Buffer {
  const s = Math.max(16, Math.min(48, Math.round(size)));
  const buf = Buffer.alloc(s * s * 4, 0);

  const setPx = (x: number, y: number, alpha = 255) => {
    if (x < 0 || y < 0 || x >= s || y >= s) return;
    const off = (y * s + x) * 4;
    buf[off] = 255;
    buf[off + 1] = 255;
    buf[off + 2] = 255;
    buf[off + 3] = Math.max(buf[off + 3], alpha);
  };

  const fillRect = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.round(y0); y < Math.round(y1); y++) {
      for (let x = Math.round(x0); x < Math.round(x1); x++) {
        setPx(x, y, 255);
      }
    }
  };

  const fillRightTriangle = (xLeft: number, xRight: number, yTop: number, yBottom: number) => {
    const midY = (yTop + yBottom) / 2;
    const halfH = Math.max(1, (yBottom - yTop) / 2);
    const width = Math.max(1, xRight - xLeft);
    for (let y = Math.floor(yTop); y <= Math.ceil(yBottom); y++) {
      const dist = Math.abs(y - midY);
      if (dist > halfH) continue;
      const span = width * (1 - dist / halfH);
      for (let x = Math.floor(xLeft); x <= Math.floor(xLeft + span); x++) {
        setPx(x, y, 255);
      }
    }
  };

  const fillLeftTriangle = (xLeft: number, xRight: number, yTop: number, yBottom: number) => {
    const midY = (yTop + yBottom) / 2;
    const halfH = Math.max(1, (yBottom - yTop) / 2);
    const width = Math.max(1, xRight - xLeft);
    for (let y = Math.floor(yTop); y <= Math.ceil(yBottom); y++) {
      const dist = Math.abs(y - midY);
      if (dist > halfH) continue;
      const span = width * (1 - dist / halfH);
      for (let x = Math.ceil(xRight - span); x <= Math.ceil(xRight); x++) {
        setPx(x, y, 255);
      }
    }
  };

  const padY = s * 0.22;
  const botY = s * 0.78;
  const barW = Math.max(2, s * 0.12);

  if (kind === 'play') {
    fillRightTriangle(s * 0.28, s * 0.8, padY, botY);
  } else if (kind === 'pause') {
    fillRect(s * 0.26, padY, s * 0.44, botY);
    fillRect(s * 0.56, padY, s * 0.74, botY);
  } else if (kind === 'prev') {
    fillRect(s * 0.2, padY, s * 0.2 + barW, botY);
    fillLeftTriangle(s * 0.36, s * 0.78, padY, botY);
  } else if (kind === 'next') {
    fillRightTriangle(s * 0.22, s * 0.64, padY, botY);
    fillRect(s * 0.8 - barW, padY, s * 0.8, botY);
  }

  return buf;
}

const iconCache = new Map<TaskbarGlyphKind, Electron.NativeImage>();

function getGlyphIcon(kind: TaskbarGlyphKind): Electron.NativeImage {
  const existing = iconCache.get(kind);
  if (existing) return existing;
  const size = 24;
  const img = nativeImage.createFromBitmap(createGlyphRgbaBitmap(kind, size), {
    width: size,
    height: size,
  });
  iconCache.set(kind, img);
  return img;
}

/**
 * Updates Windows Taskbar hover-preview media control buttons (`Prev | Play/Pause | Next`).
 * Clears buttons cleanly when playback stops.
 */
export function applyWindowsTaskbarMediaControls(
  win: BrowserWindow | null,
  state: WindowMediaControlsState,
  onAction: (action: WindowMediaControlAction) => void
): boolean {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return false;
  if (typeof win.setThumbarButtons !== 'function') return false;

  try {
    if (!state.active) {
      return win.setThumbarButtons([]);
    }

    const buttons: ThumbarButton[] = [
      {
        tooltip: state.prevTooltip || 'Previous Channel / Episode',
        icon: getGlyphIcon('prev'),
        flags: state.canStepPrev ? [] : ['disabled'],
        click: () => onAction('prev'),
      },
      {
        tooltip: state.paused ? 'Play' : 'Pause',
        icon: getGlyphIcon(state.paused ? 'play' : 'pause'),
        click: () => onAction('play-pause'),
      },
      {
        tooltip: state.nextTooltip || 'Next Channel / Episode',
        icon: getGlyphIcon('next'),
        flags: state.canStepNext ? [] : ['disabled'],
        click: () => onAction('next'),
      },
    ];

    return win.setThumbarButtons(buttons);
  } catch {
    return false;
  }
}
