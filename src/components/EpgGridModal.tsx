import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  RotateCcw,
  Rows3,
  Rows4,
  X,
} from 'lucide-react';
import type { CatalogItem, EpgProgram } from '../shared/types/media';
import type { EpgNowNextEntry } from '../shared/types/ipc';
import {
  formatClockTime,
  getDesktopBridge,
  type ActivePlaybackMedia,
} from '../core/desktopBridge';
import { buildProgramSlotKey } from '../core/epgScheduler';

interface EpgGridModalProps {
  open: boolean;
  onClose: () => void;
  channels: CatalogItem[];
  activeMedia: ActivePlaybackMedia | null;
  nowNextByChannel: Record<string, EpgNowNextEntry>;
  epgOffsetHours: number;
  videoStage: React.ReactNode;
  onSelectChannelSingleClick: (channel: CatalogItem) => void;
  onSelectChannelDoubleClick: (channel: CatalogItem) => void;
  onPlayArchive?: (channel: CatalogItem, program: EpgProgram) => void;
  reminderSlotIds?: Set<string>;
  scheduledDvrSlotIds?: Set<string>;
  onToggleReminder?: (channel: CatalogItem, program: EpgProgram) => void;
  onToggleScheduledDvr?: (channel: CatalogItem, program: EpgProgram) => void;
  onOpenEpgSettings?: () => void;
}

export const EpgGridModal: React.FC<EpgGridModalProps> = ({
  open,
  onClose,
  channels,
  activeMedia,
  nowNextByChannel,
  epgOffsetHours,
  videoStage,
  onSelectChannelSingleClick,
  onSelectChannelDoubleClick,
  onPlayArchive,
  reminderSlotIds,
  scheduledDvrSlotIds,
  onToggleReminder,
  onToggleScheduledDvr,
  onOpenEpgSettings,
}) => {
  const [hideWithoutEpg, setHideWithoutEpg] = useState(false);
  const [rowDensity, setRowDensity] = useState<'comfortable' | 'compact'>('comfortable');
  const [windowShiftHours, setWindowShiftHours] = useState(0);
  const [programsByChannelId, setProgramsByChannelId] = useState<Record<string, EpgProgram[]>>({});
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const nowSec = Math.floor(Date.now() / 1000);
  const baseStartSec = Math.floor(nowSec / 1800) * 1800 + windowShiftHours * 3600;
  const spanHours = 4;
  const spanSec = spanHours * 3600;

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return channels
      .filter((ch) => {
        if (/^#{2,}|^={2,}|^-{3,}/.test(ch.name.trim())) return false;
        if (q && !ch.name.toLowerCase().includes(q)) return false;
        if (hideWithoutEpg) {
          const info = nowNextByChannel[ch.id];
          const progs = programsByChannelId[ch.id];
          if (!info?.now && !info?.next && (!progs || progs.length === 0)) {
            return false;
          }
        }
        return true;
      })
      .slice(0, 120);
  }, [channels, search, hideWithoutEpg, nowNextByChannel, programsByChannelId]);

  const channelsWithEpgCount = useMemo(() => {
    let n = 0;
    for (const ch of filteredChannels) {
      const info = nowNextByChannel[ch.id];
      const progs = programsByChannelId[ch.id];
      if (info?.now || info?.next || (progs && progs.length > 0)) n += 1;
    }
    return n;
  }, [filteredChannels, nowNextByChannel, programsByChannelId]);

  // Fetch EPG programs for visible grid channels
  useEffect(() => {
    if (!open) return;
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let cancelled = false;

    const loadBatch = async () => {
      const nextMap: Record<string, EpgProgram[]> = {};
      await Promise.all(
        filteredChannels.slice(0, 120).map(async (ch) => {
          const epgId = nowNextByChannel[ch.id]?.epgChannelId || ch.epgChannelId;
          if (!epgId) return;
          try {
            const progs = await bridge.epg.getPrograms({
              epgChannelId: epgId,
              fromSec: baseStartSec,
              toSec: baseStartSec + spanSec,
              offsetHours: epgOffsetHours,
            });
            if (progs.length > 0) {
              nextMap[ch.id] = progs;
            }
          } catch {
            // ignore individual channel lookup error
          }
        })
      );
      if (!cancelled) {
        setProgramsByChannelId(nextMap);
      }
    };

    void loadBatch();
    return () => {
      cancelled = true;
    };
  }, [open, filteredChannels, nowNextByChannel, baseStartSec, spanSec, epgOffsetHours]);

  if (!open) return null;

  const slots = Array.from({ length: spanHours * 2 }, (_, idx) => baseStartSec + idx * 1800);
  const rowHeightClass = rowDensity === 'compact' ? 'h-10' : 'h-14';
  const nowPct = ((nowSec - baseStartSec) / spanSec) * 100;

  return (
    <div className="fixed inset-0 top-11 z-40 flex flex-col bg-[#050814]/95 backdrop-blur-xl">
      {/* Top Player Dock — stays visible while browsing and single-clicking EPG channels */}
      <div className="shrink-0 p-3 pb-2 border-b border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
        <div className="lg:col-span-5 h-48 sm:h-56 flex">{videoStage}</div>

        <div className="lg:col-span-7 flex flex-col justify-between gap-2.5 h-full">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarRange className="w-5 h-5" style={{ color: 'var(--accent-light)' }} />
              <div>
                <h1 className="text-sm font-bold text-white">2D Multi-Channel EPG Guide</h1>
                <p className="text-[11px] text-slate-400">
                  Single-click switches · Future show: Click = 🔔 Remind, Right-click = 🔴 Schedule DVR · Esc Close
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Close EPG Grid"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Active Channel / Guide Status Summary */}
          <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              {activeMedia?.kind === 'live' ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider text-white shrink-0"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      NOW PLAYING
                    </span>
                    <span className="text-xs font-semibold text-white truncate">
                      {activeMedia.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    {nowNextByChannel[activeMedia.id]?.now
                      ? `${nowNextByChannel[activeMedia.id].now!.title} (${formatClockTime(
                          nowNextByChannel[activeMedia.id].now!.startSec
                        )} – ${formatClockTime(nowNextByChannel[activeMedia.id].now!.stopSec)})`
                      : 'Select any channel below to switch live preview, or double-click to watch full view.'}
                  </p>
                </>
              ) : (
                <>
                  <div className="text-xs font-semibold text-slate-200">
                    Interactive Programme Matrix
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Click any channel row to preview it above without leaving the guide; double-click to tune and close.
                  </p>
                </>
              )}
            </div>
            <div className="shrink-0 text-right">
              <div className="text-xs font-semibold text-slate-200 tabular-nums">
                {filteredChannels.length} channels
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums">
                {channelsWithEpgCount > 0 ? (
                  `${channelsWithEpgCount} with guide data`
                ) : onOpenEpgSettings ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenEpgSettings();
                    }}
                    className="text-blue-300 hover:text-blue-200 underline cursor-pointer"
                  >
                    Add Regional XMLTV Presets →
                  </button>
                ) : (
                  'Configure XMLTV in Settings'
                )}
              </div>
            </div>
          </div>

          {/* Grid Controls Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter channels in guide…"
              className="w-52 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={hideWithoutEpg}
                onChange={(e) => setHideWithoutEpg(e.target.checked)}
              />
              <span>Hide channels without EPG</span>
            </label>

            {/* Comfortable / Compact Row Density Toggle */}
            <div className="inline-flex items-center bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
              <button
                type="button"
                onClick={() => setRowDensity('comfortable')}
                className={`px-2 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer ${
                  rowDensity === 'comfortable'
                    ? 'bg-white/15 text-white font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Rows3 className="w-3.5 h-3.5" /> Comfortable
              </button>
              <button
                type="button"
                onClick={() => setRowDensity('compact')}
                className={`px-2 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer ${
                  rowDensity === 'compact'
                    ? 'bg-white/15 text-white font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Rows4 className="w-3.5 h-3.5" /> Compact
              </button>
            </div>

            {/* Time Window Controls */}
            <div className="inline-flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => setWindowShiftHours((h) => h - 2)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
                title="Earlier (-2h)"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setWindowShiftHours(0)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
              >
                Now
              </button>
              <button
                type="button"
                onClick={() => setWindowShiftHours((h) => h + 2)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 cursor-pointer"
                title="Later (+2h)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 2D Matrix */}
      <div className="flex-1 overflow-auto vtx-scroll">
        <div className="min-w-[1000px]">
          {/* Time Header */}
          <div className="sticky top-0 z-20 flex border-b border-white/15 bg-[#090e1d] relative">
            <div className="w-56 shrink-0 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 border-r border-white/10">
              Channel ({filteredChannels.length})
            </div>
            <div className="flex-1 grid grid-cols-8 relative">
              {slots.map((slotSec) => (
                <div
                  key={slotSec}
                  className="px-2 py-2 text-[11px] font-mono text-slate-300 border-r border-white/10"
                >
                  {formatClockTime(slotSec)}
                </div>
              ))}
              {nowPct >= 0 && nowPct <= 100 && (
                <span
                  className="absolute bottom-0.5 -translate-x-1/2 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider text-white pointer-events-none shadow"
                  style={{
                    left: `${nowPct}%`,
                    background: 'var(--accent-primary)',
                  }}
                >
                  NOW
                </span>
              )}
            </div>
          </div>

          {/* Channel Rows */}
          <div className="relative">
            {nowPct >= 0 && nowPct <= 100 && (
              <div
                className="absolute top-0 bottom-0 w-0.5 z-10 pointer-events-none"
                style={{
                  left: `calc(14rem + (100% - 14rem) * ${nowPct / 100})`,
                  background: 'var(--accent-light)',
                }}
              />
            )}

            {filteredChannels.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-500">
                No channels match the current EPG filter.
              </div>
            ) : (
              filteredChannels.map((ch) => {
                const isActive = activeMedia?.id === ch.id;
                const progs = programsByChannelId[ch.id] || [];
                const fallbackNow = nowNextByChannel[ch.id]?.now;
                const displayProgs = progs.length > 0 ? progs : fallbackNow ? [fallbackNow] : [];

                return (
                  <div
                    key={ch.id}
                    onClick={() => onSelectChannelSingleClick(ch)}
                    onDoubleClick={() => onSelectChannelDoubleClick(ch)}
                    className={`flex border-b border-white/5 transition-colors cursor-pointer ${rowHeightClass} ${
                      isActive ? 'bg-white/10' : 'hover:bg-white/5'
                    }`}
                  >
                    <div
                      className="w-56 shrink-0 px-3 flex items-center gap-2 border-r border-white/10 min-w-0"
                      style={
                        isActive ? { borderLeft: '3px solid var(--accent-primary)' } : undefined
                      }
                    >
                      {ch.logo && (
                        <img
                          src={ch.logo}
                          alt=""
                          loading="lazy"
                          className="w-6 h-6 rounded object-contain bg-black/40 shrink-0"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                      <span className="text-xs font-medium text-white truncate">{ch.name}</span>
                    </div>

                    <div className="flex-1 relative overflow-hidden">
                      {displayProgs.length === 0 ? (
                        <div className="h-full px-3 flex items-center text-[11px] text-slate-600">
                          No EPG information
                        </div>
                      ) : (
                        displayProgs.map((prog, idx) => {
                          const leftPct = Math.max(
                            0,
                            ((prog.startSec - baseStartSec) / spanSec) * 100
                          );
                          const rightPct = Math.min(
                            100,
                            ((prog.stopSec - baseStartSec) / spanSec) * 100
                          );
                          if (rightPct <= 0 || leftPct >= 100) return null;
                          const widthPct = Math.max(3, rightPct - leftPct);
                          const isCurrent = prog.startSec <= nowSec && prog.stopSec > nowSec;
                          const isPast = prog.stopSec > 0 && prog.stopSec <= nowSec;
                          const isFuture = prog.startSec > nowSec;
                          const canCatchup = Boolean(onPlayArchive && isPast && (ch.catchup || ch.catchupDays));
                          const slotId = buildProgramSlotKey(ch.id, prog.startSec);
                          const hasReminder = Boolean(reminderSlotIds?.has(slotId));
                          const hasScheduledDvr = Boolean(scheduledDvrSlotIds?.has(slotId));
                          return (
                            <div
                              key={`${prog.startSec}_${idx}`}
                              onClick={(e) => {
                                if (canCatchup) {
                                  e.stopPropagation();
                                  onPlayArchive?.(ch, prog);
                                } else if (isFuture && onToggleReminder) {
                                  e.stopPropagation();
                                  onToggleReminder(ch, prog);
                                }
                              }}
                              onContextMenu={(e) => {
                                if (isFuture && onToggleScheduledDvr) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onToggleScheduledDvr(ch, prog);
                                }
                              }}
                              style={{
                                left: `${leftPct}%`,
                                width: `${widthPct}%`,
                                ...(isCurrent
                                  ? {
                                      background: 'var(--accent-surface)',
                                      borderColor: 'var(--accent-border)',
                                    }
                                  : undefined),
                              }}
                              className={`absolute top-1 bottom-1 px-2 rounded-md border flex flex-col justify-center overflow-hidden ${
                                hasScheduledDvr
                                  ? 'border-red-400/60 bg-red-500/15'
                                  : hasReminder
                                    ? 'border-amber-400/60 bg-amber-500/15'
                                    : 'border-white/10 bg-white/5'
                              } ${
                                canCatchup
                                  ? 'hover:border-amber-400/60 hover:bg-amber-500/15'
                                  : isFuture
                                    ? 'hover:border-blue-400/60 hover:bg-white/10'
                                    : ''
                              }`}
                              title={
                                canCatchup
                                  ? `Watch Catch-Up: ${prog.title} (${formatClockTime(prog.startSec)} – ${formatClockTime(prog.stopSec)})`
                                  : isFuture
                                    ? `${prog.title} (${formatClockTime(prog.startSec)} – ${formatClockTime(prog.stopSec)}) · Click to toggle reminder · Right-click to schedule DVR`
                                    : `${prog.title} (${formatClockTime(prog.startSec)} – ${formatClockTime(prog.stopSec)})`
                              }
                            >
                              <div className="flex items-center gap-1 min-w-0">
                                {canCatchup && (
                                  <RotateCcw className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                                )}
                                {hasReminder && (
                                  <Bell
                                    className="w-2.5 h-2.5 text-amber-300 fill-amber-300 shrink-0"
                                    aria-label="Reminder set"
                                  />
                                )}
                                {hasScheduledDvr && (
                                  <CircleDot
                                    className="w-2.5 h-2.5 text-red-400 shrink-0"
                                    aria-label="DVR recording scheduled"
                                  />
                                )}
                                <div className="text-xs font-medium text-white truncate">
                                  {prog.title}
                                </div>
                              </div>
                              {rowDensity === 'comfortable' && (
                                <div className="text-[10px] font-mono text-slate-400 truncate">
                                  {formatClockTime(prog.startSec)} – {formatClockTime(prog.stopSec)}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
