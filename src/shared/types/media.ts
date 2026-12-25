export type MagModel = 'MAG250' | 'MAG254' | 'MAG322';

export type ProviderType = 'stalker' | 'xtream' | 'm3u';

export type CatalogKind = 'live' | 'vod' | 'series';

export type DrmType = 'clearkey' | 'widevine' | 'playready' | '';

export type StreamFormatPreference = 'auto' | 'ts' | 'hls';

export type StreamHeaders = Record<string, string>;

export interface DrmMeta {
  drmType: DrmType;
  drmLicenseUrl?: string;
  drmCustomData?: string;
  drmServerCert?: string;
  clearKeyPair?: string;
  clearKeyJwk?: string;
  clearKeys?: Record<string, string>;
  streamHeaders?: StreamHeaders;
  drmHeaders?: StreamHeaders;
  userAgent?: string;
  authQuery?: string;
  manifestType?: 'mpd' | 'hls' | '';
  mimeType?: string;
}

export interface ChannelLink {
  cmd: string;
  useTmp?: boolean;
  label?: string;
  drmMeta?: DrmMeta;
}

export interface SeriesEpisode {
  id: string;
  seasonNum: number;
  episodeNum: number;
  title: string;
  cmd: string;
  seriesNum?: number;
  ext?: string;
  plot?: string;
  poster?: string;
  durationSec?: number;
  drmMeta?: DrmMeta;
}

export interface SeriesSeason {
  seasonNum: number;
  name: string;
  episodes: SeriesEpisode[];
}

export interface CatalogItem {
  id: string;
  kind: CatalogKind;
  name: string;
  categoryId: string;
  categoryName?: string;
  num?: number;
  cmd: string;
  cmds?: ChannelLink[];
  useTmpLink?: boolean;
  logo?: string;
  poster?: string;
  backdrop?: string;
  epgChannelId?: string;
  tvgName?: string;
  year?: string;
  rating?: string;
  added?: number;
  desc?: string;
  genre?: string;
  director?: string;
  cast?: string;
  youtubeTrailer?: string;
  censored?: boolean;
  ext?: string;
  xtreamStreamId?: string;
  stalkerStreamType?: 'itv' | 'vod' | 'series';
  catchup?: string;
  catchupDays?: number;
  catchupSource?: string;
  drmMeta?: DrmMeta;
  seasons?: SeriesSeason[];
  sourceProfileId?: string;
  sourceProfileName?: string;
}

export interface CatalogCategory {
  id: string;
  name: string;
  kind: CatalogKind;
  censored?: boolean;
  count?: number;
}

export interface EpgProgram {
  id?: string;
  channelId: string;
  title: string;
  desc?: string;
  category?: string;
  startSec: number;
  stopSec: number;
}

export interface EpgChannelMeta {
  id: string;
  displayNames: string[];
  icon?: string;
}

export interface XmltvCatalog {
  channelsById: Record<string, EpgChannelMeta>;
  programsByChannel: Record<string, EpgProgram[]>;
  sourceUrls: string[];
  fetchedAt: number;
}

export interface EpgChannelMapping {
  channelKey: string;
  epgChannelId: string;
  profileId?: string;
  updatedAt: number;
}

export interface EpgMatchResult {
  epgChannelId: string;
  strategy: 'manual' | 'exact' | 'normalized' | 'fuzzy' | 'none';
  score?: number;
  icon?: string;
}

export interface M3uParseResult {
  categories: CatalogCategory[];
  live: CatalogItem[];
  vod: CatalogItem[];
  series: CatalogItem[];
  epgUrls: string[];
  isDirectHlsManifest: boolean;
}

export interface CastMember {
  name: string;
  character?: string;
  profileUrl?: string;
}

export interface RichMediaMetadata {
  source: 'tmdb' | 'portal' | 'merged';
  tmdbId?: number;
  imdbId?: string;
  title?: string;
  tagline?: string;
  overview?: string;
  releaseDate?: string;
  year?: string;
  runtimeMin?: number;
  rating?: number;
  voteCount?: number;
  genres: string[];
  director?: string;
  cast: CastMember[];
  posterUrl?: string;
  backdropUrl?: string;
  trailerYoutubeId?: string;
  trailerName?: string;
  seasonsCount?: number;
  episodesCount?: number;
  status?: string;
  tmdbUrl?: string;
  similarTitles?: string[];
  audioCodec?: string;
}

export interface OpenSubtitleSearchResult {
  fileId: number;
  fileName: string;
  language: string;
  release: string;
  downloadCount: number;
  hearingImpaired: boolean;
  fps?: number;
  downloadUrl?: string;
  source?: 'free' | 'opensubtitles';
}

export interface TraktDeviceAuthStart {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresIn: number;
  interval: number;
}

export interface TraktDeviceAuthPollResult {
  status: 'pending' | 'authorized' | 'slow_down' | 'expired' | 'denied' | 'error';
  username?: string;
  error?: string;
}

export type DvrRecordingStatus = 'recording' | 'completed' | 'stopped' | 'error';

export interface DvrRecordingRecord {
  id: string;
  channelId: string;
  channelName: string;
  profileId?: string;
  filePath: string;
  fileName: string;
  status: DvrRecordingStatus;
  startedAt: number;
  endedAt?: number;
  bytesWritten: number;
  durationLimitSec?: number;
  error?: string;
}

export type VodDownloadStatus =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface VodDownloadRecord {
  id: string;
  mediaId: string;
  title: string;
  kind: 'vod' | 'series';
  profileId?: string;
  poster?: string;
  proxyUrl: string;
  filePath: string;
  fileName: string;
  status: VodDownloadStatus;
  bytesDownloaded: number;
  totalBytes: number;
  speedBps: number;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  retryCount?: number;
  subtitleFilePath?: string;
  error?: string;
}
