import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  CircleDot,
  ExternalLink,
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
  SkipForward,
  Square,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CatalogItem,
  EpgProgram,
  OpenSubtitleSearchResult,
  SeriesEpisode,
} from '../shared/types/media';
import type {
  DetectedPlayersResult,
  EmbeddedMpvCutout,
  ExternalPlayerKind,
  PlaybackProgressRecord,
  StreamTelemetrySnapshot,
  UnsupportedCodecNotice,
} from '../shared/types/playback';
import type { AmbientGlowMode, AppSettings, AspectRatioMode } from '../shared/types/profile';
import {
  AMBIENT_CANVAS_HEIGHT,
  AMBIENT_CANVAS_WIDTH,
  getAmbientGpuCanvasConfig,
} from '../core/ambientGlow';
import { formatTimeSec, getDesktopBridge, type ActivePlaybackMedia } from '../core/desktopBridge';
import {
  addVodBookmark,
  computeSkipIntroState,
  findNextEpisode,
  getChannelVolume,
  getSeriesIntroSkipSec,
  listVodBookmarks,
  MAX_VOLUME_BOOST_PCT,
  removeVodBookmark,
  resolveAdjacentChannel,
  saveChannelVolume,
  saveSeriesIntroSkipSec,
  VOD_SPEED_OPTIONS,
  type VodBookmark,
} from '../core/cinemaHelpers';
import {
  ASPECT_RATIO_MODES,
  buildEmbeddedMpvSubtitleStyle,
  buildSubtitleCueStyle,
  buildVideoPictureFilter,
  cleanSubtitleTitle,
  extractSeasonEpisode,
  findActiveSubtitleText,
  getChannelAspectRatio,
  getPictureSettingsFromAppSettings,
  getSeriesTrackPrefs,
  matchPreferredTrack,
  normalizeLangCode,
  parseSubtitleCues,
  saveChannelAspectRatio,
  saveSeriesTrackPrefs,
  type LoadedExternalSubtitle,
} from '../core/subtitleEngine';
import { resolveKeymap } from '../core/systemTools';
import type { PlayerController } from '../core/playerController';
import {
  LiveZapBanner,
  PlayerChannelDrawer,
  PlayerEpisodesDrawer,
  SkipIntroPill,
  UpNextOverlayCard,
} from './player/PlayerDrawers';
import {
  PlayerBookmarksPopover,
  PlayerSleepPopover,
  PlayerSpeedPopover,
} from './player/PlayerQuickPopovers';
import { PlayerSubtitleOverlay } from './player/PlayerSubtitleOverlay';
import { PlayerTrackMenu, type PlayerTrackMenuTab } from './player/PlayerTrackMenu';
import { StreamHealthPopover, type StreamHealthSample } from './player/StreamHealthPopover';

export interface VideoStageProps {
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
  activeChannelEpg?: { now?: EpgProgram; next?: EpgProgram } | null;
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
  playbackEndedMediaId?: string;
  externalDroppedSubtitle?: {
    fileName: string;
    text: string;
    encoding: string;
    nonce: number;
  } | null;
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
  activeChannelEpg = null,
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
  playbackEndedMediaId = '',
  externalDroppedSubtitle = null,
  compact = false,
  miniMode = false,
  className = '',
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const mpvViewportRef = useRef<HTMLDivElement>(null);
  const ambientInnerCanvasRef = useRef<HTMLCanvasElement>(null);
  const ambientOuterCanvasRef = useRef<HTMLCanvasElement>(null);
  const [hasOpenDialog, setHasOpenDialog] = useState(false);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [showHealthGraph, setShowHealthGraph] = useState(false);
  const [healthSamples, setHealthSamples] = useState<StreamHealthSample[]>([]);
  const lastHealthSampleAtRef = useRef<number>(0);
  const lastDroppedSubNonceRef = useRef<number>(0);
  const [showTracksMenu, setShowTracksMenu] = useState(false);
  const [tracksMenuTab, setTracksMenuTab] = useState<PlayerTrackMenuTab>('subtitles');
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
  const zapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastZapMediaIdRef = useRef<string>('');
  const [zapBannerVisible, setZapBannerVisible] = useState(false);
  const lastEndedNonceRef = useRef<number>(playbackEndedNonce);
  const appliedSeriesTrackMemForIdRef = useRef<string>('');

  const isExternal = telemetry.engine === 'mpv' || telemetry.engine === 'vlc';
  const isEmbeddedMpv = telemetry.engine === 'mpv-embedded';
  const isLive = media?.kind === 'live' && !media?.isArchive;
  const isArchive = Boolean(media?.isArchive);
  const isVodOrSeries = Boolean(
    media && (media.kind === 'vod' || media.kind === 'series' || isArchive)
  );
  const ambientGlowMode: AmbientGlowMode =
    settings?.reduceMotion || miniMode || compact || !media || isExternal
      ? 'off'
      : settings?.ambientGlow || 'subtle';

  // Zero-readback GPU-accelerated Ambient Cinema Glow:
  // Blits video frames directly onto tiny 32x18 GPU canvases at ~5.5 FPS with zero getImageData()
  // and zero React re-renders (avoids 4K GPU->CPU readback stalls completely).
  useEffect(() => {
    const innerCanvas = ambientInnerCanvasRef.current;
    const outerCanvas = ambientOuterCanvasRef.current;
    const stageEl = stageRef.current;
    const cfg = getAmbientGpuCanvasConfig(ambientGlowMode);
    const winStats = window as unknown as {
      __vortixAmbientGlowStats?: {
        mode: AmbientGlowMode;
        active: boolean;
        engine: string;
        sampleCount: number;
        avgSampleMs: number;
        gpuZeroReadback: boolean;
      };
    };

    const clearCanvases = () => {
      if (innerCanvas) {
        innerCanvas.style.opacity = '0';
        innerCanvas.style.filter = 'none';
      }
      if (outerCanvas) {
        outerCanvas.style.opacity = '0';
        outerCanvas.style.filter = 'none';
      }
      if (stageEl) {
        stageEl.style.boxShadow = '';
        stageEl.style.borderColor = '';
      }
    };

    if (!cfg.active) {
      clearCanvases();
      winStats.__vortixAmbientGlowStats = {
        mode: 'off',
        active: false,
        engine: telemetry.engine,
        sampleCount: 0,
        avgSampleMs: 0,
        gpuZeroReadback: true,
      };
      return;
    }

    if (isEmbeddedMpv) {
      if (innerCanvas) innerCanvas.style.opacity = '0';
      if (outerCanvas) outerCanvas.style.opacity = '0';
      if (stageEl && !isFullscreen) {
        stageEl.style.boxShadow =
          ambientGlowMode === 'vivid'
            ? '0 0 38px -2px var(--accent-border), 0 0 76px -10px var(--accent-surface)'
            : '0 0 24px -4px var(--accent-border)';
        stageEl.style.borderColor = 'var(--accent-border)';
      } else if (stageEl) {
        stageEl.style.boxShadow = '';
        stageEl.style.borderColor = '';
      }
      winStats.__vortixAmbientGlowStats = {
        mode: ambientGlowMode,
        active: true,
        engine: 'mpv-embedded',
        sampleCount: 0,
        avgSampleMs: 0,
        gpuZeroReadback: true,
      };
      return;
    }

    if (stageEl) {
      stageEl.style.boxShadow = '';
      stageEl.style.borderColor = '';
    }

    const innerCtx = innerCanvas?.getContext('2d', { alpha: false }) ?? null;
    const outerCtx = outerCanvas?.getContext('2d', { alpha: false }) ?? null;
    if (!innerCtx) return;

    innerCtx.imageSmoothingEnabled = true;
    if (outerCtx) outerCtx.imageSmoothingEnabled = true;

    let sampleCount = 0;
    let totalSampleMs = 0;
    let paintedFirst = false;

    const blitFrame = () => {
      if (document.visibilityState !== 'visible') return;
      const video = videoRef.current;
      if (
        !video ||
        video.readyState < 2 ||
        video.videoWidth <= 0 ||
        video.videoHeight <= 0 ||
        video.paused
      ) {
        return;
      }
      const t0 = performance.now();
      try {
        innerCtx.globalAlpha = paintedFirst ? cfg.blendAlpha : 1;
        innerCtx.drawImage(video, 0, 0, AMBIENT_CANVAS_WIDTH, AMBIENT_CANVAS_HEIGHT);
        if (innerCanvas) {
          innerCanvas.style.filter = cfg.innerFilter;
          innerCanvas.style.opacity = String(cfg.innerOpacity);
        }
        if (outerCtx && outerCanvas && !isFullscreen) {
          outerCtx.globalAlpha = 1;
          outerCtx.drawImage(innerCanvas!, 0, 0, AMBIENT_CANVAS_WIDTH, AMBIENT_CANVAS_HEIGHT);
          outerCanvas.style.filter = cfg.outerFilter;
          outerCanvas.style.opacity = String(cfg.outerOpacity);
        } else if (outerCanvas) {
          outerCanvas.style.opacity = '0';
        }
        paintedFirst = true;
        const dt = performance.now() - t0;
        sampleCount += 1;
        totalSampleMs += dt;
        winStats.__vortixAmbientGlowStats = {
          mode: ambientGlowMode,
          active: true,
          engine: telemetry.engine,
          sampleCount,
          avgSampleMs: Math.round((totalSampleMs / sampleCount) * 1000) / 1000,
          gpuZeroReadback: true,
        };
      } catch {
        // Ignore transient decoder state errors
      }
    };

    // Fade out any previous channel's glow while the new stream buffers
    if (innerCanvas) innerCanvas.style.opacity = '0';
    if (outerCanvas) outerCanvas.style.opacity = '0';

    const video = videoRef.current;
    const onVideoReady = () => blitFrame();
    video?.addEventListener('playing', onVideoReady);
    video?.addEventListener('loadeddata', onVideoReady);

    blitFrame();
    const timerId = setInterval(blitFrame, 180);
    return () => {
      clearInterval(timerId);
      video?.removeEventListener('playing', onVideoReady);
      video?.removeEventListener('loadeddata', onVideoReady);
    };
  }, [ambientGlowMode, isEmbeddedMpv, isExternal, isFullscreen, telemetry.engine, media?.id]);

  const pictureSettings = useMemo(
    () => getPictureSettingsFromAppSettings(settings),
    [
      settings?.videoDeinterlace,
      settings?.videoHdrToneMapping,
      settings?.videoBrightness,
      settings?.videoContrast,
      settings?.videoSaturation,
    ]
  );
  const videoPictureFilter = useMemo(
    () => buildVideoPictureFilter(pictureSettings),
    [pictureSettings]
  );

  // Sync aspectRatio, subtitle delay, and live picture controls into PlayerController & Embedded MPV
  useEffect(() => {
    controller.configureRuntimePreferences({
      aspectMode,
      subDelaySec: subOffsetSec,
      picture: pictureSettings,
    });
  }, [controller, aspectMode, subOffsetSec, pictureSettings]);

  // Sync live subtitle styling into Embedded Native MPV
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

  // Restore remembered per-series embedded audio/subtitle track languages when tracks appear
  useEffect(() => {
    if (!media?.seriesId || !media.id) return;
    if (appliedSeriesTrackMemForIdRef.current === media.id) return;
    if (telemetry.audioTracks.length === 0 && telemetry.subtitleTracks.length === 0) return;
    const prefs = getSeriesTrackPrefs(media.seriesId);
    if (!prefs) return;
    appliedSeriesTrackMemForIdRef.current = media.id;

    if (prefs.audioLang) {
      const hitA = matchPreferredTrack(telemetry.audioTracks, prefs.audioLang);
      if (hitA && !hitA.selected) void controller.setAudioTrack(hitA.id);
    }
    if (prefs.subtitleLang === 'off') {
      void controller.setSubtitleTrack('no');
    } else if (prefs.subtitleLang) {
      const hitS = matchPreferredTrack(telemetry.subtitleTracks, prefs.subtitleLang);
      if (hitS && !hitS.selected) void controller.setSubtitleTrack(hitS.id);
    }
  }, [media?.id, media?.seriesId, telemetry.audioTracks, telemetry.subtitleTracks, controller]);

  // Track full-screen modal <dialog> so native Embedded MPV hides cleanly underneath Settings/EPG/Palette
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

  // Floating player popovers (Subtitles/Style/Picture/Audio, Speed, Bookmarks, Sleep) stay LIVE over
  // hardware MPV using Win32 DWM SetWindowRgn cutouts — only full modals or occlusion hide MPV!
  const shouldHideEmbeddedHwnd = Boolean(embeddedMpvOccluded || hasOpenDialog || !media);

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
      // Measure any active floating HTML overlays inside the stage so Win32 punches rounded live cutouts
      const cutouts: EmbeddedMpvCutout[] = [];
      const stageEl = stageRef.current;
      if (stageEl) {
        const overlays = stageEl.querySelectorAll<HTMLElement>('[data-mpv-overlay="true"]');
        overlays.forEach((ov) => {
          const ovRect = ov.getBoundingClientRect();
          const ix1 = Math.max(r.left, ovRect.left);
          const iy1 = Math.max(r.top, ovRect.top);
          const ix2 = Math.min(r.right, ovRect.right);
          const iy2 = Math.min(r.bottom, ovRect.bottom);
          if (ix2 - ix1 > 2 && iy2 - iy1 > 2) {
            const rawRad = parseFloat(window.getComputedStyle(ov).borderTopLeftRadius) || 0;
            const maxRad = Math.min(ovRect.width, ovRect.height) / 2;
            const radius = Math.max(0, Math.min(maxRad, rawRad));
            // Pass exact subpixel overlay geometry + border-radius so Win32 ExtCreateRegion
            // scales to physical pixels without pre-rounding drift.
            cutouts.push({
              x: ovRect.left,
              y: ovRect.top,
              width: ovRect.width,
              height: ovRect.height,
              radius,
            });
          }
        });
      }
      void bridge.embeddedMpv.setBounds({
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
        cutouts,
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
    const syncInterval = setInterval(pushBounds, 160);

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
    telemetry.paused,
    drawerOpen,
    episodesDrawerOpen,
    showTracksMenu,
    tracksMenuTab,
    showSpeedMenu,
    showBookmarksMenu,
    showSleepMenu,
    showHealthGraph,
    upNextRemainingSec,
    osdFeedback,
    zapBannerVisible,
    miniMode,
    compact,
  ]);

  const showQuickFeedback = (msg: string) => {
    setOsdFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setOsdFeedback(''), 2000);
  };

  const triggerZapBanner = (durationMs = 4000) => {
    setZapBannerVisible(true);
    if (zapTimerRef.current) clearTimeout(zapTimerRef.current);
    zapTimerRef.current = setTimeout(() => setZapBannerVisible(false), durationMs);
  };

  useEffect(() => {
    if (!isFullscreen || !isLive || miniMode || !media?.id) {
      setZapBannerVisible(false);
      if (zapTimerRef.current) clearTimeout(zapTimerRef.current);
      if (media?.id) lastZapMediaIdRef.current = media.id;
      return;
    }
    if (lastZapMediaIdRef.current && lastZapMediaIdRef.current !== media.id) {
      triggerZapBanner(4000);
    }
    lastZapMediaIdRef.current = media.id;
  }, [isFullscreen, isLive, miniMode, media?.id]);

  useEffect(
    () => () => {
      if (zapTimerRef.current) clearTimeout(zapTimerRef.current);
    },
    []
  );

  const applyVolumeLevel = (
    nextRaw: number,
    showOsd = false,
    opts?: { persistForChannel?: boolean }
  ) => {
    const next = Math.max(0, Math.min(MAX_VOLUME_BOOST_PCT, Math.round(nextRaw)));
    volumeRef.current = next;
    mutedRef.current = next === 0;
    setVolume(next);
    setMuted(next === 0);
    if (opts?.persistForChannel !== false) {
      const volKey = media?.channelKey || media?.id;
      if (volKey) saveChannelVolume(volKey, next);
    }
    void controller.setVolume(next, { showOsd });
    if (showOsd) {
      showQuickFeedback(
        next === 0 ? '🔇 Muted (0%)' : next > 100 ? `🔊 Boost ${next}%` : `🔊 Volume ${next}%`
      );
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
    showQuickFeedback(deltaSec < 0 ? `Time-Shift ${deltaSec}s` : `Time-Shift +${deltaSec}s`);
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
      setOsdVisible(true);
      if (fsNow) setWakeNonce((n) => n + 1);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Load media-scoped bookmarks, series preferences, sidecar subtitles, and optional online auto-fetch
  useEffect(() => {
    setShowSpeedMenu(false);
    setShowBookmarksMenu(false);
    setShowTracksMenu(false);
    setShowSleepMenu(false);
    setUpNextRemainingSec(null);
    setUpNextCancelledForId('');
    lastEndedNonceRef.current = playbackEndedNonce;
    setSkipIntroDismissedForId('');
    setPrimarySub(null);
    setSecondarySub(null);
    setOnlineSubResults([]);
    setOnlineSubErr('');
    appliedSeriesTrackMemForIdRef.current = '';

    const seriesPrefs = media?.seriesId ? getSeriesTrackPrefs(media.seriesId) : null;
    setSubOffsetSec(seriesPrefs?.subtitleOffsetSec ?? settings?.subtitleOffsetSec ?? 0);
    setOnlineSubQuery(cleanSubtitleTitle(media?.seriesTitle || media?.title || ''));
    const preferredLang =
      seriesPrefs?.subtitleLang && seriesPrefs.subtitleLang !== 'off'
        ? seriesPrefs.subtitleLang
        : settings?.preferredSubLang && settings.preferredSubLang !== 'off'
          ? settings.preferredSubLang
          : '';
    if (preferredLang) {
      setOnlineSubLang(preferredLang);
    }

    setAspectMode(
      getChannelAspectRatio(media?.channelKey || media?.id, settings?.defaultAspectRatio || 'fit')
    );
    // Restore per-channel remembered volume (0..200%); safely drop boost >100% back to 100% on unsaved channels
    const volKey = media?.channelKey || media?.id;
    if (volKey) {
      const savedVol = getChannelVolume(volKey);
      if (savedVol !== null) {
        applyVolumeLevel(savedVol, false, { persistForChannel: false });
      } else if (volumeRef.current > 100) {
        applyVolumeLevel(100, false, { persistForChannel: false });
      } else {
        void controller.setVolume(mutedRef.current ? 0 : volumeRef.current, { showOsd: false });
      }
    }
    setHealthSamples([]);
    lastHealthSampleAtRef.current = 0;
    setBookmarks(media?.id ? listVodBookmarks(media.id) : []);
    setSeriesIntroSec(
      media?.seriesId
        ? getSeriesIntroSkipSec(media.seriesId, settings?.defaultSkipIntroSec ?? 85)
        : settings?.defaultSkipIntroSec ?? 85
    );
    if (media?.seasonNum) {
      setEpisodeDrawerSeasonNum(media.seasonNum);
    }

    const bridge = getDesktopBridge();
    if (!bridge || !media) return;

    let cancelled = false;

    // 1. Auto-load sidecar .srt/.vtt/.ass when playing an offline downloaded movie or episode
    if (media.offlineDownloadId && bridge.downloads?.getSidecarSubtitle) {
      void bridge.downloads
        .getSidecarSubtitle(media.offlineDownloadId)
        .then((sub) => {
          if (cancelled || !sub?.text) return;
          const cues = parseSubtitleCues(sub.text);
          if (cues.length === 0) return;
          setPrimarySub({ label: sub.fileName, encoding: sub.encoding, cues });
          if (controller.getTelemetry().engine === 'mpv-embedded') {
            void bridge.subtitles.applyToEmbeddedMpv({
              text: sub.text,
              fileName: sub.fileName,
              slot: 'primary',
            });
          }
          showQuickFeedback(`Loaded offline subtitle: ${sub.fileName}`);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }

    // 2. Optional auto-fetch free keyless online subtitle on VOD/Series start (with smart SxxExx parsing)
    if (
      (media.kind === 'vod' || media.kind === 'series') &&
      (settings?.openSubtitlesAutoFetch ||
        (media.kind === 'series' && seriesPrefs?.subtitleLang && seriesPrefs.subtitleLang !== 'off'))
    ) {
      const parsedEp = extractSeasonEpisode(media.title);
      const effectiveSeason = media.seasonNum ?? parsedEp.seasonNum;
      const effectiveEpisode = media.episodeNum ?? parsedEp.episodeNum;
      const langToUse = preferredLang || 'en';
      void bridge.subtitles
        .searchOnline({
          query: cleanSubtitleTitle(media.seriesTitle || media.title),
          language: langToUse,
          tmdbId: media.tmdbId,
          imdbId: media.imdbId,
          kind: media.kind,
          seasonNum: effectiveSeason,
          episodeNum: effectiveEpisode,
          provider: settings?.openSubtitlesApiKey ? 'auto' : 'free',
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
    }

    return () => {
      cancelled = true;
    };
  }, [
    media?.id,
    media?.channelKey,
    media?.seriesId,
    media?.seasonNum,
    media?.episodeNum,
    media?.tmdbId,
    media?.imdbId,
    media?.title,
    media?.seriesTitle,
    media?.kind,
    media?.offlineDownloadId,
    settings?.defaultSkipIntroSec,
    settings?.defaultAspectRatio,
    settings?.subtitleOffsetSec,
    settings?.openSubtitlesAutoFetch,
    settings?.openSubtitlesApiKey,
    settings?.preferredSubLang,
    controller,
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

  // Collect rolling 30-sample telemetry history (~1 sample/sec) for Stream Health Graph
  useEffect(() => {
    if (!media?.id || telemetry.engine === 'none') return;
    const now = Date.now();
    if (now - lastHealthSampleAtRef.current < 850) return;
    lastHealthSampleAtRef.current = now;
    setHealthSamples((prev) => {
      const next: StreamHealthSample = {
        ts: now,
        bitrateKbps: telemetry.bitrateKbps || 0,
        bufferedSec: telemetry.bufferedSec || 0,
        fps: telemetry.fps || 0,
        droppedFrames: telemetry.droppedFrames || 0,
      };
      return prev.length >= 30 ? [...prev.slice(prev.length - 29), next] : [...prev, next];
    });
  }, [
    media?.id,
    telemetry.engine,
    telemetry.bitrateKbps,
    telemetry.bufferedSec,
    telemetry.fps,
    telemetry.droppedFrames,
    telemetry.positionSec,
  ]);

  // Apply drag-and-drop or sibling sidecar external subtitle file onto active media
  useEffect(() => {
    if (!externalDroppedSubtitle || !media?.id) return;
    if (externalDroppedSubtitle.nonce === lastDroppedSubNonceRef.current) return;
    lastDroppedSubNonceRef.current = externalDroppedSubtitle.nonce;
    const cues = parseSubtitleCues(externalDroppedSubtitle.text);
    if (cues.length === 0) return;
    setPrimarySub({
      label: externalDroppedSubtitle.fileName,
      encoding: externalDroppedSubtitle.encoding,
      cues,
    });
    const bridge = getDesktopBridge();
    if (bridge && controller.getTelemetry().engine === 'mpv-embedded') {
      void bridge.subtitles
        .applyToEmbeddedMpv({
          text: externalDroppedSubtitle.text,
          fileName: externalDroppedSubtitle.fileName,
          slot: 'primary',
        })
        .catch(() => undefined);
    }
    showQuickFeedback(
      `Loaded subtitle: ${externalDroppedSubtitle.fileName} (${cues.length} cues)`
    );
  }, [externalDroppedSubtitle, media?.id, controller]);

  const anyOverlayPinned =
    drawerOpen ||
    episodesDrawerOpen ||
    showTracksMenu ||
    showSpeedMenu ||
    showBookmarksMenu ||
    showSleepMenu ||
    showHealthGraph ||
    upNextRemainingSec !== null;

  const autoHideEnabled = Boolean(
    media && !isExternal && !miniMode && (settings?.osdTimeoutSec ?? 3) > 0
  );
  const osdTimeoutMs = Math.max(2, Math.min(15, settings?.osdTimeoutSec ?? 3)) * 1000;

  useEffect(() => {
    if (!autoHideEnabled || anyOverlayPinned || telemetry.paused) {
      setOsdVisible(true);
      return;
    }
    setOsdVisible(true);
    const tHide = setTimeout(() => setOsdVisible(false), osdTimeoutMs);
    return () => clearTimeout(tHide);
  }, [autoHideEnabled, anyOverlayPinned, telemetry.paused, wakeNonce, osdTimeoutMs, media?.id]);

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
    // Require telemetry to belong strictly to the active episode so stale end-of-episode
    // telemetry from Episode N never triggers Up Next immediately as Episode N+1 starts.
    const telemetryMatchesEpisode = telemetry.mediaId === media.id;
    const nearEnd =
      telemetryMatchesEpisode &&
      telemetry.durationSec > 120 &&
      telemetry.positionSec > 10 &&
      telemetry.positionSec < telemetry.durationSec &&
      telemetry.durationSec - telemetry.positionSec <= 20 &&
      !telemetry.paused;
    const endedNow =
      playbackEndedNonce !== lastEndedNonceRef.current &&
      (!playbackEndedMediaId || playbackEndedMediaId === media.id);
    if (playbackEndedNonce !== lastEndedNonceRef.current) {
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
    telemetry.mediaId,
    telemetry.durationSec,
    telemetry.positionSec,
    telemetry.paused,
    playbackEndedNonce,
    playbackEndedMediaId,
    countdownTotalSec,
    upNextRemainingSec,
  ]);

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
    if (media) saveChannelAspectRatio(media.channelKey || media.id, next);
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

  const stepLiveChannel = (delta: 1 | -1) => {
    if (!isLive || !onSelectChannel || channelsForDrawer.length === 0) return;
    const currentId = media?.sourceChannel?.id || media?.id || '';
    const target = resolveAdjacentChannel(channelsForDrawer, currentId, delta);
    if (!target) return;
    if (isFullscreen) {
      triggerZapBanner(4000);
    }
    onSelectChannel(target);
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

  // Keyboard shortcuts inside VideoStage
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isQuietZapKey =
        isLive && (e.key === 'PageUp' || e.key === 'PageDown' || e.key.toLowerCase() === 'i');
      if (autoHideEnabled && !isQuietZapKey) setWakeNonce((n) => n + 1);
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

      if (key === 'f') {
        e.preventDefault();
        void toggleFullscreen();
        return;
      }

      if (e.key === 'Backspace') {
        e.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        } else if (onBack) {
          onBack();
        }
        return;
      }

      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        adjustVolumeBy(e.key === 'ArrowUp' ? 5 : -5);
        return;
      }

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

      if (key === km.aspect) {
        e.preventDefault();
        cycleAspectRatio();
        return;
      }

      if (key === km.recall && isLive && previousLiveChannel && onRecallPreviousChannel) {
        e.preventDefault();
        if (isFullscreen) triggerZapBanner(4000);
        onRecallPreviousChannel();
        if (!isFullscreen) showQuickFeedback(`Recalled: ${previousLiveChannel.name}`);
        return;
      }

      if (isLive && (e.key === 'PageUp' || e.key === 'PageDown') && channelsForDrawer.length > 1) {
        e.preventDefault();
        stepLiveChannel(e.key === 'PageUp' ? 1 : -1);
        return;
      }

      if (isLive && isFullscreen && key === 'i') {
        e.preventDefault();
        triggerZapBanner(4000);
        return;
      }

      if (isLive && /^[0-9]$/.test(e.key) && channelsForDrawer.length > 0) {
        e.preventDefault();
        setNumJumpBuffer((prev) => {
          const next = (prev + e.key).slice(-4);
          if (numJumpTimerRef.current) clearTimeout(numJumpTimerRef.current);
          numJumpTimerRef.current = setTimeout(() => commitNumericChannelJump(next), 1400);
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

      if (/^[0-9]$/.test(e.key) && telemetry.durationSec > 10) {
        e.preventDefault();
        const pct = Number(e.key) * 10;
        const targetSec = Math.floor((telemetry.durationSec * pct) / 100);
        void controller.seek(targetSec);
        showQuickFeedback(`Jumped to ${pct}% · ${formatTimeSec(targetSec)}`);
        return;
      }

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
    onSelectChannel,
    numJumpBuffer,
    telemetry.durationSec,
    telemetry.paused,
    telemetry.playbackRate,
    telemetry.positionSec,
    settings?.keymap,
    controller,
    onBack,
  ]);

  // Wake auto-hidden controls when window regains focus
  useEffect(() => {
    if (!autoHideEnabled || !isEmbeddedMpv) return;
    const onWinFocus = () => setWakeNonce((n) => n + 1);
    window.addEventListener('focus', onWinFocus);
    return () => window.removeEventListener('focus', onWinFocus);
  }, [autoHideEnabled, isEmbeddedMpv]);

  // Receive forwarded input events from Embedded MPV IPC
  useEffect(() => {
    if (!isEmbeddedMpv || !media) return;
    const unsub = getDesktopBridge()?.embeddedMpv?.onInput?.((evt) => {
      if (evt.kind === 'mouse-move') {
        if (autoHideEnabled) setWakeNonce((n) => n + 1);
        return;
      }
      if (evt.kind === 'click') {
        if (autoHideEnabled) setWakeNonce((n) => n + 1);
        if (!document.fullscreenElement) {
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
        const isQuietZapKey =
          isLive &&
          (evt.key === 'PageUp' || evt.key === 'PageDown' || evt.key.toLowerCase() === 'i');
        if (autoHideEnabled && !isQuietZapKey) setWakeNonce((n) => n + 1);
        if (evt.key === 'PageUp' || evt.key === 'PageDown') {
          if (isLive && channelsForDrawer.length > 1) {
            stepLiveChannel(evt.key === 'PageUp' ? 1 : -1);
          }
          return;
        }
        if (evt.key.toLowerCase() === 'i' && isLive && document.fullscreenElement) {
          triggerZapBanner(4000);
          return;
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
    channelsForDrawer,
    onSelectChannel,
    controller,
    onBack,
  ]);

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!autoHideEnabled) return;
    const prev = lastPointerRef.current;
    if (prev && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) return;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    setWakeNonce((n) => n + 1);
  };

  const showChrome =
    !autoHideEnabled || osdVisible || anyOverlayPinned || telemetry.paused || isExternal;

  const filteredDrawerChannels = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    const list = q
      ? channelsForDrawer.filter((c) => c.name.toLowerCase().includes(q))
      : channelsForDrawer;
    return list.slice(0, 120);
  }, [channelsForDrawer, drawerQuery]);

  const skipIntroState = useMemo(() => {
    if (!media || media.kind !== 'series' || skipIntroDismissedForId === media.id || isExternal) {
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
      showQuickFeedback(
        `Secondary sub: ${loaded.fileName} (${loaded.encoding}, ${cues.length} cues)`
      );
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
      const useApiKey =
        onlineSubProvider === 'opensubtitles' && Boolean(settings?.openSubtitlesApiKey);
      const parsedEp = extractSeasonEpisode(media?.title || onlineSubQuery);
      const hits = await bridge.subtitles.searchOnline({
        query: onlineSubQuery.trim(),
        language: onlineSubLang && onlineSubLang !== 'all' ? onlineSubLang : undefined,
        tmdbId: media?.tmdbId,
        imdbId: media?.imdbId,
        kind: media?.kind === 'series' ? 'series' : 'vod',
        seasonNum: media?.seasonNum ?? parsedEp.seasonNum,
        episodeNum: media?.episodeNum ?? parsedEp.episodeNum,
        provider: useApiKey ? 'opensubtitles' : 'free',
      });
      setOnlineSubResults(hits);
      if (hits.length === 0) {
        setOnlineSubErr(
          'No matching subtitles found. Try simplifying the title or switching language to All.'
        );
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
        if (media?.seriesId && hit.language) {
          saveSeriesTrackPrefs(media.seriesId, { subtitleLang: normalizeLangCode(hit.language) });
        }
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
    media?.kind === 'series' &&
      media.sourceSeries &&
      media.seriesSeasons &&
      media.seriesSeasons.length > 0
  );
  const activeDrawerSeason = useMemo(() => {
    const seasons = media?.seriesSeasons || [];
    return seasons.find((s) => s.seasonNum === episodeDrawerSeasonNum) || seasons[0];
  }, [media?.seriesSeasons, episodeDrawerSeasonNum]);

  return (
    <div className="relative w-full h-full flex">
      <canvas
        ref={ambientOuterCanvasRef}
        width={AMBIENT_CANVAS_WIDTH}
        height={AMBIENT_CANVAS_HEIGHT}
        data-ambient-glow-outer="true"
        aria-hidden="true"
        className="absolute -inset-2.5 w-[calc(100%+20px)] h-[calc(100%+20px)] rounded-2xl pointer-events-none transition-opacity duration-500"
        style={{ opacity: 0, willChange: 'opacity' }}
      />
      <div
        ref={stageRef}
        data-fullscreen={isFullscreen ? 'true' : 'false'}
        data-osd-visible={showChrome ? 'true' : 'false'}
        data-embedded-mpv={isEmbeddedMpv ? 'true' : 'false'}
        data-ambient-glow={ambientGlowMode}
        onMouseMove={handleStageMouseMove}
        onMouseEnter={() => {
          if (autoHideEnabled) setWakeNonce((n) => n + 1);
        }}
        onMouseDown={() => {
          if (autoHideEnabled) setWakeNonce((n) => n + 1);
        }}
        className={`relative z-[1] w-full bg-black overflow-hidden flex flex-col justify-between group transition-[box-shadow,border-color] duration-500 ${
          isFullscreen
            ? showChrome
              ? 'h-full rounded-none border-0'
              : 'h-full rounded-none border-0 cursor-none'
            : 'h-full rounded-xl border border-white/10'
        } ${className}`}
      >
      {/* Top Overlay / Cinema Header */}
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
              <button
                type="button"
                onClick={() => setShowHealthGraph((v) => !v)}
                className={`hidden md:flex items-center gap-2 px-2.5 py-1 rounded-lg backdrop-blur-md text-[11px] font-mono text-slate-200 transition-colors cursor-pointer ${
                  showHealthGraph
                    ? 'bg-cyan-500/20 border border-cyan-400/50 text-white'
                    : 'bg-black/65 hover:bg-black/80 border border-white/15 hover:border-white/30'
                }`}
                title="Click to toggle Live Stream Health Graph"
                aria-label="Inspect Stream Health"
              >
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
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setShowTelemetry((v) => {
                  const next = !v;
                  if (!next) setShowHealthGraph(false);
                  return next;
                })
              }
              className="p-1.5 rounded-lg bg-black/55 hover:bg-black/80 border border-white/15 text-slate-200 cursor-pointer"
              title="Toggle Stream Telemetry HUD"
              aria-label="Toggle Stream Telemetry"
            >
              <Activity className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {showHealthGraph && telemetry.engine !== 'none' && media && !miniMode && !compact && (
        <StreamHealthPopover
          telemetry={telemetry}
          samples={healthSamples}
          onClose={() => setShowHealthGraph(false)}
        />
      )}

      {/* Middle Video Canvas Row */}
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
          <canvas
            ref={ambientInnerCanvasRef}
            width={AMBIENT_CANVAS_WIDTH}
            height={AMBIENT_CANVAS_HEIGHT}
            data-ambient-glow-backdrop="true"
            aria-hidden="true"
            className="absolute inset-0 w-full h-full scale-110 pointer-events-none transition-opacity duration-500"
            style={{ opacity: 0, willChange: 'opacity' }}
          />
          <video
            ref={videoRef}
            data-aspect-mode={aspectMode}
            style={videoPictureFilter ? { filter: videoPictureFilter } : undefined}
            className={`relative z-[1] ${videoAspectClass} bg-transparent ${isExternal || isEmbeddedMpv ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            playsInline
            onDoubleClick={(e) => {
              e.stopPropagation();
              void toggleFullscreen();
            }}
          />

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
                MPV Player
              </div>
              <p className="text-xs text-slate-500">
                {shouldHideEmbeddedHwnd
                  ? 'Video hidden while dialog is open · Audio active'
                  : 'Loading video…'}
              </p>
            </div>
          )}

          {!isExternal && !isEmbeddedMpv && (
            <PlayerSubtitleOverlay
              primaryText={activePrimaryCueText}
              secondaryText={activeSecondaryCueText}
              position={settings?.subtitlePosition}
              cueStyle={subtitleCueStyle}
            />
          )}

          {numJumpBuffer && (
            <div
              data-mpv-overlay="true"
              className="absolute top-14 right-4 z-30 overflow-hidden rounded-2xl bg-[#0a0f1d] p-[2px] shadow-2xl"
            >
              <div className="rounded-[14px] border border-white/15 bg-[#0f172a] px-4 py-2.5 text-right">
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
            </div>
          )}

          {!media && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2 pointer-events-none">
              <Play className="w-10 h-10 opacity-35" />
              <p className="text-sm font-medium text-slate-300">
                Select a channel, movie, or episode
              </p>
              <p className="text-xs text-slate-500">
                Shortcuts: Ctrl+K Search · ←/→ ±10s · ↑/↓ Volume · Space Play/Pause · G EPG · C Channels · E Episodes
              </p>
            </div>
          )}

          {osdFeedback && (
            <div
              data-mpv-overlay="true"
              className="absolute top-14 left-1/2 -translate-x-1/2 z-30 overflow-hidden rounded-full bg-[#0a0f1d] p-[2px] shadow-xl pointer-events-none"
            >
              <div className="rounded-full border border-white/15 bg-[#0f172a] px-3.5 py-1.5 text-xs font-semibold text-white">
                {osdFeedback}
              </div>
            </div>
          )}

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

        {/* Docked Side-by-Side Drawers for Embedded MPV */}
        {isEmbeddedMpv && drawerOpen && channelsForDrawer.length > 0 && onSelectChannel && (
          <PlayerChannelDrawer
            docked
            channels={filteredDrawerChannels}
            activeMediaId={media?.id}
            query={drawerQuery}
            onChangeQuery={setDrawerQuery}
            onSelectChannel={onSelectChannel}
            onClose={() => onToggleDrawer(false)}
          />
        )}
        {isEmbeddedMpv && episodesDrawerOpen && hasSeriesEpisodes && media?.sourceSeries && onSelectEpisode && (
          <PlayerEpisodesDrawer
            docked
            series={media.sourceSeries}
            seasons={media.seriesSeasons || []}
            activeSeason={activeDrawerSeason}
            activeMediaId={media.id}
            activeEpisodeId={media.currentEpisode?.id}
            progressByMediaId={progressByMediaId}
            onSelectSeasonNum={setEpisodeDrawerSeasonNum}
            onSelectEpisode={onSelectEpisode}
            onClose={() => onToggleEpisodesDrawer?.(false)}
          />
        )}
      </div>

      {isFullscreen && isLive && !miniMode && media && zapBannerVisible && !drawerOpen && (
        <LiveZapBanner
          channelName={media.sourceChannel?.name || media.title}
          channelNum={media.sourceChannel?.num}
          categoryName={media.sourceChannel?.categoryName}
          logo={media.logo || media.sourceChannel?.logo}
          epgNow={activeChannelEpg?.now}
          epgNext={activeChannelEpg?.next}
          clockFormat={settings?.clockFormat}
          liftedForControls={showChrome}
          canZap={channelsForDrawer.length > 1 && Boolean(onSelectChannel)}
          onZapPrev={() => stepLiveChannel(-1)}
          onZapNext={() => stepLiveChannel(1)}
        />
      )}

      {skipIntroState.visible && upNextRemainingSec === null && (
        <SkipIntroPill
          introSec={skipIntroState.introSec}
          onAdjust={adjustSeriesIntro}
          onSkip={handleSkipIntroNow}
        />
      )}

      {upNextRemainingSec !== null && nextEpisodeMatch && media?.sourceSeries && onSelectEpisode && (
        <UpNextOverlayCard
          remainingSec={upNextRemainingSec}
          totalSec={countdownTotalSec}
          seasonNum={nextEpisodeMatch.season.seasonNum}
          episodeNum={nextEpisodeMatch.episode.episodeNum}
          episodeTitle={nextEpisodeMatch.episode.title}
          onCancel={() => {
            setUpNextRemainingSec(null);
            setUpNextCancelledForId(media.id);
          }}
          onPlayNow={() => {
            const s = media.sourceSeries!;
            const ep = nextEpisodeMatch.episode;
            setUpNextRemainingSec(null);
            onSelectEpisode(s, ep);
          }}
        />
      )}

      {/* Bottom Transport Controls */}
      {media &&
        (miniMode && !isFullscreen ? (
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
                {muted || volume === 0 ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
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
                      if (document.pictureInPictureElement) await document.exitPictureInPicture();
                      else if (v.readyState >= 1) await v.requestPictureInPicture();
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
        ) : !isEmbeddedMpv || showChrome ? (
          <div
            className={
              isEmbeddedMpv
                ? 'relative z-20 shrink-0 px-3 py-2 bg-[#060913]/95 border-t border-white/10 space-y-1.5'
                : `absolute bottom-0 inset-x-0 z-20 p-2.5 pt-6 bg-gradient-to-t from-black/95 via-black/70 to-transparent space-y-1.5 transition-opacity duration-300 ${
                    showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 invisible pointer-events-none'
                  }`
            }
          >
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
                  {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={MAX_VOLUME_BOOST_PCT}
                  value={muted ? 0 : volume}
                  onChange={(e) => applyVolumeLevel(Number(e.target.value), false)}
                  className="w-24 h-1 cursor-pointer hidden sm:block"
                  title="Volume (drag past 100% for up to 200% Software Boost)"
                  aria-label="Volume"
                />
                <button
                  type="button"
                  onClick={() => applyVolumeLevel(100, true)}
                  className={`hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums cursor-pointer transition-colors ${
                    !muted && volume > 100
                      ? 'bg-amber-500/20 border border-amber-400/50 text-amber-300'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                  title={
                    !muted && volume > 100
                      ? `Boosted to ${volume}% (per-channel saved) — click to reset to 100%`
                      : 'Volume level (saved per channel) — click to reset to 100%'
                  }
                  aria-label="Reset volume to 100%"
                >
                  {muted ? '0%' : `${volume}%`}
                </button>
              </div>

              <div className="flex items-center gap-1.5 relative">
                {isVodOrSeries && !isExternal && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowSpeedMenu((v) => !v);
                        setShowBookmarksMenu(false);
                        setShowTracksMenu(false);
                        setShowSleepMenu(false);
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
                      <PlayerSpeedPopover
                        options={VOD_SPEED_OPTIONS}
                        currentSpeed={telemetry.playbackRate || 1}
                        onSelectSpeed={(spd) => {
                          const applied = controller.setPlaybackRate(spd);
                          setShowSpeedMenu(false);
                          showQuickFeedback(`Playback Speed: ${applied}x`);
                        }}
                      />
                    )}
                  </div>
                )}

                {isVodOrSeries && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowBookmarksMenu((v) => !v);
                        setShowSpeedMenu(false);
                        setShowTracksMenu(false);
                        setShowSleepMenu(false);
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
                      <PlayerBookmarksPopover
                        positionSec={telemetry.positionSec}
                        bookmarks={bookmarks}
                        onAdd={() => {
                          const updated = addVodBookmark(
                            media.id,
                            telemetry.positionSec,
                            `At ${formatTimeSec(telemetry.positionSec)}`
                          );
                          setBookmarks(updated);
                          showQuickFeedback(`Bookmarked ${formatTimeSec(telemetry.positionSec)}`);
                        }}
                        onJump={(sec) => {
                          void controller.seek(sec);
                          setShowBookmarksMenu(false);
                          showQuickFeedback(`Jumped to ${formatTimeSec(sec)}`);
                        }}
                        onRemove={(id) => setBookmarks(removeVodBookmark(media.id, id))}
                      />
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
                    <PlayerSleepPopover
                      options={SLEEP_TIMER_OPTIONS}
                      onSelectMinutes={(mins) => {
                        if (mins === 0) {
                          setSleepEndAtMs(null);
                          showQuickFeedback('Sleep Timer: Off');
                        } else {
                          setSleepEndAtMs(Date.now() + mins * 60_000);
                          showQuickFeedback(`Sleep Timer: ${mins} minutes`);
                        }
                        setShowSleepMenu(false);
                      }}
                    />
                  )}
                </div>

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
                      primarySub || settings?.audioNightMode || pictureSettings.deinterlace
                        ? 'bg-purple-500/25 border border-purple-400/50 text-purple-200'
                        : 'bg-white/10 hover:bg-white/20 text-slate-200'
                    }`}
                    title="Subtitles, Style, Picture & Audio"
                    aria-label="Audio and subtitle tracks"
                  >
                    <Subtitles className="w-4 h-4" />
                  </button>
                  {showTracksMenu && (
                    <PlayerTrackMenu
                      activeTab={tracksMenuTab}
                      onChangeTab={setTracksMenuTab}
                      settings={settings}
                      subtitleTracks={telemetry.subtitleTracks}
                      audioTracks={telemetry.audioTracks}
                      primarySub={primarySub}
                      secondarySub={secondarySub}
                      subOffsetSec={subOffsetSec}
                      subtitleCueStyle={subtitleCueStyle}
                      pictureSettings={pictureSettings}
                      isEmbeddedMpv={isEmbeddedMpv}
                      onlineSubQuery={onlineSubQuery}
                      onlineSubLang={onlineSubLang}
                      onlineSubProvider={onlineSubProvider}
                      onlineSubLoading={onlineSubLoading}
                      onlineSubErr={onlineSubErr}
                      onlineSubResults={onlineSubResults}
                      onSetOnlineSubQuery={setOnlineSubQuery}
                      onSetOnlineSubLang={setOnlineSubLang}
                      onSetOnlineSubProvider={setOnlineSubProvider}
                      onSearchOnlineSubtitles={handleSearchOpenSubtitles}
                      onApplyOnlineSubtitle={handleApplyOnlineSub}
                      onLoadLocalSubtitle={handleLoadLocalSubtitle}
                      onClearExternalSubtitles={() => {
                        setPrimarySub(null);
                        setSecondarySub(null);
                        if (isEmbeddedMpv) void controller.setSubtitleTrack('no');
                      }}
                      onChangeSubOffset={(nextOffset) => {
                        setSubOffsetSec(nextOffset);
                        if (media?.seriesId) {
                          saveSeriesTrackPrefs(media.seriesId, { subtitleOffsetSec: nextOffset });
                        }
                      }}
                      onSelectEmbeddedSubTrack={(trackId, tr) => {
                        void controller.setSubtitleTrack(trackId);
                        if (media?.seriesId) {
                          saveSeriesTrackPrefs(media.seriesId, {
                            subtitleLang:
                              trackId === 'no' ? 'off' : normalizeLangCode(tr?.lang || tr?.title),
                          });
                        }
                        setShowTracksMenu(false);
                      }}
                      onSelectAudioTrack={(trackId, tr) => {
                        void controller.setAudioTrack(trackId);
                        if (media?.seriesId && (tr?.lang || tr?.title)) {
                          saveSeriesTrackPrefs(media.seriesId, {
                            audioLang: normalizeLangCode(tr.lang || tr.title),
                          });
                        }
                        setShowTracksMenu(false);
                      }}
                      onUpdateSettings={onUpdateSettings}
                      onQuickFeedback={showQuickFeedback}
                    />
                  )}
                </div>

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

                {!isExternal &&
                  !isEmbeddedMpv &&
                  typeof document !== 'undefined' &&
                  document.pictureInPictureEnabled && (
                    <button
                      type="button"
                      onClick={async () => {
                        const v = videoRef.current;
                        if (!v) return;
                        try {
                          if (document.pictureInPictureElement) await document.exitPictureInPicture();
                          else if (v.readyState >= 1) await v.requestPictureInPicture();
                        } catch {
                          // ignore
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
        ) : null)}

      {/* Overlay Drawers for Web Player */}
      {!isEmbeddedMpv && drawerOpen && channelsForDrawer.length > 0 && onSelectChannel && (
        <PlayerChannelDrawer
          docked={false}
          channels={filteredDrawerChannels}
          activeMediaId={media?.id}
          query={drawerQuery}
          onChangeQuery={setDrawerQuery}
          onSelectChannel={onSelectChannel}
          onClose={() => onToggleDrawer(false)}
        />
      )}

      {!isEmbeddedMpv &&
        episodesDrawerOpen &&
        hasSeriesEpisodes &&
        media?.sourceSeries &&
        onSelectEpisode && (
          <PlayerEpisodesDrawer
            docked={false}
            series={media.sourceSeries}
            seasons={media.seriesSeasons || []}
            activeSeason={activeDrawerSeason}
            activeMediaId={media.id}
            activeEpisodeId={media.currentEpisode?.id}
            progressByMediaId={progressByMediaId}
            onSelectSeasonNum={setEpisodeDrawerSeasonNum}
            onSelectEpisode={onSelectEpisode}
            onClose={() => onToggleEpisodesDrawer?.(false)}
          />
        )}
      </div>
    </div>
  );
};
