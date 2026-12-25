import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  CatalogCategory,
  CatalogItem,
  DvrRecordingRecord,
  EpgChannelMapping,
  EpgProgram,
  RichMediaMetadata,
  SeriesEpisode,
  SeriesSeason,
  VodDownloadRecord,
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
  evaluateWatchlistRulesForChannel,
  findDueReminders,
  findDueScheduledDvrJobs,
  getPlaylistAutoUpdateIntervalMs,
  isAutoRefreshDue,
  listEpgReminders,
  listScheduledDvrJobs,
  listWatchlistRules,
  markAutoRefreshed,
  markReminderTriggered,
  removeEpgReminder,
  removeScheduledDvrJob,
  toggleEpgReminder,
  toggleScheduledDvrJob,
  toggleWatchlistRule,
  updateScheduledDvrStatus,
  type DvrWatchlistRule,
  type EpgReminder,
  type ScheduledDvrJob,
} from './core/epgScheduler';
import { findBackupChannels, normalizeChannelTitleForBackup } from './core/liveFailover';
import { PlayerController, selectWebEngine } from './core/playerController';
import {
  isBackupOverdue,
  resolveKeymap,
  setPreferredClockFormat,
} from './core/systemTools';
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
import { CommandPalette } from './components/CommandPalette';
import { DownloadsDvrView } from './components/DownloadsDvrView';
import { EpgGridModal } from './components/EpgGridModal';
import { FloatingMiniPlayer } from './components/FloatingMiniPlayer';
import { HomeHubView } from './components/HomeHubView';
import { LibraryView } from './components/LibraryView';
import { LiveTvWorkspace } from './components/LiveTvWorkspace';
import { MultiViewWorkspace } from './components/MultiViewWorkspace';
import { PinLockDialog } from './components/PinLockDialog';
import { ProfilePickerModal } from './components/ProfilePickerModal';
import { QuickCleanModal } from './components/QuickCleanModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { VideoStage } from './components/VideoStage';
import { VodSeriesBrowser } from './components/VodSeriesBrowser';

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'blue',
  surfaceTheme: 'liquid-glass',
  uiScale: 100,
  uiFontSize: 'normal',
  uiEffectsMode: 'full',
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
  const [dvrRecordings, setDvrRecordings] = useState<DvrRecordingRecord[]>([]);
  const [vodDownloads, setVodDownloads] = useState<VodDownloadRecord[]>([]);
  const [offlineTheaterOpen, setOfflineTheaterOpen] = useState(false);
  const [parentalUnlocked, setParentalUnlocked] = useState(false);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const pendingAfterUnlockRef = useRef<(() => void) | null>(null);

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
  const [playbackEndedNonce, setPlaybackEndedNonce] = useState(0);
  const [quickCleanKind, setQuickCleanKind] = useState<'live' | 'vod' | 'series' | null>(null);
  const [catalogPrefsRev, setCatalogPrefsRev] = useState(0);
  const [profilePickerOpen, setProfilePickerOpen] = useState(false);
  const [settingsEditProfile, setSettingsEditProfile] = useState<PortalProfile | null>(null);
  const [updaterStatus, setUpdaterStatus] = useState<AutoUpdateStatus | null>(null);
  const [updateBannerDismissedVer, setUpdateBannerDismissedVer] = useState<string>('');
  const startupModeHandledRef = useRef(false);
  const [epgReminders, setEpgReminders] = useState<EpgReminder[]>(() => listEpgReminders());
  const [scheduledDvrJobs, setScheduledDvrJobs] = useState<ScheduledDvrJob[]>(() =>
    listScheduledDvrJobs()
  );
  const [watchlistRules, setWatchlistRules] = useState<DvrWatchlistRule[]>(() =>
    listWatchlistRules()
  );
  const [activeReminderBanner, setActiveReminderBanner] = useState<{
    reminder: EpgReminder;
    countdownSec: number;
  } | null>(null);
  const [activeLiveProgramMap, setActiveLiveProgramMap] = useState<Record<string, EpgProgram>>({});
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
    ((ch: CatalogItem, playerOverride?: 'web' | ExternalPlayerKind) => Promise<void>) | null
  >(null);
  const liveChannelsRef = useRef<CatalogItem[]>([]);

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
              setPlaybackEndedNonce((n) => n + 1);
              showToast('Playback finished.');
            }
          },
          onError: (err) => {
            showToast(err.message);
          },
          onStatus: (msg) => {
            showToast(msg);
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
      `effects-${settings.uiEffectsMode || 'full'}`,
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
    settings.uiEffectsMode,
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
      if (urls.length === 0) return;

      const cacheKey = `${prof.id}|${urls.join(',')}`;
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
          await bridge.epg.loadXmltv({ urls, profileId: prof.id });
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
      if (hasCached && (prof.epgUrl || (prof.extraEpgUrls && prof.extraEpgUrls.length > 0))) {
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
      if (
        (savedSettings.epgRefreshHours ?? 12) > 0 &&
        (active.epgUrl || (active.extraEpgUrls && active.extraEpgUrls.length > 0)) &&
        isAutoRefreshDue(`epg_${active.id}`, (savedSettings.epgRefreshHours ?? 12) * 3600_000)
      ) {
        const urls = [active.epgUrl, ...(active.extraEpgUrls || [])].filter(Boolean) as string[];
        void bridge.epg.loadXmltv({ urls, profileId: active.id }).then(() => {
          markAutoRefreshed(`epg_${active.id}`);
        });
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

  // Subscribe to Live DVR Recording & Offline VOD Download status streams
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    void bridge.dvr.list().then(setDvrRecordings).catch(() => undefined);
    void bridge.downloads.list().then(setVodDownloads).catch(() => undefined);
    const unsubDvr = bridge.dvr.onStateChanged(setDvrRecordings);
    const unsubDl = bridge.downloads.onStateChanged(setVodDownloads);
    return () => {
      unsubDvr();
      unsubDl();
    };
  }, []);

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

  // Global keyboard shortcuts: Ctrl+K (Search), Ctrl+=/-/0 (UI Scale), G (EPG), C (Channels), E (Episodes), M (Multi-View)
  useEffect(() => {
    const applyScaleStep = (nextScale: number) => {
      const clamped = Math.max(85, Math.min(150, Math.round(nextScale)));
      setSettings((s) => ({ ...s, uiScale: clamped }));
      const bridge = getDesktopBridge();
      if (bridge) {
        void bridge.profiles.updateSettings({ uiScale: clamped }).then((saved) => setSettings(saved));
      }
      showToast(`UI Scale: ${clamped}%`);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void getDesktopBridge()?.window.toggleFullscreen();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          applyScaleStep((settingsRef.current.uiScale || 100) + 10);
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          applyScaleStep((settingsRef.current.uiScale || 100) - 10);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          applyScaleStep(100);
          return;
        }
      }
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput || settingsOpen || commandPaletteOpen || profilePickerOpen) return;

      const km = resolveKeymap(settingsRef.current.keymap);
      const key = e.key.toLowerCase();
      if (key === km.epg && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setEpgGridOpen((v) => !v);
      } else if (key === km.channels && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setChannelDrawerOpen((v) => !v);
      } else if (key === km.episodes && !e.ctrlKey && !e.altKey) {
        if (activeMediaRef.current?.kind === 'series') {
          e.preventDefault();
          setEpisodesDrawerOpen((v) => !v);
        }
      } else if (key === km.multiview && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setEpgGridOpen(false);
        setActiveTab((t) => (t === 'multiview' ? 'live' : 'multiview'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, commandPaletteOpen, profilePickerOpen, showToast]);

  const startPlayback = useCallback(
    async (
      media: ActivePlaybackMedia,
      playerChoice: 'web' | ExternalPlayerKind = preferredPlayer,
      opts?: { allowHtml5?: boolean }
    ) => {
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

        if (playerChoice === 'mpv' && (settings.mpvWindowMode || 'embedded') === 'embedded') {
          await controller.loadEmbeddedMpv(sourceInput);
        } else if (playerChoice === 'mpv' || playerChoice === 'vlc') {
          await controller.launchExternal({
            player: playerChoice,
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
    [controller, preferredPlayer, settings.mpvWindowMode, showToast]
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
      const proxyUrl = await bridge.playback.buildProxyUrl({
        url: finalUrl,
        kind: item.drmMeta?.manifestType === 'mpd' ? 'dash' : 'stream',
        headers: item.drmMeta?.streamHeaders,
        userAgent: item.drmMeta?.userAgent || targetProfile?.userAgent,
        referer: targetProfile?.httpReferer,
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

  const requestParentalUnlock = useCallback((afterUnlock?: () => void) => {
    pendingAfterUnlockRef.current = afterUnlock || null;
    setPinDialogOpen(true);
  }, []);

  const recordingChannelIdSet = useMemo(
    () => new Set(dvrRecordings.filter((r) => r.status === 'recording').map((r) => r.channelId)),
    [dvrRecordings]
  );

  const handleToggleRecordChannel = useCallback(
    async (channel: CatalogItem) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const activeRec = dvrRecordings.find(
        (r) => r.status === 'recording' && r.channelId === channel.id
      );
      if (activeRec) {
        await bridge.dvr.stop(activeRec.id);
        showToast(`Stopped recording "${channel.name}".`);
        return;
      }
      try {
        const { proxyUrl } = await resolveStreamToProxy(channel.cmd, {
          drmMeta: channel.drmMeta,
          isLive: false,
          cmd: channel.cmd,
          streamType: 'itv',
          multiView: true,
        });
        await bridge.dvr.start({
          channelId: channel.id,
          channelName: channel.name,
          profileId: activeProfileId || undefined,
          proxyUrl,
        });
        showToast(`Recording "${channel.name}" (.ts) started.`);
      } catch (err) {
        showToast(`Recording error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, dvrRecordings, resolveStreamToProxy, showToast]
  );

  const handleBrowseDownloadsDir = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return null;
    const dir = await bridge.downloads.browseDir();
    if (dir) {
      setSettings((s) => ({ ...s, downloadsDir: dir }));
      showToast(`VOD download folder set to: ${dir}`);
    }
    return dir;
  }, [showToast]);

  const handleDownloadVod = useCallback(
    async (item: CatalogItem) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      try {
        let outputDir = settingsRef.current.downloadsDir || undefined;
        if (settingsRef.current.askDownloadFolder) {
          const picked = await bridge.downloads.browseDir();
          if (!picked) return;
          outputDir = picked;
          setSettings((s) => ({ ...s, downloadsDir: picked }));
        }
        const { proxyUrl, originalUrl } = await resolveStreamToProxy(item.cmd, {
          drmMeta: item.drmMeta,
          isLive: false,
          cmd: item.cmd,
          streamType: 'vod',
        });
        const extMatch = originalUrl.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i);
        await bridge.downloads.start({
          mediaId: item.id,
          title: item.name,
          kind: 'vod',
          profileId: activeProfileId || undefined,
          poster: item.poster,
          proxyUrl,
          ext: item.ext || extMatch?.[1] || 'mp4',
          outputDir,
        });
        showToast(
          outputDir
            ? `Queued offline download: "${item.name}" → ${outputDir}`
            : `Queued offline download: "${item.name}"`
        );
      } catch (err) {
        showToast(`Download error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, resolveStreamToProxy, showToast]
  );

  const handleDownloadEpisode = useCallback(
    async (series: CatalogItem, ep: SeriesEpisode) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      try {
        let outputDir = settingsRef.current.downloadsDir || undefined;
        if (settingsRef.current.askDownloadFolder) {
          const picked = await bridge.downloads.browseDir();
          if (!picked) return;
          outputDir = picked;
          setSettings((s) => ({ ...s, downloadsDir: picked }));
        }
        const { proxyUrl, originalUrl } = await resolveStreamToProxy(ep.cmd, {
          drmMeta: ep.drmMeta || series.drmMeta,
          isLive: false,
          cmd: ep.cmd,
          streamType: 'series',
          seriesNum: ep.seriesNum,
        });
        const extMatch = originalUrl.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i);
        const dlTitle = `${series.name} - S${ep.seasonNum}E${ep.episodeNum} - ${ep.title}`;
        await bridge.downloads.start({
          mediaId: ep.id,
          title: dlTitle,
          kind: 'series',
          profileId: activeProfileId || undefined,
          poster: series.poster,
          proxyUrl,
          ext: ep.ext || extMatch?.[1] || 'mp4',
          outputDir,
        });
        showToast(
          outputDir
            ? `Queued episode download: S${ep.seasonNum}E${ep.episodeNum} → ${outputDir}`
            : `Queued episode download: S${ep.seasonNum}E${ep.episodeNum}`
        );
      } catch (err) {
        showToast(`Download error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, resolveStreamToProxy, showToast]
  );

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

  const handlePlayLocalMedia = useCallback(
    async (title: string, subtitle: string, playUrl: string, fileName: string, mediaId: string) => {
      setActiveTab('downloads');
      setOfflineTheaterOpen(true);
      await startPlayback({
        id: mediaId,
        kind: 'vod',
        title,
        subtitle,
        proxyUrl: playUrl,
        originalUrl: fileName,
      });
    },
    [startPlayback]
  );

  const handlePlayChannel = useCallback(
    async (channel: CatalogItem, playerOverride?: 'web' | ExternalPlayerKind) => {
      const prevCh = activeMediaRef.current?.sourceChannel;
      if (prevCh && prevCh.id !== channel.id) {
        setPreviousLiveChannel(prevCh);
        if (normalizeChannelTitleForBackup(prevCh.name) !== normalizeChannelTitleForBackup(channel.name)) {
          triedBackupIdsRef.current.clear();
        }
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

  // Windows Hardware Media Keys & System Media Transport Controls (SMTC via navigator.mediaSession)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!activeMedia) {
      try {
        ms.metadata = null;
        ms.playbackState = 'none';
      } catch {
        // ignore
      }
      return;
    }

    try {
      const art = activeMedia.logo || activeMedia.sourceSeries?.poster;
      ms.metadata = new MediaMetadata({
        title: activeMedia.title,
        artist: activeMedia.subtitle || (activeMedia.kind === 'live' ? 'Live TV' : 'VortixTV'),
        album: activeProfile?.name || 'VortixTV',
        artwork:
          art && /^https?:\/\//i.test(art) ? [{ src: art, sizes: '256x256', type: 'image/png' }] : [],
      });
      ms.playbackState = 'playing';
    } catch {
      // ignore unsupported artwork/metadata
    }

    const safeSetHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // ignore unsupported action on older Chromium builds
      }
    };

    const stepLiveChannel = (delta: number) => {
      const cur = activeMediaRef.current?.sourceChannel;
      const list = liveChannelsRef.current;
      if (!cur || list.length < 2) return;
      const idx = list.findIndex((c) => c.id === cur.id);
      if (idx < 0) return;
      const nextCh = list[(idx + delta + list.length) % list.length];
      if (nextCh && handlePlayChannelRef.current) {
        void handlePlayChannelRef.current(nextCh);
      }
    };

    safeSetHandler('play', () => {
      void controller.play();
      try {
        ms.playbackState = 'playing';
      } catch {
        // ignore
      }
    });
    safeSetHandler('pause', () => {
      void controller.pause();
      try {
        ms.playbackState = 'paused';
      } catch {
        // ignore
      }
    });
    safeSetHandler('stop', () => {
      sendTraktScrobble('stop');
      void controller.stop().then(() => refreshProgress());
      setActiveMedia(null);
      setUnsupportedCodec(null);
    });
    safeSetHandler('seekbackward', (details) => {
      const offset = details?.seekOffset || 15;
      void controller.seek(Math.max(0, telemetryRef.current.positionSec - offset));
    });
    safeSetHandler('seekforward', (details) => {
      const offset = details?.seekOffset || 15;
      void controller.seek(telemetryRef.current.positionSec + offset);
    });
    safeSetHandler('previoustrack', () => stepLiveChannel(-1));
    safeSetHandler('nexttrack', () => stepLiveChannel(1));

    return () => {
      safeSetHandler('play', null);
      safeSetHandler('pause', null);
      safeSetHandler('stop', null);
      safeSetHandler('seekbackward', null);
      safeSetHandler('seekforward', null);
      safeSetHandler('previoustrack', null);
      safeSetHandler('nexttrack', null);
    };
  }, [activeMedia, activeProfile, controller, refreshProgress, sendTraktScrobble]);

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

  // Group 4: EPG Reminders, Scheduled DVR Jobs, Keyword Watchlist Rules & Live Restart
  const reminderSlotIdSet = useMemo(
    () => new Set(epgReminders.map((r) => r.id)),
    [epgReminders]
  );
  const scheduledDvrSlotIdSet = useMemo(
    () => new Set(scheduledDvrJobs.map((j) => j.id)),
    [scheduledDvrJobs]
  );

  const handleToggleProgramReminder = useCallback(
    (channel: CatalogItem, program: EpgProgram) => {
      const res = toggleEpgReminder({
        profileId: activeProfileId || 'default',
        channelId: channel.id,
        channelName: channel.name,
        programTitle: program.title,
        startSec: program.startSec,
        stopSec: program.stopSec,
        autoTune: true,
      });
      setEpgReminders(res.reminders);
      showToast(
        res.added
          ? `Reminder set: "${program.title}" on ${channel.name} (auto-tune)`
          : `Removed reminder for "${program.title}"`
      );
    },
    [activeProfileId, showToast]
  );

  const handleToggleProgramScheduledDvr = useCallback(
    (channel: CatalogItem, program: EpgProgram) => {
      const res = toggleScheduledDvrJob({
        profileId: activeProfileId || 'default',
        channelId: channel.id,
        channelName: channel.name,
        programTitle: program.title,
        startSec: program.startSec,
        stopSec: program.stopSec,
      });
      setScheduledDvrJobs(res.jobs);
      showToast(
        res.added
          ? `Scheduled DVR recording: "${program.title}" on ${channel.name}`
          : `Cancelled scheduled recording for "${program.title}"`
      );
    },
    [activeProfileId, showToast]
  );

  const handleActiveProgramsLoaded = useCallback(
    (channel: CatalogItem, programs: EpgProgram[]) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const current = programs.find((p) => p.startSec <= nowSec && p.stopSec > nowSec);
      if (current) {
        setActiveLiveProgramMap((prev) => ({ ...prev, [channel.id]: current }));
      }
      const evalRes = evaluateWatchlistRulesForChannel(
        activeProfileId || 'default',
        channel,
        programs,
        nowSec
      );
      if (evalRes.scheduledJobs > 0 || evalRes.addedReminders > 0) {
        setScheduledDvrJobs(listScheduledDvrJobs());
        setEpgReminders(listEpgReminders());
        showToast(
          `Watchlist matched on ${channel.name}: +${evalRes.scheduledJobs} DVR, +${evalRes.addedReminders} reminders`
        );
      }
    },
    [activeProfileId, showToast]
  );

  const findChannelById = useCallback(
    async (channelId: string, channelName: string): Promise<CatalogItem | null> => {
      const direct =
        liveChannels.find((c) => c.id === channelId) ||
        favoriteLiveItems.find((c) => c.id === channelId) ||
        mergedLiveChannels?.find((c) => c.id === channelId);
      if (direct) return direct;
      const bridge = getDesktopBridge();
      if (!bridge || !activeProfileId) return null;
      const res = await bridge.catalog
        .search({ profileId: activeProfileId, query: channelName, kinds: ['live'], limit: 10 })
        .catch(() => ({ items: [] as CatalogItem[] }));
      return res.items.find((c) => c.id === channelId) || res.items[0] || null;
    },
    [liveChannels, favoriteLiveItems, mergedLiveChannels, activeProfileId]
  );

  // Background 5-second scheduler loop for EPG Auto-Tune Reminders & Scheduled DVR Jobs
  useEffect(() => {
    const tick = async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const dueReminders = findDueReminders(listEpgReminders(), nowSec, 15);
      if (dueReminders.length > 0) {
        const first = dueReminders[0];
        setEpgReminders(markReminderTriggered(first.id));
        setActiveReminderBanner({ reminder: first, countdownSec: 15 });
      }

      const dueJobs = findDueScheduledDvrJobs(listScheduledDvrJobs(), nowSec);
      if (dueJobs.length > 0) {
        const bridge = getDesktopBridge();
        if (!bridge) return;
        for (const job of dueJobs) {
          setScheduledDvrJobs(updateScheduledDvrStatus(job.id, 'recording'));
          const ch = await findChannelById(job.channelId, job.channelName);
          if (!ch) {
            setScheduledDvrJobs(updateScheduledDvrStatus(job.id, 'missed'));
            continue;
          }
          try {
            const { proxyUrl } = await resolveStreamToProxy(ch.cmd, {
              drmMeta: ch.drmMeta,
              isLive: false,
              cmd: ch.cmd,
              streamType: 'itv',
              multiView: true,
            });
            const durationLimitSec = Math.max(60, Math.floor(job.stopSec - nowSec));
            await bridge.dvr.start({
              channelId: ch.id,
              channelName: `${ch.name} - ${job.programTitle}`,
              profileId: activeProfileId || undefined,
              proxyUrl,
              durationLimitSec,
            });
            showToast(`Scheduled DVR started: "${job.programTitle}" on ${ch.name}`);
          } catch {
            setScheduledDvrJobs(updateScheduledDvrStatus(job.id, 'missed'));
          }
        }
      }
    };

    const timer = setInterval(() => void tick(), 5000);
    return () => clearInterval(timer);
  }, [activeProfileId, findChannelById, resolveStreamToProxy, showToast]);

  // Countdown tick for active Auto-Tune Reminder Banner
  useEffect(() => {
    if (!activeReminderBanner) return;
    if (activeReminderBanner.countdownSec <= 0) {
      const rem = activeReminderBanner.reminder;
      setActiveReminderBanner(null);
      if (rem.autoTune) {
        void findChannelById(rem.channelId, rem.channelName).then((ch) => {
          if (ch) {
            setActiveTab('live');
            void handlePlayChannel(ch);
            showToast(`Auto-tuned to ${ch.name} for "${rem.programTitle}"`);
          }
        });
      }
      return;
    }
    const t = setTimeout(() => {
      setActiveReminderBanner((prev) =>
        prev ? { ...prev, countdownSec: prev.countdownSec - 1 } : null
      );
    }, 1000);
    return () => clearTimeout(t);
  }, [activeReminderBanner, findChannelById, handlePlayChannel, showToast]);

  // Periodic background Playlist Auto-Update & XMLTV EPG Auto-Refresh timer (checks every 5 min)
  useEffect(() => {
    if (!activeProfile) return;
    const timer = setInterval(() => {
      const playlistMs = getPlaylistAutoUpdateIntervalMs(settings.playlistAutoUpdate);
      if (playlistMs > 0 && isAutoRefreshDue(`playlist_${activeProfile.id}`, playlistMs)) {
        markAutoRefreshed(`playlist_${activeProfile.id}`);
        void syncProfileCatalog(activeProfile);
      }
      const epgHrs = settings.epgRefreshHours ?? 12;
      if (
        epgHrs > 0 &&
        (activeProfile.epgUrl || (activeProfile.extraEpgUrls && activeProfile.extraEpgUrls.length > 0)) &&
        isAutoRefreshDue(`epg_${activeProfile.id}`, epgHrs * 3600_000)
      ) {
        markAutoRefreshed(`epg_${activeProfile.id}`);
        void ensureProfileEpgLoaded(activeProfile, liveChannels, { forceReload: true });
      }
    }, 5 * 60_000);
    return () => clearInterval(timer);
  }, [
    activeProfile,
    settings.playlistAutoUpdate,
    settings.epgRefreshHours,
    liveChannels,
    syncProfileCatalog,
    ensureProfileEpgLoaded,
  ]);

  const activeNowProgramForRestart = useMemo(() => {
    if (!activeMedia || activeMedia.kind !== 'live' || activeMedia.isArchive) return null;
    const chKey = activeMedia.channelKey || activeMedia.id;
    return nowNextByChannel[chKey]?.now || activeLiveProgramMap[chKey] || null;
  }, [activeMedia, nowNextByChannel, activeLiveProgramMap]);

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
          quickCleanKind !== null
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
      drawerOpen={channelDrawerOpen}
      onToggleDrawer={(force) =>
        setChannelDrawerOpen((prev) => (typeof force === 'boolean' ? force : !prev))
      }
      episodesDrawerOpen={episodesDrawerOpen}
      onToggleEpisodesDrawer={(force) =>
        setEpisodesDrawerOpen((prev) => (typeof force === 'boolean' ? force : !prev))
      }
      onSelectEpisode={(series, ep) =>
        void handlePlayEpisode(series, ep, 0, preferredPlayer, null, activeMedia?.seriesSeasons)
      }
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
      playbackEndedNonce={playbackEndedNonce}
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
          preferredPlayer={preferredPlayer}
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
              onBrowseDownloadsDir={() => void handleBrowseDownloadsDir()}
              catalogPrefsRev={catalogPrefsRev}
              onOpenQuickClean={() => setQuickCleanKind(activeTab)}
            />
          )}

          {activeTab === 'multiview' && (
            <MultiViewWorkspace
              profile={activeProfile}
              accountStatus={activeAccountStatus}
              channels={liveChannels}
              favoriteLiveItems={favoriteLiveItems}
              initialChannel={activeMedia?.sourceChannel || null}
              activeRecordings={dvrRecordings}
              resolveMultiViewStream={resolveMultiViewStream}
              onExpandToLive={(ch) => {
                setActiveTab('live');
                void handlePlayChannel(ch);
              }}
              onToggleRecordChannel={(ch) => void handleToggleRecordChannel(ch)}
            />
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
                    ← Back to DVR &amp; Offline Downloads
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
                      dl.mediaId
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
            ))}

          {(activeTab === 'favorites' || activeTab === 'history') && (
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
          )}
        </main>
      </div>

      {/* 2D Multi-Channel EPG Grid Modal (G key) — Player remains visible above grid */}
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

      {/* Unified Command Palette (Ctrl+K) */}
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        activeProfileId={activeProfileId}
        profiles={profiles}
        liveItems={liveChannels}
        vodItems={vodItems}
        seriesItems={seriesItems}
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

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        t={t}
        profiles={profiles}
        activeProfileId={activeProfileId}
        settings={settings}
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
        onChangePreferredPlayer={handleChangePreferredPlayer}
        onRefreshDetectedPlayers={refreshDetectedPlayers}
        onReloadEpg={async (urls) => {
          const bridge = getDesktopBridge();
          if (!bridge) return;
          const summary = await bridge.epg.loadXmltv({ urls, profileId: activeProfileId });
          await refreshMappingsAndNowNext(
            activeProfileId,
            liveChannels,
            activeProfile?.epgOffsetHours || 0,
            settings.epgFuzzyEnabled
          );
          showToast(
            `EPG loaded: ${summary.channelCount} channels, ${summary.programCount} programmes.`
          );
        }}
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
        liveCategories={categories.live}
        liveChannels={liveChannels}
        onDeadChannelsHidden={(count) => {
          setCatalogPrefsRev((r) => r + 1);
          showToast(`Hidden ${count} dead channel(s) from Live TV.`);
        }}
        initialEditProfile={settingsEditProfile}
        onConsumedInitialEditProfile={() => setSettingsEditProfile(null)}
      />

      {/* Exact VortixTV "Who's watching?" Full-Screen Profile Picker Modal */}
      <ProfilePickerModal
        open={profilePickerOpen}
        profiles={profiles}
        activeProfileId={activeProfileId}
        onSelectProfile={(id) => void handleSelectProfile(id)}
        onAddProfile={() => {
          setSettingsEditProfile(null);
          setSettingsTab('profiles');
          setSettingsOpen(true);
        }}
        onEditProfile={(prof) => {
          setSettingsEditProfile(prof);
          setSettingsTab('profiles');
          setSettingsOpen(true);
        }}
        onManageProfiles={() => {
          setSettingsEditProfile(null);
          setSettingsTab('profiles');
          setSettingsOpen(true);
        }}
        onClose={() => setProfilePickerOpen(false)}
      />

      {/* Quick Clean & Category Manager Modal (Group 3) */}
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

      {/* Parental Control PIN Prompt Dialog */}
      <PinLockDialog
        open={pinDialogOpen}
        onCancel={() => {
          pendingAfterUnlockRef.current = null;
          setPinDialogOpen(false);
        }}
        onVerify={async (pin) => {
          const bridge = getDesktopBridge();
          if (!bridge) return false;
          const ok = await bridge.parental.verifyPin(pin);
          if (ok) {
            setParentalUnlocked(true);
            setPinDialogOpen(false);
            showToast('Parental control unlocked for this session.');
            const fn = pendingAfterUnlockRef.current;
            pendingAfterUnlockRef.current = null;
            if (fn) fn();
          }
          return ok;
        }}
      />

      {/* Auto-Tune Reminder Floating Banner */}
      {activeReminderBanner && (
        <div
          role="alert"
          className="fixed top-14 right-4 z-50 w-80 rounded-2xl border border-amber-400/50 bg-[#0b1022]/95 backdrop-blur-xl shadow-2xl p-3.5 space-y-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                Starting Soon · Auto-Tune in {activeReminderBanner.countdownSec}s
              </div>
              <div className="text-xs font-bold text-white truncate mt-0.5">
                {activeReminderBanner.reminder.programTitle}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {activeReminderBanner.reminder.channelName}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const rem = activeReminderBanner.reminder;
                setActiveReminderBanner(null);
                void findChannelById(rem.channelId, rem.channelName).then((ch) => {
                  if (ch) {
                    setActiveTab('live');
                    void handlePlayChannel(ch);
                  }
                });
              }}
              className="flex-1 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              Tune Now
            </button>
            <button
              type="button"
              onClick={() => setActiveReminderBanner(null)}
              className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-white/10 hover:bg-white/20 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Floating Update Notification Card */}
      {updaterStatus &&
        (updaterStatus.state === 'available' || updaterStatus.state === 'downloaded') &&
        updaterStatus.availableVersion &&
        updateBannerDismissedVer !== `${updaterStatus.state}:${updaterStatus.availableVersion}` && (
          <div
            role="status"
            className="fixed bottom-14 right-4 z-50 w-80 rounded-2xl border border-emerald-400/45 bg-[#0b1022]/95 backdrop-blur-xl shadow-2xl p-3.5 space-y-2.5"
          >
            <div className="space-y-0.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                {updaterStatus.state === 'downloaded'
                  ? `Update Ready · v${updaterStatus.availableVersion}`
                  : `New Update Available · v${updaterStatus.availableVersion}`}
              </div>
              <div className="text-xs text-slate-200 leading-snug">
                {updaterStatus.message ||
                  `VortixTV v${updaterStatus.availableVersion} is available.`}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {updaterStatus.state === 'downloaded' ? (
                <button
                  type="button"
                  onClick={() => void getDesktopBridge()?.updater.install()}
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Restart &amp; Install
                </button>
              ) : updaterStatus.supportedSelfUpdate ? (
                <button
                  type="button"
                  onClick={() => void getDesktopBridge()?.updater.download()}
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  Download Now
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void getDesktopBridge()?.app.openExternal(
                      updaterStatus.releaseUrl ||
                        'https://github.com/Rusty24h/VortixTV-Windows/releases'
                    )
                  }
                  className="flex-1 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  Download Release
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setUpdateBannerDismissedVer(
                    `${updaterStatus.state}:${updaterStatus.availableVersion || ''}`
                  )
                }
                className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                Later
              </button>
            </div>
          </div>
        )}

      {/* Draggable & Resizable Floating Corner Mini-Player (persists corner/size across sessions) */}
      {showFloatingMiniPlayer && activeMedia && (
        <FloatingMiniPlayer
          title={activeMedia.title}
          isLive={activeMedia.kind === 'live'}
          onExpand={() => {
            if (activeMedia.kind === 'live') setActiveTab('live');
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

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-md px-4 py-2 rounded-xl border vtx-panel-strong shadow-2xl text-xs font-medium text-white break-words"
        >
          {toast}
        </div>
      )}
    </div>
  );
};
