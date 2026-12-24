import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bookmark,
  BookmarkPlus,
  Check,
  CircleDot,
  ExternalLink,
  FastForward,
  Gauge,
  Layers,
  List,
  Maximize,
  Minimize,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  Square,
  Subtitles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CatalogItem, SeriesEpisode } from '../shared/types/media';
import type {
  DetectedPlayersResult,
  ExternalPlayerKind,
  PlaybackProgressRecord,
  StreamTelemetrySnapshot,
  UnsupportedCodecNotice,
} from '../shared/types/playback';
import type { AppSettings } from '../shared/types/profile';
import { formatTimeSec, type ActivePlaybackMedia } from '../core/desktopBridge';
import {
  addVodBookmark,
  computeSkipIntroState,
  findNextEpisode,
  getSeriesIntroSkipSec,
  listVodBookmarks,
  removeVodBookmark,
  saveSeriesIntroSkipSec,
  VOD_SPEED_OPTIONS,
  type VodBookmark,
} from '../core/cinemaHelpers';
import type { PlayerController } from '../core/playerController';

interface VideoStageProps {
  controller: PlayerController;
  media: ActivePlaybackMedia | null;
  telemetry: StreamTelemetrySnapshot;
  settings?: AppSettings;
  progressRecords?: PlaybackProgressRecord[];
  unsupportedCodec: UnsupportedCodecNotice | null;
  onDismissUnsupportedCodec?: () => void;
  detectedPlayers: DetectedPlayersResult | null;
  onFallbackToExternal: (player?: ExternalPlayerKind) => void;
  onStop: () => void;
  onReturnToLive?: () => void;
  isRecording?: boolean;
  onToggleRecord?: () => void;
  channelsForDrawer?: CatalogItem[];
  onSelectChannel?: (channel: CatalogItem) => void;
  drawerOpen: boolean;
  onToggleDrawer: (open?: boolean) => void;
  episodesDrawerOpen?: boolean;
  onToggleEpisodesDrawer?: (open?: boolean) => void;
  onSelectEpisode?: (series: CatalogItem, episode: SeriesEpisode) => void;
  playbackEndedNonce?: number;
  compact?: boolean;
  className?: string;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  controller,
  media,
  telemetry,
  settings,
  progressRecords = [],
  unsupportedCodec,
  onDismissUnsupportedCodec,
  detectedPlayers,
  onFallbackToExternal,
  onStop,
  onReturnToLive,
  isRecording = false,
  onToggleRecord,
  channelsForDrawer = [],
  onSelectChannel,
  drawerOpen,
  onToggleDrawer,
  episodesDrawerOpen = false,
  onToggleEpisodesDrawer,
  onSelectEpisode,
  playbackEndedNonce = 0,
  compact = false,
  className = '',
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [showTracksMenu, setShowTracksMenu] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showBookmarksMenu, setShowBookmarksMenu] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [osdVisible, setOsdVisible] = useState(true);
  const [wakeNonce, setWakeNonce] = useState(0);
  const [drawerQuery, setDrawerQuery] = useState('');
  const [episodeDrawerSeasonNum, setEpisodeDrawerSeasonNum] = useState<number>(1);
  const [bookmarks, setBookmarks] = useState<VodBookmark[]>([]);
  const [seriesIntroSec, setSeriesIntroSec] = useState<number>(85);
  const [skipIntroDismissedForId, setSkipIntroDismissedForId] = useState<string>('');
  const [osdFeedback, setOsdFeedback] = useState<string>('');
  const [upNextRemainingSec, setUpNextRemainingSec] = useState<number | null>(null);
  const [upNextCancelledForId, setUpNextCancelledForId] = useState<string>('');
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEndedNonceRef = useRef<number>(playbackEndedNonce);

  const isExternal = telemetry.engine === 'mpv' || telemetry.engine === 'vlc';
  const isLive = media?.kind === 'live' && !media?.isArchive;
  const isArchive = Boolean(media?.isArchive);
  const isVodOrSeries = Boolean(media && (media.kind === 'vod' || media.kind === 'series' || isArchive));

  const showQuickFeedback = (msg: string) => {
    setOsdFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setOsdFeedback(''), 2000);
  };

  useEffect(() => {
    controller.attachVideoElement(videoRef.current);
  }, [controller]);

  useEffect(() => {
    const onFsChange = () => {
      const fsNow = Boolean(document.fullscreenElement);
      setIsFullscreen(fsNow);
      if (fsNow) {
        setOsdVisible(true);
        setWakeNonce((n) => n + 1);
      } else {
        setOsdVisible(true);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Load media-scoped bookmarks, series intro duration, and reset Up-Next state when media changes
  useEffect(() => {
    setShowSpeedMenu(false);
    setShowBookmarksMenu(false);
    setShowTracksMenu(false);
    setUpNextRemainingSec(null);
    setUpNextCancelledForId('');
    setSkipIntroDismissedForId('');
    if (media?.id) {
      setBookmarks(listVodBookmarks(media.id));
    } else {
      setBookmarks([]);
    }
    if (media?.seriesId) {
      setSeriesIntroSec(
        getSeriesIntroSkipSec(media.seriesId, settings?.defaultSkipIntroSec ?? 85)
      );
    } else {
      setSeriesIntroSec(settings?.defaultSkipIntroSec ?? 85);
    }
    if (media?.seasonNum) {
      setEpisodeDrawerSeasonNum(media.seasonNum);
    }
  }, [media?.id, media?.seriesId, media?.seasonNum, settings?.defaultSkipIntroSec]);

  // Briefly wake OSD for 3s when zapping channels/episodes while staying in fullscreen
  useEffect(() => {
    if (isFullscreen && media?.id) {
      setWakeNonce((n) => n + 1);
    }
  }, [isFullscreen, media?.id]);

  // Silently auto-hide ALL controls, overlays, and cursor after 3 seconds in fullscreen
  const anyOverlayPinned =
    drawerOpen ||
    episodesDrawerOpen ||
    showTracksMenu ||
    showSpeedMenu ||
    showBookmarksMenu ||
    upNextRemainingSec !== null;

  useEffect(() => {
    if (!isFullscreen || anyOverlayPinned) {
      setOsdVisible(true);
      return;
    }

    setOsdVisible(true);
    const tHide = setTimeout(() => {
      setOsdVisible(false);
    }, 3000);

    return () => {
      clearTimeout(tHide);
    };
  }, [isFullscreen, anyOverlayPinned, wakeNonce]);

  // Compute next episode for Series binge watching
  const nextEpisodeMatch = useMemo(() => {
    if (!media || media.kind !== 'series' || !media.seriesSeasons?.length) return null;
    return findNextEpisode(
      media.seriesSeasons,
      media.seasonNum || 1,
      media.currentEpisode?.id || media.id
    );
  }, [media]);

  const progressByMediaId = useMemo(() => {
    const m = new Map<string, PlaybackProgressRecord>();
    for (const r of progressRecords) m.set(r.mediaId, r);
    return m;
  }, [progressRecords]);

  // Trigger Up-Next countdown either near end of episode (last 20s) or immediately on EOF
  const autoplayEnabled = settings?.autoplayNextEpisode !== false;
  const countdownTotalSec = Math.max(5, Math.min(30, settings?.nextEpisodeCountdownSec ?? 10));

  useEffect(() => {
    if (
      !autoplayEnabled ||
      !nextEpisodeMatch ||
      !media?.sourceSeries ||
      !onSelectEpisode ||
      upNextCancelledForId === media.id
    ) {
      return;
    }
    const nearEnd =
      telemetry.durationSec > 120 &&
      telemetry.positionSec > 0 &&
      telemetry.durationSec - telemetry.positionSec <= 20 &&
      !telemetry.paused;
    const endedNow = playbackEndedNonce !== lastEndedNonceRef.current;
    if (endedNow) {
      lastEndedNonceRef.current = playbackEndedNonce;
    }
    if ((nearEnd || endedNow) && upNextRemainingSec === null) {
      setUpNextRemainingSec(countdownTotalSec);
    }
  }, [
    autoplayEnabled,
    nextEpisodeMatch,
    media,
    onSelectEpisode,
    upNextCancelledForId,
    telemetry.durationSec,
    telemetry.positionSec,
    telemetry.paused,
    playbackEndedNonce,
    countdownTotalSec,
    upNextRemainingSec,
  ]);

  // Tick Up-Next countdown once per second and auto-play next episode at 0
  useEffect(() => {
    if (upNextRemainingSec === null) return;
    if (!nextEpisodeMatch || !media?.sourceSeries || !onSelectEpisode) {
      setUpNextRemainingSec(null);
      return;
    }
    if (upNextRemainingSec <= 0) {
      const series = media.sourceSeries;
      const ep = nextEpisodeMatch.episode;
      setUpNextRemainingSec(null);
      onSelectEpisode(series, ep);
      return;
    }
    const timer = setTimeout(() => {
      setUpNextRemainingSec((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [upNextRemainingSec, nextEpisodeMatch, media, onSelectEpisode]);

  // Keyboard shortcuts inside VideoStage: 0-9 percentage jumps, [ / ] playback speed, B bookmark
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isFullscreen) setWakeNonce((n) => n + 1);
      if (!media || !isVodOrSeries) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // 0-9 percentage jumps on VOD/Series/Archive
      if (/^[0-9]$/.test(e.key) && telemetry.durationSec > 10) {
        e.preventDefault();
        const pct = Number(e.key) * 10;
        const targetSec = Math.floor((telemetry.durationSec * pct) / 100);
        void controller.seek(targetSec);
        showQuickFeedback(`Jumped to ${pct}% · ${formatTimeSec(targetSec)}`);
        return;
      }

      // [ and ] step VOD playback speed
      if (e.key === '[' || e.key === ']') {
        e.preventDefault();
        const cur = telemetry.playbackRate || 1;
        const idx = VOD_SPEED_OPTIONS.findIndex((s) => Math.abs(s - cur) < 0.05);
        const curIdx = idx >= 0 ? idx : 2;
        const nextIdx =
          e.key === ']'
            ? Math.min(VOD_SPEED_OPTIONS.length - 1, curIdx + 1)
            : Math.max(0, curIdx - 1);
        const nextSpeed = controller.setPlaybackRate(VOD_SPEED_OPTIONS[nextIdx]);
        showQuickFeedback(`Playback Speed: ${nextSpeed}x`);
        return;
      }

      // B adds a bookmark at the current timestamp
      if (e.key.toLowerCase() === 'b' && telemetry.positionSec >= 1) {
        e.preventDefault();
        const updated = addVodBookmark(
          media.id,
          telemetry.positionSec,
          `At ${formatTimeSec(telemetry.positionSec)}`
        );
        setBookmarks(updated);
        showQuickFeedback(`Saved bookmark at ${formatTimeSec(telemetry.positionSec)}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isFullscreen,
    media,
    isVodOrSeries,
    telemetry.durationSec,
    telemetry.playbackRate,
    telemetry.positionSec,
    controller,
  ]);

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isFullscreen) return;
    const prev = lastPointerRef.current;
    if (prev && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
      return;
    }
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    setWakeNonce((n) => n + 1);
  };

  const toggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    } else {
      await el.requestFullscreen().catch(() => undefined);
    }
  };

  const showChrome = !isFullscreen || osdVisible || anyOverlayPinned || isExternal;

  const filteredDrawerChannels = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    const list = q
      ? channelsForDrawer.filter((c) => c.name.toLowerCase().includes(q))
      : channelsForDrawer;
    return list.slice(0, 120);
  }, [channelsForDrawer, drawerQuery]);

  const skipIntroState = useMemo(() => {
    if (
      !media ||
      media.kind !== 'series' ||
      skipIntroDismissedForId === media.id ||
      isExternal
    ) {
      return { visible: false, introSec: seriesIntroSec, targetSec: seriesIntroSec };
    }
    return computeSkipIntroState(telemetry.positionSec, telemetry.durationSec, seriesIntroSec);
  }, [media, skipIntroDismissedForId, isExternal, telemetry.positionSec, telemetry.durationSec, seriesIntroSec]);

  const adjustSeriesIntro = (delta: number) => {
    if (!media?.seriesId) return;
    const saved = saveSeriesIntroSkipSec(media.seriesId, seriesIntroSec + delta);
    setSeriesIntroSec(saved);
    showQuickFeedback(`Series Intro set to ${saved}s`);
  };

  const handleSkipIntroNow = () => {
    if (!media) return;
    void controller.seek(skipIntroState.targetSec);
    setSkipIntroDismissedForId(media.id);
    showQuickFeedback(`Skipped intro → ${formatTimeSec(skipIntroState.targetSec)}`);
  };

  const hasSeriesEpisodes = Boolean(
    media?.kind === 'series' && media.sourceSeries && media.seriesSeasons && media.seriesSeasons.length > 0
  );
  const activeDrawerSeason = useMemo(() => {
    const seasons = media?.seriesSeasons || [];
    return seasons.find((s) => s.seasonNum === episodeDrawerSeasonNum) || seasons[0];
  }, [media?.seriesSeasons, episodeDrawerSeasonNum]);

  return (
    <div
      ref={stageRef}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      data-osd-visible={showChrome ? 'true' : 'false'}
      onMouseMove={handleStageMouseMove}
      onMouseDown={() => {
        if (isFullscreen) setWakeNonce((n) => n + 1);
      }}
      className={`relative w-full bg-black overflow-hidden flex flex-col justify-between group ${
        isFullscreen
          ? showChrome
            ? 'h-full rounded-none border-0'
            : 'h-full rounded-none border-0 cursor-none'
          : compact
            ? 'h-full rounded-xl border border-white/10'
            : 'h-full rounded-xl border border-white/10'
      } ${className}`}
    >
      {/* Persistent HTML5 <video> element so fullscreen survives channel/episode switches */}
      <video
        ref={videoRef}
        className={`w-full h-full object-contain bg-black ${isExternal ? 'opacity-15' : 'opacity-100'}`}
        playsInline
        onDoubleClick={() => void toggleFullscreen()}
      />

      {/* Idle placeholder */}
      {!media && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2 pointer-events-none">
          <Play className="w-10 h-10 opacity-35" />
          <p className="text-sm font-medium text-slate-300">Select a channel, movie, or episode</p>
          <p className="text-xs text-slate-500">
            Shortcuts: Ctrl+K Search · G EPG Grid · C Channels · E Episodes · 0–9 Seek % · B Bookmark
          </p>
        </div>
      )}

      {/* Transient OSD Feedback Pill (Seek %, Speed, Bookmark, Skip Intro) */}
      {osdFeedback && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-black/80 border border-white/20 backdrop-blur-md text-xs font-semibold text-white shadow-xl pointer-events-none">
          {osdFeedback}
        </div>
      )}

      {/* External Player Active Overlay (MPV / VLC) */}
      {media && isExternal && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-md p-6 text-center gap-3">
          <div
            className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider"
            style={{
              background: 'var(--accent-surface)',
              border: '1px solid var(--accent-border)',
              color: 'var(--accent-bright)',
            }}
          >
            Playing in External {telemetry.engine.toUpperCase()}
          </div>
          <h3 className="text-base font-semibold text-white max-w-md truncate">{media.title}</h3>
          <p className="text-xs text-slate-400">
            Progress sync &amp; remote controls active via{' '}
            {telemetry.engine === 'mpv' ? 'Windows Named Pipe IPC' : 'VLC HTTP Status Polling'}
          </p>
        </div>
      )}

      {/* Top Overlay: Title + Stream Telemetry HUD */}
      {media && (
        <div
          className={`absolute top-0 inset-x-0 p-3 flex items-start justify-between gap-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent transition-opacity duration-300 ${
            showChrome ? 'opacity-100 pointer-events-none' : 'opacity-0 invisible pointer-events-none'
          }`}
        >
          <div className="min-w-0 pointer-events-auto">
            <div className="flex items-center gap-2">
              {isArchive ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500 text-slate-950 uppercase tracking-wide shrink-0">
                  <RotateCcw className="w-2.5 h-2.5" /> CATCH-UP
                </span>
              ) : isLive ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white uppercase tracking-wide shrink-0">
                  LIVE
                </span>
              ) : null}
              <h2 className="text-sm font-semibold text-white truncate drop-shadow">
                {media.title}
              </h2>
              {isArchive && onReturnToLive && (
                <button
                  type="button"
                  onClick={onReturnToLive}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-600/90 hover:bg-red-500 text-white cursor-pointer shrink-0"
                >
                  <Radio className="w-2.5 h-2.5" /> Back to Live
                </button>
              )}
            </div>
            {media.subtitle && (
              <p className="text-xs text-slate-300 truncate mt-0.5">{media.subtitle}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
            {showTelemetry && telemetry.engine !== 'none' && (
              <div className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/65 border border-white/15 backdrop-blur-md text-[11px] font-mono text-slate-200">
                <span className="uppercase font-bold" style={{ color: 'var(--accent-light)' }}>
                  {telemetry.engine}
                </span>
                {telemetry.resolutionLabel && <span>{telemetry.resolutionLabel}</span>}
                {telemetry.fps > 0 && <span>{telemetry.fps}fps</span>}
                {telemetry.bitrateKbps > 0 && (
                  <span>
                    {telemetry.bitrateKbps >= 1000
                      ? `${(telemetry.bitrateKbps / 1000).toFixed(1)} Mbps`
                      : `${telemetry.bitrateKbps} kbps`}
                  </span>
                )}
                {telemetry.videoCodec && (
                  <span className="text-slate-400 truncate max-w-[90px]">
                    {telemetry.videoCodec}
                  </span>
                )}
                {telemetry.audioCodec && (
                  <span className="text-slate-400 truncate max-w-[70px]">
                    {telemetry.audioCodec}
                  </span>
                )}
                {!isLive && telemetry.playbackRate && telemetry.playbackRate !== 1 && (
                  <span className="text-cyan-300 font-semibold">{telemetry.playbackRate}x</span>
                )}
                {telemetry.droppedFrames > 0 && (
                  <span className="text-amber-400">drop:{telemetry.droppedFrames}</span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowTelemetry((v) => !v)}
              className="p-1.5 rounded-lg bg-black/55 hover:bg-black/80 border border-white/15 text-slate-200 cursor-pointer"
              title="Toggle Stream Telemetry HUD"
              aria-label="Toggle Stream Telemetry"
            >
              <Activity className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Unsupported Codec (DTS / TrueHD / Decode Error) One-Click MPV/VLC Fallback Banner */}
      {media && unsupportedCodec && !isExternal && showChrome && (
        <div className="absolute top-14 inset-x-3 z-20 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-950/90 border border-amber-400/40 backdrop-blur-md text-xs text-amber-100 shadow-lg">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">{unsupportedCodec.message}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onFallbackToExternal('mpv')}
              className="px-2.5 py-1 rounded-lg font-semibold bg-amber-400 text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer"
            >
              Open in MPV{detectedPlayers?.mpv.found ? '' : ' *'}
            </button>
            <button
              type="button"
              onClick={() => onFallbackToExternal('vlc')}
              className="px-2.5 py-1 rounded-lg font-semibold bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
            >
              Open in VLC
            </button>
            {onDismissUnsupportedCodec && (
              <button
                type="button"
                onClick={onDismissUnsupportedCodec}
                className="p-1 rounded-lg hover:bg-white/15 text-amber-200 hover:text-white cursor-pointer"
                aria-label="Dismiss codec notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Per-Series Skip Intro Floating Pill */}
      {skipIntroState.visible && upNextRemainingSec === null && (
        <div className="absolute right-4 bottom-20 z-20 flex items-center gap-1 rounded-xl bg-black/80 border border-white/20 backdrop-blur-md p-1 shadow-2xl">
          <button
            type="button"
            onClick={() => adjustSeriesIntro(-5)}
            title="Shorten series intro skip by 5s"
            className="px-2 py-1.5 rounded-lg text-[11px] font-mono text-slate-300 hover:bg-white/15 cursor-pointer"
          >
            -5s
          </button>
          <button
            type="button"
            onClick={handleSkipIntroNow}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer shadow"
            style={{ background: 'var(--accent-primary)' }}
          >
            <FastForward className="w-3.5 h-3.5" />
            Skip Intro (+{skipIntroState.introSec}s)
          </button>
          <button
            type="button"
            onClick={() => adjustSeriesIntro(5)}
            title="Extend series intro skip by 5s"
            className="px-2 py-1.5 rounded-lg text-[11px] font-mono text-slate-300 hover:bg-white/15 cursor-pointer"
          >
            +5s
          </button>
        </div>
      )}

      {/* Up-Next Episode Countdown Overlay */}
      {upNextRemainingSec !== null && nextEpisodeMatch && media?.sourceSeries && onSelectEpisode && (
        <div className="absolute right-4 bottom-20 z-30 w-80 rounded-2xl border vtx-panel-strong p-3.5 shadow-2xl space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-blue-300">
                Up Next in {upNextRemainingSec}s
              </div>
              <div className="text-xs font-semibold text-white truncate mt-0.5">
                S{nextEpisodeMatch.season.seasonNum}E{nextEpisodeMatch.episode.episodeNum} ·{' '}
                {nextEpisodeMatch.episode.title}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setUpNextRemainingSec(null);
                setUpNextCancelledForId(media.id);
              }}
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
                width: `${Math.max(
                  0,
                  Math.min(100, ((countdownTotalSec - upNextRemainingSec) / countdownTotalSec) * 100)
                )}%`,
                background: 'var(--accent-primary)',
              }}
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setUpNextRemainingSec(null);
                setUpNextCancelledForId(media.id);
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const s = media.sourceSeries!;
                const ep = nextEpisodeMatch.episode;
                setUpNextRemainingSec(null);
                onSelectEpisode(s, ep);
              }}
              className="px-3 py-1 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <SkipForward className="w-3.5 h-3.5" />
              Play Now
            </button>
          </div>
        </div>
      )}

      {/* Bottom Transport Controls */}
      {media && (
        <div
          className={`absolute bottom-0 inset-x-0 p-2.5 bg-gradient-to-t from-black/90 via-black/60 to-transparent space-y-1.5 transition-opacity duration-300 ${
            showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 invisible pointer-events-none'
          }`}
        >
          {!isLive && telemetry.durationSec > 0 && (
            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-300">
              <span>{formatTimeSec(telemetry.positionSec)}</span>
              <div className="relative flex-1 flex items-center">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, Math.floor(telemetry.durationSec))}
                  value={Math.floor(telemetry.positionSec)}
                  onChange={(e) => void controller.seek(Number(e.target.value))}
                  className="w-full h-1.5 cursor-pointer"
                  aria-label="Seek timeline"
                />
                {/* Amber tick markers for saved VOD bookmarks */}
                {bookmarks.map((bm) => {
                  const pct = Math.max(0, Math.min(100, (bm.positionSec / telemetry.durationSec) * 100));
                  return (
                    <span
                      key={bm.id}
                      title={`${bm.label} (${formatTimeSec(bm.positionSec)})`}
                      className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-1.5 h-2.5 rounded-full bg-amber-400 shadow"
                      style={{ left: `calc(${pct}% - 3px)` }}
                    />
                  );
                })}
              </div>
              <span>{formatTimeSec(telemetry.durationSec)}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => (telemetry.paused ? void controller.play() : void controller.pause())}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                aria-label={telemetry.paused ? 'Play' : 'Pause'}
              >
                {telemetry.paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={onStop}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer"
                aria-label="Stop"
              >
                <Square className="w-3.5 h-3.5" />
              </button>

              {nextEpisodeMatch && media.sourceSeries && onSelectEpisode && (
                <button
                  type="button"
                  onClick={() => onSelectEpisode(media.sourceSeries!, nextEpisodeMatch.episode)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer"
                  title={`Next Episode: S${nextEpisodeMatch.season.seasonNum}E${nextEpisodeMatch.episode.episodeNum}`}
                  aria-label="Next Episode"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const nextMuted = !muted;
                  setMuted(nextMuted);
                  void controller.setVolume(nextMuted ? 0 : volume);
                }}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer"
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setMuted(v === 0);
                  void controller.setVolume(v);
                }}
                className="w-20 h-1 cursor-pointer hidden sm:block"
                aria-label="Volume"
              />
            </div>

            <div className="flex items-center gap-1.5 relative">
              {/* VOD Playback Speed Picker (0.5x - 2.0x) */}
              {isVodOrSeries && !isExternal && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSpeedMenu((v) => !v);
                      setShowBookmarksMenu(false);
                      setShowTracksMenu(false);
                    }}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      (telemetry.playbackRate || 1) !== 1
                        ? 'bg-cyan-500/25 border border-cyan-400/50 text-cyan-200'
                        : 'bg-white/10 hover:bg-white/20 text-slate-200'
                    }`}
                    title="Playback Speed ([ / ])"
                    aria-label="Playback speed"
                  >
                    <Gauge className="w-3 h-3" />
                    <span>{telemetry.playbackRate || 1}x</span>
                  </button>
                  {showSpeedMenu && (
                    <div className="absolute right-0 bottom-10 w-36 rounded-xl border vtx-panel-strong p-1.5 shadow-2xl text-xs space-y-0.5 z-30">
                      <div className="text-[10px] font-semibold uppercase text-slate-400 px-2 py-1">
                        Speed ([ / ])
                      </div>
                      {VOD_SPEED_OPTIONS.map((spd) => {
                        const active = Math.abs((telemetry.playbackRate || 1) - spd) < 0.05;
                        return (
                          <button
                            key={spd}
                            type="button"
                            onClick={() => {
                              const applied = controller.setPlaybackRate(spd);
                              setShowSpeedMenu(false);
                              showQuickFeedback(`Playback Speed: ${applied}x`);
                            }}
                            className={`w-full flex items-center justify-between px-2 py-1 rounded-md cursor-pointer ${
                              active
                                ? 'bg-white/20 text-white font-semibold'
                                : 'text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            <span>{spd === 1 ? '1x (Normal)' : `${spd}x`}</span>
                            {active && <Check className="w-3 h-3 text-blue-300" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* VOD Bookmarks Button & Popover */}
              {isVodOrSeries && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowBookmarksMenu((v) => !v);
                      setShowSpeedMenu(false);
                      setShowTracksMenu(false);
                    }}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      bookmarks.length > 0
                        ? 'bg-amber-500/20 border border-amber-400/40 text-amber-200'
                        : 'bg-white/10 hover:bg-white/20 text-slate-200'
                    }`}
                    title="VOD Bookmarks (B to add)"
                    aria-label="VOD Bookmarks"
                  >
                    <Bookmark className="w-3 h-3" />
                    {bookmarks.length > 0 && <span>{bookmarks.length}</span>}
                  </button>
                  {showBookmarksMenu && (
                    <div className="absolute right-0 bottom-10 w-64 rounded-xl border vtx-panel-strong p-2 shadow-2xl text-xs space-y-2 z-30">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="text-[10px] font-semibold uppercase text-slate-400">
                          Bookmarks (B)
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = addVodBookmark(
                              media.id,
                              telemetry.positionSec,
                              `At ${formatTimeSec(telemetry.positionSec)}`
                            );
                            setBookmarks(updated);
                            showQuickFeedback(`Bookmarked ${formatTimeSec(telemetry.positionSec)}`);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <BookmarkPlus className="w-3 h-3" /> Add ({formatTimeSec(telemetry.positionSec)})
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
                                onClick={() => {
                                  void controller.seek(bm.positionSec);
                                  setShowBookmarksMenu(false);
                                  showQuickFeedback(`Jumped to ${formatTimeSec(bm.positionSec)}`);
                                }}
                                className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="truncate text-slate-200">{bm.label}</span>
                                <span className="font-mono text-[10px] text-amber-300 shrink-0">
                                  {formatTimeSec(bm.positionSec)}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setBookmarks(removeVodBookmark(media.id, bm.id))}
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
                  )}
                </div>
              )}

              {/* Tracks Selector */}
              {(telemetry.audioTracks.length > 0 || telemetry.subtitleTracks.length > 0) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTracksMenu((v) => !v);
                      setShowSpeedMenu(false);
                      setShowBookmarksMenu(false);
                    }}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                    title="Audio & Subtitle Tracks"
                    aria-label="Audio and subtitle tracks"
                  >
                    <Subtitles className="w-4 h-4" />
                  </button>
                  {showTracksMenu && (
                    <div className="absolute right-0 bottom-10 w-60 rounded-xl border vtx-panel-strong p-2 shadow-2xl text-xs space-y-2 z-30">
                      {telemetry.audioTracks.length > 0 && (
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-slate-400 px-1 mb-1">
                            Audio Tracks
                          </div>
                          {telemetry.audioTracks.map((tr) => (
                            <button
                              key={`a_${tr.id}`}
                              type="button"
                              onClick={() => {
                                void controller.setAudioTrack(tr.id);
                                setShowTracksMenu(false);
                              }}
                              className={`w-full text-left px-2 py-1 rounded-md cursor-pointer ${
                                tr.selected
                                  ? 'bg-white/20 text-white font-semibold'
                                  : 'text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {tr.title || tr.lang || `Audio ${tr.id}`}{' '}
                              {tr.codec ? `(${tr.codec})` : ''}
                            </button>
                          ))}
                        </div>
                      )}
                      {telemetry.subtitleTracks.length > 0 && (
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-slate-400 px-1 mb-1">
                            Subtitles
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void controller.setSubtitleTrack('no');
                              setShowTracksMenu(false);
                            }}
                            className="w-full text-left px-2 py-1 rounded-md text-slate-300 hover:bg-white/10 cursor-pointer"
                          >
                            Off
                          </button>
                          {telemetry.subtitleTracks.map((tr) => (
                            <button
                              key={`s_${tr.id}`}
                              type="button"
                              onClick={() => {
                                void controller.setSubtitleTrack(tr.id);
                                setShowTracksMenu(false);
                              }}
                              className={`w-full text-left px-2 py-1 rounded-md cursor-pointer ${
                                tr.selected
                                  ? 'bg-white/20 text-white font-semibold'
                                  : 'text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {tr.title || tr.lang || `Subtitle ${tr.id}`}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Live DVR Record Toggle (.ts) */}
              {isLive && onToggleRecord && (
                <button
                  type="button"
                  onClick={onToggleRecord}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    isRecording
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                  title={isRecording ? 'Stop DVR Recording' : 'Record Live Channel (.ts)'}
                  aria-label={isRecording ? 'Stop DVR recording' : 'Record live channel'}
                >
                  <CircleDot className="w-3 h-3" />
                  <span>{isRecording ? 'REC' : 'Rec'}</span>
                </button>
              )}

              {/* One-Click External Player Switchers */}
              <button
                type="button"
                onClick={() => onFallbackToExternal('mpv')}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                title="Open current stream in MPV"
              >
                <ExternalLink className="w-3 h-3" />
                MPV
              </button>
              <button
                type="button"
                onClick={() => onFallbackToExternal('vlc')}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                title="Open current stream in VLC"
              >
                <ExternalLink className="w-3 h-3" />
                VLC
              </button>

              {/* In-Player Episodes Drawer Button (E key) */}
              {hasSeriesEpisodes && onToggleEpisodesDrawer && onSelectEpisode && (
                <button
                  type="button"
                  onClick={() => onToggleEpisodesDrawer()}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                    episodesDrawerOpen
                      ? 'bg-white/25 text-white'
                      : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                  title="Episodes Drawer (E)"
                  aria-label="Episodes drawer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Episodes</span>
                </button>
              )}

              {/* Fullscreen Channel Drawer Button (C key) */}
              {channelsForDrawer.length > 0 && onSelectChannel && isLive && (
                <button
                  type="button"
                  onClick={() => onToggleDrawer()}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                  title="Channel Drawer (C)"
                  aria-label="Channel drawer"
                >
                  <List className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                aria-label="Toggle fullscreen"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen / Overlay Channel Drawer (C key) — stays inside fullscreen element */}
      {drawerOpen && channelsForDrawer.length > 0 && onSelectChannel && (
        <div className="absolute inset-y-0 right-0 w-72 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl">
          <div className="p-2.5 border-b border-white/10 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">Channels (C)</span>
            <button
              type="button"
              onClick={() => onToggleDrawer(false)}
              className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
              aria-label="Close channel drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-2 border-b border-white/10">
            <input
              type="search"
              value={drawerQuery}
              onChange={(e) => setDrawerQuery(e.target.value)}
              placeholder="Filter channels…"
              className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>
          <div className="flex-1 overflow-y-auto vtx-scroll p-1.5 space-y-0.5">
            {filteredDrawerChannels.map((ch) => {
              const active = media?.id === ch.id;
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
                    <span className="text-[10px] font-mono text-slate-400 w-7 shrink-0">
                      {ch.num}
                    </span>
                  )}
                  <span className="truncate flex-1">{ch.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Fullscreen / In-Player Episodes Drawer (E key) — stays inside fullscreen element */}
      {episodesDrawerOpen && hasSeriesEpisodes && media?.sourceSeries && onSelectEpisode && (
        <div className="absolute inset-y-0 right-0 w-80 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl">
          <div className="p-2.5 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {media.sourceSeries.name}
              </div>
              <div className="text-[10px] text-slate-400">Episodes Drawer (E)</div>
            </div>
            <button
              type="button"
              onClick={() => onToggleEpisodesDrawer?.(false)}
              className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
              aria-label="Close episodes drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-2.5 py-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto vtx-scroll">
            {(media.seriesSeasons || []).map((s) => (
              <button
                key={s.seasonNum}
                type="button"
                onClick={() => setEpisodeDrawerSeasonNum(s.seasonNum)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer ${
                  s.seasonNum === activeDrawerSeason?.seasonNum
                    ? 'text-white'
                    : 'text-slate-400 hover:bg-white/10'
                }`}
                style={
                  s.seasonNum === activeDrawerSeason?.seasonNum
                    ? { background: 'var(--accent-primary)' }
                    : undefined
                }
              >
                S{s.seasonNum}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto vtx-scroll p-2 space-y-1">
            {(activeDrawerSeason?.episodes || []).map((ep) => {
              const active = media.id === ep.id || media.currentEpisode?.id === ep.id;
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
                    onSelectEpisode(media.sourceSeries!, ep);
                    onToggleEpisodesDrawer?.(false);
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
      )}
    </div>
  );
};
