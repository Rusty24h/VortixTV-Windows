import React from 'react';
import { Check, ChevronDown, ChevronUp, FastForward, Radio, SkipForward, X } from 'lucide-react';
import type {
  CatalogItem,
  EpgProgram,
  SeriesEpisode,
  SeriesSeason,
} from '../../shared/types/media';
import type { ClockFormatKind } from '../../shared/types/profile';
import type { PlaybackProgressRecord } from '../../shared/types/playback';
import { formatTimeSec } from '../../core/desktopBridge';
import { computeProgramProgressPct } from '../../core/cinemaHelpers';
import { formatClockTime } from '../../core/systemTools';

interface PlayerChannelDrawerProps {
  docked: boolean;
  channels: CatalogItem[];
  activeMediaId?: string;
  query: string;
  onChangeQuery: (q: string) => void;
  onSelectChannel: (ch: CatalogItem) => void;
  onClose: () => void;
}

export const PlayerChannelDrawer: React.FC<PlayerChannelDrawerProps> = ({
  docked,
  channels,
  activeMediaId,
  query,
  onChangeQuery,
  onSelectChannel,
  onClose,
}) => (
  <div
    className={
      docked
        ? 'w-72 shrink-0 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl'
        : 'absolute inset-y-0 right-0 w-72 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl'
    }
  >
    <div className="p-2.5 border-b border-white/10 flex items-center justify-between gap-2">
      <span className="text-xs font-semibold text-white">Channels (C)</span>
      <button
        type="button"
        onClick={onClose}
        className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
        aria-label="Close channel drawer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
    <div className="p-2 border-b border-white/10">
      <input
        type="search"
        value={query}
        onChange={(e) => onChangeQuery(e.target.value)}
        placeholder="Filter channels…"
        className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
      />
    </div>
    <div className="flex-1 overflow-y-auto vtx-scroll p-1.5 space-y-0.5">
      {channels.map((ch) => {
        const active = activeMediaId === ch.id;
        return (
          <button
            key={ch.id}
            type="button"
            onClick={() => onSelectChannel(ch)}
            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
              active ? 'text-white font-semibold' : 'text-slate-300 hover:bg-white/10'
            }`}
            style={
              active
                ? { background: 'var(--accent-surface)', border: '1px solid var(--accent-border)' }
                : undefined
            }
          >
            {ch.num !== undefined && (
              <span className="text-[10px] font-mono text-slate-400 w-7 shrink-0">{ch.num}</span>
            )}
            <span className="truncate flex-1">{ch.name}</span>
          </button>
        );
      })}
    </div>
  </div>
);

interface PlayerEpisodesDrawerProps {
  docked: boolean;
  series: CatalogItem;
  seasons: SeriesSeason[];
  activeSeason: SeriesSeason | undefined;
  activeMediaId?: string;
  activeEpisodeId?: string;
  progressByMediaId: Map<string, PlaybackProgressRecord>;
  onSelectSeasonNum: (num: number) => void;
  onSelectEpisode: (series: CatalogItem, ep: SeriesEpisode) => void;
  onClose: () => void;
}

export const PlayerEpisodesDrawer: React.FC<PlayerEpisodesDrawerProps> = ({
  docked,
  series,
  seasons,
  activeSeason,
  activeMediaId,
  activeEpisodeId,
  progressByMediaId,
  onSelectSeasonNum,
  onSelectEpisode,
  onClose,
}) => (
  <div
    className={
      docked
        ? 'w-80 shrink-0 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl'
        : 'absolute inset-y-0 right-0 w-80 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl'
    }
  >
    <div className="p-2.5 border-b border-white/10 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="text-xs font-semibold text-white truncate">{series.name}</div>
        <div className="text-[10px] text-slate-400">Episodes Drawer (E)</div>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
        aria-label="Close episodes drawer"
      >
        <X className="w-4 h-4" />
      </button>
    </div>

    <div className="px-2.5 py-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto vtx-scroll">
      {seasons.map((s) => (
        <button
          key={s.seasonNum}
          type="button"
          onClick={() => onSelectSeasonNum(s.seasonNum)}
          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer ${
            s.seasonNum === activeSeason?.seasonNum
              ? 'text-white'
              : 'text-slate-400 hover:bg-white/10'
          }`}
          style={
            s.seasonNum === activeSeason?.seasonNum
              ? { background: 'var(--accent-primary)' }
              : undefined
          }
        >
          S{s.seasonNum}
        </button>
      ))}
    </div>

    <div className="flex-1 overflow-y-auto vtx-scroll p-2 space-y-1">
      {(activeSeason?.episodes || []).map((ep) => {
        const active = activeMediaId === ep.id || activeEpisodeId === ep.id;
        const rec = progressByMediaId.get(ep.id);
        const pct =
          rec && rec.durationSec > 0
            ? Math.min(100, Math.round((rec.positionSec / rec.durationSec) * 100))
            : 0;
        return (
          <button
            key={ep.id}
            type="button"
            onClick={() => {
              onSelectEpisode(series, ep);
              onClose();
            }}
            className={`w-full text-left p-2 rounded-xl text-xs transition-colors cursor-pointer space-y-1 ${
              active ? 'text-white font-semibold' : 'text-slate-300 hover:bg-white/10'
            }`}
            style={
              active
                ? { background: 'var(--accent-surface)', border: '1px solid var(--accent-border)' }
                : { border: '1px solid transparent' }
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate">
                E{ep.episodeNum} · {ep.title}
              </span>
              {rec?.completed ? (
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : rec && rec.positionSec > 10 ? (
                <span className="text-[10px] font-mono text-blue-300 shrink-0">
                  {formatTimeSec(rec.positionSec)}
                </span>
              ) : null}
            </div>
            {pct > 0 && !rec?.completed && (
              <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${pct}%`, background: 'var(--accent-primary)' }}
                />
              </div>
            )}
          </button>
        );
      })}
    </div>
  </div>
);

interface SkipIntroPillProps {
  introSec: number;
  onAdjust: (delta: number) => void;
  onSkip: () => void;
}

export const SkipIntroPill: React.FC<SkipIntroPillProps> = ({ introSec, onAdjust, onSkip }) => (
  <div
    data-mpv-overlay="true"
    className="absolute right-4 bottom-20 z-20 overflow-hidden rounded-2xl bg-[#0a0f1d] p-[2px] shadow-2xl"
  >
    <div className="flex items-center gap-1 rounded-[14px] border border-white/15 bg-[#0f172a] p-1">
      <button
        type="button"
        onClick={() => onAdjust(-5)}
        title="Shorten series intro skip by 5s"
        className="px-2.5 py-1.5 rounded-[10px] text-[11px] font-mono text-slate-300 hover:bg-white/15 cursor-pointer"
      >
        -5s
      </button>
      <button
        type="button"
        onClick={onSkip}
        className="px-3 py-1.5 rounded-[10px] text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer shadow"
        style={{ background: 'var(--accent-primary)' }}
      >
        <FastForward className="w-3.5 h-3.5" />
        Skip Intro (+{introSec}s)
      </button>
      <button
        type="button"
        onClick={() => onAdjust(5)}
        title="Extend series intro skip by 5s"
        className="px-2.5 py-1.5 rounded-[10px] text-[11px] font-mono text-slate-300 hover:bg-white/15 cursor-pointer"
      >
        +5s
      </button>
    </div>
  </div>
);

interface UpNextOverlayCardProps {
  remainingSec: number;
  totalSec: number;
  seasonNum: number;
  episodeNum: number;
  episodeTitle: string;
  onCancel: () => void;
  onPlayNow: () => void;
}

export const UpNextOverlayCard: React.FC<UpNextOverlayCardProps> = ({
  remainingSec,
  totalSec,
  seasonNum,
  episodeNum,
  episodeTitle,
  onCancel,
  onPlayNow,
}) => (
  <div
    data-mpv-overlay="true"
    className="absolute right-4 bottom-20 z-30 w-80 overflow-hidden rounded-2xl bg-[#0a0f1d] p-[2px] shadow-2xl"
  >
    <div className="rounded-[14px] border border-white/15 bg-[#0f172a] p-3.5 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-blue-300">
            Up Next in {remainingSec}s
          </div>
          <div className="text-xs font-semibold text-white truncate mt-0.5">
            S{seasonNum}E{episodeNum} · {episodeTitle}
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
          aria-label="Cancel Up Next"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-1000 ease-linear"
          style={{
            width: `${Math.max(0, Math.min(100, ((totalSec - remainingSec) / totalSec) * 100))}%`,
            background: 'var(--accent-primary)',
          }}
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onPlayNow}
          className="px-3 py-1 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
          style={{ background: 'var(--accent-primary)' }}
        >
          <SkipForward className="w-3.5 h-3.5" />
          Play Now
        </button>
      </div>
    </div>
  </div>
);

interface LiveZapBannerProps {
  channelName: string;
  channelNum?: number;
  categoryName?: string;
  logo?: string;
  epgNow?: EpgProgram;
  epgNext?: EpgProgram;
  clockFormat?: ClockFormatKind;
  liftedForControls?: boolean;
  canZap?: boolean;
  onZapPrev?: () => void;
  onZapNext?: () => void;
}

export const LiveZapBanner: React.FC<LiveZapBannerProps> = ({
  channelName,
  channelNum,
  categoryName,
  logo,
  epgNow,
  epgNext,
  clockFormat = '24h',
  liftedForControls = false,
  canZap = false,
  onZapPrev,
  onZapNext,
}) => {
  const nowSec = Math.floor(Date.now() / 1000);
  const pct = epgNow ? computeProgramProgressPct(nowSec, epgNow.startSec, epgNow.stopSec) : 0;
  const fmtProgTime = (sec: number) => formatClockTime(new Date(sec * 1000), clockFormat);

  return (
    <div
      data-mpv-overlay="true"
      className={`absolute left-1/2 -translate-x-1/2 ${
        liftedForControls ? 'bottom-24' : 'bottom-8'
      } z-30 w-[min(680px,calc(100%-32px))] overflow-hidden rounded-2xl bg-[#0a0f1d] p-[2px] shadow-2xl`}
    >
      <div className="rounded-[14px] border border-white/15 bg-[#0f172a] px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-black/40 border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
              {logo ? (
                <img src={logo} alt="" className="w-full h-full object-contain p-1" />
              ) : (
                <Radio className="w-5 h-5 text-slate-400" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-red-500/20 border border-red-400/30 text-[10px] font-bold uppercase tracking-wider text-red-300 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
                  Live
                </span>
                {channelNum !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[10px] font-mono font-bold text-slate-200 shrink-0">
                    CH {channelNum}
                  </span>
                )}
                <h3 className="text-sm font-bold text-white truncate">{channelName}</h3>
              </div>
              {categoryName && (
                <div className="text-[11px] text-slate-400 truncate mt-0.5">{categoryName}</div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canZap && onZapPrev && onZapNext && (
              <div className="flex items-center gap-1 rounded-xl bg-white/[0.06] border border-white/10 p-0.5">
                <button
                  type="button"
                  onClick={onZapPrev}
                  title="Previous Channel (Page Down)"
                  className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-200 hover:bg-white/15 inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                  PgDn
                </button>
                <button
                  type="button"
                  onClick={onZapNext}
                  title="Next Channel (Page Up)"
                  className="px-2 py-1 rounded-lg text-[11px] font-medium text-slate-200 hover:bg-white/15 inline-flex items-center gap-0.5 cursor-pointer"
                >
                  PgUp
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="text-xs font-mono font-semibold text-slate-300 tabular-nums pl-1">
              {formatClockTime(new Date(), clockFormat)}
            </div>
          </div>
        </div>

        {epgNow ? (
          <div className="space-y-1.5 pt-1 border-t border-white/10">
            <div className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-300 shrink-0">
                  Now
                </span>
                <span className="font-semibold text-white truncate">{epgNow.title}</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                {fmtProgTime(epgNow.startSec)} – {fmtProgTime(epgNow.stopSec)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${pct}%`, background: 'var(--accent-primary)' }}
              />
            </div>
            {epgNext && (
              <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 shrink-0">
                    Next
                  </span>
                  <span className="truncate text-slate-300">{epgNext.title}</span>
                </div>
                <span className="font-mono shrink-0 tabular-nums">
                  {fmtProgTime(epgNext.startSec)}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="pt-1 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-400">
            <span>PgUp / PgDn to switch channels · I info · C channel list</span>
            {epgNext && (
              <span className="truncate ml-3 text-slate-300">
                Next ({fmtProgTime(epgNext.startSec)}): {epgNext.title}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
