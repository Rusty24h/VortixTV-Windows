import type {
  CatalogCategory,
  CatalogItem,
  CatalogKind,
  DvrRecordingRecord,
  EpgChannelMapping,
  EpgMatchResult,
  EpgProgram,
  M3uParseResult,
  MagModel,
  OpenSubtitleSearchResult,
  RichMediaMetadata,
  SeriesSeason,
  StreamFormatPreference,
  StreamHeaders,
  TraktDeviceAuthPollResult,
  TraktDeviceAuthStart,
  VodDownloadRecord,
} from './media';
import type {
  AppSettings,
  AutoUpdateStatus,
  ChannelProbeResult,
  FavoriteEntry,
  PortalProfile,
  SpeedTestResult,
  VortixBackupPayload,
  VtxSyncImportResult,
  WatchHistoryEntry,
  WindowStateSnapshot,
} from './profile';
import type {
  DetectedPlayersResult,
  EmbeddedMpvBounds,
  EmbeddedMpvControlCommand,
  EmbeddedMpvInputEvent,
  EmbeddedMpvLoadRequest,
  EmbeddedMpvStateEvent,
  ExternalControlRequest,
  ExternalLaunchRequest,
  ExternalLaunchResult,
  ExternalPlaybackStateEvent,
  ExternalPlayerKind,
  PlaybackProgressRecord,
} from './playback';

export type WindowMediaControlAction = 'play-pause' | 'prev' | 'next' | 'stop';

export interface WindowMediaControlsState {
  active: boolean;
  paused: boolean;
  canStepPrev: boolean;
  canStepNext: boolean;
  prevTooltip?: string;
  nextTooltip?: string;
}

export interface ProxyUrlRequest {
  url: string;
  kind?: 'stream' | 'dash';
  headers?: StreamHeaders;
  userAgent?: string;
  referer?: string;
  origin?: string;
  cookie?: string;
  magModel?: MagModel;
  profileId?: string;
  portal?: string;
  mac?: string;
  cmd?: string;
  streamType?: 'itv' | 'vod' | 'series';
  live?: boolean;
  multiView?: boolean;
}

export interface ProxyInfo {
  baseUrl: string;
  port: number;
  token: string;
}

export interface StalkerAuthResult {
  token: string;
  endpointUrl: string;
  expiry?: string;
  parentalPin?: string;
  profile?: Record<string, unknown>;
}

export interface StalkerCreateLinkRequest {
  cmd: string;
  streamType?: 'itv' | 'vod' | 'series';
  seriesNum?: string | number;
  useTmpLink?: boolean;
  formatPreference?: StreamFormatPreference;
  alternateFormat?: boolean;
}

export interface StalkerArchiveLinkRequest {
  channelId: string;
  channelCmd: string;
  programId?: string;
  startSec: number;
  durationSec: number;
}

export interface XtreamAuthResult {
  authenticated: boolean;
  status?: string;
  expDate?: string;
  activeCons?: number;
  maxConnections?: number;
  serverProtocol?: string;
  serverPort?: string;
  timezone?: string;
}

export interface CatalogPageRequest {
  profileId: string;
  kind: CatalogKind;
  categoryId?: string;
  offset: number;
  limit: number;
  sortBy?: 'default' | 'name' | 'added' | 'rating';
}

export interface CatalogPageResponse {
  items: CatalogItem[];
  total: number;
  offset: number;
  limit: number;
}

export interface CatalogSearchRequest {
  profileId: string;
  query: string;
  kinds?: CatalogKind[];
  categoryId?: string;
  offset?: number;
  limit?: number;
}

export interface CatalogSearchResponse {
  items: CatalogItem[];
  total: number;
  tookMs: number;
}

export interface CatalogStatsResponse {
  profileId: string;
  counts: Record<CatalogKind, number>;
  categories: Record<CatalogKind, CatalogCategory[]>;
  partitions: Record<CatalogKind, number>;
}

export interface XmltvLoadRequest {
  urls: string[];
  profileId?: string;
  userAgent?: string;
  referer?: string;
}

export interface XmltvLoadSummary {
  channelCount: number;
  programCount: number;
  sourceUrls: string[];
  fetchedAt: number;
}

export interface EpgNowNextEntry {
  channelKey: string;
  epgChannelId: string;
  matchStrategy: EpgMatchResult['strategy'];
  icon?: string;
  now?: EpgProgram;
  next?: EpgProgram;
}

export interface EpgProgramSearchHit {
  epgChannelId: string;
  channelId?: string;
  channelKey?: string;
  channelName: string;
  icon?: string;
  channelItem?: CatalogItem;
  program: EpgProgram;
  isLiveNow: boolean;
}

export interface LocalVideoOpenResult {
  id: string;
  title: string;
  fileName: string;
  ext: string;
  playUrl: string;
  preferEmbeddedMpv: boolean;
  sidecarSub?: { fileName: string; text: string; encoding: string } | null;
}

export interface VortixDesktopApi {
  app: {
    getVersion(): Promise<string>;
    getUserDataPath(): Promise<string>;
    onOpenPlaylistFile(callback: (filePath: string) => void): () => void;
    getPathForFile(file: File): string;
    openExternal(url: string): Promise<boolean>;
    notify(req: { title: string; body: string }): Promise<boolean>;
  };
  window: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<void>;
    toggleFullscreen(): Promise<void>;
    close(): Promise<void>;
    getState(): Promise<WindowStateSnapshot>;
    onStateChanged(callback: (state: WindowStateSnapshot) => void): () => void;
    setZoomFactor(factor: number): Promise<number>;
    setAlwaysOnTop(active: boolean): Promise<boolean>;
    setMediaControls(state: WindowMediaControlsState): Promise<boolean>;
    onMediaControlAction(callback: (action: WindowMediaControlAction) => void): () => void;
  };
  playback: {
    setKeepAwake(active: boolean): Promise<boolean>;
    getProxyInfo(): Promise<ProxyInfo>;
    buildProxyUrl(req: ProxyUrlRequest): Promise<string>;
    abortStreams(): Promise<void>;
    getProgress(mediaId: string): Promise<PlaybackProgressRecord | null>;
    saveProgress(
      record: Omit<PlaybackProgressRecord, 'updatedAt'>
    ): Promise<PlaybackProgressRecord>;
    listProgress(): Promise<PlaybackProgressRecord[]>;
    openLocalVideo(filePath: string): Promise<LocalVideoOpenResult>;
  };
  detectPlayers(): Promise<DetectedPlayersResult>;
  browsePlayerExe(player: ExternalPlayerKind): Promise<string | null>;
  launchExternal(req: ExternalLaunchRequest): Promise<ExternalLaunchResult>;
  controlExternal(req: ExternalControlRequest): Promise<boolean>;
  onPlaybackState(callback: (event: ExternalPlaybackStateEvent) => void): () => void;
  embeddedMpv: {
    load(req: EmbeddedMpvLoadRequest): Promise<{ ok: boolean; exePath?: string; error?: string }>;
    stop(): Promise<boolean>;
    setBounds(bounds: EmbeddedMpvBounds): Promise<boolean>;
    setVisible(visible: boolean): Promise<boolean>;
    control(command: EmbeddedMpvControlCommand): Promise<boolean>;
    getState(): Promise<EmbeddedMpvStateEvent>;
    onStateChanged(callback: (event: EmbeddedMpvStateEvent) => void): () => void;
    onInput(callback: (event: EmbeddedMpvInputEvent) => void): () => void;
  };
  stalker: {
    authenticate(profile: PortalProfile): Promise<StalkerAuthResult>;
    getGenres(profile: PortalProfile): Promise<CatalogCategory[]>;
    getChannels(
      profile: PortalProfile,
      opts?: { genreId?: string; page?: number; forceAll?: boolean }
    ): Promise<{ items: CatalogItem[]; total: number }>;
    getVodCategories(profile: PortalProfile): Promise<CatalogCategory[]>;
    getVodItems(
      profile: PortalProfile,
      opts?: { categoryId?: string; page?: number; sortBy?: string; search?: string }
    ): Promise<{ items: CatalogItem[]; total: number }>;
    getSeriesCategories(profile: PortalProfile): Promise<CatalogCategory[]>;
    getSeriesItems(
      profile: PortalProfile,
      opts?: { categoryId?: string; page?: number; sortBy?: string; search?: string }
    ): Promise<{ items: CatalogItem[]; total: number }>;
    getSeriesSeasons(
      profile: PortalProfile,
      seriesId: string,
      streamType?: 'vod' | 'series'
    ): Promise<SeriesSeason[]>;
    createLink(profile: PortalProfile, req: StalkerCreateLinkRequest): Promise<{ url: string }>;
    createArchiveLink(
      profile: PortalProfile,
      req: StalkerArchiveLinkRequest
    ): Promise<{ url: string }>;
    getShortEpg(profile: PortalProfile, channelId: string, size?: number): Promise<EpgProgram[]>;
    getFullEpg(
      profile: PortalProfile,
      periodHours?: number
    ): Promise<Record<string, EpgProgram[]>>;
  };
  xtream: {
    authenticate(profile: PortalProfile): Promise<XtreamAuthResult>;
    getCategories(profile: PortalProfile, kind: CatalogKind): Promise<CatalogCategory[]>;
    getStreams(
      profile: PortalProfile,
      kind: CatalogKind,
      categoryId?: string
    ): Promise<CatalogItem[]>;
    getVodInfo(profile: PortalProfile, vodId: string): Promise<Record<string, unknown>>;
    getSeriesInfo(profile: PortalProfile, seriesId: string): Promise<Record<string, unknown>>;
    getShortEpg(profile: PortalProfile, streamId: string, limit?: number): Promise<EpgProgram[]>;
    getArchiveEpg(profile: PortalProfile, streamId: string): Promise<EpgProgram[]>;
    buildArchiveUrl(
      profile: PortalProfile,
      req: { streamId: string; startSec: number; durationSec: number }
    ): Promise<{ url: string }>;
    syncCatalogToIndex(
      profile: PortalProfile,
      kind: CatalogKind
    ): Promise<{ indexed: number; categories: number; partitions: number }>;
  };
  m3u: {
    fetchAndParse(opts: {
      url?: string;
      filePath?: string;
      userAgent?: string;
      referer?: string;
      origin?: string;
      profileId?: string;
      indexAfterParse?: boolean;
    }): Promise<M3uParseResult>;
    parseText(rawText: string, baseUrl?: string): Promise<M3uParseResult>;
    openFileDialog(): Promise<string | null>;
  };
  epg: {
    loadXmltv(req: XmltvLoadRequest): Promise<XmltvLoadSummary>;
    loadPortalEpg(profile: PortalProfile): Promise<XmltvLoadSummary>;
    loadCached(profileId: string): Promise<XmltvLoadSummary | null>;
    getNowNext(req: {
      profileId?: string;
      channels: Array<{
        channelKey: string;
        epgChannelId?: string;
        tvgName?: string;
        name: string;
      }>;
      offsetHours?: number;
      fuzzy?: boolean;
    }): Promise<EpgNowNextEntry[]>;
    getPrograms(req: {
      epgChannelId: string;
      fromSec: number;
      toSec: number;
      offsetHours?: number;
    }): Promise<EpgProgram[]>;
    searchPrograms(req: {
      query: string;
      profileId?: string;
      channels?: Array<{
        id: string;
        channelKey: string;
        epgChannelId?: string;
        tvgName?: string;
        name: string;
      }>;
      offsetHours?: number;
      fuzzy?: boolean;
      horizonHours?: number;
      limit?: number;
    }): Promise<EpgProgramSearchHit[]>;
    getMappings(profileId?: string): Promise<EpgChannelMapping[]>;
    setMapping(mapping: Omit<EpgChannelMapping, 'updatedAt'>): Promise<EpgChannelMapping>;
    deleteMapping(channelKey: string, profileId?: string): Promise<boolean>;
  };
  catalog: {
    indexItems(req: {
      profileId: string;
      kind: CatalogKind;
      items: CatalogItem[];
      categories?: CatalogCategory[];
    }): Promise<{ indexed: number; partitions: number }>;
    queryPage(req: CatalogPageRequest): Promise<CatalogPageResponse>;
    search(req: CatalogSearchRequest): Promise<CatalogSearchResponse>;
    getStats(profileId: string): Promise<CatalogStatsResponse>;
    clear(profileId: string, kind?: CatalogKind): Promise<void>;
  };
  sync: {
    exportVtxCode(
      payload?: Partial<VortixBackupPayload> & { compactQr?: boolean }
    ): Promise<string>;
    importVtxCode(code: string): Promise<VtxSyncImportResult>;
  };
  profiles: {
    list(): Promise<{ profiles: PortalProfile[]; activeProfileId: string }>;
    save(profile: PortalProfile): Promise<PortalProfile>;
    delete(profileId: string): Promise<boolean>;
    setActive(profileId: string): Promise<string>;
    getSettings(): Promise<AppSettings>;
    updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  favorites: {
    list(profileId?: string): Promise<FavoriteEntry[]>;
    toggle(entry: Omit<FavoriteEntry, 'addedAt'>): Promise<{
      isFavorite: boolean;
      favorites: FavoriteEntry[];
    }>;
    clear(profileId?: string): Promise<boolean>;
  };
  history: {
    list(profileId?: string): Promise<WatchHistoryEntry[]>;
    record(entry: Omit<WatchHistoryEntry, 'watchedAt'>): Promise<WatchHistoryEntry[]>;
    remove(id: string, profileId?: string): Promise<WatchHistoryEntry[]>;
    clear(profileId?: string): Promise<boolean>;
  };
  parental: {
    setPin(req: { newPin: string; currentPin?: string }): Promise<{ ok: boolean; error?: string }>;
    verifyPin(pin: string): Promise<boolean>;
    disable(currentPin: string): Promise<{ ok: boolean; error?: string }>;
  };
  metadata: {
    enrich(req: {
      kind: 'vod' | 'series';
      title: string;
      year?: string;
      tmdbId?: number;
      portalInfo?: Record<string, unknown>;
    }): Promise<RichMediaMetadata | null>;
    testTmdbKey(apiKey: string): Promise<{ ok: boolean; error?: string }>;
  };
  trakt: {
    startDeviceAuth(clientId: string): Promise<TraktDeviceAuthStart>;
    pollDeviceAuth(req: {
      clientId: string;
      clientSecret?: string;
      deviceCode: string;
    }): Promise<TraktDeviceAuthPollResult>;
    disconnect(): Promise<boolean>;
    scrobble(req: {
      action: 'start' | 'pause' | 'stop';
      kind: 'vod' | 'series';
      title: string;
      year?: string;
      tmdbId?: number;
      imdbId?: string;
      seasonNum?: number;
      episodeNum?: number;
      progressPct: number;
    }): Promise<{ ok: boolean; status: number }>;
    markWatched(req: {
      kind: 'vod' | 'series';
      title: string;
      year?: string;
      tmdbId?: number;
      imdbId?: string;
      seasonNum?: number;
      episodeNum?: number;
    }): Promise<{ ok: boolean; status: number }>;
    addToWatchlist(req: {
      kind: 'vod' | 'series';
      title: string;
      year?: string;
      tmdbId?: number;
      imdbId?: string;
    }): Promise<{ ok: boolean; status: number }>;
  };
  dvr: {
    list(): Promise<DvrRecordingRecord[]>;
    start(req: {
      channelId: string;
      channelName: string;
      profileId?: string;
      proxyUrl: string;
      durationLimitSec?: number;
    }): Promise<DvrRecordingRecord>;
    stop(id: string): Promise<DvrRecordingRecord | null>;
    delete(id: string): Promise<boolean>;
    getPlayUrl(id: string): Promise<string | null>;
    browseDir(): Promise<string | null>;
    openDir(): Promise<boolean>;
    getDefaultDir(): Promise<string>;
    revealFile(id: string): Promise<boolean>;
    onStateChanged(callback: (recordings: DvrRecordingRecord[]) => void): () => void;
  };
  downloads: {
    list(): Promise<VodDownloadRecord[]>;
    start(req: {
      mediaId: string;
      title: string;
      kind: 'vod' | 'series';
      profileId?: string;
      poster?: string;
      proxyUrl: string;
      ext?: string;
      outputDir?: string;
      downloadSidecarSub?: boolean;
      subtitleQuery?: string;
      subtitleLanguage?: string;
      seasonNum?: number;
      episodeNum?: number;
      tmdbId?: number;
      imdbId?: string;
    }): Promise<VodDownloadRecord>;
    pause(id: string): Promise<VodDownloadRecord | null>;
    resume(id: string, freshProxyUrl?: string): Promise<VodDownloadRecord | null>;
    delete(id: string): Promise<boolean>;
    getPlayUrl(id: string): Promise<string | null>;
    getSidecarSubtitle(
      id: string
    ): Promise<{ fileName: string; text: string; encoding: string } | null>;
    browseDir(): Promise<string | null>;
    openDir(): Promise<boolean>;
    getDefaultDir(): Promise<string>;
    revealFile(id: string): Promise<boolean>;
    onStateChanged(callback: (downloads: VodDownloadRecord[]) => void): () => void;
  };
  subtitles: {
    openLocalFile(): Promise<{ fileName: string; text: string; encoding: string } | null>;
    loadLocalPath(
      filePath: string
    ): Promise<{ fileName: string; text: string; encoding: string }>;
    searchOnline(req: {
      query: string;
      language?: string;
      tmdbId?: number;
      imdbId?: string;
      kind?: 'vod' | 'series';
      seasonNum?: number;
      episodeNum?: number;
      provider?: 'auto' | 'free' | 'opensubtitles';
    }): Promise<OpenSubtitleSearchResult[]>;
    downloadOnline(
      req:
        | number
        | {
            fileId: number;
            downloadUrl?: string;
            fileName?: string;
            source?: 'free' | 'opensubtitles';
          }
    ): Promise<{ fileName: string; text: string; encoding: string }>;
    applyToEmbeddedMpv(req: {
      text: string;
      fileName?: string;
      slot?: 'primary' | 'secondary';
    }): Promise<boolean>;
  };
  updater: {
    getStatus(): Promise<AutoUpdateStatus>;
    check(): Promise<AutoUpdateStatus>;
    download(): Promise<{ ok: boolean; error?: string }>;
    install(): Promise<boolean>;
    onStatusChanged(callback: (status: AutoUpdateStatus) => void): () => void;
  };
  backup: {
    exportJson(rendererExtras?: Record<string, string>): Promise<{
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      error?: string;
    }>;
    importJson(): Promise<{
      ok: boolean;
      canceled?: boolean;
      restoredProfiles?: number;
      restoredFavorites?: number;
      rendererExtras?: Record<string, string>;
      error?: string;
    }>;
    exportFavoritesM3u(profileId?: string): Promise<{
      ok: boolean;
      canceled?: boolean;
      filePath?: string;
      count?: number;
      error?: string;
    }>;
  };
  diagnostics: {
    runSpeedTest(targetUrl?: string): Promise<SpeedTestResult>;
    probeChannels(req: {
      channels: Array<{ id: string; url: string; userAgent?: string; referer?: string }>;
      timeoutMs?: number;
    }): Promise<ChannelProbeResult[]>;
  };
}

declare global {
  interface Window {
    vortixDesktop: VortixDesktopApi;
  }
}
