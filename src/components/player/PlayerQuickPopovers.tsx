import React from 'react';
import { BookmarkPlus, Check, Trash2 } from 'lucide-react';
import { formatTimeSec } from '../../core/desktopBridge';
import type { VodBookmark } from '../../core/cinemaHelpers';

interface SpeedPopoverProps {
  options: readonly number[];
  currentSpeed: number;
  onSelectSpeed: (speed: number) => void;
}

export const PlayerSpeedPopover: React.FC<SpeedPopoverProps> = ({
  options,
  currentSpeed,
  onSelectSpeed,
}) => (
  <div
    data-mpv-overlay="true"
    className="absolute right-0 bottom-10 w-36 rounded-xl border vtx-panel-strong p-1.5 shadow-2xl text-xs space-y-0.5 z-30"
  >
    <div className="text-[10px] font-semibold uppercase text-slate-400 px-2 py-1">Speed ([ / ])</div>
    {options.map((spd) => {
      const active = Math.abs(currentSpeed - spd) < 0.05;
      return (
        <button
          key={spd}
          type="button"
          onClick={() => onSelectSpeed(spd)}
          className={`w-full flex items-center justify-between px-2 py-1 rounded-md cursor-pointer ${
            active ? 'bg-white/20 text-white font-semibold' : 'text-slate-300 hover:bg-white/10'
          }`}
        >
          <span>{spd === 1 ? '1x (Normal)' : `${spd}x`}</span>
          {active && <Check className="w-3 h-3 text-blue-300" />}
        </button>
      );
    })}
  </div>
);

interface BookmarksPopoverProps {
  positionSec: number;
  bookmarks: VodBookmark[];
  onAdd: () => void;
  onJump: (sec: number) => void;
  onRemove: (id: string) => void;
}

export const PlayerBookmarksPopover: React.FC<BookmarksPopoverProps> = ({
  positionSec,
  bookmarks,
  onAdd,
  onJump,
  onRemove,
}) => (
  <div
    data-mpv-overlay="true"
    className="absolute right-0 bottom-10 w-64 rounded-xl border vtx-panel-strong p-2 shadow-2xl text-xs space-y-2 z-30"
  >
    <div className="flex items-center justify-between gap-2 px-1">
      <span className="text-[10px] font-semibold uppercase text-slate-400">Bookmarks (B)</span>
      <button
        type="button"
        onClick={onAdd}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold text-white cursor-pointer"
        style={{ background: 'var(--accent-primary)' }}
      >
        <BookmarkPlus className="w-3 h-3" /> Add ({formatTimeSec(positionSec)})
      </button>
    </div>
    {bookmarks.length === 0 ? (
      <div className="text-[11px] text-slate-400 px-1 py-2 text-center">
        No bookmarks yet. Press B or click Add.
      </div>
    ) : (
      <div className="max-h-44 overflow-y-auto vtx-scroll space-y-1">
        {bookmarks.map((bm) => (
          <div
            key={bm.id}
            className="flex items-center gap-1 rounded-lg bg-white/5 hover:bg-white/10 px-2 py-1"
          >
            <button
              type="button"
              onClick={() => onJump(bm.positionSec)}
              className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="truncate text-slate-200">{bm.label}</span>
              <span className="font-mono text-[10px] text-amber-300 shrink-0">
                {formatTimeSec(bm.positionSec)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onRemove(bm.id)}
              className="p-1 rounded text-slate-400 hover:text-red-400 cursor-pointer"
              aria-label="Remove bookmark"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>
    )}
  </div>
);

interface SleepPopoverProps {
  options: readonly number[];
  onSelectMinutes: (mins: number) => void;
}

export const PlayerSleepPopover: React.FC<SleepPopoverProps> = ({ options, onSelectMinutes }) => (
  <div
    data-mpv-overlay="true"
    className="absolute right-0 bottom-10 w-36 rounded-xl border vtx-panel-strong p-1.5 shadow-2xl text-xs space-y-0.5 z-30"
  >
    <div className="text-[10px] font-semibold uppercase text-slate-400 px-2 py-1">Sleep Timer</div>
    {options.map((mins) => (
      <button
        key={mins}
        type="button"
        onClick={() => onSelectMinutes(mins)}
        className="w-full text-left px-2 py-1 rounded-md text-slate-200 hover:bg-white/10 cursor-pointer"
      >
        {mins === 0 ? 'Off' : `${mins} minutes`}
      </button>
    ))}
  </div>
);
