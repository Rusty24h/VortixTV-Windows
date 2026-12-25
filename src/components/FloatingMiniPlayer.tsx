import React, { useCallback, useEffect, useRef, useState } from 'react';
import { GripHorizontal, Maximize2, Move, Pin, X } from 'lucide-react';

export type MiniPlayerCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'custom';

export interface MiniPlayerLayout {
  left: number;
  top: number;
  width: number;
  corner: MiniPlayerCorner;
}

const STORAGE_KEY = 'vtx_mini_player_layout_v1';
const MIN_WIDTH = 280;
const MAX_WIDTH = 680;
const HEADER_HEIGHT = 32;
const MARGIN = 16;
const TOP_SAFE_OFFSET = 52; // clear frameless 44px TitleBar

function getViewportSize(): { vw: number; vh: number } {
  if (typeof window === 'undefined') return { vw: 1360, vh: 820 };
  return { vw: window.innerWidth, vh: window.innerHeight };
}

function estimateTotalHeight(width: number): number {
  return HEADER_HEIGHT + Math.round((width * 9) / 16);
}

export function computeCornerPosition(
  corner: Exclude<MiniPlayerCorner, 'custom'>,
  width: number,
  vw: number,
  vh: number
): { left: number; top: number } {
  const h = estimateTotalHeight(width);
  if (corner === 'top-left') return { left: MARGIN, top: TOP_SAFE_OFFSET };
  if (corner === 'top-right') return { left: Math.max(MARGIN, vw - width - MARGIN), top: TOP_SAFE_OFFSET };
  if (corner === 'bottom-left') return { left: MARGIN, top: Math.max(TOP_SAFE_OFFSET, vh - h - MARGIN) };
  return {
    left: Math.max(MARGIN, vw - width - MARGIN),
    top: Math.max(TOP_SAFE_OFFSET, vh - h - MARGIN),
  };
}

export function clampMiniPlayerLayout(layout: MiniPlayerLayout, vw: number, vh: number): MiniPlayerLayout {
  const maxAllowedW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(vw * 0.65)));
  const width = Math.max(MIN_WIDTH, Math.min(maxAllowedW, Math.round(layout.width)));
  if (layout.corner !== 'custom') {
    const pos = computeCornerPosition(layout.corner, width, vw, vh);
    return { ...pos, width, corner: layout.corner };
  }
  const h = estimateTotalHeight(width);
  const left = Math.max(8, Math.min(vw - width - 8, Math.round(layout.left)));
  const top = Math.max(TOP_SAFE_OFFSET, Math.min(vh - h - 8, Math.round(layout.top)));
  return { left, top, width, corner: 'custom' };
}

function loadSavedLayout(): MiniPlayerLayout {
  const { vw, vh } = getViewportSize();
  const fallbackPos = computeCornerPosition('bottom-right', 352, vw, vh);
  const fallback: MiniPlayerLayout = { ...fallbackPos, width: 352, corner: 'bottom-right' };
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MiniPlayerLayout>;
    if (typeof parsed.width !== 'number') return fallback;
    return clampMiniPlayerLayout(
      {
        left: typeof parsed.left === 'number' ? parsed.left : fallback.left,
        top: typeof parsed.top === 'number' ? parsed.top : fallback.top,
        width: parsed.width,
        corner:
          parsed.corner === 'top-left' ||
          parsed.corner === 'top-right' ||
          parsed.corner === 'bottom-left' ||
          parsed.corner === 'bottom-right' ||
          parsed.corner === 'custom'
            ? parsed.corner
            : 'bottom-right',
      },
      vw,
      vh
    );
  } catch {
    return fallback;
  }
}

function persistLayout(layout: MiniPlayerLayout): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore
  }
}

interface FloatingMiniPlayerProps {
  title: string;
  isLive: boolean;
  onExpand: () => void;
  onToggleAlwaysOnTop: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

const CORNER_CYCLE: Array<Exclude<MiniPlayerCorner, 'custom'>> = [
  'bottom-right',
  'bottom-left',
  'top-left',
  'top-right',
];

export const FloatingMiniPlayer: React.FC<FloatingMiniPlayerProps> = ({
  title,
  isLive,
  onExpand,
  onToggleAlwaysOnTop,
  onClose,
  children,
}) => {
  const [layout, setLayout] = useState<MiniPlayerLayout>(() => loadSavedLayout());
  const layoutRef = useRef<MiniPlayerLayout>(layout);
  layoutRef.current = layout;

  const dragRef = useRef<{
    mode: 'drag' | 'resize';
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
    origWidth: number;
  } | null>(null);

  useEffect(() => {
    const onResize = () => {
      const { vw, vh } = getViewportSize();
      setLayout((prev) => clampMiniPlayerLayout(prev, vw, vh));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const cycleCorner = useCallback(() => {
    const { vw, vh } = getViewportSize();
    setLayout((prev) => {
      const idx = CORNER_CYCLE.indexOf(prev.corner as Exclude<MiniPlayerCorner, 'custom'>);
      const nextCorner = CORNER_CYCLE[(idx + 1) % CORNER_CYCLE.length];
      const pos = computeCornerPosition(nextCorner, prev.width, vw, vh);
      const next: MiniPlayerLayout = { ...pos, width: prev.width, corner: nextCorner };
      persistLayout(next);
      return next;
    });
  }, []);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const cur = layoutRef.current;
    dragRef.current = {
      mode: 'drag',
      startX: e.clientX,
      startY: e.clientY,
      origLeft: cur.left,
      origTop: cur.top,
      origWidth: cur.width,
    };
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const cur = layoutRef.current;
    dragRef.current = {
      mode: 'resize',
      startX: e.clientX,
      startY: e.clientY,
      origLeft: cur.left,
      origTop: cur.top,
      origWidth: cur.width,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active) return;
    const { vw, vh } = getViewportSize();
    const dx = e.clientX - active.startX;
    const dy = e.clientY - active.startY;

    if (active.mode === 'drag') {
      const next = clampMiniPlayerLayout(
        {
          left: active.origLeft + dx,
          top: active.origTop + dy,
          width: active.origWidth,
          corner: 'custom',
        },
        vw,
        vh
      );
      setLayout(next);
    } else {
      const maxAllowedW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(vw * 0.65)));
      const nextWidth = Math.max(MIN_WIDTH, Math.min(maxAllowedW, Math.round(active.origWidth + dx)));
      const next = clampMiniPlayerLayout(
        {
          left: active.origLeft,
          top: active.origTop,
          width: nextWidth,
          corner: 'custom',
        },
        vw,
        vh
      );
      setLayout(next);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const { vw, vh } = getViewportSize();
    let finalLayout = layoutRef.current;

    // Gentle magnetic snap when released within 44px of any of the 4 corners
    if (active.mode === 'drag') {
      for (const c of CORNER_CYCLE) {
        const snapPos = computeCornerPosition(c, finalLayout.width, vw, vh);
        if (Math.hypot(finalLayout.left - snapPos.left, finalLayout.top - snapPos.top) <= 44) {
          finalLayout = { ...snapPos, width: finalLayout.width, corner: c };
          break;
        }
      }
      setLayout(finalLayout);
    }
    persistLayout(finalLayout);
  };

  return (
    <div
      data-floating-mini-player="true"
      data-mini-corner={layout.corner}
      style={{
        left: `${layout.left}px`,
        top: `${layout.top}px`,
        width: `${layout.width}px`,
      }}
      className="fixed z-40 rounded-2xl border border-white/20 bg-black/95 shadow-2xl overflow-hidden backdrop-blur-xl select-none"
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title="Drag to move mini-player (snaps near corners)"
        className="h-8 px-2.5 bg-slate-950/95 border-b border-white/10 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isLive ? 'bg-red-500 animate-pulse' : 'bg-blue-400'
            }`}
          />
          <span className="text-[11px] font-semibold text-white truncate">{title}</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={cycleCorner}
            className="p-1 rounded-md hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
            title="Snap mini-player to next corner"
            aria-label="Snap mini-player corner"
          >
            <Move className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={onExpand}
            className="p-1 rounded-md hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
            title="Return to full player"
            aria-label="Return to full player"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleAlwaysOnTop}
            className="p-1 rounded-md hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
            title="Toggle Always on Top"
            aria-label="Pin mini-player always on top"
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md hover:bg-red-500/25 text-slate-300 hover:text-red-300 cursor-pointer"
            title="Stop & close mini-player"
            aria-label="Close mini-player"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Video Stage Viewport */}
      <div className="relative w-full aspect-video bg-black flex">
        {children}

        {/* Subtle Bottom-Right Resize Grip */}
        <div
          data-mini-resize-handle="true"
          role="separator"
          aria-label="Resize mini-player"
          title="Drag to resize mini-player"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize z-30 flex items-end justify-end p-0.5 opacity-60 hover:opacity-100 transition-opacity"
        >
          <span className="w-2.5 h-2.5 border-r-2 border-b-2 border-white/70 rounded-br-[2px]" />
        </div>
      </div>
    </div>
  );
};
