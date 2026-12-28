import type { VortixDesktopApi } from '../shared/types/ipc';
import type {
  CatalogCategory,
  CatalogItem,
  DrmMeta,
  EpgProgram,
  SeriesEpisode,
  SeriesSeason,
} from '../shared/types/media';
import type { AppSettings, ClockFormatKind } from '../shared/types/profile';
import { getPreferredClockFormat } from './systemTools';

export function getDesktopBridge(): VortixDesktopApi | null {
  if (typeof window !== 'undefined' && window.vortixDesktop) {
    return window.vortixDesktop;
  }
  return null;
}

export type AppNavTab =
  | 'home'
  | 'live'
  | 'vod'
  | 'series'
  | 'multiview'
  | 'favorites'
  | 'history'
  | 'downloads';

export type SettingsTabId =
  | 'general'
  | 'appearance'
  | 'player'
  | 'epg'
  | 'subtitles'
  | 'profiles'
  | 'integrations'
  | 'parental'
  | 'sync'
  | 'system'
  | 'about';

/**
 * Strips common country/group prefixes like "US | ", "UK - ", "AR: ", "[FR] ", "4K-EN | " from live channel display names.
 */
export function formatLiveChannelDisplayName(name: string, stripPrefixes?: boolean): string {
  const raw = String(name || '');
  if (!stripPrefixes) return raw;
  const tag = '(?:[A-Z]{2,3}|4K|8K|UHD|FHD|HD|SD|VIP|RAW|TOP|USA|UK|ENG|ARA|FRA|DEU|ESP|ITA|TUR|NLD|POL|POR|RUS|LATAM|INT)';
  const cleaned = raw
    .replace(new RegExp(`^(?:\\[${tag}(?:[-_\\s/|]${tag})*\\]|\\(${tag}(?:[-_\\s/|]${tag})*\\))\\s*(?:\\||:|-|–|—|•)?\\s*`, 'i'), '')
    .replace(new RegExp(`^${tag}(?:[-_\\s/]${tag})*\\s*(?:\\||:|-|–|—|•)\\s+`, 'i'), '')
    .trim();
  return cleaned || raw;
}

export interface ActivePlaybackMedia {
  id: string;
  kind: 'live' | 'vod' | 'series';
  title: string;
  subtitle?: string;
  logo?: string;
  proxyUrl: string;
  originalUrl: string;
  channelKey?: string;
  epgChannelId?: string;
  seriesId?: string;
  seasonNum?: number;
  episodeNum?: number;
  resumeSec?: number;
  drmMeta?: DrmMeta;
  isArchive?: boolean;
  archiveProgramTitle?: string;
  sourceChannel?: CatalogItem;
  tmdbId?: number;
  imdbId?: string;
  year?: string;
  seriesTitle?: string;
  sourceSeries?: CatalogItem;
  seriesSeasons?: SeriesSeason[];
  currentEpisode?: SeriesEpisode;
  audioCodec?: string;
  offlineDownloadId?: string;
}

/**
 * Applies preferred live stream transport format (auto / hls / ts) to Xtream, Stalker, or M3U live URLs.
 */
export function applyLiveStreamFormatPreference(
  rawUrl: string,
  pref: 'auto' | 'hls' | 'ts' = 'auto',
  opts?: { isVod?: boolean; hasDrm?: boolean; xtreamStreamId?: string }
): string {
  const url = String(rawUrl || '').trim();
  if (!url || pref === 'auto') return url;
  if (opts?.isVod || opts?.hasDrm) return url;
  if (/\.mpd(?:$|[?#])/i.test(url) || /\/timeshift\//i.test(url)) return url;

  const isXtreamOrIptvLive =
    Boolean(opts?.xtreamStreamId) ||
    /\/live\//i.test(url) ||
    /\/\d+\.(?:ts|m3u8)(?:$|[?#])/i.test(url) ||
    /[?&](?:output|type|extension|format)=(?:ts|mpegts|m3u8)(?:&|$)/i.test(url);

  if (pref === 'hls') {
    if (/\.ts(?=$|[?#])/i.test(url)) {
      return url.replace(/\.ts(?=$|[?#])/i, '.m3u8');
    }
    if (/([?&](?:output|type|extension|format)=)(?:ts|mpegts)(?=&|$)/i.test(url)) {
      return url.replace(/([?&](?:output|type|extension|format)=)(?:ts|mpegts)(?=&|$)/gi, '$1m3u8');
    }
    if ((opts?.xtreamStreamId || /\/live\//i.test(url)) && /\/\d+(?=$|[?#])/.test(url)) {
      return url.replace(/(\/\d+)(?=$|[?#])/, '$1.m3u8');
    }
    return url;
  }

  if (pref === 'ts') {
    if (!isXtreamOrIptvLive) return url;
    if (/\.m3u8(?=$|[?#])/i.test(url)) {
      return url.replace(/\.m3u8(?=$|[?#])/i, '.ts');
    }
    if (/([?&](?:output|type|extension|format)=)m3u8(?=&|$)/i.test(url)) {
      return url.replace(/([?&](?:output|type|extension|format)=)m3u8(?=&|$)/gi, '$1ts');
    }
    if ((opts?.xtreamStreamId || /\/live\//i.test(url)) && /\/\d+(?=$|[?#])/.test(url)) {
      return url.replace(/(\/\d+)(?=$|[?#])/, '$1.ts');
    }
  }
  return url;
}

/**
 * Builds the alternate live transport URL for automatic live failover (.ts <-> .m3u8, output/extension=ts <-> m3u8).
 */
export function buildAlternateLiveFormatUrl(
  rawUrl: string,
  opts?: { isVod?: boolean; hasDrm?: boolean; xtreamStreamId?: string }
): string {
  const url = String(rawUrl || '').trim();
  if (!url || opts?.isVod || opts?.hasDrm) return '';
  if (/\.mpd(?:$|[?#])/i.test(url) || /\/timeshift\//i.test(url)) return '';

  if (/\.ts(?=$|[?#])/i.test(url)) {
    return url.replace(/\.ts(?=$|[?#])/i, '.m3u8');
  }
  if (/\.m3u8(?=$|[?#])/i.test(url)) {
    return url.replace(/\.m3u8(?=$|[?#])/i, '.ts');
  }
  if (/([?&](?:output|type|extension|format)=)m3u8(?=&|$)/i.test(url)) {
    return url.replace(/([?&](?:output|type|extension|format)=)m3u8(?=&|$)/gi, '$1ts');
  }
  if (/([?&](?:output|type|extension|format)=)(?:ts|mpegts)(?=&|$)/i.test(url)) {
    return url.replace(/([?&](?:output|type|extension|format)=)(?:ts|mpegts)(?=&|$)/gi, '$1m3u8');
  }
  if ((opts?.xtreamStreamId || /\/live\//i.test(url)) && /\/\d+(?=$|[?#])/.test(url)) {
    return url.replace(/(\/\d+)(?=$|[?#])/, '$1.m3u8');
  }
  return '';
}

const ADULT_KEYWORD_RE =
  /🔞|(?:^|[\s|:\-([/_•·*~>🔒])(?:18\+|\+18|xxx|adult[s]?|adulte[s]?|adulto[s]?|for\s+adults?|porn[o]?|erotic[a]?|erotik|nsfw|hentai|playboy|hustler|brazzers|dorcel|penthouse|redlight|vivid|bangbros|naughty\s+america|private\s+tv|sex\s+view|venus\s+tv)(?:$|[\s|:\-)\]/_•·*~<])/i;

const NON_ADULT_ALLOWLIST_RE = /\b(?:adult[\s-]+swim|young[\s-]+adult)\b/gi;

export function isAdultNameOrFlag(name?: string, censored?: boolean): boolean {
  if (censored) return true;
  if (!name) return false;
  const sanitized = name.replace(NON_ADULT_ALLOWLIST_RE, ' ');
  return ADULT_KEYWORD_RE.test(sanitized);
}

/**
 * Formats portal / TMDB numeric ratings cleanly (e.g. "6.385" -> "6.4") and hides zero/empty scores.
 */
export function formatRatingBadge(raw?: string | number | null): string | null {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (!str) return null;
  const num = Number(str.replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return null;
  const clamped = Math.min(10, Math.round(num * 10) / 10);
  return clamped.toFixed(1);
}

export function isParentalLockedActive(settings: AppSettings, parentalUnlocked: boolean): boolean {
  return Boolean(settings.parentalEnabled && settings.parentalPinSet && !parentalUnlocked);
}

export function isCategoryLocked(
  cat: Pick<CatalogCategory, 'id' | 'name' | 'censored'>,
  settings: AppSettings,
  parentalUnlocked: boolean
): boolean {
  if (!isParentalLockedActive(settings, parentalUnlocked)) return false;
  if (settings.lockedCategoryIds?.includes(cat.id)) return true;
  return isAdultNameOrFlag(cat.name, cat.censored);
}

export function isItemLocked(
  item: Pick<CatalogItem, 'name' | 'categoryId' | 'categoryName' | 'censored'>,
  settings: AppSettings,
  parentalUnlocked: boolean,
  lockedCategoryIdSet?: Set<string>
): boolean {
  if (!isParentalLockedActive(settings, parentalUnlocked)) return false;
  if (lockedCategoryIdSet?.has(item.categoryId)) return true;
  if (settings.lockedCategoryIds?.includes(item.categoryId)) return true;
  return (
    isAdultNameOrFlag(item.name, item.censored) ||
    isAdultNameOrFlag(item.categoryName, false)
  );
}

/**
 * Builds an M3U catch-up / TV archive playback URL from standard IPTV playlist
 * catchup attributes (`catchup="default" | "append" | "shift" | "flussonic"`, `catchup-source`).
 */
export function buildM3uCatchupUrl(channel: CatalogItem, program: EpgProgram): string | null {
  const baseUrl = String(channel.cmd || '').trim();
  if (!baseUrl || !program.startSec) return null;

  const startSec = Math.floor(program.startSec);
  const stopSec = Math.floor(program.stopSec || startSec + 3600);
  const durationSec = Math.max(60, stopSec - startSec);
  const dt = new Date(startSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const Y = String(dt.getUTCFullYear());
  const m = pad(dt.getUTCMonth() + 1);
  const d = pad(dt.getUTCDate());
  const H = pad(dt.getUTCHours());
  const M = pad(dt.getUTCMinutes());
  const S = pad(dt.getUTCSeconds());

  const applyTemplate = (tpl: string): string =>
    tpl
      .replace(/\$\{start\}|\{utc\}|\{start\}/gi, String(startSec))
      .replace(/\$\{end\}|\{utcend\}|\{end\}/gi, String(stopSec))
      .replace(/\$\{duration\}|\{duration\}/gi, String(durationSec))
      .replace(/\$\{timestamp\}/gi, String(startSec))
      .replace(/\{Y\}/g, Y)
      .replace(/\{m\}/g, m)
      .replace(/\{d\}/g, d)
      .replace(/\{H\}/g, H)
      .replace(/\{M\}/g, M)
      .replace(/\{S\}/g, S);

  const mode = String(channel.catchup || '').toLowerCase();
  const sourceTpl = String(channel.catchupSource || '').trim();

  if (sourceTpl) {
    const rendered = applyTemplate(sourceTpl);
    if (/^https?:\/\//i.test(rendered)) return rendered;
    if (mode === 'append' || rendered.startsWith('?') || rendered.startsWith('&')) {
      const sep = baseUrl.includes('?') && rendered.startsWith('?') ? '&' : '';
      return sep ? `${baseUrl}${sep}${rendered.slice(1)}` : `${baseUrl}${rendered}`;
    }
    try {
      return new URL(rendered, baseUrl).toString();
    } catch {
      return `${baseUrl}${rendered}`;
    }
  }

  if (mode === 'flussonic' || mode === 'fs') {
    const clean = baseUrl.replace(/\/index\.m3u8(\?.*)?$/i, `/archive-${startSec}-${durationSec}.m3u8$1`);
    if (clean !== baseUrl) return clean;
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}utc=${startSec}&lutc=${Math.floor(Date.now() / 1000)}`;
  }

  if (mode === 'shift' || mode === 'default' || mode === 'xc' || channel.catchupDays) {
    const sep = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${sep}utc=${startSec}&lutc=${Math.floor(Date.now() / 1000)}&duration=${durationSec}`;
  }

  return null;
}

export function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatClockTime(epochSec: number, formatOverride?: ClockFormatKind): string {
  if (!epochSec) return '';
  const d = new Date(epochSec * 1000);
  const fmt = formatOverride || getPreferredClockFormat();
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: fmt === '12h',
  });
}

export function formatRelativeTime(epochMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - epochMs) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days < 7) return `${days}d ago`;
  return new Date(epochMs).toLocaleDateString();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
