import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Film } from 'lucide-react';
import type {
  CatalogCategory,
  CatalogItem,
  EpgChannelMapping,
  EpgProgram,
  RichMediaMetadata,
  SeriesEpisode,
  SeriesSeason,
} from './shared/types/media';
import type { EpgNowNextEntry } from './shared/types/ipc';
import type {
  DetectedPlayersResult,
  ExternalPlayerKind,
  PlaybackProgressRecord,
  StreamTelemetrySnapshot,
  UnsupportedCodecNotice,
} from './shared/types/playback';
import type {
  AppSettings,
  AutoUpdateStatus,
  FavoriteEntry,
  PortalAccountStatus,
  PortalProfile,
  WatchHistoryEntry,
} from './shared/types/profile';
import {
  applyLiveStreamFormatPreference,
  buildAlternateLiveFormatUrl,
  buildM3uCatchupUrl,
  getDesktopBridge,
  isItemLocked,
  type ActivePlaybackMedia,
  type AppNavTab,
  type SettingsTabId,
} from './core/desktopBridge';
import {
  addWatchlistRule,
  deleteWatchlistRule,
  getPlaylistAutoUpdateIntervalMs,
  isAutoRefreshDue,
  markAutoRefreshed,
  removeEpgReminder,
  removeScheduledDvrJob,
  toggleWatchlistRule,
} from './core/epgScheduler';
import { classifyDroppedFile } from './core/cinemaHelpers';
import { findBackupChannels, normalizeChannelTitleForBackup } from './core/liveFailover';
import { PlayerController, selectWebEngine } from './core/playerController';
import { isBackupOverdue, setPreferredClockFormat } from './core/systemTools';
import {
  createCustomList,
  deleteCustomList,
  getProfileLists,
  removeItemFromList,
  renameCustomList,
  toggleItemInList,
  WATCHLIST_ID,
  type LocalMediaList,
} from './core/watchlistStore';
import { applyDocumentLanguage, loadLocale, translate } from './i18n';
import { useAppKeyboardShortcuts } from './hooks/useAppKeyboardShortcuts';
import { useDownloadsAndDvr } from './hooks/useDownloadsAndDvr';
import { useEpgAutomation } from './hooks/useEpgAutomation';
import { useWindowsMediaControls } from './hooks/useWindowsMediaControls';
import { AddSourceModal } from './components/AddSourceModal';
import { AppOverlays } from './components/AppOverlays';
import { FloatingMiniPlayer } from './components/FloatingMiniPlayer';
import { HomeHubView } from './components/HomeHubView';
import { LiveTvWorkspace } from './components/LiveTvWorkspace';
import { PinLockDialog } from './components/PinLockDialog';
import { Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { VideoStage } from './components/VideoStage';

// Lazy-loaded heavy modals & secondary workspaces for fast startup and lean initial chunk,
// with zero-Suspense synchronous render once idle-preloaded (avoids React 19's ~300ms Suspense throttle)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyWithPreload<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>
) {
  let Resolved: T | null = null;
  let promise: Promise<{ default: T }> | null = null;
  const load = () => {
    if (!promise) {
      promise = loader().then((mod) => {
        Resolved = mod.default;
        return mod;
      });
    }
    return promise;
  };
  const LazyComp = lazy(load);
  return Object.assign(
    function PreloadableLazy(props: React.ComponentProps<T>) {
      return Resolved ? React.createElement(Resolved, props) : React.createElement(LazyComp, props);
    },
    { preload: load }
  );
}

const CommandPalette = lazyWithPreload(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const DownloadsDvrView = lazyWithPreload(() =>
  import('./components/DownloadsDvrView').then((m) => ({ default: m.DownloadsDvrView }))
);
const EpgGridModal = lazyWithPreload(() =>
  import('./components/EpgGridModal').then((m) => ({ default: m.EpgGridModal }))
);
const LibraryView = lazyWithPreload(() =>
  import('./components/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const MultiViewWorkspace = lazyWithPreload(() =>
  import('./components/MultiViewWorkspace').then((m) => ({ default: m.MultiViewWorkspace }))
);
const ProfilePickerModal = lazyWithPreload(() =>
  import('./components/ProfilePickerModal').then((m) => ({ default: m.ProfilePickerModal }))
);
const QuickCleanModal = lazyWithPreload(() =>
  import('./components/QuickCleanModal').then((m) => ({ default: m.QuickCleanModal }))
);
const SettingsModal = lazyWithPreload(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const VodSeriesBrowser = lazyWithPreload(() =>
  import('./components/VodSeriesBrowser').then((m) => ({ default: m.VodSeriesBrowser }))
);

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'blue',
  surfaceTheme: 'liquid-glass',
  uiScale: 100,
  uiFontSize: 'normal',
  uiEffectsMode: 'full',
  ambientGlow: 'subtle',
  posterDensity: 'comfortable',
  channelDensity: 'comfortable',
  showPosterTitles: true,
  stripChannelPrefixes: false,
  reduceMotion: false,
  language: 'en',
  streamFormat: 'auto',
  epgFuzzyEnabled: true,
  autoplayNextEpisode: true,
  nextEpisodeCountdownSec: 10,
  resumePromptEnabled: true,
  defaultSkipIntroSec: 85,
  startupMode: 'home',
  windowStartupMode: 'last',
  parentalEnabled: true,
  parentalPinSet: true,
};

const EMPTY_TELEMETRY: StreamTelemetrySnapshot = {
  engine: 'none',
  width: 0,
  height: 0,
  resolutionLabel: '',
  fps: 0,
  bitrateKbps: 0,
  droppedFrames: 0,
  totalFrames: 0,
  videoCodec: '',
  audioCodec: '',
  bufferedSec: 0,
  positionSec: 0,
  durationSec: 0,
  paused: true,
  playbackRate: 1,
  audioTracks: [],
  subtitleTracks: [],
};

function moveElementPreservingState(target: Element, node: Node): void {
  if (node.parentNode === target) return;
  const movableTarget = target as Element & {
    moveBefore?: (movedNode: Node, child: Node | null) => void;
  };
  if (typeof movableTarget.moveBefore === 'function' && node.isConnected && target.isConnected) {
    try {
      movableTarget.moveBefore(node, null);
      return;
    } catch {
      // Fallback to insertBefore if browser rejects cross-tree atomic move
    }
  }
  target.insertBefore(node, null);
}

interface VideoStageSlotProps {
  host: HTMLDivElement;
  parkingRef: React.RefObject<HTMLDivElement | null>;
  active: boolean;
}

const VideoStageSlot: React.FC<VideoStageSlotProps> = ({ host, parkingRef, active }) => {
  const slotRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!active) return;
    const target = slotRef.current;
    if (!target) return;
    moveElementPreservingState(target, host);
    return () => {
      const park = parkingRef.current;
      if (park && host.parentNode === target) {
        moveElementPreservingState(park, host);
      }
    };
  }, [active, host, parkingRef]);

  return <div ref={slotRef} className="w-full h-full flex" />;
};

interface TelemetryVideoStageProps
  extends Omit<React.ComponentProps<typeof VideoStage>, 'telemetry'> {
  subscribeTelemetry: (fn: (snap: StreamTelemetrySnapshot) => void) => () => void;
  initialTelemetry: StreamTelemetrySnapshot;
}

/**
 * Isolates high-frequency (500ms) playback telemetry updates away from root `App`
 * so Live TV channels, Sidebar, TitleBar, and modals perform zero re-renders during playback.
 */
const TelemetryVideoStage: React.FC<TelemetryVideoStageProps> = ({
  subscribeTelemetry,
  initialTelemetry,
  ...rest
}) => {
  const [telemetry, setTelemetry] = useState<StreamTelemetrySnapshot>(initialTelemetry);

  useEffect(() => subscribeTelemetry(setTelemetry), [subscribeTelemetry]);

  return <VideoStage {...rest} telemetry={telemetry} />;
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AppNavTab>('home');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [profiles, setProfiles] = useState<PortalProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState('');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [localeReadyRev, setLocaleReadyRev] = useState(0);

  const [livePreferredPlayer, setLivePreferredPlayer] = useState<'web' | ExternalPlayerKind>(() => {
    const saved = localStorage.getItem('vtx_live_preferred_player');
    return saved === 'mpv' || saved === 'vlc' ? saved : 'web';
  });
  const [preferredPlayer, setPreferredPlayer] = useState<'web' | ExternalPlayerKind>(() => {
    const saved = localStorage.getItem('vtx_preferred_player');
    return saved === 'mpv' || saved === 'vlc' ? saved : 'web';
  });
  const [detectedPlayers, setDetectedPlayers] = useState<DetectedPlayersResult | null>(null);

  // Catalog state (worker-backed pagination & counts for 300k+ mega-portals)
  const [categories, setCategories] = useState<{
    live: CatalogCategory[];
    vod: CatalogCategory[];
    series: CatalogCategory[];
  }>({ live: [], vod: [], series: [] });
  const [catalogCounts, setCatalogCounts] = useState<{
    live: number;
    vod: number;
    series: number;
  }>({ live: 0, vod: 0, series: 0 });
  const [liveChannels, setLiveChannels] = useState<CatalogItem[]>([]);
  const [liveTotalCount, setLiveTotalCount] = useState(0);
  const [liveFilter, setLiveFilter] = useState<{ categoryId: string; query: string }>({
    categoryId: '*',
    query: '',
  });
  const [vodItems, setVodItems] = useState<CatalogItem[]>([]);
  const [vodTotalCount, setVodTotalCount] = useState(0);
  const [vodQuery, setVodQuery] = useState<{
    categoryId: string;
    query: string;
    sortBy: 'default' | 'name' | 'rating';
    page: number;
  }>({ categoryId: '*', query: '', sortBy: 'default', page: 0 });
  const [seriesItems, setSeriesItems] = useState<CatalogItem[]>([]);
  const [seriesTotalCount, setSeriesTotalCount] = useState(0);
  const [homeSpotlight, setHomeSpotlight] = useState<{
    live: CatalogItem[];
    vod: CatalogItem[];
    series: CatalogItem[];
  }>({ live: [], vod: [], series: [] });
  const [seriesQuery, setSeriesQuery] = useState<{
    categoryId: string;
    query: string;
    sortBy: 'default' | 'name' | 'rating';
    page: number;
  }>({ categoryId: '*', query: '', sortBy: 'default', page: 0 });
  const [progressRecords, setProgressRecords] = useState<PlaybackProgressRecord[]>([]);
  const [favorites, setFavorites] = useState<FavoriteEntry[]>([]);
  const [localLists, setLocalLists] = useState<LocalMediaList[]>(() => getProfileLists('default'));
  const [history, setHistory] = useState<WatchHistoryEntry[]>([]);
  const triedBackupIdsRef = useRef<Set<string>>(new Set());
  const triedChannelLinkIdxRef = useRef<Set<number>>(new Set());
  const [offlineTheaterOpen, setOfflineTheaterOpen] = useState(false);
  const [parentalUnlocked, setParentalUnlocked] = useState(false);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pinTargetName, setPinTargetName] = useState('');
  const pendingAfterUnlockRef = useRef<(() => void) | null>(null);
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [addSourceEditProfile, setAddSourceEditProfile] = useState<PortalProfile | null>(null);
  const firstRunSourcePromptedRef = useRef(false);

  const VOD_PAGE_SIZE = 48;

  // EPG state
  const [nowNextByChannel, setNowNextByChannel] = useState<Record<string, EpgNowNextEntry>>({});
  const [epgMappings, setEpgMappings] = useState<EpgChannelMapping[]>([]);

  // Modals & Overlays
  const [epgGridOpen, setEpgGridOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('general');
  const [channelDrawerOpen, setChannelDrawerOpen] = useState(false);
  const [episodesDrawerOpen, setEpisodesDrawerOpen] = useState(false);
  const [vodExitWatchNonce, setVodExitWatchNonce] = useState(0);
  const [playbackEndedState, setPlaybackEndedState] = useState<{
    nonce: number;
    mediaId: string;
  }>({ nonce: 0, mediaId: '' });
  const [quickCleanKind, setQuickCleanKind] = useState<'live' | 'vod' | 'series' | null>(null);
  const [catalogPrefsRev, setCatalogPrefsRev] = useState(0);
  const [profilePickerOpen, setProfilePickerOpen] = useState(false);
  const [settingsEditProfile, setSettingsEditProfile] = useState<PortalProfile | null>(null);
  const [updaterStatus, setUpdaterStatus] = useState<AutoUpdateStatus | null>(null);
  const [updateBannerDismissedVer, setUpdateBannerDismissedVer] = useState<string>('');
  const startupModeHandledRef = useRef(false);
  const [accountStatusByProfile, setAccountStatusByProfile] = useState<
    Record<string, PortalAccountStatus>
  >({});
  const [mergedLiveChannels, setMergedLiveChannels] = useState<CatalogItem[] | null>(null);
  const [pendingMediaSelection, setPendingMediaSelection] = useState<{
    item: CatalogItem;
    autoPlay: boolean;
    nonce: number;
  } | null>(null);
  const [toast, setToast] = useState<string>('');

  // Playback state (telemetry is isolated inside TelemetryVideoStage to avoid 500ms root re-renders)
  const [activeMedia, setActiveMedia] = useState<ActivePlaybackMedia | null>(null);
  const [previousLiveChannel, setPreviousLiveChannel] = useState<CatalogItem | null>(null);
  const [unsupportedCodec, setUnsupportedCodec] = useState<UnsupportedCodecNotice | null>(null);
  const telemetryListenersRef = useRef<Set<(snap: StreamTelemetrySnapshot) => void>>(new Set());
  const subscribeTelemetry = useCallback((fn: (snap: StreamTelemetrySnapshot) => void) => {
    telemetryListenersRef.current.add(fn);
    return () => {
      telemetryListenersRef.current.delete(fn);
    };
  }, []);

  // Persistent non-VDOM host for VideoStage so moveBefore() reparents <video> without losing MSE/playback
  const videoHostEl = useMemo(() => {
    const el = document.createElement('div');
    el.className = 'w-full h-full flex';
    return el;
  }, []);
  const videoParkingRef = useRef<HTMLDivElement>(null);
  const loadedEpgKeysRef = useRef<Set<string>>(new Set());
  const activeProfileIdRef = useRef<string>('');

  useLayoutEffect(() => {
    const park = videoParkingRef.current;
    if (park && !videoHostEl.isConnected) {
      park.insertBefore(videoHostEl, null);
    }
  }, [videoHostEl]);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 3500);
  }, []);

  const refreshProgress = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const list = await bridge.playback.listProgress().catch(() => []);
    setProgressRecords(list);
  }, []);

  const activeMediaRef = useRef<ActivePlaybackMedia | null>(null);
  const telemetryRef = useRef<StreamTelemetrySnapshot>(EMPTY_TELEMETRY);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const profilesRef = useRef<PortalProfile[]>([]);
  const activeProfileRef = useRef<PortalProfile | null>(null);
  const detectedPlayersRef = useRef<DetectedPlayersResult | null>(null);
  const handlePlayChannelRef = useRef<
    | ((
        ch: CatalogItem,
        playerOverride?: 'web' | ExternalPlayerKind,
        opts?: { preserveTriedLinks?: boolean }
      ) => Promise<void>)
    | null
  >(null);
  const handlePlayEpisodeRef = useRef<
    | ((
        series: CatalogItem,
        episode: SeriesEpisode,
        resumeSec?: number,
        playerOverride?: 'web' | ExternalPlayerKind,
        meta?: RichMediaMetadata | null,
        seasons?: SeriesSeason[]
      ) => Promise<void>)
    | null
  >(null);
  const liveChannelsRef = useRef<CatalogItem[]>([]);
  const fileDragDepthRef = useRef<number>(0);
  const [isFileDragActive, setIsFileDragActive] = useState(false);
  const [externalDroppedSubtitle, setExternalDroppedSubtitle] = useState<{
    fileName: string;
    text: string;
    encoding: string;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('vtx_last_view_tab', activeTab);
    } catch {
      // ignore
    }
  }, [activeTab]);

  useEffect(() => {
    activeMediaRef.current = activeMedia;
  }, [activeMedia]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const sendTraktScrobble = useCallback(
    (action: 'start' | 'pause' | 'stop', mediaOverride?: ActivePlaybackMedia | null, pctOverride?: number) => {
      const bridge = getDesktopBridge();
      const s = settingsRef.current;
      const m = mediaOverride ?? activeMediaRef.current;
      if (!bridge || !s.traktScrobbleEnabled || !s.traktToken || !m || m.kind === 'live') {
        return;
      }
      const snap = telemetryRef.current;
      const pct =
        pctOverride ??
        (snap.durationSec > 0 ? Math.min(100, (snap.positionSec / snap.durationSec) * 100) : 0);
      void bridge.trakt
        .scrobble({
          action,
          kind: m.kind,
          title: m.seriesTitle || m.title,
          year: m.year,
          tmdbId: m.tmdbId,
          imdbId: m.imdbId,
          seasonNum: m.seasonNum,
          episodeNum: m.episodeNum,
          progressPct: pct,
        })
        .catch(() => undefined);
    },
    []
  );

  const controller = useMemo(
    () =>
      new PlayerController({
        callbacks: {
          onTelemetry: (snap) => {
            telemetryRef.current = snap;
            telemetryListenersRef.current.forEach((fn) => fn(snap));
          },
          onUnsupportedCodec: (notice) => {
            setUnsupportedCodec(notice);
            if (
              settingsRef.current.autoFallbackExternalMpv &&
              detectedPlayersRef.current?.mpv.found
            ) {
              const forceExternal = settingsRef.current.mpvWindowMode === 'external';
              showToast(
                `Unsupported codec (${notice.detectedCodecs.join('/')}) — switching to ${
                  forceExternal ? 'external MPV' : 'embedded native MPV'
                }…`
              );
              void controller
                .fallbackToExternal('mpv', { forceExternalWindow: forceExternal })
                .then(() => setUnsupportedCodec(null))
                .catch(() => undefined);
            }
          },
          onSilentAudioDetected: () => {
            if (detectedPlayersRef.current?.mpv.found) {
              const forceExternal = settingsRef.current.mpvWindowMode === 'external';
              showToast('Surround audio detected (AC-3/E-AC-3/DTS) — switching to built-in native MPV for audio…');
              void controller
                .fallbackToExternal('mpv', { forceExternalWindow: forceExternal })
                .then(() => {
                  setUnsupportedCodec(null);
                })
                .catch(() => undefined);
            }
          },
          onEnded: (info) => {
            void refreshProgress();
            const currentMedia = activeMediaRef.current;
            sendTraktScrobble('stop', currentMedia, info.eof ? 100 : undefined);

            // When user closes external VLC or external MPV during Live TV, automatically resume the channel in Web player
            if (
              (info.engine === 'vlc' || info.engine === 'mpv') &&
              currentMedia &&
              currentMedia.kind === 'live' &&
              !currentMedia.isArchive
            ) {
              const ch = currentMedia.sourceChannel;
              showToast(
                `${info.engine.toUpperCase()} closed — replaying "${currentMedia.title}" in Web player.`
              );
              if (ch && handlePlayChannelRef.current) {
                void handlePlayChannelRef.current(ch, 'web');
              } else {
                void controller.load({
                  proxyUrl: currentMedia.proxyUrl,
                  originalUrl: currentMedia.originalUrl,
                  mediaId: currentMedia.id,
                  title: currentMedia.title,
                  isLive: true,
                  drmMeta: currentMedia.drmMeta,
                });
              }
              return;
            }

            if (info.eof) {
              setPlaybackEndedState((prev) => ({
                nonce: prev.nonce + 1,
                mediaId: info.mediaId || currentMedia?.id || '',
              }));
              showToast('Playback finished.');
            }
          },
          onError: (err) => {
            showToast(err.message);
          },
          onStatus: (msg) => {
            showToast(msg);
          },
          onRequestNextChannelLink: async () => {
            const media = activeMediaRef.current;
            const channel = media?.sourceChannel;
            if (
              !channel?.cmds ||
              channel.cmds.length <= 1 ||
              media?.kind !== 'live' ||
              media.isArchive ||
              !handlePlayChannelRef.current
            ) {
              return false;
            }
            const nextIdx = channel.cmds.findIndex(
              (_lnk, idx) => !triedChannelLinkIdxRef.current.has(idx)
            );
            if (nextIdx === -1) {
              return false;
            }
            const prevCount = triedChannelLinkIdxRef.current.size;
            triedChannelLinkIdxRef.current.add(nextIdx);
            const nextLink = channel.cmds[nextIdx];
            showToast(
              `Link ${Math.max(1, prevCount)} failed — switching to Link ${nextIdx + 1}/${channel.cmds.length}…`
            );
            void handlePlayChannelRef.current(
              {
                ...channel,
                cmd: nextLink.cmd,
                drmMeta: nextLink.drmMeta,
              },
              'web',
              { preserveTriedLinks: true }
            );
            return true;
          },
          onRequestLiveFormatFallback: async ({ failedSource, failedEngine }) => {
            const bridge = getDesktopBridge();
            const media = activeMediaRef.current;
            const channel = media?.sourceChannel;
            if (!bridge || !media || media.kind !== 'live' || media.isArchive) {
              return null;
            }
            const targetProfile =
              (channel?.sourceProfileId
                ? profilesRef.current.find((p) => p.id === channel.sourceProfileId)
                : null) || activeProfileRef.current;
            const hasDrm = Boolean(
              failedSource.drmMeta &&
                (failedSource.drmMeta.drmType ||
                  failedSource.drmMeta.drmLicenseUrl ||
                  failedSource.drmMeta.clearKeyPair ||
                  (failedSource.drmMeta.clearKeys &&
                    Object.keys(failedSource.drmMeta.clearKeys).length > 0))
            );
            if (hasDrm) return null;

            const wantHls = failedEngine !== 'hls';
            let altUrl = '';
            if (targetProfile?.type === 'stalker' && channel?.cmd) {
              try {
                const created = await bridge.stalker.createLink(targetProfile, {
                  cmd: channel.cmd,
                  streamType: 'itv',
                  formatPreference: wantHls ? 'hls' : 'ts',
                  alternateFormat: true,
                  useTmpLink: true,
                });
                if (created.url && created.url !== failedSource.originalUrl) {
                  altUrl = created.url;
                }
              } catch {
                // fall through to URL-based swap
              }
            }
            if (!altUrl) {
              altUrl = buildAlternateLiveFormatUrl(failedSource.originalUrl || '', {
                xtreamStreamId: channel?.xtreamStreamId,
                hasDrm,
              });
            }
            if (!altUrl || altUrl === failedSource.originalUrl) {
              return null;
            }

            const proxyUrl = await bridge.playback.buildProxyUrl({
              url: altUrl,
              kind: 'stream',
              headers: failedSource.drmMeta?.streamHeaders,
              userAgent: failedSource.drmMeta?.userAgent || targetProfile?.userAgent,
              referer: targetProfile?.httpReferer,
              origin: targetProfile?.httpOrigin,
              magModel: targetProfile?.magModel,
              profileId: targetProfile?.id,
              portal: targetProfile?.portal,
              mac: targetProfile?.mac,
              cmd: channel?.cmd,
              streamType: 'itv',
              live: true,
            });
            const isAltHls =
              /\.m3u8(?:$|[?#])|[?&](?:output|type|extension|format)=m3u8(?:&|$)/i.test(altUrl);
            setActiveMedia((prev) =>
              prev && prev.id === media.id
                ? { ...prev, proxyUrl, originalUrl: altUrl }
                : prev
            );
            return {
              ...failedSource,
              proxyUrl,
              originalUrl: altUrl,
              preferredEngine: isAltHls ? 'hls' : 'mpegts',
            };
          },
          onRequestBackupChannelFailover: async ({ reason }) => {
            const bridge = getDesktopBridge();
            const media = activeMediaRef.current;
            const currentCh = media?.sourceChannel;
            const profId = activeProfileIdRef.current;
            if (
              !bridge ||
              !currentCh ||
              media?.kind !== 'live' ||
              media.isArchive ||
              settingsRef.current.liveBackupFailoverEnabled === false
            ) {
              return false;
            }
            triedBackupIdsRef.current.add(currentCh.id);
            const normQuery = normalizeChannelTitleForBackup(currentCh.name);
            let pool: CatalogItem[] = liveChannelsRef.current.slice();
            if (profId && normQuery.length >= 3) {
              const res = await bridge.catalog
                .search({
                  profileId: profId,
                  query: normQuery,
                  kinds: ['live'],
                  limit: 40,
                })
                .catch(() => ({ items: [] as CatalogItem[] }));
              pool = [...pool, ...(res.items || [])];
            }
            const backups = findBackupChannels(currentCh, pool, triedBackupIdsRef.current, 5);
            const nextBackup = backups.find(
              (b) => !isItemLocked(b, settingsRef.current, false)
            );
            if (!nextBackup || !handlePlayChannelRef.current) {
              return false;
            }
            triedBackupIdsRef.current.add(nextBackup.id);
            showToast(`Stream ${reason} — auto-switching to backup: ${nextBackup.name}`);
            void handlePlayChannelRef.current(nextBackup);
            return true;
          },
        },
      }),
    [refreshProgress, sendTraktScrobble, showToast]
  );

  // Sync Group 2 runtime audio effects, preferred track languages, and auto-reconnect into PlayerController
  useEffect(() => {
    controller.configureRuntimePreferences({
      autoReconnectEnabled: settings.autoReconnectEnabled !== false,
      liveBackupFailoverEnabled: settings.liveBackupFailoverEnabled !== false,
      preferredAudioLang: settings.preferredAudioLang || 'auto',
      preferredSubLang: settings.preferredSubLang || 'off',
      audioNightMode: Boolean(settings.audioNightMode),
      audioDelayMs: settings.audioDelayMs || 0,
    });
  }, [
    controller,
    settings.autoReconnectEnabled,
    settings.liveBackupFailoverEnabled,
    settings.preferredAudioLang,
    settings.preferredSubLang,
    settings.audioNightMode,
    settings.audioDelayMs,
  ]);

  useEffect(() => {
    return () => {
      void controller.destroy();
    };
  }, [controller]);

  // Apply Liquid Glass / Classic Dark surface, 7 VortixTV accent themes, Text Size, Effects Mode, Reduced Motion & Native UI Zoom
  useEffect(() => {
    const body = document.body;
    const classes = [
      `theme-${settings.theme || 'blue'}`,
      `surface-${settings.surfaceTheme || 'liquid-glass'}`,
      `font-${settings.uiFontSize || 'normal'}`,
      'effects-full',
    ];
    if (settings.reduceMotion) {
      classes.push('reduce-motion');
    }
    body.className = classes.join(' ');
    setPreferredClockFormat(settings.clockFormat || '24h');
    applyDocumentLanguage(settings.language);
    void loadLocale(settings.language).then(() => setLocaleReadyRev((r) => r + 1));

    const bridge = getDesktopBridge();
    const scalePct = Math.max(85, Math.min(150, Number(settings.uiScale) || 100));
    if (bridge?.window?.setZoomFactor) {
      void bridge.window.setZoomFactor(scalePct / 100).catch(() => undefined);
    }
  }, [
    settings.theme,
    settings.surfaceTheme,
    settings.uiFontSize,
    settings.reduceMotion,
    settings.uiScale,
    settings.language,
    settings.clockFormat,
  ]);

  const t = useCallback(
    (key: string, fallback?: string) => {
      void localeReadyRev;
      return translate(settings.language, key, fallback);
    },
    [settings.language, localeReadyRev]
  );

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) || null,
    [profiles, activeProfileId]
  );

  useEffect(() => {
    profilesRef.current = profiles;
    activeProfileRef.current = activeProfile;
  }, [profiles, activeProfile]);
  useEffect(() => {
    detectedPlayersRef.current = detectedPlayers;
  }, [detectedPlayers]);
  useEffect(() => {
    liveChannelsRef.current = liveChannels;
  }, [liveChannels]);

  const activeAccountStatus = activeProfileId ? accountStatusByProfile[activeProfileId] || null : null;

  // Fetch Portal Account Status (expiry date, active/max connections) on profile activation
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge || !activeProfile || activeProfile.type === 'm3u') return;
    const existing = accountStatusByProfile[activeProfile.id];
    if (existing && Date.now() - existing.checkedAt < 10 * 60_000) return;

    let cancelled = false;
    const run = async () => {
      try {
        if (activeProfile.type === 'xtream') {
          const auth = await bridge.xtream.authenticate(activeProfile);
          if (cancelled) return;
          setAccountStatusByProfile((prev) => ({
            ...prev,
            [activeProfile.id]: {
              profileId: activeProfile.id,
              provider: 'xtream',
              status: auth.status,
              expDate: auth.expDate,
              activeCons: auth.activeCons,
              maxConnections: auth.maxConnections,
              checkedAt: Date.now(),
            },
          }));
        } else if (activeProfile.type === 'stalker') {
          const auth = await bridge.stalker.authenticate(activeProfile);
          if (cancelled) return;
          setAccountStatusByProfile((prev) => ({
            ...prev,
            [activeProfile.id]: {
              profileId: activeProfile.id,
              provider: 'stalker',
              status: 'Active',
              expDate: auth.expiry,
              maxConnections: 1,
              checkedAt: Date.now(),
            },
          }));
        }
      } catch {
        // non-fatal status check
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeProfile, accountStatusByProfile]);

  // Merged Multi-Playlist Live View: combines indexed Live channels across all profiles when toggled ON
  useEffect(() => {
    if (!settings.mergedLivePlaylists || profiles.length < 2) {
      setMergedLiveChannels(null);
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let cancelled = false;
    const loadMerged = async () => {
      const combined: CatalogItem[] = [];
      for (const prof of profiles) {
        const page = await bridge.catalog
          .queryPage({
            profileId: prof.id,
            kind: 'live',
            offset: 0,
            limit: 1200,
          })
          .catch(() => ({ items: [] as CatalogItem[] }));
        for (const ch of page.items || []) {
          combined.push({
            ...ch,
            sourceProfileId: prof.id,
            sourceProfileName: prof.name,
          });
        }
      }
      if (!cancelled) {
        setMergedLiveChannels(combined);
      }
    };
    void loadMerged();
    return () => {
      cancelled = true;
    };
  }, [settings.mergedLivePlaylists, profiles]);

  const refreshDetectedPlayers = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const res = await bridge.detectPlayers().catch(() => null);
    if (res) setDetectedPlayers(res);
  }, []);

  const refreshMappingsAndNowNext = useCallback(
    async (profId: string, channels: CatalogItem[], offsetHours = 0, fuzzy = true) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const maps = await bridge.epg.getMappings(profId || undefined).catch(() => []);
      setEpgMappings(maps);

      if (channels.length === 0) {
        setNowNextByChannel({});
        return;
      }
      const batch = await bridge.epg
        .getNowNext({
          profileId: profId || undefined,
          channels: channels.slice(0, 1200).map((c) => ({
            channelKey: c.id,
            epgChannelId: c.epgChannelId,
            tvgName: c.tvgName,
            name: c.name,
          })),
          offsetHours,
          fuzzy,
        })
        .catch(() => []);

      const record: Record<string, EpgNowNextEntry> = {};
      for (const entry of batch) {
        record[entry.channelKey] = entry;
      }
      setNowNextByChannel(record);
    },
    []
  );

  const ensureProfileEpgLoaded = useCallback(
    async (
      prof: PortalProfile,
      channels: CatalogItem[],
      opts?: { extraUrls?: string[]; forceReload?: boolean }
    ) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const urls = Array.from(
        new Set(
          [prof.epgUrl, ...(prof.extraEpgUrls || []), ...(opts?.extraUrls || [])].filter(
            Boolean
          ) as string[]
        )
      );
      const hasPortalEpg =
        (prof.type === 'xtream' && Boolean(prof.xtreamUrl && prof.xtreamUser && prof.xtreamPass)) ||
        (prof.type === 'stalker' && Boolean(prof.portal && prof.mac));
      if (urls.length === 0 && !hasPortalEpg) return;

      const cacheKey = `${prof.id}|${hasPortalEpg ? prof.type : 'm3u'}|${urls.join(',')}`;
      if (!opts?.forceReload && !loadedEpgKeysRef.current.has(cacheKey)) {
        // Hydrate immediately from userData disk EPG cache before any network download
        const cached = await bridge.epg.loadCached(prof.id).catch(() => null);
        if (cached && cached.programCount > 0) {
          if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return;
          await refreshMappingsAndNowNext(
            prof.id,
            channels,
            prof.epgOffsetHours || 0,
            settings.epgFuzzyEnabled
          );
          const refreshMs = (settingsRef.current.epgRefreshHours ?? 12) * 3600_000;
          const isFresh =
            refreshMs === 0 || (cached.fetchedAt > 0 && Date.now() - cached.fetchedAt < refreshMs);
          if (isFresh) {
            loadedEpgKeysRef.current.add(cacheKey);
            return;
          }
        }
      }
      if (opts?.forceReload || !loadedEpgKeysRef.current.has(cacheKey)) {
        loadedEpgKeysRef.current.add(cacheKey);
        try {
          if (hasPortalEpg && bridge.epg.loadPortalEpg) {
            await bridge.epg.loadPortalEpg(prof);
          } else {
            await bridge.epg.loadXmltv({
              urls,
              profileId: prof.id,
              userAgent: prof.userAgent,
              referer: prof.httpReferer,
            });
          }
        } catch {
          loadedEpgKeysRef.current.delete(cacheKey);
          return;
        }
      }
      if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return;
      await refreshMappingsAndNowNext(
        prof.id,
        channels,
        prof.epgOffsetHours || 0,
        settings.epgFuzzyEnabled
      );
    },
    [refreshMappingsAndNowNext, settings.epgFuzzyEnabled]
  );

  const queryLiveFromWorker = useCallback(
    async (
      prof: PortalProfile,
      filter: { categoryId: string; query: string }
    ): Promise<CatalogItem[]> => {
      const bridge = getDesktopBridge();
      if (!bridge) return [];
      const q = filter.query.trim();
      if (q) {
        const res = await bridge.catalog
          .search({
            profileId: prof.id,
            query: q,
            kinds: ['live'],
            categoryId: filter.categoryId !== '*' ? filter.categoryId : undefined,
            limit: 200,
          })
          .catch(() => ({ items: [], total: 0, tookMs: 0 }));
        if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return [];
        setLiveChannels(res.items);
        setLiveTotalCount(res.total);
        return res.items;
      }
      const res = await bridge.catalog
        .queryPage({
          profileId: prof.id,
          kind: 'live',
          categoryId: filter.categoryId !== '*' ? filter.categoryId : undefined,
          offset: 0,
          limit: 2000,
        })
        .catch(() => ({ items: [], total: 0, offset: 0, limit: 2000 }));
      if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return [];
      setLiveChannels(res.items);
      setLiveTotalCount(res.total);
      await refreshMappingsAndNowNext(
        prof.id,
        res.items,
        prof.epgOffsetHours || 0,
        settings.epgFuzzyEnabled
      );
      return res.items;
    },
    [refreshMappingsAndNowNext, settings.epgFuzzyEnabled]
  );

  const queryVodOrSeries = useCallback(
    async (
      prof: PortalProfile,
      kind: 'vod' | 'series',
      qState: {
        categoryId: string;
        query: string;
        sortBy: 'default' | 'name' | 'rating';
        page: number;
      }
    ) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;

      // Stalker paginates VOD & Series directly from the portal server
      if (prof.type === 'stalker') {
        const res =
          kind === 'vod'
            ? await bridge.stalker
                .getVodItems(prof, {
                  categoryId: qState.categoryId,
                  page: qState.page + 1,
                  sortBy: qState.sortBy === 'name' ? 'name' : qState.sortBy === 'rating' ? 'rating' : 'added',
                  search: qState.query.trim() || undefined,
                })
                .catch(() => ({ items: [], total: 0 }))
            : await bridge.stalker
                .getSeriesItems(prof, {
                  categoryId: qState.categoryId,
                  page: qState.page + 1,
                  sortBy: qState.sortBy === 'name' ? 'name' : qState.sortBy === 'rating' ? 'rating' : 'added',
                  search: qState.query.trim() || undefined,
                })
                .catch(() => ({ items: [], total: 0 }));
        if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return;
        if (kind === 'vod') {
          setVodItems(res.items);
          setVodTotalCount(res.total);
          if (qState.categoryId === '*' && !qState.query.trim() && res.total > 0) {
            setCatalogCounts((prev) => ({ ...prev, vod: res.total }));
          }
        } else {
          setSeriesItems(res.items);
          setSeriesTotalCount(res.total);
          if (qState.categoryId === '*' && !qState.query.trim() && res.total > 0) {
            setCatalogCounts((prev) => ({ ...prev, series: res.total }));
          }
        }
        return res.items;
      }

      const trimmed = qState.query.trim();
      if (trimmed) {
        const res = await bridge.catalog
          .search({
            profileId: prof.id,
            query: trimmed,
            kinds: [kind],
            categoryId: qState.categoryId !== '*' ? qState.categoryId : undefined,
            offset: qState.page * VOD_PAGE_SIZE,
            limit: VOD_PAGE_SIZE,
          })
          .catch(() => ({ items: [], total: 0, tookMs: 0 }));
        if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return [];
        if (kind === 'vod') {
          setVodItems(res.items);
          setVodTotalCount(res.total);
        } else {
          setSeriesItems(res.items);
          setSeriesTotalCount(res.total);
        }
        return res.items;
      }

      const res = await bridge.catalog
        .queryPage({
          profileId: prof.id,
          kind,
          categoryId: qState.categoryId !== '*' ? qState.categoryId : undefined,
          offset: qState.page * VOD_PAGE_SIZE,
          limit: VOD_PAGE_SIZE,
          sortBy: qState.sortBy,
        })
        .catch(() => ({ items: [], total: 0, offset: 0, limit: VOD_PAGE_SIZE }));
      if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return [];
      if (kind === 'vod') {
        setVodItems(res.items);
        setVodTotalCount(res.total);
      } else {
        setSeriesItems(res.items);
        setSeriesTotalCount(res.total);
      }
      return res.items;
    },
    []
  );

  const loadCachedCatalogFromWorker = useCallback(
    async (prof: PortalProfile): Promise<boolean> => {
      const bridge = getDesktopBridge();
      if (!bridge) return false;
      const stats = await bridge.catalog.getStats(prof.id).catch(() => null);
      if (!stats) return false;
      if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return false;
      const hasCached = stats.counts.live + stats.counts.vod + stats.counts.series > 0;
      setCategories(stats.categories);
      setCatalogCounts(stats.counts);
      const resetLive = { categoryId: '*', query: '' };
      const resetMedia = { categoryId: '*', query: '', sortBy: 'default' as const, page: 0 };
      setLiveFilter(resetLive);
      setVodQuery(resetMedia);
      setSeriesQuery(resetMedia);
      const [liveItems, vodSpot, seriesSpot] = await Promise.all([
        queryLiveFromWorker(prof, resetLive),
        queryVodOrSeries(prof, 'vod', resetMedia),
        queryVodOrSeries(prof, 'series', resetMedia),
      ]);
      if (activeProfileIdRef.current && activeProfileIdRef.current !== prof.id) return false;
      setHomeSpotlight({
        live: liveItems.slice(0, 30),
        vod: (vodSpot || []).slice(0, 24),
        series: (seriesSpot || []).slice(0, 24),
      });
      const hasPortalEpg =
        (prof.type === 'xtream' && Boolean(prof.xtreamUrl && prof.xtreamUser && prof.xtreamPass)) ||
        (prof.type === 'stalker' && Boolean(prof.portal && prof.mac));
      if (
        hasCached &&
        (hasPortalEpg || prof.epgUrl || (prof.extraEpgUrls && prof.extraEpgUrls.length > 0))
      ) {
        void ensureProfileEpgLoaded(prof, liveItems);
      }
      return hasCached;
    },
    [ensureProfileEpgLoaded, queryLiveFromWorker, queryVodOrSeries]
  );

  const syncProfileCatalog = useCallback(
    async (prof: PortalProfile) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      showToast(`Syncing ${prof.name}…`);
      try {
        if (prof.type === 'm3u' && prof.m3uUrl) {
          const isHttp = /^https?:\/\//i.test(prof.m3uUrl);
          const parsed = await bridge.m3u.fetchAndParse({
            url: isHttp ? prof.m3uUrl : undefined,
            filePath: !isHttp ? prof.m3uUrl : undefined,
            userAgent: prof.userAgent,
            referer: prof.httpReferer,
            origin: prof.httpOrigin,
            profileId: prof.id,
            indexAfterParse: true,
          });
          setCategories({
            live: parsed.categories.filter((c) => c.kind === 'live'),
            vod: parsed.categories.filter((c) => c.kind === 'vod'),
            series: parsed.categories.filter((c) => c.kind === 'series'),
          });
          setCatalogCounts({
            live: parsed.live.length,
            vod: parsed.vod.length,
            series: parsed.series.length,
          });
          await loadCachedCatalogFromWorker(prof);
          await ensureProfileEpgLoaded(prof, parsed.live.slice(0, 1200), {
            extraUrls: parsed.epgUrls,
            forceReload: true,
          });
          showToast(
            `Loaded ${parsed.live.length} live, ${parsed.vod.length} movies, ${parsed.series.length} series.`
          );
        } else if (prof.type === 'xtream') {
          await bridge.xtream.authenticate(prof);
          const [liveRes, vodRes, serRes] = await Promise.all([
            bridge.xtream.syncCatalogToIndex(prof, 'live'),
            bridge.xtream.syncCatalogToIndex(prof, 'vod'),
            bridge.xtream.syncCatalogToIndex(prof, 'series'),
          ]);
          await loadCachedCatalogFromWorker(prof);
          showToast(
            `Indexed ${liveRes.indexed.toLocaleString()} live, ${vodRes.indexed.toLocaleString()} movies, ${serRes.indexed.toLocaleString()} series.`
          );
        } else if (prof.type === 'stalker') {
          await bridge.stalker.authenticate(prof);
          const [genres, channelsRes, vodCats, vodRes, serCats, serRes] = await Promise.all([
            bridge.stalker.getGenres(prof),
            bridge.stalker.getChannels(prof, { forceAll: true }),
            bridge.stalker.getVodCategories(prof).catch(() => []),
            bridge.stalker.getVodItems(prof, { page: 1 }).catch(() => ({ items: [], total: 0 })),
            bridge.stalker.getSeriesCategories(prof).catch(() => []),
            bridge.stalker.getSeriesItems(prof, { page: 1 }).catch(() => ({ items: [], total: 0 })),
          ]);
          await Promise.all([
            bridge.catalog.indexItems({
              profileId: prof.id,
              kind: 'live',
              items: channelsRes.items,
              categories: genres,
            }),
            bridge.catalog.indexItems({
              profileId: prof.id,
              kind: 'vod',
              items: vodRes.items,
              categories: vodCats,
            }),
            bridge.catalog.indexItems({
              profileId: prof.id,
              kind: 'series',
              items: serRes.items,
              categories: serCats,
            }),
          ]);
          setCategories({ live: genres, vod: vodCats, series: serCats });
          setCatalogCounts({
            live: channelsRes.items.length,
            vod: vodRes.total,
            series: serRes.total,
          });
          await loadCachedCatalogFromWorker(prof);
          showToast(
            `Connected Stalker (${channelsRes.items.length.toLocaleString()} live channels).`
          );
        }
      } catch (err) {
        showToast(`Sync error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [ensureProfileEpgLoaded, loadCachedCatalogFromWorker, showToast]
  );

  // Initial Electron bootstrap
  const loadAppState = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const [profData, savedSettings] = await Promise.all([
      bridge.profiles.list(),
      bridge.profiles.getSettings(),
    ]);
    setProfiles(profData.profiles);
    activeProfileIdRef.current = profData.activeProfileId;
    setActiveProfileId(profData.activeProfileId);
    setSettings(savedSettings);
    await Promise.all([refreshDetectedPlayers(), refreshProgress()]);

    const active = profData.profiles.find((p) => p.id === profData.activeProfileId);
    if (!firstRunSourcePromptedRef.current) {
      firstRunSourcePromptedRef.current = true;
      if (profData.profiles.length === 0) {
        setAddSourceEditProfile(null);
        setAddSourceOpen(true);
      }
    }
    if (active) {
      const [favList, histList] = await Promise.all([
        bridge.favorites.list(active.id).catch(() => []),
        bridge.history.list(active.id).catch(() => []),
      ]);
      setFavorites(favList);
      setLocalLists(getProfileLists(active.id));
      setHistory(histList);
      const hasCached = await loadCachedCatalogFromWorker(active);
      if (
        !hasCached ||
        savedSettings.playlistAutoUpdate === 'startup' ||
        isAutoRefreshDue(
          `playlist_${active.id}`,
          getPlaylistAutoUpdateIntervalMs(savedSettings.playlistAutoUpdate)
        )
      ) {
        await syncProfileCatalog(active);
        markAutoRefreshed(`playlist_${active.id}`);
      }

      if (!startupModeHandledRef.current) {
        startupModeHandledRef.current = true;
        if (savedSettings.startupMode === 'home' || !savedSettings.startupMode) {
          setActiveTab('home');
        } else if (savedSettings.startupMode === 'live') {
          setActiveTab('live');
        } else if (savedSettings.startupMode === 'last-view') {
          try {
            const lastTab = localStorage.getItem('vtx_last_view_tab') as AppNavTab | null;
            if (
              lastTab &&
              ['home', 'live', 'vod', 'series', 'multiview', 'favorites', 'history', 'downloads'].includes(
                lastTab
              )
            ) {
              setActiveTab(lastTab);
            }
          } catch {
            // ignore
          }
        } else if (savedSettings.startupMode === 'favorites') {
          setActiveTab('favorites');
        } else if (savedSettings.startupMode === 'profile-picker' && profData.profiles.length > 0) {
          setProfilePickerOpen(true);
        } else if (savedSettings.startupMode === 'resume-last') {
          const lastLive = histList.find((h) => h.kind === 'live' && h.item);
          if (lastLive?.item) {
            setPendingMediaSelection({ item: lastLive.item, autoPlay: true, nonce: Date.now() });
          } else {
            setActiveTab('live');
          }
        }
        if (isBackupOverdue(savedSettings)) {
          showToast('Backup reminder: export a fresh JSON backup in Settings → Backup & System.');
        }
      }
    }
  }, [loadCachedCatalogFromWorker, refreshDetectedPlayers, refreshProgress, showToast, syncProfileCatalog]);

  // Subscribe to In-App Auto-Updater status stream
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    void bridge.updater.getStatus().then(setUpdaterStatus).catch(() => undefined);
    return bridge.updater.onStatusChanged((st) => {
      setUpdaterStatus(st);
      if (st.state === 'available' && st.availableVersion) {
        showToast(`Update v${st.availableVersion} is available in Settings → System & Tools.`);
      } else if (st.state === 'downloaded' && st.availableVersion) {
        showToast(`v${st.availableVersion} ready to install! Restart from Settings → System & Tools.`);
      }
    });
  }, [showToast]);

  useEffect(() => {
    void loadAppState();
  }, [loadAppState]);

  // Handle OS file-associated .m3u/.m3u8 opened via double-click
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    return bridge.app.onOpenPlaylistFile(async (filePath) => {
      const name = filePath.split(/[\\/]/).pop() || 'Opened Playlist';
      const prof: PortalProfile = {
        id: `prof_file_${Date.now()}`,
        name,
        type: 'm3u',
        m3uUrl: filePath,
      };
      await bridge.profiles.save(prof);
      await bridge.profiles.setActive(prof.id);
      await loadAppState();
      await syncProfileCatalog(prof);
    });
  }, [loadAppState, syncProfileCatalog]);

  // After initial paint settles, preload lazy chunks in idle background
  // so startup stays lean (342 kB entry) while first click on any modal/view opens synchronously (<30ms)
  useEffect(() => {
    const warm = () => {
      void SettingsModal.preload();
      void CommandPalette.preload();
      void QuickCleanModal.preload();
      void DownloadsDvrView.preload();
      void EpgGridModal.preload();
      void ProfilePickerModal.preload();
      void VodSeriesBrowser.preload();
      void LibraryView.preload();
      void MultiViewWorkspace.preload();
    };
    const timer = setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(warm, { timeout: 1500 });
      } else {
        warm();
      }
    }, 900);
    return () => clearTimeout(timer);
  }, []);

  useAppKeyboardShortcuts({
    settingsRef,
    activeMediaRef,
    settingsOpen,
    commandPaletteOpen,
    profilePickerOpen,
    setSettings,
    setCommandPaletteOpen,
    setEpgGridOpen,
    setChannelDrawerOpen,
    setEpisodesDrawerOpen,
    setActiveTab,
    showToast,
  });

  const startPlayback = useCallback(
    async (
      media: ActivePlaybackMedia,
      playerChoice?: 'web' | ExternalPlayerKind,
      opts?: { allowHtml5?: boolean }
    ) => {
      const resolvedChoice: 'web' | ExternalPlayerKind =
        playerChoice ?? (media.kind === 'live' ? livePreferredPlayer : preferredPlayer);
      setUnsupportedCodec(null);
      setActiveMedia(media);
      try {
        const sourceInput = {
          proxyUrl: media.proxyUrl,
          originalUrl: media.originalUrl,
          mediaId: media.id,
          title: media.title,
          isLive: media.kind === 'live' && !media.isArchive,
          resumeSec: media.resumeSec,
          drmMeta: media.drmMeta,
        };
        const wouldUseHtml5 = selectWebEngine(sourceInput) === 'html5';
        const knownUnsupportedVodAudio = Boolean(
          media.audioCodec &&
            /\b(?:ac-?3|ec-?3|eac-?3|dts[ce+]?|truehd|mlp|dca)\b/i.test(media.audioCodec)
        );
        const canUseBuiltInMpv =
          Boolean(detectedPlayersRef.current?.mpv.found) &&
          (settings.mpvWindowMode || 'embedded') === 'embedded';

        if (resolvedChoice === 'mpv' && (settings.mpvWindowMode || 'embedded') === 'embedded') {
          await controller.loadEmbeddedMpv(sourceInput);
        } else if (resolvedChoice === 'mpv' || resolvedChoice === 'vlc') {
          await controller.launchExternal({
            player: resolvedChoice,
            proxyUrl: media.proxyUrl,
            mediaId: media.id,
            title: media.title,
            resumeSec: media.kind === 'live' ? 0 : media.resumeSec,
          });
        } else if (wouldUseHtml5 && knownUnsupportedVodAudio && canUseBuiltInMpv && !opts?.allowHtml5) {
          // Only route VODs whose audio codec is AC-3 / E-AC-3 / DTS / TrueHD straight to built-in native MPV;
          // AAC/MP3/Opus and unknown VODs start in HTML5 (with automatic silent-audio handoff if AC-3/DTS is found).
          await controller.loadEmbeddedMpv(sourceInput);
        } else {
          await controller.load(sourceInput);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [controller, livePreferredPlayer, preferredPlayer, settings.mpvWindowMode, showToast]
  );

  const resolveStreamToProxy = useCallback(
    async (
      rawUrl: string,
      item: {
        drmMeta?: CatalogItem['drmMeta'];
        isLive?: boolean;
        cmd?: string;
        streamType?: 'itv' | 'vod' | 'series';
        seriesNum?: number;
        multiView?: boolean;
        profileOverride?: PortalProfile;
        xtreamStreamId?: string;
      }
    ) => {
      const bridge = getDesktopBridge();
      const targetProfile = item.profileOverride || activeProfile;
      let finalUrl = rawUrl;
      if (bridge && targetProfile?.type === 'stalker' && item.cmd) {
        const created = await bridge.stalker.createLink(targetProfile, {
          cmd: item.cmd,
          streamType: item.streamType || (item.isLive ? 'itv' : 'vod'),
          seriesNum: item.seriesNum,
          formatPreference: settings.streamFormat,
        });
        finalUrl = created.url;
      } else if (item.isLive) {
        finalUrl = applyLiveStreamFormatPreference(finalUrl, settings.streamFormat, {
          isVod: false,
          hasDrm: Boolean(
            item.drmMeta &&
              (item.drmMeta.drmType ||
                item.drmMeta.drmLicenseUrl ||
                item.drmMeta.clearKeyPair ||
                (item.drmMeta.clearKeys && Object.keys(item.drmMeta.clearKeys).length > 0))
          ),
          xtreamStreamId: item.xtreamStreamId,
        });
      }
      if (!bridge) return { proxyUrl: finalUrl, originalUrl: finalUrl };
      const isDashOrDrm =
        item.drmMeta?.manifestType === 'mpd' ||
        /\.mpd(?:$|[?#])/i.test(finalUrl) ||
        Boolean(
          item.drmMeta &&
            (item.drmMeta.drmType ||
              item.drmMeta.drmLicenseUrl ||
              item.drmMeta.clearKeyPair ||
              (item.drmMeta.clearKeys && Object.keys(item.drmMeta.clearKeys).length > 0))
        );
      const proxyUrl = await bridge.playback.buildProxyUrl({
        url: finalUrl,
        kind: isDashOrDrm ? 'dash' : 'stream',
        headers: item.drmMeta?.streamHeaders,
        userAgent: item.drmMeta?.userAgent || targetProfile?.userAgent,
        referer: targetProfile?.httpReferer,
        origin: targetProfile?.httpOrigin,
        magModel: targetProfile?.magModel,
        profileId: targetProfile?.id,
        portal: targetProfile?.portal,
        mac: targetProfile?.mac,
        cmd: item.cmd,
        streamType: item.streamType,
        live: item.isLive,
        multiView: item.multiView,
      });
      return { proxyUrl, originalUrl: finalUrl };
    },
    [activeProfile, settings.streamFormat]
  );

  const favoriteIdSet = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);
  const favoriteLiveItems = useMemo(
    () => favorites.filter((f) => f.kind === 'live').map((f) => f.item),
    [favorites]
  );
  const favoriteVodItems = useMemo(
    () => favorites.filter((f) => f.kind === 'vod').map((f) => f.item),
    [favorites]
  );
  const favoriteSeriesItems = useMemo(
    () => favorites.filter((f) => f.kind === 'series').map((f) => f.item),
    [favorites]
  );

  const handleToggleFavorite = useCallback(
    async (item: CatalogItem) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      const res = await bridge.favorites.toggle({
        id: item.id,
        profileId: pid,
        kind: item.kind,
        item,
      });
      setFavorites(res.favorites);
      showToast(res.isFavorite ? `Added "${item.name}" to Favorites` : `Removed "${item.name}" from Favorites`);
    },
    [activeProfileId, showToast]
  );

  const recordWatchHistoryEntry = useCallback(
    (entry: Omit<WatchHistoryEntry, 'watchedAt' | 'profileId'>) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      void bridge.history
        .record({ ...entry, profileId: pid })
        .then((list) => {
          if (activeProfileIdRef.current === pid || !activeProfileIdRef.current) {
            setHistory(list);
          }
        })
        .catch(() => undefined);
    },
    [activeProfileId]
  );

  const requestParentalUnlock = useCallback(
    (afterUnlock?: () => void, targetName?: string) => {
      pendingAfterUnlockRef.current = afterUnlock || null;
      setPinTargetName(targetName || '');
      setPinDialogOpen(true);
    },
    []
  );

  const {
    dvrRecordings,
    vodDownloads,
    recordingChannelIdSet,
    handleToggleRecordChannel,
    handleBrowseDownloadsDir,
    handleDownloadVod,
    handleDownloadEpisode,
    handleDownloadSeason,
  } = useDownloadsAndDvr({
    activeProfileId,
    settingsRef,
    setSettings,
    resolveStreamToProxy,
    showToast,
  });

  const resolveMultiViewStream = useCallback(
    async (channel: CatalogItem) =>
      resolveStreamToProxy(channel.cmd, {
        drmMeta: channel.drmMeta,
        isLive: true,
        cmd: channel.cmd,
        streamType: 'itv',
        multiView: true,
      }),
    [resolveStreamToProxy]
  );

  const handleOpenDroppedFiles = useCallback(
    async (filePaths: string[]) => {
      const bridge = getDesktopBridge();
      if (!bridge || filePaths.length === 0) return;

      let videoPath = '';
      let subtitlePath = '';
      let playlistPath = '';
      for (const fp of filePaths) {
        const cls = classifyDroppedFile(fp);
        if (cls.kind === 'video' && !videoPath) videoPath = fp;
        else if (cls.kind === 'subtitle' && !subtitlePath) subtitlePath = fp;
        else if (cls.kind === 'playlist' && !playlistPath) playlistPath = fp;
      }

      if (videoPath) {
        try {
          const opened = await bridge.playback.openLocalVideo(videoPath);
          const savedProg = await bridge.playback.getProgress(opened.id).catch(() => null);
          const resumeSec =
            savedProg &&
            !savedProg.completed &&
            savedProg.positionSec >= 10 &&
            (!savedProg.durationSec || savedProg.positionSec < savedProg.durationSec * 0.94)
              ? savedProg.positionSec
              : 0;

          setProfilePickerOpen(false);
          setSettingsOpen(false);
          setCommandPaletteOpen(false);
          setEpgGridOpen(false);
          setActiveTab('downloads');
          setOfflineTheaterOpen(true);

          const canUseMpv = Boolean(detectedPlayersRef.current?.mpv.found);
          const engineChoice: 'web' | ExternalPlayerKind =
            opened.preferEmbeddedMpv && canUseMpv ? 'mpv' : 'web';

          await startPlayback(
            {
              id: opened.id,
              kind: 'vod',
              title: opened.title,
              subtitle: `Local File · ${opened.ext.replace(/^\./, '').toUpperCase()}`,
              proxyUrl: opened.playUrl,
              originalUrl: opened.fileName,
              resumeSec,
            },
            engineChoice
          );

          if (subtitlePath) {
            const sub = await bridge.subtitles.loadLocalPath(subtitlePath).catch(() => null);
            if (sub?.text) {
              setExternalDroppedSubtitle({ ...sub, nonce: Date.now() });
            }
          } else if (opened.sidecarSub?.text) {
            setExternalDroppedSubtitle({ ...opened.sidecarSub, nonce: Date.now() });
          }

          showToast(
            resumeSec > 0
              ? `Resuming local file: ${opened.fileName}`
              : `Playing local file: ${opened.fileName}`
          );
        } catch (err) {
          showToast(`Local playback failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      if (subtitlePath) {
        if (!activeMediaRef.current) {
          showToast('Start a video first, then drop a subtitle (.srt / .vtt / .ass) to load it.');
          return;
        }
        try {
          const sub = await bridge.subtitles.loadLocalPath(subtitlePath);
          setExternalDroppedSubtitle({ ...sub, nonce: Date.now() });
        } catch (err) {
          showToast(`Subtitle load failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      if (playlistPath) {
        try {
          const name = playlistPath.split(/[\\/]/).pop() || 'Dropped Playlist';
          const prof: PortalProfile = {
            id: `prof_file_${Date.now()}`,
            name,
            type: 'm3u',
            m3uUrl: playlistPath,
          };
          await bridge.profiles.save(prof);
          await bridge.profiles.setActive(prof.id);
          await loadAppState();
          await syncProfileCatalog(prof);
        } catch (err) {
          showToast(`Playlist import failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      showToast(
        'Unsupported file. Drop a video (.mkv, .mp4, .ts, .avi), subtitle (.srt, .vtt, .ass), or playlist (.m3u).'
      );
    },
    [loadAppState, showToast, startPlayback, syncProfileCatalog]
  );

  // Global drag-and-drop handler for local videos, subtitles, and M3U playlists
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      Array.from(e.dataTransfer?.types || []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      fileDragDepthRef.current += 1;
      setIsFileDragActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
      if (fileDragDepthRef.current === 0) {
        setIsFileDragActive(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      fileDragDepthRef.current = 0;
      setIsFileDragActive(false);
      const bridge = getDesktopBridge();
      const files = Array.from(e.dataTransfer?.files || []);
      if (!bridge || files.length === 0) return;
      const paths = files
        .map((f) => {
          try {
            return bridge.app.getPathForFile(f);
          } catch {
            return '';
          }
        })
        .filter(Boolean);
      if (paths.length > 0) {
        void handleOpenDroppedFiles(paths);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleOpenDroppedFiles]);

  const handlePlayLocalMedia = useCallback(
    async (
      title: string,
      subtitle: string,
      playUrl: string,
      fileName: string,
      mediaId: string,
      offlineDownloadId?: string
    ) => {
      setActiveTab('downloads');
      setOfflineTheaterOpen(true);
      await startPlayback({
        id: mediaId,
        kind: 'vod',
        title,
        subtitle,
        proxyUrl: playUrl,
        originalUrl: fileName,
        offlineDownloadId,
      });
    },
    [startPlayback]
  );

  const handlePlayChannel = useCallback(
    async (
      channel: CatalogItem,
      playerOverride?: 'web' | ExternalPlayerKind,
      opts?: { preserveTriedLinks?: boolean }
    ) => {
      const prevCh = activeMediaRef.current?.sourceChannel;
      if (prevCh && prevCh.id !== channel.id) {
        setPreviousLiveChannel(prevCh);
        if (normalizeChannelTitleForBackup(prevCh.name) !== normalizeChannelTitleForBackup(channel.name)) {
          triedBackupIdsRef.current.clear();
        }
      }
      if (!opts?.preserveTriedLinks) {
        const matchedIdx =
          channel.cmds && channel.cmds.length > 1
            ? Math.max(
                0,
                channel.cmds.findIndex((c) => c.cmd === channel.cmd)
              )
            : 0;
        triedChannelLinkIdxRef.current = new Set([matchedIdx]);
      }
      const ownerProfile = channel.sourceProfileId
        ? profiles.find((p) => p.id === channel.sourceProfileId) || undefined
        : undefined;
      const { proxyUrl, originalUrl } = await resolveStreamToProxy(channel.cmd, {
        drmMeta: channel.drmMeta,
        isLive: true,
        cmd: channel.cmd,
        streamType: 'itv',
        profileOverride: ownerProfile,
        xtreamStreamId: channel.xtreamStreamId,
      });
      const nowProg = nowNextByChannel[channel.id]?.now;
      recordWatchHistoryEntry({
        id: channel.id,
        kind: 'live',
        title: channel.name,
        subtitle: nowProg ? nowProg.title : channel.categoryName,
        logo: channel.logo,
        item: channel,
      });
      await startPlayback(
        {
          id: channel.id,
          kind: 'live',
          title: channel.name,
          subtitle: nowProg ? nowProg.title : channel.categoryName,
          logo: channel.logo,
          proxyUrl,
          originalUrl,
          channelKey: channel.id,
          epgChannelId: channel.epgChannelId,
          drmMeta: channel.drmMeta,
          sourceChannel: channel,
        },
        playerOverride
      );
    },
    [nowNextByChannel, recordWatchHistoryEntry, resolveStreamToProxy, startPlayback]
  );

  useEffect(() => {
    handlePlayChannelRef.current = handlePlayChannel;
  }, [handlePlayChannel]);

  useWindowsMediaControls({
    activeMedia,
    activeMediaRef,
    activeProfile,
    telemetryRef,
    subscribeTelemetry,
    nowNextByChannel,
    liveChannelsRef,
    handlePlayChannelRef,
    handlePlayEpisodeRef,
    controller,
    onStopPlayback: () => {
      sendTraktScrobble('stop');
      void controller.stop().then(() => refreshProgress());
      setActiveMedia(null);
      setUnsupportedCodec(null);
    },
  });

  const handlePlayArchive = useCallback(
    async (channel: CatalogItem, program: EpgProgram) => {
      const bridge = getDesktopBridge();
      if (!bridge || !activeProfile) return;
      const startSec = Math.floor(program.startSec);
      const durationSec = Math.max(60, Math.floor((program.stopSec || startSec + 3600) - startSec));
      try {
        let rawArchiveUrl = '';
        if (activeProfile.type === 'stalker') {
          const res = await bridge.stalker.createArchiveLink(activeProfile, {
            channelId: channel.id,
            channelCmd: channel.cmd,
            programId: program.id,
            startSec,
            durationSec,
          });
          rawArchiveUrl = res.url;
        } else if (activeProfile.type === 'xtream') {
          const streamId = (channel.xtreamStreamId || channel.id).replace(/^xt_live_/, '');
          const res = await bridge.xtream.buildArchiveUrl(activeProfile, {
            streamId,
            startSec,
            durationSec,
          });
          rawArchiveUrl = res.url;
        } else {
          rawArchiveUrl = buildM3uCatchupUrl(channel, program) || '';
        }

        if (!rawArchiveUrl) {
          showToast('Catch-Up / TV Archive is not configured for this channel.');
          return;
        }

        const proxyUrl = await bridge.playback.buildProxyUrl({
          url: rawArchiveUrl,
          kind: 'stream',
          headers: channel.drmMeta?.streamHeaders,
          userAgent: channel.drmMeta?.userAgent || activeProfile.userAgent,
          referer: activeProfile.httpReferer,
          origin: activeProfile.httpOrigin,
          magModel: activeProfile.magModel,
          profileId: activeProfile.id,
          portal: activeProfile.portal,
          mac: activeProfile.mac,
          live: false,
        });

        recordWatchHistoryEntry({
          id: channel.id,
          kind: 'live',
          title: `${channel.name} · Catch-Up`,
          subtitle: program.title,
          logo: channel.logo,
          item: channel,
        });

        await startPlayback({
          id: `arch_${channel.id}_${startSec}`,
          kind: 'live',
          title: `${channel.name} · ${program.title}`,
          subtitle: 'TV Archive / Catch-Up',
          logo: channel.logo,
          proxyUrl,
          originalUrl: rawArchiveUrl,
          channelKey: channel.id,
          epgChannelId: channel.epgChannelId,
          drmMeta: channel.drmMeta,
          isArchive: true,
          archiveProgramTitle: program.title,
          sourceChannel: channel,
        });
        showToast(`Playing Catch-Up: ${program.title}`);
      } catch (err) {
        showToast(`Catch-Up unavailable: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfile, recordWatchHistoryEntry, showToast, startPlayback]
  );

  const handlePlayVod = useCallback(
    async (
      item: CatalogItem,
      resumeSec = 0,
      playerOverride?: 'web' | ExternalPlayerKind,
      meta?: RichMediaMetadata | null
    ) => {
      const { proxyUrl, originalUrl } = await resolveStreamToProxy(item.cmd, {
        drmMeta: item.drmMeta,
        isLive: false,
        cmd: item.cmd,
        streamType: 'vod',
      });
      recordWatchHistoryEntry({
        id: item.id,
        kind: 'vod',
        title: item.name,
        subtitle: meta?.year || item.year || item.categoryName,
        poster: meta?.posterUrl || item.poster,
        item,
        positionSec: resumeSec,
      });
      const mediaObj: ActivePlaybackMedia = {
        id: item.id,
        kind: 'vod',
        title: item.name,
        subtitle: meta?.year || item.year || item.categoryName,
        logo: meta?.posterUrl || item.poster || item.logo,
        proxyUrl,
        originalUrl,
        resumeSec,
        drmMeta: item.drmMeta,
        tmdbId: meta?.tmdbId,
        imdbId: meta?.imdbId,
        year: meta?.year || item.year,
        audioCodec: meta?.audioCodec,
      };
      await startPlayback(mediaObj, playerOverride);
      sendTraktScrobble('start', mediaObj, 0);
    },
    [recordWatchHistoryEntry, resolveStreamToProxy, sendTraktScrobble, startPlayback]
  );

  const handlePlayEpisode = useCallback(
    async (
      series: CatalogItem,
      episode: SeriesEpisode,
      resumeSec = 0,
      playerOverride?: 'web' | ExternalPlayerKind,
      meta?: RichMediaMetadata | null,
      seasons?: SeriesSeason[]
    ) => {
      const { proxyUrl, originalUrl } = await resolveStreamToProxy(episode.cmd, {
        drmMeta: episode.drmMeta || series.drmMeta,
        isLive: false,
        cmd: episode.cmd,
        streamType: 'series',
        seriesNum: episode.seriesNum,
      });
      recordWatchHistoryEntry({
        id: series.id,
        kind: 'series',
        title: `${series.name} · S${episode.seasonNum}E${episode.episodeNum}`,
        subtitle: episode.title,
        poster: meta?.posterUrl || series.poster,
        item: series,
        positionSec: resumeSec,
      });
      const resolvedSeasons =
        seasons && seasons.length > 0
          ? seasons
          : activeMediaRef.current?.seriesId === series.id
            ? activeMediaRef.current.seriesSeasons
            : series.seasons;
      const mediaObj: ActivePlaybackMedia = {
        id: episode.id,
        kind: 'series',
        title: `${series.name} · S${episode.seasonNum}E${episode.episodeNum}`,
        subtitle: episode.title,
        logo: meta?.posterUrl || series.poster || series.logo,
        proxyUrl,
        originalUrl,
        seriesId: series.id,
        seriesTitle: meta?.title || series.name,
        seasonNum: episode.seasonNum,
        episodeNum: episode.episodeNum,
        resumeSec,
        drmMeta: episode.drmMeta || series.drmMeta,
        tmdbId: meta?.tmdbId,
        imdbId: meta?.imdbId,
        year: meta?.year || series.year,
        sourceSeries: series,
        seriesSeasons: resolvedSeasons,
        currentEpisode: episode,
      };
      await startPlayback(mediaObj, playerOverride);
      sendTraktScrobble('start', mediaObj, 0);
    },
    [recordWatchHistoryEntry, resolveStreamToProxy, sendTraktScrobble, startPlayback]
  );

  useEffect(() => {
    handlePlayEpisodeRef.current = handlePlayEpisode;
  }, [handlePlayEpisode]);

  const handleFallbackToExternal = useCallback(
    async (player?: ExternalPlayerKind, opts?: { forceExternalWindow?: boolean }) => {
      try {
        const forceExternal =
          opts?.forceExternalWindow ??
          (player === 'mpv' && settings.mpvWindowMode === 'external');
        await controller.fallbackToExternal(player, { forceExternalWindow: forceExternal });
        setUnsupportedCodec(null);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
    },
    [controller, settings.mpvWindowMode, showToast]
  );

  const handleToggleLocalListItem = useCallback(
    (listId: string, item: CatalogItem) => {
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      const res = toggleItemInList(pid, listId, item);
      setLocalLists(res.lists);
      const listName = res.lists.find((l) => l.id === listId)?.name || 'List';
      showToast(
        res.added ? `Added "${item.name}" to ${listName}` : `Removed "${item.name}" from ${listName}`
      );
    },
    [activeProfileId, showToast]
  );

  const handleCreateLocalList = useCallback(
    (name: string, initialItem?: CatalogItem) => {
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      const res = createCustomList(pid, name);
      if (!res.created) return;
      if (initialItem) {
        const toggled = toggleItemInList(pid, res.created.id, initialItem);
        setLocalLists(toggled.lists);
        showToast(`Created "${res.created.name}" and added "${initialItem.name}"`);
      } else {
        setLocalLists(res.lists);
        showToast(`Created list "${res.created.name}"`);
      }
    },
    [activeProfileId, showToast]
  );

  const handleRenameLocalList = useCallback(
    (listId: string, name: string) => {
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      setLocalLists(renameCustomList(pid, listId, name));
      showToast(`Renamed list to "${name}"`);
    },
    [activeProfileId, showToast]
  );

  const handleDeleteLocalList = useCallback(
    (listId: string) => {
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      setLocalLists(deleteCustomList(pid, listId));
      showToast('Deleted custom list.');
    },
    [activeProfileId, showToast]
  );

  const handleRemoveFromLocalList = useCallback(
    (listId: string, itemId: string) => {
      const pid = activeProfileIdRef.current || activeProfileId || 'default';
      setLocalLists(removeItemFromList(pid, listId, itemId));
    },
    [activeProfileId]
  );

  const handleSelectProfile = useCallback(
    async (profileId: string) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      activeProfileIdRef.current = profileId;
      setActiveProfileId(profileId);
      setLiveChannels([]);
      setVodItems([]);
      setSeriesItems([]);
      await bridge.profiles.setActive(profileId);
      const [favList, histList] = await Promise.all([
        bridge.favorites.list(profileId).catch(() => []),
        bridge.history.list(profileId).catch(() => []),
      ]);
      if (activeProfileIdRef.current === profileId) {
        setFavorites(favList);
        setLocalLists(getProfileLists(profileId));
        setHistory(histList);
      }
      const prof = profiles.find((p) => p.id === profileId);
      if (prof) {
        const hasCached = await loadCachedCatalogFromWorker(prof);
        if (!hasCached && activeProfileIdRef.current === prof.id) {
          await syncProfileCatalog(prof);
        }
      }
    },
    [loadCachedCatalogFromWorker, profiles, syncProfileCatalog]
  );

  const handleChangeLivePreferredPlayer = useCallback((p: 'web' | ExternalPlayerKind) => {
    setLivePreferredPlayer(p);
    localStorage.setItem('vtx_live_preferred_player', p);
  }, []);

  const handleChangePreferredPlayer = useCallback((p: 'web' | ExternalPlayerKind) => {
    setPreferredPlayer(p);
    localStorage.setItem('vtx_preferred_player', p);
  }, []);

  // Auto-play live channel when startupMode === 'resume-last' sets a live pendingMediaSelection
  useEffect(() => {
    if (pendingMediaSelection?.item.kind === 'live' && pendingMediaSelection.autoPlay) {
      const ch = pendingMediaSelection.item;
      setPendingMediaSelection(null);
      setActiveTab('live');
      void handlePlayChannel(ch);
    }
  }, [pendingMediaSelection, handlePlayChannel]);

  const {
    epgReminders,
    setEpgReminders,
    scheduledDvrJobs,
    setScheduledDvrJobs,
    watchlistRules,
    setWatchlistRules,
    activeReminderBanner,
    setActiveReminderBanner,
    activeLiveProgramMap,
    reminderSlotIdSet,
    scheduledDvrSlotIdSet,
    handleToggleProgramReminder,
    handleToggleProgramScheduledDvr,
    handleActiveProgramsLoaded,
    findChannelById,
  } = useEpgAutomation({
    activeProfile,
    activeProfileId,
    settings,
    liveChannels,
    favoriteLiveItems,
    mergedLiveChannels,
    resolveStreamToProxy,
    onPlayChannel: handlePlayChannel,
    onSwitchTab: setActiveTab,
    syncProfileCatalog,
    ensureProfileEpgLoaded,
    showToast,
  });

  const activeChannelEpg = useMemo(() => {
    if (!activeMedia || activeMedia.kind !== 'live' || activeMedia.isArchive) return null;
    const chKey = activeMedia.channelKey || activeMedia.id;
    const entry = nowNextByChannel[chKey];
    const now = entry?.now || activeLiveProgramMap[chKey];
    const next = entry?.next;
    if (!now && !next) return null;
    return { now, next };
  }, [activeMedia, nowNextByChannel, activeLiveProgramMap]);

  const activeNowProgramForRestart = activeChannelEpg?.now || null;

  const canRestartActiveProgram = Boolean(
    activeMedia?.kind === 'live' &&
      !activeMedia.isArchive &&
      activeMedia.sourceChannel &&
      activeNowProgramForRestart &&
      (activeMedia.sourceChannel.catchup ||
        (activeMedia.sourceChannel.catchupDays && activeMedia.sourceChannel.catchupDays > 0) ||
        activeProfile?.type === 'stalker')
  );

  const showFloatingMiniPlayer = Boolean(
    activeMedia &&
      !epgGridOpen &&
      (activeTab === 'home' ||
        activeTab === 'favorites' ||
        activeTab === 'history' ||
        (activeTab === 'downloads' && !offlineTheaterOpen))
  );

  const persistentVideoStagePortal = createPortal(
    <TelemetryVideoStage
      controller={controller}
      media={activeMedia}
      subscribeTelemetry={subscribeTelemetry}
      initialTelemetry={EMPTY_TELEMETRY}
      settings={settings}
      progressRecords={progressRecords}
      unsupportedCodec={unsupportedCodec}
      onDismissUnsupportedCodec={() => setUnsupportedCodec(null)}
      detectedPlayers={detectedPlayers}
      onFallbackToExternal={(p, opts) => void handleFallbackToExternal(p, opts)}
      onSwitchToWeb={() => {
        const media = activeMediaRef.current;
        if (!media) return;
        const pos = telemetryRef.current.positionSec;
        void startPlayback(
          { ...media, resumeSec: media.kind === 'live' ? 0 : pos },
          'web',
          { allowHtml5: true }
        );
      }}
      onBack={
        activeMedia &&
        (activeMedia.kind === 'vod' ||
          activeMedia.kind === 'series' ||
          (activeTab === 'downloads' && offlineTheaterOpen))
          ? () => {
              sendTraktScrobble('stop');
              activeMediaRef.current = null;
              void controller.stop().then(() => refreshProgress());
              setActiveMedia(null);
              setUnsupportedCodec(null);
              setEpisodesDrawerOpen(false);
              if (activeTab === 'downloads') {
                setOfflineTheaterOpen(false);
              } else {
                setVodExitWatchNonce((n) => n + 1);
              }
            }
          : undefined
      }
      embeddedMpvOccluded={Boolean(
        settingsOpen ||
          commandPaletteOpen ||
          profilePickerOpen ||
          pinDialogOpen ||
          addSourceOpen ||
          quickCleanKind !== null ||
          isFileDragActive
      )}
      onStop={() => {
        activeMediaRef.current = null;
        void controller.stop().then(() => refreshProgress());
        setActiveMedia(null);
        setUnsupportedCodec(null);
        setEpisodesDrawerOpen(false);
      }}
      onReturnToLive={
        activeMedia?.isArchive && activeMedia.sourceChannel
          ? () => void handlePlayChannel(activeMedia.sourceChannel!)
          : undefined
      }
      isRecording={Boolean(
        activeMedia?.sourceChannel && recordingChannelIdSet.has(activeMedia.sourceChannel.id)
      )}
      onToggleRecord={
        activeMedia?.sourceChannel
          ? () => void handleToggleRecordChannel(activeMedia.sourceChannel!)
          : undefined
      }
      channelsForDrawer={liveChannels}
      onSelectChannel={(ch) => void handlePlayChannel(ch)}
      activeChannelEpg={activeChannelEpg}
      drawerOpen={channelDrawerOpen}
      onToggleDrawer={(force) =>
        setChannelDrawerOpen((prev) => (typeof force === 'boolean' ? force : !prev))
      }
      episodesDrawerOpen={episodesDrawerOpen}
      onToggleEpisodesDrawer={(force) =>
        setEpisodesDrawerOpen((prev) => (typeof force === 'boolean' ? force : !prev))
      }
      onSelectEpisode={(series, ep) => {
        const epPlayer =
          controller.getActiveEngine() === 'mpv-embedded' ? 'mpv' : preferredPlayer;
        void handlePlayEpisode(series, ep, 0, epPlayer, null, activeMedia?.seriesSeasons);
      }}
      previousLiveChannel={previousLiveChannel}
      onRecallPreviousChannel={
        previousLiveChannel ? () => void handlePlayChannel(previousLiveChannel) : undefined
      }
      canRestartProgram={canRestartActiveProgram}
      onRestartProgram={
        canRestartActiveProgram && activeMedia?.sourceChannel && activeNowProgramForRestart
          ? () => void handlePlayArchive(activeMedia.sourceChannel!, activeNowProgramForRestart)
          : undefined
      }
      onUpdateSettings={(patch) => {
        const bridge = getDesktopBridge();
        if (!bridge) return;
        void bridge.profiles.updateSettings(patch).then((updated) => setSettings(updated));
      }}
      playbackEndedNonce={playbackEndedState.nonce}
      playbackEndedMediaId={playbackEndedState.mediaId}
      externalDroppedSubtitle={externalDroppedSubtitle}
      compact={epgGridOpen}
      miniMode={showFloatingMiniPlayer}
    />,
    videoHostEl
  );

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      {/* Off-screen connected parking node keeps <video> attached during view transitions */}
      <div
        ref={videoParkingRef}
        className="fixed -left-[9999px] top-0 w-px h-px overflow-hidden pointer-events-none"
        aria-hidden="true"
      />
      {persistentVideoStagePortal}
      <TitleBar
        profiles={profiles}
        activeProfileId={activeProfileId}
        accountStatus={activeAccountStatus}
        updaterStatus={updaterStatus}
        onSelectProfile={(id) => void handleSelectProfile(id)}
        onOpenProfilePicker={() => setProfilePickerOpen(true)}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onOpenEpgGrid={() => setEpgGridOpen(true)}
        onOpenSettings={(tab) => {
          setSettingsTab(tab || 'general');
          setSettingsOpen(true);
        }}
        parentalEnabled={Boolean(settings.parentalEnabled && settings.parentalPinSet)}
        parentalUnlocked={parentalUnlocked}
        onToggleParentalLock={() => {
          if (parentalUnlocked) {
            setParentalUnlocked(false);
            showToast('Parental control locked.');
          } else {
            requestParentalUnlock();
          }
        }}
        t={t}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <Sidebar
          activeTab={activeTab}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onSelectTab={(tab) => {
            setEpgGridOpen(false);
            setOfflineTheaterOpen(false);
            if (tab === 'multiview' && activeMedia) {
              void controller.stop();
              setActiveMedia(null);
            }
            setActiveTab(tab);
          }}
          onOpenEpgGrid={() => setEpgGridOpen(true)}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenSettings={(tab) => {
            setSettingsTab(tab || 'general');
            setSettingsOpen(true);
          }}
          preferredPlayer={
            activeTab === 'vod' || activeTab === 'series' ? preferredPlayer : livePreferredPlayer
          }
          counts={{
            ...catalogCounts,
            favorites: favorites.length,
            history: history.length,
            downloadsActive:
              dvrRecordings.filter((r) => r.status === 'recording').length +
              vodDownloads.filter((d) => d.status === 'downloading' || d.status === 'queued')
                .length,
          }}
          t={t}
        />

        <main className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
          {activeTab === 'home' && (
            <HomeHubView
              profile={activeProfile}
              profileIndex={Math.max(
                0,
                profiles.findIndex((p) => p.id === activeProfileId)
              )}
              profileCount={profiles.length}
              settings={settings}
              parentalUnlocked={parentalUnlocked}
              progressRecords={progressRecords}
              favorites={favorites}
              watchlistItems={localLists.find((l) => l.id === WATCHLIST_ID)?.items || []}
              history={history}
              liveChannels={homeSpotlight.live.length > 0 ? homeSpotlight.live : liveChannels}
              vodItems={homeSpotlight.vod.length > 0 ? homeSpotlight.vod : vodItems}
              seriesItems={homeSpotlight.series.length > 0 ? homeSpotlight.series : seriesItems}
              nowNextByChannel={nowNextByChannel}
              counts={catalogCounts}
              onPlayMedia={(item, opts) => {
                const go = () => {
                  if (item.kind === 'live') {
                    setActiveTab('live');
                    void handlePlayChannel(item);
                  } else if (item.kind === 'vod') {
                    setActiveTab('vod');
                    setPendingMediaSelection({
                      item,
                      autoPlay: !opts?.openDetails,
                      nonce: Date.now(),
                    });
                  } else {
                    setActiveTab('series');
                    setPendingMediaSelection({
                      item,
                      autoPlay: false,
                      nonce: Date.now(),
                    });
                  }
                };
                if (isItemLocked(item, settings, parentalUnlocked)) {
                  requestParentalUnlock(go);
                } else {
                  go();
                }
              }}
              onSelectTab={(tab) => setActiveTab(tab)}
              onOpenSearch={() => setCommandPaletteOpen(true)}
              onOpenEpgGrid={() => setEpgGridOpen(true)}
              onOpenProfilePicker={() => setProfilePickerOpen(true)}
              onOpenAddSource={() => {
                setAddSourceEditProfile(null);
                setAddSourceOpen(true);
              }}
              onOpenSettings={(tab) => {
                setSettingsTab(tab);
                setSettingsOpen(true);
              }}
              onOpenLocalM3u={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                const picked = await bridge.m3u.openFileDialog();
                if (!picked) return;
                const name = picked.split(/[\\/]/).pop() || 'Local M3U';
                const prof: PortalProfile = {
                  id: `prof_file_${Date.now()}`,
                  name,
                  type: 'm3u',
                  m3uUrl: picked,
                };
                await bridge.profiles.save(prof);
                await bridge.profiles.setActive(prof.id);
                await loadAppState();
                await syncProfileCatalog(prof);
              }}
              t={t}
            />
          )}

          {activeTab === 'live' && (
            <LiveTvWorkspace
              profile={activeProfile}
              profileId={activeProfileId}
              settings={settings}
              parentalUnlocked={parentalUnlocked}
              onRequestParentalUnlock={requestParentalUnlock}
              favoriteIds={favoriteIdSet}
              favoriteLiveItems={favoriteLiveItems}
              onToggleFavorite={(item) => void handleToggleFavorite(item)}
              categories={categories.live}
              channels={
                settings.mergedLivePlaylists && mergedLiveChannels
                  ? mergedLiveChannels.filter((c) => {
                      const q = liveFilter.query.trim().toLowerCase();
                      return !q || c.name.toLowerCase().includes(q);
                    })
                  : liveChannels
              }
              totalChannelCount={
                settings.mergedLivePlaylists && mergedLiveChannels
                  ? mergedLiveChannels.length
                  : liveTotalCount || catalogCounts.live
              }
              selectedCategoryId={liveFilter.categoryId}
              searchQuery={liveFilter.query}
              onFilterChange={(next) => {
                setLiveFilter(next);
                if (activeProfile) {
                  void queryLiveFromWorker(activeProfile, next);
                }
              }}
              activeMedia={activeMedia}
              nowNextByChannel={nowNextByChannel}
              epgMappings={epgMappings}
              videoStage={
                <VideoStageSlot
                  host={videoHostEl}
                  parkingRef={videoParkingRef}
                  active={!epgGridOpen && activeTab === 'live'}
                />
              }
              onPlayChannel={(ch, p) => void handlePlayChannel(ch, p)}
              onPlayArchive={(ch, prog) => void handlePlayArchive(ch, prog)}
              onToggleRecordChannel={(ch) => void handleToggleRecordChannel(ch)}
              recordingChannelIds={recordingChannelIdSet}
              onMappingsChanged={() =>
                void refreshMappingsAndNowNext(
                  activeProfileId,
                  liveChannels,
                  activeProfile?.epgOffsetHours || 0,
                  settings.epgFuzzyEnabled
                )
              }
              epgOffsetHours={activeProfile?.epgOffsetHours || 0}
              profileCount={profiles.length}
              catalogPrefsRev={catalogPrefsRev}
              onOpenQuickClean={() => setQuickCleanKind('live')}
              reminderSlotIds={reminderSlotIdSet}
              scheduledDvrSlotIds={scheduledDvrSlotIdSet}
              onToggleReminder={handleToggleProgramReminder}
              onToggleScheduledDvr={handleToggleProgramScheduledDvr}
              onActiveProgramsLoaded={handleActiveProgramsLoaded}
              onToggleMergedPlaylists={() => {
                const nextVal = !settings.mergedLivePlaylists;
                const bridge = getDesktopBridge();
                setSettings((s) => ({ ...s, mergedLivePlaylists: nextVal }));
                if (bridge) {
                  void bridge.profiles.updateSettings({ mergedLivePlaylists: nextVal });
                }
                showToast(
                  nextVal
                    ? `Merged Live View enabled across ${profiles.length} profiles.`
                    : 'Switched back to active profile Live TV.'
                );
              }}
            />
          )}

          {(activeTab === 'vod' || activeTab === 'series') && (
            <Suspense fallback={<div className="flex-1 bg-transparent" />}>
              <VodSeriesBrowser
                mode={activeTab}
                profile={activeProfile}
                settings={settings}
                parentalUnlocked={parentalUnlocked}
                onRequestParentalUnlock={requestParentalUnlock}
                favoriteIds={favoriteIdSet}
                favoriteItems={activeTab === 'vod' ? favoriteVodItems : favoriteSeriesItems}
                onToggleFavorite={(item) => void handleToggleFavorite(item)}
                localLists={localLists}
                onToggleLocalListItem={handleToggleLocalListItem}
                onCreateLocalList={handleCreateLocalList}
                history={history}
                categories={activeTab === 'vod' ? categories.vod : categories.series}
                items={activeTab === 'vod' ? vodItems : seriesItems}
                totalItemCount={
                  activeTab === 'vod'
                    ? vodTotalCount || catalogCounts.vod
                    : seriesTotalCount || catalogCounts.series
                }
                selectedCategoryId={
                  activeTab === 'vod' ? vodQuery.categoryId : seriesQuery.categoryId
                }
                searchQuery={activeTab === 'vod' ? vodQuery.query : seriesQuery.query}
                sortBy={activeTab === 'vod' ? vodQuery.sortBy : seriesQuery.sortBy}
                page={activeTab === 'vod' ? vodQuery.page : seriesQuery.page}
                pageSize={VOD_PAGE_SIZE}
                onQueryChange={(next) => {
                  if (activeTab === 'vod') {
                    setVodQuery(next);
                    if (activeProfile) void queryVodOrSeries(activeProfile, 'vod', next);
                  } else {
                    setSeriesQuery(next);
                    if (activeProfile) void queryVodOrSeries(activeProfile, 'series', next);
                  }
                }}
                progressRecords={progressRecords}
                activeMedia={activeMedia}
                preferredPlayer={preferredPlayer}
                onChangePreferredPlayer={handleChangePreferredPlayer}
                videoStage={
                  <VideoStageSlot
                    host={videoHostEl}
                    parkingRef={videoParkingRef}
                    active={!epgGridOpen && (activeTab === 'vod' || activeTab === 'series')}
                  />
                }
                pendingSelection={pendingMediaSelection}
                onConsumedPendingSelection={() => setPendingMediaSelection(null)}
                onPlayVod={(item, r, p, meta) => void handlePlayVod(item, r, p, meta)}
                onPlayEpisode={(s, ep, r, p, meta, seasons) =>
                  void handlePlayEpisode(s, ep, r, p, meta, seasons)
                }
                onExitWatch={() => {
                  sendTraktScrobble('stop');
                  void controller.stop().then(() => refreshProgress());
                  setActiveMedia(null);
                  setUnsupportedCodec(null);
                }}
                exitWatchNonce={vodExitWatchNonce}
                onShowToast={showToast}
                onDownloadVod={(item) => void handleDownloadVod(item)}
                onDownloadEpisode={(s, ep) => void handleDownloadEpisode(s, ep)}
                onDownloadSeason={(s, season) => void handleDownloadSeason(s, season)}
                onBrowseDownloadsDir={() => void handleBrowseDownloadsDir()}
                catalogPrefsRev={catalogPrefsRev}
                onOpenQuickClean={() => setQuickCleanKind(activeTab)}
              />
            </Suspense>
          )}

          {activeTab === 'multiview' && (
            <Suspense fallback={<div className="flex-1 bg-transparent" />}>
              <MultiViewWorkspace
                profile={activeProfile}
                accountStatus={activeAccountStatus}
                channels={liveChannels}
                favoriteLiveItems={favoriteLiveItems}
                hideDividerChannels={Boolean(settings.hideDividerChannels)}
                initialChannel={activeMedia?.sourceChannel || null}
                activeRecordings={dvrRecordings}
                resolveMultiViewStream={resolveMultiViewStream}
                onExpandToLive={(ch) => {
                  setActiveTab('live');
                  void handlePlayChannel(ch);
                }}
                onToggleRecordChannel={(ch) => void handleToggleRecordChannel(ch)}
              />
            </Suspense>
          )}

          {activeTab === 'downloads' &&
            (offlineTheaterOpen ? (
              <div className="flex-1 flex flex-col min-w-0 min-h-0 p-3 gap-3 overflow-hidden">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setOfflineTheaterOpen(false);
                      void controller.stop();
                      setActiveMedia(null);
                    }}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
                  >
                    {activeMedia?.id?.startsWith('local_')
                      ? '← Exit Local Player'
                      : '← Back to DVR & Offline Downloads'}
                  </button>
                </div>
                <div className="flex-1 min-h-0 flex">
                  <VideoStageSlot
                    host={videoHostEl}
                    parkingRef={videoParkingRef}
                    active={!epgGridOpen && activeTab === 'downloads' && offlineTheaterOpen}
                  />
                </div>
              </div>
            ) : (
              <Suspense fallback={<div className="flex-1 bg-transparent" />}>
                <DownloadsDvrView
                  recordings={dvrRecordings}
                  downloads={vodDownloads}
                  settings={settings}
                  reminders={epgReminders}
                  scheduledJobs={scheduledDvrJobs}
                  watchlistRules={watchlistRules}
                  onDeleteReminder={(id) => setEpgReminders(removeEpgReminder(id))}
                  onDeleteScheduledJob={(id) => setScheduledDvrJobs(removeScheduledDvrJob(id))}
                  onAddWatchlistRule={(rule) => {
                    const next = addWatchlistRule({ ...rule, enabled: true });
                    setWatchlistRules(next);
                    showToast(`Added watchlist rule "${rule.keyword}"`);
                  }}
                  onToggleWatchlistRule={(id) => setWatchlistRules(toggleWatchlistRule(id))}
                  onDeleteWatchlistRule={(id) => setWatchlistRules(deleteWatchlistRule(id))}
                  onStopRecording={(id) => void getDesktopBridge()?.dvr.stop(id)}
                  onPlayRecording={async (rec) => {
                    const url = await getDesktopBridge()?.dvr.getPlayUrl(rec.id);
                    if (url) {
                      void handlePlayLocalMedia(
                        rec.channelName,
                        `DVR Recording · ${rec.fileName}`,
                        url,
                        rec.fileName,
                        rec.id
                      );
                    }
                  }}
                  onDeleteRecording={(id) => void getDesktopBridge()?.dvr.delete(id)}
                  onRevealRecording={(id) => void getDesktopBridge()?.dvr.revealFile(id)}
                  onBrowseRecordingsDir={async () => {
                    const dir = await getDesktopBridge()?.dvr.browseDir();
                    if (dir) {
                      setSettings((s) => ({ ...s, recordingsDir: dir }));
                      showToast(`DVR folder set to: ${dir}`);
                    }
                  }}
                  onPauseDownload={(id) => void getDesktopBridge()?.downloads.pause(id)}
                  onResumeDownload={(dl) => void getDesktopBridge()?.downloads.resume(dl.id)}
                  onPlayDownload={async (dl) => {
                    const url = await getDesktopBridge()?.downloads.getPlayUrl(dl.id);
                    if (url) {
                      void handlePlayLocalMedia(
                        dl.title,
                        `Offline File · ${dl.fileName}`,
                        url,
                        dl.fileName,
                        dl.mediaId,
                        dl.id
                      );
                    }
                  }}
                  onDeleteDownload={(id) => void getDesktopBridge()?.downloads.delete(id)}
                  onRevealDownload={(id) => void getDesktopBridge()?.downloads.revealFile(id)}
                  onBrowseDownloadsDir={() => void handleBrowseDownloadsDir()}
                  onResetDownloadsDir={async () => {
                    const bridge = getDesktopBridge();
                    if (!bridge) return;
                    const saved = await bridge.profiles.updateSettings({ downloadsDir: '' });
                    setSettings(saved);
                    showToast('VOD download folder reset to default.');
                  }}
                  onResetRecordingsDir={async () => {
                    const bridge = getDesktopBridge();
                    if (!bridge) return;
                    const saved = await bridge.profiles.updateSettings({ recordingsDir: '' });
                    setSettings(saved);
                    showToast('DVR recordings folder reset to default.');
                  }}
                />
              </Suspense>
            ))}

          {(activeTab === 'favorites' || activeTab === 'history') && (
            <Suspense fallback={<div className="flex-1 bg-transparent" />}>
              <LibraryView
                mode={activeTab}
                favorites={favorites}
                history={history}
                progressRecords={progressRecords}
                localLists={localLists}
                onCreateList={(name) => handleCreateLocalList(name)}
                onRenameList={handleRenameLocalList}
                onDeleteList={handleDeleteLocalList}
                onRemoveFromList={handleRemoveFromLocalList}
                onPlayItem={(item) => {
                  const launch = () => {
                    if (item.kind === 'live') {
                      setActiveTab('live');
                      void handlePlayChannel(item);
                    } else if (item.kind === 'vod') {
                      setActiveTab('vod');
                      setPendingMediaSelection({ item, autoPlay: true, nonce: Date.now() });
                    } else {
                      setActiveTab('series');
                      setPendingMediaSelection({ item, autoPlay: false, nonce: Date.now() });
                    }
                  };
                  if (isItemLocked(item, settings, parentalUnlocked)) {
                    requestParentalUnlock(launch);
                  } else {
                    launch();
                  }
                }}
                onToggleFavorite={(item) => void handleToggleFavorite(item)}
                onRemoveHistory={(id) => {
                  const bridge = getDesktopBridge();
                  if (!bridge) return;
                  void bridge.history.remove(id, activeProfileId || undefined).then(setHistory);
                }}
                onClearAll={() => {
                  const bridge = getDesktopBridge();
                  if (!bridge) return;
                  if (activeTab === 'favorites') {
                    void bridge.favorites.clear(activeProfileId || undefined).then(() => {
                      setFavorites([]);
                      showToast('Favorites cleared.');
                    });
                  } else {
                    void bridge.history.clear(activeProfileId || undefined).then(() => {
                      setHistory([]);
                      showToast('Watch history cleared.');
                    });
                  }
                }}
              />
            </Suspense>
          )}
        </main>
      </div>

      {/* Lazy-Loaded Heavy Modals (zero initial startup cost until opened) */}
      {epgGridOpen && (
        <Suspense fallback={null}>
          <EpgGridModal
            open={epgGridOpen}
            onClose={() => setEpgGridOpen(false)}
            channels={liveChannels}
            activeMedia={activeMedia}
            nowNextByChannel={nowNextByChannel}
            epgOffsetHours={activeProfile?.epgOffsetHours || 0}
            videoStage={
              <VideoStageSlot
                host={videoHostEl}
                parkingRef={videoParkingRef}
                active={epgGridOpen}
              />
            }
            onSelectChannelSingleClick={(ch) => {
              if (isItemLocked(ch, settings, parentalUnlocked)) {
                requestParentalUnlock(() => void handlePlayChannel(ch));
              } else {
                void handlePlayChannel(ch);
              }
            }}
            onSelectChannelDoubleClick={(ch) => {
              const go = () => {
                void handlePlayChannel(ch);
                setEpgGridOpen(false);
              };
              if (isItemLocked(ch, settings, parentalUnlocked)) {
                requestParentalUnlock(go);
              } else {
                go();
              }
            }}
            onPlayArchive={(ch, prog) => void handlePlayArchive(ch, prog)}
            reminderSlotIds={reminderSlotIdSet}
            scheduledDvrSlotIds={scheduledDvrSlotIdSet}
            onToggleReminder={handleToggleProgramReminder}
            onToggleScheduledDvr={handleToggleProgramScheduledDvr}
            onOpenEpgSettings={() => {
              setSettingsTab('epg');
              setSettingsOpen(true);
            }}
          />
        </Suspense>
      )}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onClose={() => setCommandPaletteOpen(false)}
            activeProfileId={activeProfileId}
            profiles={profiles}
            liveItems={liveChannels}
            vodItems={vodItems}
            seriesItems={seriesItems}
            nowNextByChannel={nowNextByChannel}
            epgOffsetHours={activeProfile?.epgOffsetHours || 0}
            epgFuzzyEnabled={settings.epgFuzzyEnabled}
            hideDividerChannels={Boolean(settings.hideDividerChannels)}
            clockFormat={settings.clockFormat}
            reminderSlotIds={reminderSlotIdSet}
            scheduledDvrSlotIds={scheduledDvrSlotIdSet}
            onToggleReminder={handleToggleProgramReminder}
            onToggleScheduledDvr={handleToggleProgramScheduledDvr}
            t={t}
            onSelectMedia={(item) => {
              const go = () => {
                if (item.kind === 'live') {
                  setActiveTab('live');
                  void handlePlayChannel(item);
                } else if (item.kind === 'vod') {
                  setActiveTab('vod');
                  setPendingMediaSelection({ item, autoPlay: true, nonce: Date.now() });
                } else {
                  setActiveTab('series');
                  setPendingMediaSelection({ item, autoPlay: false, nonce: Date.now() });
                }
              };
              if (isItemLocked(item, settings, parentalUnlocked)) {
                requestParentalUnlock(go);
              } else {
                go();
              }
            }}
            onSelectProfile={(id) => void handleSelectProfile(id)}
            onOpenSettings={(tab) => {
              setSettingsTab(tab);
              setSettingsOpen(true);
            }}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            initialTab={settingsTab}
            onClose={() => setSettingsOpen(false)}
            t={t}
            profiles={profiles}
            activeProfileId={activeProfileId}
            settings={settings}
            livePreferredPlayer={livePreferredPlayer}
            preferredPlayer={preferredPlayer}
            detectedPlayers={detectedPlayers}
            epgMappings={epgMappings}
            onSaveProfile={async (prof) => {
              const bridge = getDesktopBridge();
              if (!bridge) return;
              await bridge.profiles.save(prof);
              await bridge.profiles.setActive(prof.id);
              await loadAppState();
              await syncProfileCatalog(prof);
            }}
            onUpdateProfileMetadata={async (prof) => {
              const bridge = getDesktopBridge();
              if (!bridge) return;
              await bridge.profiles.save(prof);
              const profData = await bridge.profiles.list();
              setProfiles(profData.profiles);
            }}
            onDeleteProfile={async (id) => {
              const bridge = getDesktopBridge();
              if (!bridge) return;
              await bridge.profiles.delete(id);
              await loadAppState();
            }}
            onSelectProfile={(id) => void handleSelectProfile(id)}
            onSyncActiveProfile={async () => {
              if (activeProfile) await syncProfileCatalog(activeProfile);
            }}
            onUpdateSettings={async (patch) => {
              const bridge = getDesktopBridge();
              const next = { ...settings, ...patch };
              setSettings(next);
              if (bridge) {
                const saved = await bridge.profiles.updateSettings(patch);
                setSettings(saved);
              }
            }}
            onChangeLivePreferredPlayer={handleChangeLivePreferredPlayer}
            onChangePreferredPlayer={handleChangePreferredPlayer}
            onRefreshDetectedPlayers={refreshDetectedPlayers}
            onReloadEpg={async (urls) => {
              const bridge = getDesktopBridge();
              if (!bridge) return;
              try {
                const summary = await bridge.epg.loadXmltv({
                  urls,
                  profileId: activeProfileId,
                  userAgent: activeProfile?.userAgent,
                  referer: activeProfile?.httpReferer,
                });
                await refreshMappingsAndNowNext(
                  activeProfileId,
                  liveChannels,
                  activeProfile?.epgOffsetHours || 0,
                  settings.epgFuzzyEnabled
                );
                showToast(
                  `EPG loaded: ${summary.channelCount} channels, ${summary.programCount} programmes.`
                );
              } catch (err) {
                showToast(`EPG reload failed: ${err instanceof Error ? err.message : String(err)}`);
              }
            }}
            onLoadPortalEpg={
              activeProfile && (activeProfile.type === 'xtream' || activeProfile.type === 'stalker')
                ? async () => {
                    const bridge = getDesktopBridge();
                    if (!bridge?.epg?.loadPortalEpg) return;
                    try {
                      const summary = await bridge.epg.loadPortalEpg(activeProfile);
                      await refreshMappingsAndNowNext(
                        activeProfile.id,
                        liveChannels,
                        activeProfile.epgOffsetHours || 0,
                        settings.epgFuzzyEnabled
                      );
                      showToast(
                        summary.programCount > 0
                          ? `Portal EPG loaded: ${summary.channelCount.toLocaleString()} channels, ${summary.programCount.toLocaleString()} programmes.`
                          : 'Portal returned no EPG entries — add an XMLTV preset or URL below.'
                      );
                    } catch (err) {
                      showToast(
                        `Portal EPG failed: ${err instanceof Error ? err.message : String(err)}`
                      );
                    }
                  }
                : undefined
            }
            onDeleteEpgMapping={async (channelKey) => {
              const bridge = getDesktopBridge();
              if (!bridge) return;
              await bridge.epg.deleteMapping(channelKey, activeProfileId || undefined);
              await refreshMappingsAndNowNext(
                activeProfileId,
                liveChannels,
                activeProfile?.epgOffsetHours || 0,
                settings.epgFuzzyEnabled
              );
            }}
            onVtxImported={async () => {
              await loadAppState();
              showToast('VTX1: sync imported successfully.');
            }}
            parentalUnlocked={parentalUnlocked}
            onRefreshSettings={async () => {
              const bridge = getDesktopBridge();
              if (!bridge) return;
              const next = await bridge.profiles.getSettings();
              setSettings(next);
              if (!next.parentalEnabled) setParentalUnlocked(false);
            }}
            onLockParentalNow={() => {
              setParentalUnlocked(false);
              showToast('Parental control locked.');
            }}
            onRequestParentalUnlock={() => {
              setSettingsOpen(false);
              requestParentalUnlock();
            }}
            updaterStatus={updaterStatus}
            onOpenProfilePicker={() => setProfilePickerOpen(true)}
            onOpenAddSource={() => {
              setSettingsOpen(false);
              setAddSourceEditProfile(null);
              setAddSourceOpen(true);
            }}
            liveCategories={categories.live}
            liveChannels={liveChannels}
            onDeadChannelsHidden={(count) => {
              setCatalogPrefsRev((r) => r + 1);
              showToast(`Hidden ${count} dead channel(s) from Live TV.`);
            }}
            initialEditProfile={settingsEditProfile}
            onConsumedInitialEditProfile={() => setSettingsEditProfile(null)}
          />
        </Suspense>
      )}

      {profilePickerOpen && (
        <Suspense fallback={null}>
          <ProfilePickerModal
            open={profilePickerOpen}
            profiles={profiles}
            activeProfileId={activeProfileId}
            onSelectProfile={(id) => void handleSelectProfile(id)}
            onAddProfile={() => {
              setProfilePickerOpen(false);
              setAddSourceEditProfile(null);
              setAddSourceOpen(true);
            }}
            onEditProfile={(prof) => {
              setProfilePickerOpen(false);
              setAddSourceEditProfile(prof);
              setAddSourceOpen(true);
            }}
            onManageProfiles={() => {
              setSettingsEditProfile(null);
              setSettingsTab('profiles');
              setSettingsOpen(true);
            }}
            onClose={() => setProfilePickerOpen(false)}
          />
        </Suspense>
      )}

      {quickCleanKind !== null && (
        <Suspense fallback={null}>
          <QuickCleanModal
            open={quickCleanKind !== null}
            onClose={() => setQuickCleanKind(null)}
            profileId={activeProfileId || 'default'}
            initialKind={quickCleanKind || 'live'}
            categoriesByKind={categories}
            settings={settings}
            onUpdateSettings={(patch) => {
              const bridge = getDesktopBridge();
              setSettings((s) => ({ ...s, ...patch }));
              if (bridge) {
                void bridge.profiles.updateSettings(patch).then((saved) => setSettings(saved));
              }
            }}
            onPrefsChanged={() => setCatalogPrefsRev((r) => r + 1)}
          />
        </Suspense>
      )}

      {/* Standalone Modern Profile / Source Setup Wizard (auto-opens on first run when 0 profiles exist) */}
      <AddSourceModal
        open={addSourceOpen}
        isFirstRun={profiles.length === 0 && !addSourceEditProfile}
        editProfile={addSourceEditProfile}
        existingProfileCount={profiles.length}
        onClose={() => {
          setAddSourceOpen(false);
          setAddSourceEditProfile(null);
        }}
        onSaveProfile={async (prof) => {
          const bridge = getDesktopBridge();
          if (!bridge) return;
          await bridge.profiles.save(prof);
          await bridge.profiles.setActive(prof.id);
          await loadAppState();
          await syncProfileCatalog(prof);
        }}
        onImportedVtxSync={async () => {
          await loadAppState();
          showToast('VTX1: sync imported successfully.');
        }}
        t={t}
      />

      {/* Parental Control PIN Prompt Dialog */}
      <PinLockDialog
        open={pinDialogOpen}
        targetName={pinTargetName}
        t={t}
        onCancel={() => {
          pendingAfterUnlockRef.current = null;
          setPinTargetName('');
          setPinDialogOpen(false);
        }}
        onVerify={async (pin) => {
          const bridge = getDesktopBridge();
          if (!bridge) return false;
          const ok = await bridge.parental.verifyPin(pin);
          if (ok) {
            setParentalUnlocked(true);
            setPinTargetName('');
            setPinDialogOpen(false);
            showToast('Parental control unlocked for this session.');
            const fn = pendingAfterUnlockRef.current;
            pendingAfterUnlockRef.current = null;
            if (fn) fn();
          }
          return ok;
        }}
      />

      {/* Draggable & Resizable Floating Corner Mini-Player */}
      {showFloatingMiniPlayer && activeMedia && (
        <FloatingMiniPlayer
          title={activeMedia.title}
          isLive={activeMedia.kind === 'live'}
          onExpand={() => {
            if (activeMedia.id.startsWith('local_') || activeMedia.offlineDownloadId) {
              setActiveTab('downloads');
              setOfflineTheaterOpen(true);
            } else if (activeMedia.kind === 'live') setActiveTab('live');
            else if (activeMedia.kind === 'series') setActiveTab('series');
            else setActiveTab('vod');
          }}
          onToggleAlwaysOnTop={async () => {
            const bridge = getDesktopBridge();
            if (!bridge) return;
            const st = await bridge.window.getState().catch(() => null);
            const next = await bridge.window.setAlwaysOnTop(!st?.isAlwaysOnTop);
            showToast(next ? 'Window pinned Always on Top.' : 'Unpinned Always on Top.');
          }}
          onClose={() => {
            sendTraktScrobble('stop');
            void controller.stop().then(() => refreshProgress());
            setActiveMedia(null);
            setUnsupportedCodec(null);
          }}
        >
          <VideoStageSlot
            host={videoHostEl}
            parkingRef={videoParkingRef}
            active={showFloatingMiniPlayer}
          />
        </FloatingMiniPlayer>
      )}

      {/* Full-window Drag-and-Drop Local Video / Subtitle / Playlist Dropzone */}
      {isFileDragActive && (
        <div className="fixed inset-0 z-[95] bg-[#060913]/85 backdrop-blur-md flex items-center justify-center p-6 pointer-events-none">
          <div
            className="max-w-md w-full rounded-2xl border-2 border-dashed p-8 text-center shadow-2xl"
            style={{
              borderColor: 'var(--accent-light)',
              background: 'rgba(15, 23, 42, 0.92)',
            }}
          >
            <div
              className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center mb-4"
              style={{
                background: 'var(--accent-surface)',
                border: '1px solid var(--accent-border)',
              }}
            >
              <Film className="w-7 h-7" style={{ color: 'var(--accent-light)' }} />
            </div>
            <h3 className="text-lg font-bold text-white">
              {t('drop_to_play_title', 'Drop to Play in VortixTV')}
            </h3>
            <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
              {t(
                'drop_to_play_desc',
                'Drop a video to play, a subtitle onto an active video, or a playlist to import.'
              )}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5 mt-4 text-[11px] font-mono">
              <span className="px-2 py-0.5 rounded-full bg-white/10 text-cyan-300">
                .mkv · .mp4 · .ts · .avi · .mov
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white/10 text-emerald-300">
                .srt · .vtt · .ass
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white/10 text-amber-300">
                .m3u · .m3u8
              </span>
            </div>
          </div>
        </div>
      )}

      <AppOverlays
        activeReminderBanner={activeReminderBanner}
        onTuneReminderNow={(rem) => {
          setActiveReminderBanner(null);
          void findChannelById(rem.channelId, rem.channelName).then((ch) => {
            if (ch) {
              setActiveTab('live');
              void handlePlayChannel(ch);
            }
          });
        }}
        onDismissReminder={() => setActiveReminderBanner(null)}
        updaterStatus={updaterStatus}
        updateBannerDismissedVer={updateBannerDismissedVer}
        onDismissUpdateBanner={setUpdateBannerDismissedVer}
        toast={toast}
      />
    </div>
  );
};
