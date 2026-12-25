import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  Check,
  CircleDot,
  ExternalLink,
  FastForward,
  FileText,
  Gauge,
  History,
  Layers,
  List,
  Maximize,
  Minimize,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  Ratio,
  RotateCcw,
  Search,
  SkipForward,
  Square,
  Subtitles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CatalogItem, OpenSubtitleSearchResult, SeriesEpisode } from '../shared/types/media';
import type {
  DetectedPlayersResult,
  ExternalPlayerKind,
  PlaybackProgressRecord,
  StreamTelemetrySnapshot,
  UnsupportedCodecNotice,
} from '../shared/types/playback';
import type {
  AppSettings,
  AspectRatioMode,
  SubtitleEdgeKind,
  SubtitleFontKind,
  SubtitlePositionKind,
  SubtitleSizeKind,
} from '../shared/types/profile';
import { formatTimeSec, getDesktopBridge, type ActivePlaybackMedia } from '../core/desktopBridge';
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
import {
  ASPECT_RATIO_MODES,
  buildEmbeddedMpvSubtitleStyle,
  buildSubtitleCueStyle,
  cleanSubtitleTitle,
  findActiveSubtitleText,
  getChannelAspectRatio,
  parseSubtitleCues,
  saveChannelAspectRatio,
  type LoadedExternalSubtitle,
} from '../core/subtitleEngine';
import { resolveKeymap } from '../core/systemTools';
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
  onFallbackToExternal: (player?: ExternalPlayerKind, opts?: { forceExternalWindow?: boolean }) => void;
  onSwitchToWeb?: () => void;
  onBack?: () => void;
  embeddedMpvOccluded?: boolean;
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
  previousLiveChannel?: CatalogItem | null;
  onRecallPreviousChannel?: () => void;
  canRestartProgram?: boolean;
  onRestartProgram?: () => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  playbackEndedNonce?: number;
  compact?: boolean;
  miniMode?: boolean;
  className?: string;
}

const SLEEP_TIMER_OPTIONS = [0, 15, 30, 60, 90, 120] as const;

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
  onSwitchToWeb,
  onBack,
  embeddedMpvOccluded = false,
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
  previousLiveChannel,
  onRecallPreviousChannel,
  canRestartProgram = false,
  onRestartProgram,
  onUpdateSettings,
  playbackEndedNonce = 0,
  compact = false,
  miniMode = false,
  className = '',
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const mpvViewportRef = useRef<HTMLDivElement>(null);
  const [hasOpenDialog, setHasOpenDialog] = useState(false);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [showTracksMenu, setShowTracksMenu] = useState(false);
  const [tracksMenuTab, setTracksMenuTab] = useState<'subtitles' | 'style' | 'audio'>('subtitles');
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showBookmarksMenu, setShowBookmarksMenu] = useState(false);
  const [showSleepMenu, setShowSleepMenu] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const volumeRef = useRef(100);
  const mutedRef = useRef(false);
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

  // Group 2 states: Aspect Ratio, Sleep Timer, Live Numeric Channel Jump, External/Dual/Online Subtitles
  const [aspectMode, setAspectMode] = useState<AspectRatioMode>('fit');
  const [sleepEndAtMs, setSleepEndAtMs] = useState<number | null>(null);
  const [sleepRemainingMin, setSleepRemainingMin] = useState<number>(0);
  const [numJumpBuffer, setNumJumpBuffer] = useState<string>('');
  const [primarySub, setPrimarySub] = useState<LoadedExternalSubtitle | null>(null);
  const [secondarySub, setSecondarySub] = useState<LoadedExternalSubtitle | null>(null);
  const [subOffsetSec, setSubOffsetSec] = useState<number>(0);
  const [onlineSubQuery, setOnlineSubQuery] = useState<string>('');
  const [onlineSubLang, setOnlineSubLang] = useState<string>(
    settings?.preferredSubLang && settings.preferredSubLang !== 'off'
      ? settings.preferredSubLang
      : 'en'
  );
  const [onlineSubProvider, setOnlineSubProvider] = useState<'free' | 'opensubtitles'>('free');
  const [onlineSubResults, setOnlineSubResults] = useState<OpenSubtitleSearchResult[]>([]);
  const [onlineSubLoading, setOnlineSubLoading] = useState<boolean>(false);
  const [onlineSubErr, setOnlineSubErr] = useState<string>('');
  const [liveBufferRange, setLiveBufferRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const numJumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEndedNonceRef = useRef<number>(playbackEndedNonce);

  const isExternal = telemetry.engine === 'mpv' || telemetry.engine === 'vlc';
  const isEmbeddedMpv = telemetry.engine === 'mpv-embedded';
  const isLive = media?.kind === 'live' && !media?.isArchive;
  const isArchive = Boolean(media?.isArchive);
  const isVodOrSeries = Boolean(media && (media.kind === 'vod' || media.kind === 'series' || isArchive));

  // Sync aspectRatio & subtitle sync offset into PlayerController (for real-time Embedded MPV control)
  useEffect(() => {
    controller.configureRuntimePreferences({ aspectMode, subDelaySec: subOffsetSec });
  }, [controller, aspectMode, subOffsetSec]);

  // Sync live subtitle styling (size, color, backdrop opacity, edge, position) into Embedded Native MPV
  useEffect(() => {
    if (!isEmbeddedMpv) return;
    const bridge = getDesktopBridge();
    if (!bridge?.embeddedMpv) return;
    void bridge.embeddedMpv
      .control({
        action: 'setSubtitleStyle',
        style: buildEmbeddedMpvSubtitleStyle(settings),
      })
      .catch(() => undefined);
  }, [
    isEmbeddedMpv,
    media?.id,
    settings?.subtitleSize,
    settings?.subtitleColor,
    settings?.subtitleBgColor,
    settings?.subtitleBgOpacity,
    settings?.subtitleEdge,
    settings?.subtitlePosition,
  ]);

  // Track any open modal <dialog> so native Embedded MPV HWND hides cleanly underneath modals
  useEffect(() => {
    if (!isEmbeddedMpv) {
      setHasOpenDialog(false);
      return;
    }
    const checkDialogs = () => {
      setHasOpenDialog(Boolean(document.querySelector('dialog[open]')));
    };
    checkDialogs();
    const obs = new MutationObserver(checkDialogs);
    obs.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => obs.disconnect();
  }, [isEmbeddedMpv]);

  const anyEmbeddedMenuOpen = showTracksMenu || showSpeedMenu || showBookmarksMenu || showSleepMenu;
  const shouldHideEmbeddedHwnd = Boolean(
    embeddedMpvOccluded || hasOpenDialog || anyEmbeddedMenuOpen || !media
  );

  // Sync Embedded MPV child HWND bounds & visibility to the exact mpvViewportRef DOM rectangle
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.embeddedMpv || !isEmbeddedMpv) return;

    const pushBounds = () => {
      const el = mpvViewportRef.current;
      if (!el || !el.isConnected || shouldHideEmbeddedHwnd) {
        void bridge.embeddedMpv.setVisible(false);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 32 || r.height < 24) {
        void bridge.embeddedMpv.setVisible(false);
        return;
      }
      void bridge.embeddedMpv.setBounds({
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      });
      void bridge.embeddedMpv.setVisible(true);
    };

    pushBounds();
    const rafId = requestAnimationFrame(pushBounds);
    const el = mpvViewportRef.current;
    const ro = el ? new ResizeObserver(pushBounds) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener('resize', pushBounds);
    window.addEventListener('scroll', pushBounds, true);
    const syncInterval = setInterval(pushBounds, 180);

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', pushBounds);
      window.removeEventListener('scroll', pushBounds, true);
      clearInterval(syncInterval);
    };
  }, [
    isEmbeddedMpv,
    shouldHideEmbeddedHwnd,
    isFullscreen,
    osdVisible,
    drawerOpen,
    episodesDrawerOpen,
    miniMode,
    compact,
  ]);

  const showQuickFeedback = (msg: string) => {
    setOsdFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setOsdFeedback(''), 2000);
  };

  const applyVolumeLevel = (nextRaw: number, showOsd = false) => {
    const next = Math.max(0, Math.min(100, Math.round(nextRaw)));
    volumeRef.current = next;
    mutedRef.current = next === 0;
    setVolume(next);
    setMuted(next === 0);
    void controller.setVolume(next, { showOsd });
    if (showOsd) {
      showQuickFeedback(next === 0 ? '🔇 Muted (0%)' : `🔊 Volume ${next}%`);
    }
  };

  const adjustVolumeBy = (delta: number) => {
    const base = mutedRef.current ? 0 : volumeRef.current;
    applyVolumeLevel(base + delta, true);
  };

  // Track seekable live buffer range for HLS/MPEG-TS Live Time-Shift
  useEffect(() => {
    if (!isLive || isExternal || isEmbeddedMpv || settings?.timeshiftEnabled === false) {
      setLiveBufferRange({ start: 0, end: 0 });
      return;
    }
    const sample = () => {
      const v = videoRef.current;
      if (!v || v.buffered.length === 0) return;
      const start = v.buffered.start(0);
      const end = v.buffered.end(v.buffered.length - 1);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        setLiveBufferRange({ start, end });
      }
    };
    sample();
    const id = setInterval(sample, 1000);
    return () => clearInterval(id);
  }, [isLive, isExternal, isEmbeddedMpv, settings?.timeshiftEnabled, media?.id]);

  const liveLagSec =
    isLive && liveBufferRange.end > 0
      ? Math.max(0, Math.round(liveBufferRange.end - telemetry.positionSec))
      : 0;

  const seekLiveOffset = (deltaSec: number) => {
    const v = videoRef.current;
    if (!v || liveBufferRange.end <= liveBufferRange.start) return;
    const target = Math.max(
      liveBufferRange.start + 0.5,
      Math.min(liveBufferRange.end - 0.5, v.currentTime + deltaSec)
    );
    v.currentTime = target;
    showQuickFeedback(
      deltaSec < 0 ? `Time-Shift ${deltaSec}s` : `Time-Shift +${deltaSec}s`
    );
  };

  const jumpToLiveEdge = () => {
    const v = videoRef.current;
    if (!v || liveBufferRange.end <= 0) return;
    v.currentTime = Math.max(liveBufferRange.start, liveBufferRange.end - 0.6);
    void v.play().catch(() => undefined);
    showQuickFeedback('Jumped to Live Edge');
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
    setShowSleepMenu(false);
    setUpNextRemainingSec(null);
    setUpNextCancelledForId('');
    setSkipIntroDismissedForId('');
    setPrimarySub(null);
    setSecondarySub(null);
    setOnlineSubResults([]);
    setOnlineSubErr('');
    setSubOffsetSec(settings?.subtitleOffsetSec ?? 0);
    setOnlineSubQuery(cleanSubtitleTitle(media?.seriesTitle || media?.title || ''));
    if (settings?.preferredSubLang && settings.preferredSubLang !== 'off') {
      setOnlineSubLang(settings.preferredSubLang);
    }
    setAspectMode(
      getChannelAspectRatio(media?.channelKey || media?.id, settings?.defaultAspectRatio || 'fit')
    );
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

    // Optional auto-fetch online subtitle on VOD/Series start (works free without any API key!)
    if (
      media &&
      (media.kind === 'vod' || media.kind === 'series') &&
      settings?.openSubtitlesAutoFetch
    ) {
      const bridge = getDesktopBridge();
      if (bridge) {
        let cancelled = false;
        void bridge.subtitles
          .searchOnline({
            query: cleanSubtitleTitle(media.seriesTitle || media.title),
            language:
              settings.preferredSubLang && settings.preferredSubLang !== 'off'
                ? settings.preferredSubLang
                : 'en',
            tmdbId: media.tmdbId,
            imdbId: media.imdbId,
            kind: media.kind,
            seasonNum: media.seasonNum,
            episodeNum: media.episodeNum,
            provider: settings.openSubtitlesApiKey ? 'auto' : 'free',
          })
          .then(async (hits) => {
            if (cancelled || !hits.length) return;
            const first = hits[0];
            const dl = await bridge.subtitles.downloadOnline({
              fileId: first.fileId,
              downloadUrl: first.downloadUrl,
              fileName: first.fileName,
              source: first.source,
            });
            if (cancelled) return;
            const cues = parseSubtitleCues(dl.text);
            if (cues.length > 0) {
              setPrimarySub({
                label: dl.fileName,
                language: first.language,
                encoding: dl.encoding,
                cues,
              });
              if (controller.getTelemetry().engine === 'mpv-embedded') {
                void bridge.subtitles.applyToEmbeddedMpv({
                  text: dl.text,
                  fileName: dl.fileName,
                  slot: 'primary',
                });
              }
              showQuickFeedback(`Auto-loaded subtitle: ${first.language.toUpperCase()}`);
            }
          })
          .catch(() => undefined);
        return () => {
          cancelled = true;
        };
      }
    }
  }, [
    media?.id,
    media?.channelKey,
    media?.seriesId,
    media?.seasonNum,
    media?.episodeNum,
    media?.tmdbId,
    media?.title,
    media?.seriesTitle,
    media?.kind,
    settings?.defaultSkipIntroSec,
    settings?.defaultAspectRatio,
    settings?.subtitleOffsetSec,
    settings?.openSubtitlesAutoFetch,
    settings?.openSubtitlesApiKey,
    settings?.preferredSubLang,
  ]);

  // Sleep Timer live countdown & clean auto-stop
  useEffect(() => {
    if (!sleepEndAtMs) {
      setSleepRemainingMin(0);
      return;
    }
    const tick = () => {
      const remMs = sleepEndAtMs - Date.now();
      if (remMs <= 0) {
        setSleepEndAtMs(null);
        setSleepRemainingMin(0);
        showQuickFeedback('Sleep Timer expired — stopping playback');
        onStop();
        return;
      }
      setSleepRemainingMin(Math.max(1, Math.ceil(remMs / 60_000)));
    };
    tick();
    const id = setInterval(tick, 10_000);
    return () => clearInterval(id);
  }, [sleepEndAtMs, onStop]);

  // Silently auto-hide ALL controls, overlays, and cursor after configurable timeout in fullscreen
  const anyOverlayPinned =
    drawerOpen ||
    episodesDrawerOpen ||
    showTracksMenu ||
    showSpeedMenu ||
    showBookmarksMenu ||
    showSleepMenu ||
    upNextRemainingSec !== null;

  const osdTimeoutMs = Math.max(2, Math.min(15, settings?.osdTimeoutSec ?? 3)) * 1000;

  useEffect(() => {
    if (!isFullscreen || anyOverlayPinned) {
      setOsdVisible(true);
      return;
    }

    setOsdVisible(true);
    const tHide = setTimeout(() => {
      setOsdVisible(false);
    }, osdTimeoutMs);

    return () => {
      clearTimeout(tHide);
    };
  }, [isFullscreen, anyOverlayPinned, wakeNonce, osdTimeoutMs]);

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

  const cycleAspectRatio = () => {
    const idx = ASPECT_RATIO_MODES.indexOf(aspectMode);
    const next = ASPECT_RATIO_MODES[(idx + 1) % ASPECT_RATIO_MODES.length];
    setAspectMode(next);
    if (media) {
      saveChannelAspectRatio(media.channelKey || media.id, next);
    }
    const labels: Record<AspectRatioMode, string> = {
      fit: 'Fit (Original)',
      '16:9': '16:9 Widescreen',
      zoom: 'Zoom (Crop Bars)',
      stretch: 'Stretch Fill',
    };
    showQuickFeedback(`Aspect Ratio: ${labels[next]}`);
  };

  const commitNumericChannelJump = (digits: string) => {
    if (!digits || !onSelectChannel || channelsForDrawer.length === 0) return;
    const num = Number(digits);
    const match =
      channelsForDrawer.find((ch) => ch.num === num) ||
      (num >= 1 && num <= channelsForDrawer.length ? channelsForDrawer[num - 1] : undefined);
    setNumJumpBuffer('');
    if (match) {
      onSelectChannel(match);
      showQuickFeedback(`Tuned CH ${num} · ${match.name}`);
    } else {
      showQuickFeedback(`Channel ${num} not found`);
    }
  };

  // Keyboard shortcuts inside VideoStage: A aspect, L last channel, 0-9 Live channel jump or VOD %, [ / ] speed, B bookmark
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isFullscreen) setWakeNonce((n) => n + 1);
      if (!media) return;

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
      const km = resolveKeymap(settings?.keymap);
      const key = e.key.toLowerCase();

      // Space -> Play / Pause toggle (skip when focus is on a button/link so we don't double-trigger)
      if (
        (e.code === 'Space' || e.key === ' ') &&
        (!target || (target.tagName !== 'BUTTON' && target.tagName !== 'A'))
      ) {
        e.preventDefault();
        if (telemetry.paused) {
          void controller.play();
          showQuickFeedback('Play');
        } else {
          void controller.pause();
          showQuickFeedback('Paused');
        }
        return;
      }

      // F -> Toggle Fullscreen
      if (key === 'f') {
        e.preventDefault();
        void toggleFullscreen();
        return;
      }

      // Backspace -> Exit Fullscreen first, or Back out of VOD/Series Theater
      if (e.key === 'Backspace') {
        e.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        } else if (onBack) {
          onBack();
        }
        return;
      }

      // ArrowUp / ArrowDown -> Increase / Decrease Volume by 5%
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        adjustVolumeBy(e.key === 'ArrowUp' ? 5 : -5);
        return;
      }

      // ArrowLeft / ArrowRight -> Skip -10s / +10s (Shift for +/-30s) on VOD, Series, Catch-Up, Offline & Time-Shift
      if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        (isVodOrSeries || !isLive || telemetry.durationSec > 10)
      ) {
        e.preventDefault();
        const stepSec = e.shiftKey ? 30 : 10;
        const delta = e.key === 'ArrowRight' ? stepSec : -stepSec;
        void controller.seekRelative(delta).then((targetSec) => {
          showQuickFeedback(
            `${delta > 0 ? '⏩ +' : '⏪ -'}${stepSec}s · ${formatTimeSec(targetSec)}`
          );
        });
        return;
      }

      // Cycle Aspect Ratio (default A)
      if (key === km.aspect) {
        e.preventDefault();
        cycleAspectRatio();
        return;
      }

      // Recall Last Watched Live Channel (default L)
      if (key === km.recall && isLive && previousLiveChannel && onRecallPreviousChannel) {
        e.preventDefault();
        onRecallPreviousChannel();
        showQuickFeedback(`Recalled: ${previousLiveChannel.name}`);
        return;
      }

      // 0-9 on Live TV -> Numeric Channel Jump OSD
      if (isLive && /^[0-9]$/.test(e.key) && channelsForDrawer.length > 0) {
        e.preventDefault();
        setNumJumpBuffer((prev) => {
          const next = (prev + e.key).slice(-4);
          if (numJumpTimerRef.current) clearTimeout(numJumpTimerRef.current);
          numJumpTimerRef.current = setTimeout(() => {
            commitNumericChannelJump(next);
          }, 1400);
          return next;
        });
        return;
      }
      if (isLive && e.key === 'Enter' && numJumpBuffer) {
        e.preventDefault();
        if (numJumpTimerRef.current) clearTimeout(numJumpTimerRef.current);
        commitNumericChannelJump(numJumpBuffer);
        return;
      }

      if (!isVodOrSeries) return;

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

      // Add a bookmark at the current timestamp (default B)
      if (key === km.bookmark && telemetry.positionSec >= 1) {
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
    isLive,
    isVodOrSeries,
    aspectMode,
    previousLiveChannel,
    onRecallPreviousChannel,
    channelsForDrawer,
    numJumpBuffer,
    telemetry.durationSec,
    telemetry.paused,
    telemetry.playbackRate,
    telemetry.positionSec,
    settings?.keymap,
    controller,
    onBack,
  ]);

  // Wake fullscreen controls when window regains focus (e.g. clicking inside Embedded MPV canvas)
  useEffect(() => {
    if (!isFullscreen || !isEmbeddedMpv) return;
    const onWinFocus = () => setWakeNonce((n) => n + 1);
    window.addEventListener('focus', onWinFocus);
    return () => window.removeEventListener('focus', onWinFocus);
  }, [isFullscreen, isEmbeddedMpv]);

  // Receive forwarded mouse movement, clicks & keyboard shortcuts directly from Embedded MPV IPC
  // so fullscreen Escape / Back / Arrows / Space / Double-click & mouse wake ALWAYS work without Alt-Tab
  useEffect(() => {
    if (!isEmbeddedMpv || !media) return;
    const unsub = getDesktopBridge()?.embeddedMpv?.onInput?.((evt) => {
      if (evt.kind === 'mouse-move') {
        if (document.fullscreenElement) {
          setWakeNonce((n) => n + 1);
        }
        return;
      }
      if (evt.kind === 'click') {
        if (document.fullscreenElement) {
          setWakeNonce((n) => n + 1);
        } else {
          if (telemetry.paused) void controller.play();
          else void controller.pause();
        }
        return;
      }
      if (evt.kind === 'dblclick') {
        void toggleFullscreen();
        return;
      }
      if (evt.kind === 'key') {
        if (document.fullscreenElement) {
          setWakeNonce((n) => n + 1);
        }
        if (evt.key === 'Escape' || evt.key === 'Backspace') {
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => undefined);
          } else if (onBack) {
            onBack();
          }
          return;
        }
        if (evt.key === 'f' || evt.key === 'F') {
          void toggleFullscreen();
          return;
        }
        if (evt.key === 'Space') {
          if (telemetry.paused) {
            void controller.play();
            showQuickFeedback('Play');
          } else {
            void controller.pause();
            showQuickFeedback('Paused');
          }
          return;
        }
        if (evt.key === 'ArrowUp' || evt.key === 'ArrowDown') {
          adjustVolumeBy(evt.key === 'ArrowUp' ? 5 : -5);
          return;
        }
        if (
          (evt.key === 'ArrowLeft' || evt.key === 'ArrowRight') &&
          (isVodOrSeries || !isLive || telemetry.durationSec > 10)
        ) {
          const stepSec = evt.shiftKey ? 30 : 10;
          const delta = evt.key === 'ArrowRight' ? stepSec : -stepSec;
          void controller.seekRelative(delta).then((targetSec) => {
            showQuickFeedback(
              `${delta > 0 ? '⏩ +' : '⏪ -'}${stepSec}s · ${formatTimeSec(targetSec)}`
            );
          });
          return;
        }
        // Forward remaining single-key shortcuts (a, b, c, e, g, [, ]) cleanly to window
        window.dispatchEvent(new KeyboardEvent('keydown', { key: evt.key, bubbles: true }));
      }
    });
    return () => unsub?.();
  }, [
    isEmbeddedMpv,
    media,
    isLive,
    isVodOrSeries,
    telemetry.paused,
    telemetry.durationSec,
    controller,
    onBack,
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

  const handleLoadLocalSubtitle = async (slot: 'primary' | 'secondary') => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const loaded = await bridge.subtitles.openLocalFile();
    if (!loaded) return;
    const cues = parseSubtitleCues(loaded.text);
    const entry: LoadedExternalSubtitle = {
      label: loaded.fileName,
      encoding: loaded.encoding,
      cues,
    };
    if (slot === 'secondary') {
      setSecondarySub(entry);
      onUpdateSettings?.({ dualSubtitlesEnabled: true });
      if (isEmbeddedMpv) {
        await bridge.subtitles
          .applyToEmbeddedMpv({ text: loaded.text, fileName: loaded.fileName, slot: 'secondary' })
          .catch(() => undefined);
      }
      showQuickFeedback(`Secondary sub: ${loaded.fileName} (${loaded.encoding}, ${cues.length} cues)`);
    } else {
      setPrimarySub(entry);
      if (isEmbeddedMpv) {
        await bridge.subtitles
          .applyToEmbeddedMpv({ text: loaded.text, fileName: loaded.fileName, slot: 'primary' })
          .catch(() => undefined);
      }
      showQuickFeedback(`Loaded subtitle: ${loaded.fileName} (${loaded.encoding}, ${cues.length} cues)`);
    }
  };

  const handleSearchOpenSubtitles = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !onlineSubQuery.trim()) return;
    setOnlineSubLoading(true);
    setOnlineSubErr('');
    try {
      const useApiKey = onlineSubProvider === 'opensubtitles' && Boolean(settings?.openSubtitlesApiKey);
      const hits = await bridge.subtitles.searchOnline({
        query: onlineSubQuery.trim(),
        language: onlineSubLang && onlineSubLang !== 'all' ? onlineSubLang : undefined,
        tmdbId: media?.tmdbId,
        imdbId: media?.imdbId,
        kind: media?.kind === 'series' ? 'series' : 'vod',
        seasonNum: media?.seasonNum,
        episodeNum: media?.episodeNum,
        provider: useApiKey ? 'opensubtitles' : 'free',
      });
      setOnlineSubResults(hits);
      if (hits.length === 0) {
        setOnlineSubErr('No matching subtitles found. Try simplifying the title or switching language to All.');
      }
    } catch (err) {
      setOnlineSubErr(err instanceof Error ? err.message : String(err));
    } finally {
      setOnlineSubLoading(false);
    }
  };

  const handleApplyOnlineSub = async (
    hit: OpenSubtitleSearchResult,
    slot: 'primary' | 'secondary' = 'primary'
  ) => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setOnlineSubLoading(true);
    setOnlineSubErr('');
    try {
      const dl = await bridge.subtitles.downloadOnline({
        fileId: hit.fileId,
        downloadUrl: hit.downloadUrl,
        fileName: hit.fileName,
        source: hit.source,
      });
      const cues = parseSubtitleCues(dl.text);
      const entry: LoadedExternalSubtitle = {
        label: dl.fileName,
        language: hit.language,
        encoding: dl.encoding,
        cues,
      };
      if (slot === 'secondary') {
        setSecondarySub(entry);
        onUpdateSettings?.({ dualSubtitlesEnabled: true });
      } else {
        setPrimarySub(entry);
      }
      if (isEmbeddedMpv) {
        await bridge.subtitles
          .applyToEmbeddedMpv({ text: dl.text, fileName: dl.fileName, slot })
          .catch(() => undefined);
      }
      setShowTracksMenu(false);
      showQuickFeedback(`Loaded ${hit.language.toUpperCase()} subtitle (${cues.length} cues)`);
    } catch (err) {
      setOnlineSubErr(err instanceof Error ? err.message : String(err));
    } finally {
      setOnlineSubLoading(false);
    }
  };

  const activePrimaryCueText = useMemo(
    () => (primarySub ? findActiveSubtitleText(primarySub.cues, telemetry.positionSec, subOffsetSec) : ''),
    [primarySub, telemetry.positionSec, subOffsetSec]
  );

  const activeSecondaryCueText = useMemo(
    () =>
      settings?.dualSubtitlesEnabled && secondarySub
        ? findActiveSubtitleText(secondarySub.cues, telemetry.positionSec, subOffsetSec)
        : '',
    [settings?.dualSubtitlesEnabled, secondarySub, telemetry.positionSec, subOffsetSec]
  );

  const subtitleCueStyle = useMemo(() => buildSubtitleCueStyle(settings), [settings]);

  const videoAspectClass =
    aspectMode === 'zoom'
      ? 'w-full h-full object-cover'
      : aspectMode === 'stretch'
        ? 'w-full h-full object-fill'
        : aspectMode === '16:9'
          ? 'aspect-video max-w-full max-h-full m-auto object-fill'
          : 'w-full h-full object-contain';

  const numericJumpPreview = useMemo(() => {
    if (!numJumpBuffer) return null;
    const n = Number(numJumpBuffer);
    return (
      channelsForDrawer.find((ch) => ch.num === n) ||
      (n >= 1 && n <= channelsForDrawer.length ? channelsForDrawer[n - 1] : null)
    );
  }, [numJumpBuffer, channelsForDrawer]);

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
      data-embedded-mpv={isEmbeddedMpv ? 'true' : 'false'}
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
      {/* Top Overlay / Cinema Header: non-overlapping shrink-0 bar when Embedded MPV is active */}
      {media && !(miniMode && !isFullscreen) && (!isEmbeddedMpv || showChrome) && (
        <div
          className={
            isEmbeddedMpv
              ? 'relative z-20 shrink-0 px-3 py-2 flex items-center justify-between gap-3 bg-[#060913]/95 border-b border-white/10'
              : `absolute top-0 inset-x-0 z-20 p-3 flex items-start justify-between gap-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent transition-opacity duration-300 ${
                  showChrome ? 'opacity-100 pointer-events-none' : 'opacity-0 invisible pointer-events-none'
                }`
          }
        >
          <div className="min-w-0 pointer-events-auto">
            <div className="flex items-center gap-2">
              {isFullscreen && onBack && (
                <button
                  type="button"
                  data-fullscreen-back-btn="true"
                  onClick={async () => {
                    if (document.fullscreenElement) {
                      await document.exitFullscreen().catch(() => undefined);
                    }
                    onBack();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/15 hover:bg-white/25 border border-white/20 text-white cursor-pointer shrink-0"
                  title="Exit fullscreen and go back (Esc / Backspace)"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>
              )}
              {isFullscreen && !onBack && (
                <button
                  type="button"
                  data-fullscreen-exit-btn="true"
                  onClick={() => void document.exitFullscreen().catch(() => undefined)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/15 hover:bg-white/25 border border-white/20 text-white cursor-pointer shrink-0"
                  title="Exit Fullscreen (Esc / F)"
                >
                  <Minimize className="w-3.5 h-3.5" /> Exit Fullscreen
                </button>
              )}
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
              {isLive && canRestartProgram && onRestartProgram && (
                <button
                  type="button"
                  onClick={onRestartProgram}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/90 hover:bg-amber-400 text-slate-950 cursor-pointer shrink-0"
                  title="Restart current programme from beginning via Catch-Up"
                >
                  <RotateCcw className="w-2.5 h-2.5" /> Start Over
                </button>
              )}
            </div>
            {media.subtitle && !isEmbeddedMpv && (
              <p className="text-xs text-slate-300 truncate mt-0.5">{media.subtitle}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
            {showTelemetry && telemetry.engine !== 'none' && (
              <div className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/65 border border-white/15 backdrop-blur-md text-[11px] font-mono text-slate-200">
                <span className="uppercase font-bold" style={{ color: 'var(--accent-light)' }}>
                  {telemetry.engine === 'mpv-embedded' ? 'MPV HW' : telemetry.engine}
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
                {settings?.audioNightMode && (
                  <span className="text-purple-300 font-semibold">NIGHT</span>
                )}
                {sleepRemainingMin > 0 && (
                  <span className="text-amber-300 font-semibold inline-flex items-center gap-0.5">
                    <Moon className="w-3 h-3" /> {sleepRemainingMin}m
                  </span>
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

      {/* Middle Video Canvas Row (flex-1 so Embedded MPV HWND + side drawers never overlap!) */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        <div
          ref={mpvViewportRef}
          onClick={() => {
            if (isEmbeddedMpv && media) {
              if (telemetry.paused) void controller.play();
              else void controller.pause();
            }
          }}
          onDoubleClick={() => void toggleFullscreen()}
          className="relative flex-1 min-w-0 h-full bg-black flex items-center justify-center overflow-hidden"
        >
          {/* Persistent HTML5 <video> element so fullscreen survives channel/episode switches */}
          <video
            ref={videoRef}
            data-aspect-mode={aspectMode}
            className={`${videoAspectClass} bg-black ${isExternal || isEmbeddedMpv ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            playsInline
            onDoubleClick={(e) => {
              e.stopPropagation();
              void toggleFullscreen();
            }}
          />

          {/* Embedded MPV loading/backdrop indicator (visible behind or while HWND is hidden under a menu/modal) */}
          {media && isEmbeddedMpv && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2 pointer-events-none select-none">
              <div
                className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider"
                style={{
                  background: 'var(--accent-surface)',
                  border: '1px solid var(--accent-border)',
                  color: 'var(--accent-bright)',
                }}
              >
                Native MPV Engine · D3D11 Hardware
              </div>
              <p className="text-xs text-slate-500">
                {shouldHideEmbeddedHwnd
                  ? 'Video paused visually while menu is open · Audio active'
                  : 'Rendering hardware video inside VortixTV…'}
              </p>
            </div>
          )}

          {/* Styled Primary & Dual External Subtitle Overlay (windowed + fullscreen) */}
          {(activePrimaryCueText || activeSecondaryCueText) && !isExternal && !isEmbeddedMpv && (
            <div
              data-subtitle-overlay="true"
              className={`absolute inset-x-6 z-20 flex flex-col items-center pointer-events-none gap-1.5 ${
                settings?.subtitlePosition === 'top'
                  ? 'top-16'
                  : settings?.subtitlePosition === 'raised'
                    ? 'bottom-28'
                    : 'bottom-16'
              }`}
            >
              {activeSecondaryCueText && (
                <div
                  className="px-3 py-1 rounded-md text-center whitespace-pre-line max-w-[85%] leading-snug opacity-95"
                  style={{ ...subtitleCueStyle, fontSize: '0.95rem' }}
                >
                  {activeSecondaryCueText}
                </div>
              )}
              {activePrimaryCueText && (
                <div
                  className="px-3.5 py-1 rounded-md text-center whitespace-pre-line max-w-[85%] leading-snug"
                  style={subtitleCueStyle}
                >
                  {activePrimaryCueText}
                </div>
              )}
            </div>
          )}

          {/* Numeric Channel Jump OSD (0-9 on Live TV) */}
          {numJumpBuffer && (
            <div className="absolute top-14 right-4 z-30 px-4 py-2.5 rounded-2xl border vtx-panel-strong shadow-2xl text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-blue-300">
                Channel Jump
              </div>
              <div className="text-2xl font-mono font-bold text-white tracking-widest">
                {numJumpBuffer}
              </div>
              {numericJumpPreview && (
                <div className="text-xs text-slate-300 truncate max-w-[200px] mt-0.5">
                  {numericJumpPreview.name}
                </div>
              )}
            </div>
          )}

          {/* Idle placeholder */}
          {!media && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2 pointer-events-none">
              <Play className="w-10 h-10 opacity-35" />
              <p className="text-sm font-medium text-slate-300">Select a channel, movie, or episode</p>
              <p className="text-xs text-slate-500">
                Shortcuts: Ctrl+K Search · ←/→ ±10s · ↑/↓ Volume · Space Play/Pause · G EPG · C Channels · E Episodes
              </p>
            </div>
          )}

          {/* Transient OSD Feedback Pill (Seek %, Speed, Bookmark, Skip Intro) */}
          {osdFeedback && (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-black/80 border border-white/20 backdrop-blur-md text-xs font-semibold text-white shadow-xl pointer-events-none">
              {osdFeedback}
            </div>
          )}

          {/* External Player Active Overlay (Separate Window MPV / VLC) */}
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

          {/* Unsupported Codec (DTS / TrueHD / Decode Error) One-Click MPV/VLC Fallback Banner */}
          {media && unsupportedCodec && !isExternal && !isEmbeddedMpv && showChrome && (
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
                  Switch to MPV{detectedPlayers?.mpv.found ? '' : ' *'}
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
        </div>

        {/* Side-by-Side Flex Drawers for Embedded MPV (zero HWND overlap!) */}
        {isEmbeddedMpv && drawerOpen && channelsForDrawer.length > 0 && onSelectChannel && (
          <div className="w-72 shrink-0 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl">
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

        {isEmbeddedMpv && episodesDrawerOpen && hasSeriesEpisodes && media?.sourceSeries && onSelectEpisode && (
          <div className="w-80 shrink-0 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl">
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
                return (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => {
                      onSelectEpisode(media.sourceSeries!, ep);
                      onToggleEpisodesDrawer?.(false);
                    }}
                    className={`w-full text-left p-2 rounded-xl text-xs transition-colors cursor-pointer ${
                      active ? 'text-white font-semibold' : 'text-slate-300 hover:bg-white/10'
                    }`}
                    style={
                      active
                        ? { background: 'var(--accent-surface)', border: '1px solid var(--accent-border)' }
                        : { border: '1px solid transparent' }
                    }
                  >
                    <div className="truncate">
                      E{ep.episodeNum} · {ep.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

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
        miniMode && !isFullscreen ? (
          <div
            className={
              isEmbeddedMpv
                ? 'relative z-20 shrink-0 px-2 py-1 bg-[#060913]/95 border-t border-white/10 flex items-center justify-between gap-2'
                : 'absolute bottom-0 inset-x-0 p-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200'
            }
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => (telemetry.paused ? void controller.play() : void controller.pause())}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                aria-label={telemetry.paused ? 'Play' : 'Pause'}
              >
                {telemetry.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextMuted = !muted;
                  mutedRef.current = nextMuted;
                  setMuted(nextMuted);
                  void controller.setVolume(nextMuted ? 0 : volume);
                }}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {!isExternal && typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                <button
                  type="button"
                  onClick={async () => {
                    const v = videoRef.current;
                    if (!v) return;
                    try {
                      if (document.pictureInPictureElement) {
                        await document.exitPictureInPicture();
                      } else if (v.readyState >= 1) {
                        await v.requestPictureInPicture();
                      }
                    } catch {
                      // ignore
                    }
                  }}
                  className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                  title="Picture-in-Picture"
                  aria-label="Picture in Picture"
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                title="Fullscreen"
                aria-label="Toggle fullscreen"
              >
                <Maximize className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (!isEmbeddedMpv || showChrome) ? (
        <div
          className={
            isEmbeddedMpv
              ? 'relative z-20 shrink-0 px-3 py-2 bg-[#060913]/95 border-t border-white/10 space-y-1.5'
              : `absolute bottom-0 inset-x-0 z-20 p-2.5 pt-6 bg-gradient-to-t from-black/95 via-black/70 to-transparent space-y-1.5 transition-opacity duration-300 ${
                  showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 invisible pointer-events-none'
                }`
          }
        >
          {/* Live Time-Shift Buffer Scrub Bar (when buffer window > 6s and timeshift enabled) */}
          {isLive &&
            !isExternal &&
            !isEmbeddedMpv &&
            settings?.timeshiftEnabled !== false &&
            liveBufferRange.end - liveBufferRange.start >= 6 && (
              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-300">
                <button
                  type="button"
                  onClick={() => seekLiveOffset(-15)}
                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white cursor-pointer shrink-0"
                  title="Rewind Live Time-Shift 15s"
                >
                  -15s
                </button>
                <input
                  type="range"
                  min={Math.floor(liveBufferRange.start)}
                  max={Math.max(Math.floor(liveBufferRange.start) + 1, Math.floor(liveBufferRange.end))}
                  value={Math.max(
                    Math.floor(liveBufferRange.start),
                    Math.min(Math.floor(liveBufferRange.end), Math.floor(telemetry.positionSec))
                  )}
                  onChange={(e) => {
                    const v = videoRef.current;
                    if (v) v.currentTime = Number(e.target.value);
                  }}
                  className="flex-1 h-1.5 cursor-pointer"
                  aria-label="Live time-shift timeline"
                />
                {liveLagSec > 4 ? (
                  <button
                    type="button"
                    onClick={jumpToLiveEdge}
                    className="px-2 py-0.5 rounded-full bg-red-600 hover:bg-red-500 text-[10px] font-bold text-white cursor-pointer shrink-0"
                    title="Jump back to Live Edge"
                  >
                    ● LIVE (-{liveLagSec}s)
                  </button>
                ) : (
                  <span className="text-[10px] font-bold text-red-400 shrink-0">● LIVE</span>
                )}
              </div>
            )}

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
                onClick={() => {
                  if (document.fullscreenElement) {
                    void document.exitFullscreen().catch(() => undefined);
                  }
                  onStop();
                }}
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
                  mutedRef.current = nextMuted;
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
                  applyVolumeLevel(v, false);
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

              {isLive && previousLiveChannel && onRecallPreviousChannel && (
                <button
                  type="button"
                  onClick={() => {
                    onRecallPreviousChannel();
                    showQuickFeedback(`Recalled: ${previousLiveChannel.name}`);
                  }}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  title={`Recall previous channel: ${previousLiveChannel.name} (L)`}
                  aria-label="Recall previous channel"
                >
                  <History className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Prev</span>
                </button>
              )}

              {/* Aspect Ratio Switcher (A key) */}
              {!isExternal && (
                <button
                  type="button"
                  onClick={cycleAspectRatio}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    aspectMode !== 'fit'
                      ? 'bg-blue-500/25 border border-blue-400/50 text-blue-200'
                      : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                  title="Cycle Aspect Ratio (A): Fit / 16:9 / Zoom / Stretch"
                  aria-label="Cycle aspect ratio"
                >
                  <Ratio className="w-3 h-3" />
                  <span className="uppercase">{aspectMode}</span>
                </button>
              )}

              {/* Sleep Timer Button & Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowSleepMenu((v) => !v);
                    setShowTracksMenu(false);
                    setShowSpeedMenu(false);
                    setShowBookmarksMenu(false);
                  }}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    sleepRemainingMin > 0
                      ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200 font-semibold'
                      : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                  title="Sleep Timer"
                  aria-label="Sleep timer"
                >
                  <Moon className="w-3.5 h-3.5" />
                  {sleepRemainingMin > 0 && <span>{sleepRemainingMin}m</span>}
                </button>
                {showSleepMenu && (
                  <div className="absolute right-0 bottom-10 w-36 rounded-xl border vtx-panel-strong p-1.5 shadow-2xl text-xs space-y-0.5 z-30">
                    <div className="text-[10px] font-semibold uppercase text-slate-400 px-2 py-1">
                      Sleep Timer
                    </div>
                    {SLEEP_TIMER_OPTIONS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => {
                          if (mins === 0) {
                            setSleepEndAtMs(null);
                            showQuickFeedback('Sleep Timer: Off');
                          } else {
                            setSleepEndAtMs(Date.now() + mins * 60_000);
                            showQuickFeedback(`Sleep Timer: ${mins} minutes`);
                          }
                          setShowSleepMenu(false);
                        }}
                        className="w-full text-left px-2 py-1 rounded-md text-slate-200 hover:bg-white/10 cursor-pointer"
                      >
                        {mins === 0 ? 'Off' : `${mins} minutes`}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Audio & Pro Subtitles Selector (Always available: Night Mode, Sync Delay, SRT/VTT, Dual, OpenSubtitles) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowTracksMenu((v) => !v);
                    setShowSpeedMenu(false);
                    setShowBookmarksMenu(false);
                    setShowSleepMenu(false);
                  }}
                  className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                    primarySub || settings?.audioNightMode
                      ? 'bg-purple-500/25 border border-purple-400/50 text-purple-200'
                      : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                  title="Audio, Night Mode & Pro Subtitles"
                  aria-label="Audio and subtitle tracks"
                >
                  <Subtitles className="w-4 h-4" />
                </button>
                {showTracksMenu && (
                  <div
                    data-player-subtitles-menu="true"
                    className="absolute right-0 bottom-10 w-[360px] max-w-[92vw] rounded-xl border vtx-panel-strong shadow-2xl text-xs z-30 overflow-hidden"
                  >
                    {/* Accessible 3-Tab Header: Subtitles | Style | Audio */}
                    <div
                      role="tablist"
                      aria-label="Player subtitle and audio controls"
                      className="vtx-tablist bg-black/35 px-1"
                    >
                      {(
                        [
                          { id: 'subtitles' as const, label: 'Subtitles' },
                          { id: 'style' as const, label: 'Style' },
                          { id: 'audio' as const, label: 'Audio' },
                        ] as const
                      ).map((tab, idx, arr) => {
                        const selected = tracksMenuTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            id={`vtx-player-tab-${tab.id}`}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => setTracksMenuTab(tab.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                                e.preventDefault();
                                const nextIdx =
                                  (idx + (e.key === 'ArrowRight' ? 1 : -1) + arr.length) % arr.length;
                                setTracksMenuTab(arr[nextIdx].id);
                                document.getElementById(`vtx-player-tab-${arr[nextIdx].id}`)?.focus();
                              }
                            }}
                            className="vtx-tab text-[11px] font-semibold text-center"
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="max-h-[410px] overflow-y-auto vtx-scroll p-3">
                      {/* TAB 1: SUBTITLES (Embedded, Local SRT/VTT, Dual, Offset & Free Online Search) */}
                      <div
                        role="tabpanel"
                        aria-labelledby="vtx-player-tab-subtitles"
                        hidden={tracksMenuTab !== 'subtitles'}
                      >
                        <div className="space-y-3">
                          {/* Embedded Stream Subtitle Tracks */}
                          {telemetry.subtitleTracks.length > 0 && (
                            <div className="space-y-1 pb-2.5 border-b border-white/10">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Embedded Subtitles
                              </div>
                              <div className="max-h-28 overflow-y-auto vtx-scroll space-y-0.5">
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
                            </div>
                          )}

                          {/* Local .SRT / .VTT Loader, Dual Subtitles & Sync Offset */}
                          <div className="space-y-2 pb-2.5 border-b border-white/10">
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                External Subtitles (.SRT / .VTT)
                              </span>
                              {(primarySub || secondarySub) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPrimarySub(null);
                                    setSecondarySub(null);
                                    if (isEmbeddedMpv) {
                                      void controller.setSubtitleTrack('no');
                                    }
                                  }}
                                  className="text-[10px] text-red-300 hover:underline cursor-pointer"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleLoadLocalSubtitle('primary')}
                                className="flex-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <FileText className="w-3 h-3" /> Load Primary
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleLoadLocalSubtitle('secondary')}
                                className="flex-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <FileText className="w-3 h-3" /> Dual 2nd
                              </button>
                            </div>

                            {primarySub && (
                              <div className="text-[11px] text-emerald-300 truncate">
                                Primary: {primarySub.label} ({primarySub.cues.length} cues)
                              </div>
                            )}
                            {secondarySub && (
                              <div className="text-[11px] text-cyan-300 truncate">
                                Secondary: {secondarySub.label} ({secondarySub.cues.length} cues)
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-300">Sub Offset</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSubOffsetSec((s) => Math.max(-5, Math.round((s - 0.25) * 100) / 100))
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                                >
                                  -0.25s
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSubOffsetSec(0)}
                                  title="Click to reset offset to 0s"
                                  className="w-12 text-center font-mono text-[11px] text-slate-200 hover:text-white cursor-pointer"
                                >
                                  {subOffsetSec > 0 ? '+' : ''}
                                  {subOffsetSec.toFixed(2)}s
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSubOffsetSec((s) => Math.min(5, Math.round((s + 0.25) * 100) / 100))
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                                >
                                  +0.25s
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Free Keyless + OpenSubtitles Online Search */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                OpenSubtitles Online Search
                              </span>
                              <div className="inline-flex rounded-md border border-white/10 bg-black/40 p-0.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => setOnlineSubProvider('free')}
                                  className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                                    onlineSubProvider === 'free'
                                      ? 'bg-emerald-500/25 text-emerald-200'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  Free (No Key)
                                </button>
                                {settings?.openSubtitlesApiKey && (
                                  <button
                                    type="button"
                                    onClick={() => setOnlineSubProvider('opensubtitles')}
                                    className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                                      onlineSubProvider === 'opensubtitles'
                                        ? 'bg-blue-500/25 text-blue-200'
                                        : 'text-slate-400 hover:text-white'
                                    }`}
                                  >
                                    API Key
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="flex gap-1">
                              <input
                                type="text"
                                data-online-sub-input="true"
                                value={onlineSubQuery}
                                onChange={(e) => setOnlineSubQuery(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleSearchOpenSubtitles();
                                }}
                                placeholder="Movie or episode title…"
                                className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-black/40 border border-white/15 text-[11px] text-white"
                              />
                              <select
                                value={onlineSubLang}
                                onChange={(e) => setOnlineSubLang(e.target.value)}
                                aria-label="Online subtitle language"
                                className="px-1.5 py-1.5 rounded-lg bg-black/45 border border-white/15 text-[11px] text-slate-200 cursor-pointer"
                              >
                                <option value="all" className="bg-slate-900">All</option>
                                <option value="en" className="bg-slate-900">EN</option>
                                <option value="ar" className="bg-slate-900">AR</option>
                                <option value="fr" className="bg-slate-900">FR</option>
                                <option value="es" className="bg-slate-900">ES</option>
                                <option value="de" className="bg-slate-900">DE</option>
                                <option value="it" className="bg-slate-900">IT</option>
                                <option value="pt" className="bg-slate-900">PT</option>
                                <option value="tr" className="bg-slate-900">TR</option>
                                <option value="ru" className="bg-slate-900">RU</option>
                                <option value="nl" className="bg-slate-900">NL</option>
                                <option value="pl" className="bg-slate-900">PL</option>
                              </select>
                              <button
                                type="button"
                                data-online-sub-search-btn="true"
                                disabled={onlineSubLoading}
                                onClick={() => void handleSearchOpenSubtitles()}
                                className="px-2.5 py-1.5 rounded-lg text-white cursor-pointer disabled:opacity-50"
                                style={{ background: 'var(--accent-primary)' }}
                                aria-label="Search OpenSubtitles"
                              >
                                <Search className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {onlineSubLoading && (
                              <div className="text-[11px] text-slate-400">Searching free subtitles…</div>
                            )}
                            {onlineSubErr && (
                              <div className="text-[10px] text-amber-300">{onlineSubErr}</div>
                            )}
                            {onlineSubResults.length > 0 && (
                              <div className="max-h-36 overflow-y-auto vtx-scroll space-y-1 pt-0.5">
                                {onlineSubResults.slice(0, 12).map((hit) => (
                                  <div
                                    key={`${hit.fileId}_${hit.downloadUrl || ''}`}
                                    className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 flex items-center justify-between gap-1.5"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => void handleApplyOnlineSub(hit, 'primary')}
                                      className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
                                      title="Load as primary subtitle"
                                    >
                                      <span className="truncate text-[11px] text-slate-200">
                                        {hit.release || hit.fileName}
                                      </span>
                                      <span className="text-[10px] font-mono uppercase text-blue-300 shrink-0">
                                        {hit.language}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleApplyOnlineSub(hit, 'secondary')}
                                      className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9px] font-semibold text-cyan-200 shrink-0 cursor-pointer"
                                      title="Load as secondary dual subtitle"
                                    >
                                      +2nd
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* TAB 2: LIVE IN-PLAYER SUBTITLE STYLING (Size, Font, Color, Edge, Position, Opacity) */}
                      <div
                        role="tabpanel"
                        aria-labelledby="vtx-player-tab-style"
                        hidden={tracksMenuTab !== 'style'}
                      >
                        <div className="space-y-3" data-player-subtitle-style-panel="true">
                          {/* Compact Live Caption Preview */}
                          <div className="h-14 rounded-lg border border-white/10 bg-gradient-to-br from-slate-900 to-black flex items-center justify-center px-2 overflow-hidden">
                            <span
                              className="px-2.5 py-0.5 rounded text-center leading-tight truncate max-w-full"
                              style={subtitleCueStyle}
                            >
                              Subtitle Preview
                            </span>
                          </div>

                          {/* Size */}
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Text Size
                            </div>
                            <div className="grid grid-cols-4 gap-1">
                              {(
                                [
                                  { id: 'small' as SubtitleSizeKind, label: 'Small' },
                                  { id: 'medium' as SubtitleSizeKind, label: 'Medium' },
                                  { id: 'large' as SubtitleSizeKind, label: 'Large' },
                                  { id: 'xlarge' as SubtitleSizeKind, label: 'X-Large' },
                                ] as const
                              ).map((sz) => {
                                const active = (settings?.subtitleSize || 'medium') === sz.id;
                                return (
                                  <button
                                    key={sz.id}
                                    type="button"
                                    data-player-sub-size={sz.id}
                                    onClick={() => {
                                      onUpdateSettings?.({ subtitleSize: sz.id });
                                      showQuickFeedback(`Subtitle Size: ${sz.label}`);
                                    }}
                                    className={`py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                      active
                                        ? 'text-white shadow'
                                        : 'bg-white/5 hover:bg-white/15 text-slate-300'
                                    }`}
                                    style={active ? { background: 'var(--accent-primary)' } : undefined}
                                  >
                                    {sz.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Font Family */}
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Font
                            </div>
                            <div className="grid grid-cols-4 gap-1">
                              {(
                                [
                                  { id: 'sans' as SubtitleFontKind, label: 'Sans' },
                                  { id: 'serif' as SubtitleFontKind, label: 'Serif' },
                                  { id: 'mono' as SubtitleFontKind, label: 'Mono' },
                                  { id: 'rounded' as SubtitleFontKind, label: 'Round' },
                                ] as const
                              ).map((f) => {
                                const active = (settings?.subtitleFont || 'sans') === f.id;
                                return (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => onUpdateSettings?.({ subtitleFont: f.id })}
                                    className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                                      active
                                        ? 'bg-white/20 text-white font-semibold'
                                        : 'bg-white/5 hover:bg-white/15 text-slate-300'
                                    }`}
                                  >
                                    {f.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Text Color Swatches */}
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Color
                            </span>
                            <div className="flex items-center gap-1.5">
                              {['#ffffff', '#fde047', '#67e8f9', '#86efac', '#fdba74', '#cbd5e1'].map(
                                (hex) => (
                                  <button
                                    key={hex}
                                    type="button"
                                    onClick={() => onUpdateSettings?.({ subtitleColor: hex })}
                                    className={`w-5 h-5 rounded-full border-2 cursor-pointer transition-transform ${
                                      (settings?.subtitleColor || '#ffffff') === hex
                                        ? 'border-blue-400 scale-110'
                                        : 'border-white/25'
                                    }`}
                                    style={{ background: hex }}
                                    aria-label={`Subtitle color ${hex}`}
                                  />
                                )
                              )}
                            </div>
                          </div>

                          {/* Edge Style */}
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Edge / Shadow
                            </div>
                            <div className="grid grid-cols-4 gap-1">
                              {(
                                [
                                  { id: 'outline' as SubtitleEdgeKind, label: 'Outline' },
                                  { id: 'shadow' as SubtitleEdgeKind, label: 'Shadow' },
                                  { id: 'raised' as SubtitleEdgeKind, label: 'Raised' },
                                  { id: 'none' as SubtitleEdgeKind, label: 'None' },
                                ] as const
                              ).map((ed) => {
                                const active = (settings?.subtitleEdge || 'outline') === ed.id;
                                return (
                                  <button
                                    key={ed.id}
                                    type="button"
                                    onClick={() => onUpdateSettings?.({ subtitleEdge: ed.id })}
                                    className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                                      active
                                        ? 'bg-white/20 text-white font-semibold'
                                        : 'bg-white/5 hover:bg-white/15 text-slate-300'
                                    }`}
                                  >
                                    {ed.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Position */}
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Position
                            </div>
                            <div className="grid grid-cols-3 gap-1">
                              {(
                                [
                                  { id: 'bottom' as SubtitlePositionKind, label: 'Bottom' },
                                  { id: 'raised' as SubtitlePositionKind, label: 'Raised' },
                                  { id: 'top' as SubtitlePositionKind, label: 'Top' },
                                ] as const
                              ).map((pos) => {
                                const active = (settings?.subtitlePosition || 'bottom') === pos.id;
                                return (
                                  <button
                                    key={pos.id}
                                    type="button"
                                    onClick={() => onUpdateSettings?.({ subtitlePosition: pos.id })}
                                    className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                                      active
                                        ? 'bg-white/20 text-white font-semibold'
                                        : 'bg-white/5 hover:bg-white/15 text-slate-300'
                                    }`}
                                  >
                                    {pos.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Background Opacity Slider */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Background Box
                              </span>
                              <span className="font-mono text-slate-300">
                                {settings?.subtitleBgOpacity ?? 68}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={95}
                              step={5}
                              value={settings?.subtitleBgOpacity ?? 68}
                              onChange={(e) =>
                                onUpdateSettings?.({ subtitleBgOpacity: Number(e.target.value) })
                              }
                              aria-label="Subtitle background opacity"
                              className="w-full cursor-pointer"
                            />
                          </div>

                          {/* Dual Subtitles Toggle */}
                          <label className="flex items-center justify-between gap-2 pt-1 border-t border-white/10 cursor-pointer">
                            <span className="text-slate-200 text-[11px]">Dual Subtitles</span>
                            <input
                              type="checkbox"
                              checked={Boolean(settings?.dualSubtitlesEnabled)}
                              onChange={(e) =>
                                onUpdateSettings?.({ dualSubtitlesEnabled: e.target.checked })
                              }
                              className="w-3.5 h-3.5 accent-blue-500 cursor-pointer"
                            />
                          </label>
                        </div>
                      </div>

                      {/* TAB 3: AUDIO (Stream Audio Tracks, Night Mode, Audio Sync) */}
                      <div
                        role="tabpanel"
                        aria-labelledby="vtx-player-tab-audio"
                        hidden={tracksMenuTab !== 'audio'}
                      >
                        <div className="space-y-3">
                          {telemetry.audioTracks.length > 0 && (
                            <div className="space-y-1 pb-2.5 border-b border-white/10">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                Stream Audio Tracks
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

                          <div className="space-y-2.5">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Audio Tuning
                            </div>
                            <label className="flex items-center justify-between gap-2 cursor-pointer">
                              <span className="text-slate-200">Night Mode (Compressor)</span>
                              <input
                                type="checkbox"
                                checked={Boolean(settings?.audioNightMode)}
                                onChange={(e) => {
                                  onUpdateSettings?.({ audioNightMode: e.target.checked });
                                  showQuickFeedback(
                                    e.target.checked ? 'Audio Night Mode: ON' : 'Audio Night Mode: OFF'
                                  );
                                }}
                                className="w-3.5 h-3.5 accent-purple-500 cursor-pointer"
                              />
                            </label>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-slate-300">Audio Sync</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateSettings?.({
                                      audioDelayMs: Math.max(-500, (settings?.audioDelayMs || 0) - 50),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                                >
                                  -50ms
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onUpdateSettings?.({ audioDelayMs: 0 })}
                                  title="Click to reset audio sync"
                                  className="w-14 text-center font-mono text-[11px] text-slate-200 hover:text-white cursor-pointer"
                                >
                                  {(settings?.audioDelayMs || 0) > 0 ? '+' : ''}
                                  {settings?.audioDelayMs || 0}ms
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateSettings?.({
                                      audioDelayMs: Math.min(2000, (settings?.audioDelayMs || 0) + 50),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                                >
                                  +50ms
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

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

              {/* One-Click Engine Switchers (Embedded MPV / Pop-Out MPV / Web / VLC) */}
              {isEmbeddedMpv ? (
                <>
                  {onSwitchToWeb && (
                    <button
                      type="button"
                      onClick={onSwitchToWeb}
                      className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                      title="Switch back to built-in Web Player"
                    >
                      Web
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onFallbackToExternal('mpv', { forceExternalWindow: true })}
                    className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    title="Pop out stream into separate external MPV window"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Pop Out
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onFallbackToExternal('mpv')}
                  className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                  title="Play current stream in native MPV (4K HDR / HEVC / DTS)"
                >
                  <ExternalLink className="w-3 h-3" />
                  MPV
                </button>
              )}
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

              {/* Native Picture-in-Picture (PiP) */}
              {!isExternal && !isEmbeddedMpv && typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                <button
                  type="button"
                  onClick={async () => {
                    const v = videoRef.current;
                    if (!v) return;
                    try {
                      if (document.pictureInPictureElement) {
                        await document.exitPictureInPicture();
                      } else if (v.readyState >= 1) {
                        await v.requestPictureInPicture();
                      }
                    } catch {
                      // ignore if browser declines PiP before metadata
                    }
                  }}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                  title="Picture-in-Picture (Floating Video)"
                  aria-label="Picture in Picture"
                >
                  <PictureInPicture2 className="w-4 h-4" />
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
        ) : null
      )}

      {/* Fullscreen / Overlay Channel Drawer (C key) — stays inside fullscreen element */}
      {!isEmbeddedMpv && drawerOpen && channelsForDrawer.length > 0 && onSelectChannel && (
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
      {!isEmbeddedMpv && episodesDrawerOpen && hasSeriesEpisodes && media?.sourceSeries && onSelectEpisode && (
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
