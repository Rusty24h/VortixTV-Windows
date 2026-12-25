import type { CatalogItem, CatalogKind, MagModel, ProviderType, StreamFormatPreference } from './media';

export interface PortalProfile {
  id: string;
  name: string;
  type: ProviderType;
  portal?: string;
  mac?: string;
  magModel?: MagModel;
  xtreamUrl?: string;
  xtreamUser?: string;
  xtreamPass?: string;
  m3uUrl?: string;
  m3uFileName?: string;
  epgUrl?: string;
  extraEpgUrls?: string[];
  epgOffsetHours?: number;
  userAgent?: string;
  httpReferer?: string;
  httpOrigin?: string;
  avatarIdx?: number;
}

export type ThemeAccent = 'blue' | 'purple' | 'cyan' | 'green' | 'red' | 'amber' | 'rose';
export type SurfaceTheme = 'liquid-glass' | 'classic-dark' | 'black-oled';
export type UiDensity = 'compact' | 'comfortable' | 'large';
export type AspectRatioMode = 'fit' | '16:9' | 'zoom' | 'stretch';
export type SubtitleFontKind = 'sans' | 'serif' | 'mono' | 'rounded';
export type SubtitleSizeKind = 'small' | 'medium' | 'large' | 'xlarge';
export type SubtitleEdgeKind = 'none' | 'shadow' | 'outline' | 'raised';
export type SubtitlePositionKind = 'bottom' | 'raised' | 'top';
export type PlaylistAutoUpdateMode = 'manual' | 'startup' | '6h' | '12h' | '24h';
export type StartupMode = 'home' | 'live' | 'last-view' | 'resume-last' | 'favorites' | 'profile-picker';
export type WindowStartupMode = 'last' | 'maximized' | 'fullscreen';
export type ClockFormatKind = '24h' | '12h';
export type AmbientGlowMode = 'off' | 'subtle' | 'vivid';

export interface AppKeymap {
  epg: string;
  channels: string;
  episodes: string;
  multiview: string;
  aspect: string;
  recall: string;
  bookmark: string;
}

export interface AutoUpdateStatus {
  state:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error'
    | 'dev-mode';
  currentVersion: string;
  availableVersion?: string;
  releaseName?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  supportedSelfUpdate?: boolean;
  progressPct?: number;
  bytesPerSecond?: number;
  transferredBytes?: number;
  totalBytes?: number;
  checkedAt?: number;
  message?: string;
}

export interface SpeedTestResult {
  mbps: number;
  latencyMs: number;
  bytesDownloaded: number;
  elapsedMs: number;
  tier: '4K UHD Ready' | '1080p HD Ready' | '720p SD Ready' | 'Slow Connection';
  recommendedBuffer: string;
  testedUrl: string;
  error?: string;
}

export interface ChannelProbeResult {
  channelId: string;
  ok: boolean;
  status: number;
  latencyMs: number;
  error?: string;
}

export interface AppSettings {
  theme: ThemeAccent;
  surfaceTheme: SurfaceTheme;
  uiScale?: number;
  uiFontSize: 'compact' | 'normal' | 'large' | 'xlarge';
  uiEffectsMode: 'full' | 'lite';
  posterDensity?: UiDensity;
  channelDensity?: UiDensity;
  showPosterTitles?: boolean;
  stripChannelPrefixes?: boolean;
  reduceMotion?: boolean;
  language: string;
  streamFormat: StreamFormatPreference;
  epgFuzzyEnabled: boolean;
  tmdbApiKey?: string;
  traktClientId?: string;
  traktClientSecret?: string;
  traktUser?: string;
  traktToken?: string;
  traktRefreshToken?: string;
  traktScrobbleEnabled?: boolean;
  mpvPath?: string;
  vlcPath?: string;
  mpvWindowMode?: 'embedded' | 'external';
  liveBackupFailoverEnabled?: boolean;
  recordingsDir?: string;
  downloadsDir?: string;
  askDownloadFolder?: boolean;
  parentalEnabled?: boolean;
  parentalHideLocked?: boolean;
  parentalPinSet?: boolean;
  lockedCategoryIds?: string[];
  autoplayNextEpisode?: boolean;
  nextEpisodeCountdownSec?: number;
  resumePromptEnabled?: boolean;
  defaultSkipIntroSec?: number;
  defaultAspectRatio?: AspectRatioMode;
  audioNightMode?: boolean;
  audioDelayMs?: number;
  osdTimeoutSec?: number;
  autoReconnectEnabled?: boolean;
  preferredAudioLang?: string;
  preferredSubLang?: string;
  subtitleFont?: SubtitleFontKind;
  subtitleSize?: SubtitleSizeKind;
  subtitleColor?: string;
  subtitleTextOpacity?: number;
  subtitleBgColor?: string;
  subtitleBgOpacity?: number;
  subtitleEdge?: SubtitleEdgeKind;
  subtitlePosition?: SubtitlePositionKind;
  subtitleOffsetSec?: number;
  dualSubtitlesEnabled?: boolean;
  openSubtitlesApiKey?: string;
  openSubtitlesAutoFetch?: boolean;
  hideEmptyCategories?: boolean;
  hideAdultCategories?: boolean;
  hideDividerChannels?: boolean;
  dedupChannelsEnabled?: boolean;
  mergedLivePlaylists?: boolean;
  timeshiftEnabled?: boolean;
  playlistAutoUpdate?: PlaylistAutoUpdateMode;
  epgRefreshHours?: number;
  startupMode?: StartupMode;
  windowStartupMode?: WindowStartupMode;
  windowBounds?: {
    width: number;
    height: number;
    x?: number;
    y?: number;
    maximized?: boolean;
  };
  clockFormat?: ClockFormatKind;
  backupReminderDays?: number;
  lastBackupAt?: number;
  keymap?: Partial<AppKeymap>;
  checkUpdatesOnStartup?: boolean;
  autoFallbackExternalMpv?: boolean;
  minimizeToTray?: boolean;
  desktopNotifications?: boolean;
  downloadSidecarSubtitles?: boolean;
  videoDeinterlace?: boolean;
  videoHdrToneMapping?: 'auto' | 'bt.2446a' | 'hable' | 'clip';
  videoBrightness?: number;
  videoContrast?: number;
  videoSaturation?: number;
  ambientGlow?: AmbientGlowMode;
}

export interface PortalAccountStatus {
  profileId: string;
  provider: 'xtream' | 'stalker' | 'm3u';
  status?: string;
  expDate?: string;
  activeCons?: number;
  maxConnections?: number;
  checkedAt: number;
}

export interface FavoriteEntry {
  id: string;
  profileId: string;
  kind: CatalogKind;
  item: CatalogItem;
  addedAt: number;
}

export interface WatchHistoryEntry {
  id: string;
  profileId: string;
  kind: CatalogKind;
  title: string;
  subtitle?: string;
  logo?: string;
  poster?: string;
  item?: CatalogItem;
  watchedAt: number;
  positionSec?: number;
  durationSec?: number;
}

export interface VortixBackupPayload {
  version: number;
  exportedAt: string;
  profiles: PortalProfile[];
  activeProfileId: string;
  theme: string;
  uiFontSize: string;
  uiEffectsMode: string;
  storage: Record<string, string>;
}

export interface VtxSyncImportResult {
  ok: boolean;
  payload?: VortixBackupPayload;
  restoredKeys: number;
  restoredProfiles: number;
  error?: string;
}

export interface WindowStateSnapshot {
  isMaximized: boolean;
  isFullScreen: boolean;
  isMinimized: boolean;
  isAlwaysOnTop?: boolean;
}
