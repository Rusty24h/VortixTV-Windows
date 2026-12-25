import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import type {
  CatalogCategory,
  CatalogItem,
  CatalogKind,
  EpgProgram,
  StreamFormatPreference,
} from '../../src/shared/types/media';
import type { PortalProfile } from '../../src/shared/types/profile';
import type { XtreamAuthResult } from '../../src/shared/types/ipc';
import {
  isCrossOrigin,
  resolveSafeTarget,
  sanitizeHeaders,
  sanitizeHeaderValue,
  stripSensitiveHeadersForCrossOrigin,
} from './urlSafety';

const MAX_XTREAM_REDIRECTS = 5;
const DEFAULT_UA = 'VortixTV/1.0 (Windows x64)';

export interface XtreamServiceOptions {
  allowLoopbackUpstream?: boolean;
  timeoutMs?: number;
}

export function normalizeXtreamServerUrl(rawUrl: string): string {
  let clean = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    clean = 'http://' + clean;
  }
  return clean
    .replace(/\/player_api\.php.*$/i, '')
    .replace(/\/get\.php.*$/i, '')
    .replace(/\/+$/, '');
}

export function buildXtreamStreamUrl(
  profile: PortalProfile,
  kind: 'live' | 'movie' | 'series',
  streamId: string,
  ext?: string,
  formatPref: StreamFormatPreference = 'auto'
): string {
  const base = normalizeXtreamServerUrl(profile.xtreamUrl || '');
  const user = encodeURIComponent(String(profile.xtreamUser || '').trim());
  const pass = encodeURIComponent(String(profile.xtreamPass || '').trim());
  const id = String(streamId || '').trim();
  const defaultLiveExt = formatPref === 'hls' ? 'm3u8' : 'ts';
  const cleanExt = String(ext || (kind === 'live' ? defaultLiveExt : 'mp4'))
    .trim()
    .replace(/^\.+/, '');
  if (kind === 'live') {
    return `${base}/live/${user}/${pass}/${id}.${cleanExt || defaultLiveExt}`;
  }
  if (kind === 'movie') {
    return `${base}/movie/${user}/${pass}/${id}.${cleanExt || 'mp4'}`;
  }
  return `${base}/series/${user}/${pass}/${id}.${cleanExt || 'mp4'}`;
}

export function buildXtreamTimeshiftUrl(
  profile: PortalProfile,
  streamId: string,
  startSec: number,
  durationSec: number
): string {
  const base = normalizeXtreamServerUrl(profile.xtreamUrl || '');
  const user = encodeURIComponent(String(profile.xtreamUser || '').trim());
  const pass = encodeURIComponent(String(profile.xtreamPass || '').trim());
  const durMin = Math.max(1, Math.round(durationSec / 60));
  const dt = new Date(startSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const formatted = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}:${pad(dt.getUTCHours())}-${pad(dt.getUTCMinutes())}`;
  return `${base}/timeshift/${user}/${pass}/${durMin}/${formatted}/${streamId}.ts`;
}

export function buildXtreamXmltvUrl(profile: PortalProfile): string {
  const base = normalizeXtreamServerUrl(profile.xtreamUrl || '');
  const user = encodeURIComponent(String(profile.xtreamUser || '').trim());
  const pass = encodeURIComponent(String(profile.xtreamPass || '').trim());
  return `${base}/xmltv.php?username=${user}&password=${pass}`;
}

/**
 * Strict UTF-8 Base64 decoder ported from VortixTV (01-core-state.js)
 * for Xtream EPG titles and descriptions without corrupting plain ASCII strings.
 */
export function decodeXtreamBase64Text(input: string): string {
  const str = String(input || '').trim();
  if (!str || str.includes(' ') || str.length < 4 || str.length % 4 !== 0) {
    return str;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(str)) {
    return str;
  }
  try {
    const buf = Buffer.from(str, 'base64');
    if (buf.length === 0) return str;
    const decoded = buf.toString('utf8');
    if (decoded.includes('\uFFFD')) {
      return str;
    }
    for (let i = 0; i < decoded.length; i++) {
      const code = decoded.charCodeAt(i);
      if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
        return str;
      }
    }
    if (!str.includes('=') && /^[A-Za-z]+$/.test(str)) {
      if (!/^[A-Za-z0-9 .,:;'?!()\-&\u00A0-\uFFFF]+$/.test(decoded)) {
        return str;
      }
    }
    return decoded;
  } catch {
    return str;
  }
}

function decodeCompressed(buf: Buffer, encoding?: string): Promise<Buffer> {
  const enc = String(encoding || '').toLowerCase();
  return new Promise((resolve) => {
    const done = (err: Error | null, out?: Buffer) => resolve(err || !out ? buf : out);
    if (enc.includes('gzip')) zlib.gunzip(buf, done);
    else if (enc.includes('br')) zlib.brotliDecompress(buf, done);
    else if (enc.includes('deflate')) zlib.inflate(buf, done);
    else resolve(buf);
  });
}

export class XtreamService {
  private readonly allowLoopbackUpstream: boolean;
  private readonly defaultTimeoutMs: number;
  private readonly infoCache = new Map<string, Record<string, unknown>>();
  private readonly inFlightInfo = new Map<string, Promise<Record<string, unknown>>>();

  constructor(opts: XtreamServiceOptions = {}) {
    this.allowLoopbackUpstream = Boolean(opts.allowLoopbackUpstream);
    this.defaultTimeoutMs = opts.timeoutMs ?? 60000;
  }

  private buildApiUrl(
    profile: PortalProfile,
    action?: string,
    extraParams?: Record<string, string | number | undefined>
  ): string {
    const base = normalizeXtreamServerUrl(profile.xtreamUrl || '');
    const user = String(profile.xtreamUser || '').trim();
    const pass = String(profile.xtreamPass || '').trim();
    if (!base || !user || !pass) {
      throw new Error('Xtream server URL, username, and password are required');
    }
    const qs = new URLSearchParams();
    qs.set('username', user);
    qs.set('password', pass);
    if (action) qs.set('action', action);
    if (extraParams) {
      for (const [k, v] of Object.entries(extraParams)) {
        if (v !== undefined && v !== null) {
          qs.set(k, String(v));
        }
      }
    }
    return `${base}/player_api.php?${qs.toString()}`;
  }

  public async requestJson(
    profile: PortalProfile,
    action?: string,
    extraParams?: Record<string, string | number | undefined>,
    timeoutMs?: number
  ): Promise<unknown> {
    const url = this.buildApiUrl(profile, action, extraParams);
    const headers: Record<string, string> = {
      'User-Agent': sanitizeHeaderValue(profile.userAgent) || DEFAULT_UA,
      Accept: 'application/json, text/plain, */*',
      'Accept-Encoding': 'gzip, deflate',
    };
    if (profile.httpReferer) {
      headers.Referer = sanitizeHeaderValue(profile.httpReferer);
    }
    if (profile.httpOrigin) {
      headers.Origin = sanitizeHeaderValue(profile.httpOrigin);
    }

    let currentUrl = url;
    let currentHeaders = sanitizeHeaders(headers);
    let redirectsUsed = 0;

    while (true) {
      const safeTarget = await resolveSafeTarget(currentUrl, {
        allowLoopback: this.allowLoopbackUpstream,
      });

      const response = await new Promise<{
        status: number;
        headers: http.IncomingHttpHeaders;
        body: Buffer;
      }>((resolve, reject) => {
        const client = safeTarget.isHttps ? https : http;
        const req = client.request(
          {
            hostname: safeTarget.resolvedIp,
            port: safeTarget.port,
            path: safeTarget.path,
            method: 'GET',
            servername: safeTarget.hostname,
            headers: {
              ...currentHeaders,
              Host: safeTarget.url.host,
            },
            rejectUnauthorized: false,
            timeout: timeoutMs ?? this.defaultTimeoutMs,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer | string) =>
              chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
            );
            res.on('end', () =>
              resolve({
                status: res.statusCode || 502,
                headers: res.headers,
                body: Buffer.concat(chunks),
              })
            );
            res.on('error', reject);
          }
        );
        req.once('timeout', () => req.destroy(new Error('Xtream API request timed out')));
        req.once('error', reject);
        req.end();
      });

      if (
        (response.status === 301 ||
          response.status === 302 ||
          response.status === 303 ||
          response.status === 307 ||
          response.status === 308) &&
        response.headers.location
      ) {
        if (redirectsUsed >= MAX_XTREAM_REDIRECTS) {
          throw new Error(`Xtream exceeded max redirects (${MAX_XTREAM_REDIRECTS})`);
        }
        const nextUrl = new URL(response.headers.location, safeTarget.url);
        if (isCrossOrigin(safeTarget.url, nextUrl)) {
          currentHeaders = stripSensitiveHeadersForCrossOrigin(currentHeaders);
        }
        currentUrl = nextUrl.toString();
        redirectsUsed += 1;
        continue;
      }

      if (response.status >= 400) {
        throw new Error(`Xtream HTTP ${response.status}`);
      }

      const decoded = await decodeCompressed(response.body, response.headers['content-encoding']);
      const text = decoded.toString('utf8').trim();
      if (!text) return null;
      return JSON.parse(text);
    }
  }

  public async authenticate(profile: PortalProfile): Promise<XtreamAuthResult> {
    const data = (await this.requestJson(profile, undefined, undefined, 15000)) as {
      user_info?: Record<string, unknown>;
      server_info?: Record<string, unknown>;
    } | null;

    const u = data?.user_info || {};
    const s = data?.server_info || {};
    const auth = String(u.auth ?? '0') !== '0';
    return {
      authenticated: auth,
      status: u.status ? String(u.status) : undefined,
      expDate: u.exp_date ? String(u.exp_date) : undefined,
      activeCons: Number(u.active_cons) || 0,
      maxConnections: Number(u.max_connections) || 1,
      serverProtocol: s.server_protocol ? String(s.server_protocol) : undefined,
      serverPort: s.port ? String(s.port) : undefined,
      timezone: s.timezone ? String(s.timezone) : undefined,
    };
  }

  public async getCategories(
    profile: PortalProfile,
    kind: CatalogKind
  ): Promise<CatalogCategory[]> {
    const action =
      kind === 'live'
        ? 'get_live_categories'
        : kind === 'vod'
          ? 'get_vod_categories'
          : 'get_series_categories';
    const data = await this.requestJson(profile, action, undefined, 35000);
    const rows = Array.isArray(data) ? data : [];
    return rows.map((row: Record<string, unknown>) => ({
      id: String(row.category_id ?? ''),
      name: String(row.category_name ?? 'Uncategorized'),
      kind,
    }));
  }

  public async getStreams(
    profile: PortalProfile,
    kind: CatalogKind,
    categoryId?: string,
    formatPref: StreamFormatPreference = 'auto'
  ): Promise<CatalogItem[]> {
    const action =
      kind === 'live'
        ? 'get_live_streams'
        : kind === 'vod'
          ? 'get_vod_streams'
          : 'get_series';
    const extra = categoryId && categoryId !== '*' ? { category_id: categoryId } : undefined;
    const data = await this.requestJson(profile, action, extra, 60000);
    const rows = Array.isArray(data) ? data : [];

    if (kind === 'live') {
      return rows.map((row: Record<string, unknown>) => {
        const streamId = String(row.stream_id ?? '');
        return {
          id: `xt_live_${streamId}`,
          kind: 'live',
          name: String(row.name ?? 'Channel'),
          categoryId: String(row.category_id ?? ''),
          num: Number(row.num) || undefined,
          cmd: buildXtreamStreamUrl(profile, 'live', streamId, undefined, formatPref),
          logo: typeof row.stream_icon === 'string' && row.stream_icon ? row.stream_icon : undefined,
          epgChannelId: row.epg_channel_id ? String(row.epg_channel_id) : undefined,
          xtreamStreamId: streamId,
          catchup: String(row.tv_archive || '0') === '1' ? 'xtream' : undefined,
          catchupDays: Number(row.tv_archive_duration) || undefined,
          censored: String(row.is_adult || '0') === '1',
        };
      });
    }

    if (kind === 'vod') {
      return rows.map((row: Record<string, unknown>) => {
        const streamId = String(row.stream_id ?? '');
        const ext = String(row.container_extension || 'mp4');
        return {
          id: `xt_vod_${streamId}`,
          kind: 'vod',
          name: String(row.name ?? 'Movie'),
          categoryId: String(row.category_id ?? ''),
          cmd: buildXtreamStreamUrl(profile, 'movie', streamId, ext),
          poster: typeof row.stream_icon === 'string' && row.stream_icon ? row.stream_icon : undefined,
          rating: row.rating ? String(row.rating) : undefined,
          added: Number(row.added) || undefined,
          ext,
          xtreamStreamId: streamId,
          censored: String(row.is_adult || '0') === '1',
        };
      });
    }

    return rows.map((row: Record<string, unknown>) => {
      const seriesId = String(row.series_id ?? '');
      return {
        id: `xt_ser_${seriesId}`,
        kind: 'series',
        name: String(row.name ?? 'Series'),
        categoryId: String(row.category_id ?? ''),
        cmd: seriesId,
        poster: typeof row.cover === 'string' && row.cover ? row.cover : undefined,
        backdrop:
          Array.isArray(row.backdrop_path) && typeof row.backdrop_path[0] === 'string'
            ? row.backdrop_path[0]
            : undefined,
        year: row.releaseDate ? String(row.releaseDate).slice(0, 4) : undefined,
        rating: row.rating ? String(row.rating) : undefined,
        added: Number(row.last_modified) || undefined,
        desc: typeof row.plot === 'string' ? row.plot : undefined,
        genre: typeof row.genre === 'string' ? row.genre : undefined,
        director: typeof row.director === 'string' ? row.director : undefined,
        cast: typeof row.cast === 'string' ? row.cast : undefined,
        youtubeTrailer: typeof row.youtube_trailer === 'string' ? row.youtube_trailer : undefined,
        xtreamStreamId: seriesId,
      };
    });
  }

  private async fetchInfoDeduplicated(
    cacheKey: string,
    fetcher: () => Promise<Record<string, unknown> | null>
  ): Promise<Record<string, unknown>> {
    const cached = this.infoCache.get(cacheKey);
    if (cached) return cached;
    const inflight = this.inFlightInfo.get(cacheKey);
    if (inflight) return inflight;

    const req = (async () => {
      let data: Record<string, unknown> | null = null;
      try {
        data = await fetcher();
      } catch (err) {
        // Brief one-shot retry for rate-limited 1-connection Xtream portals right after playback stop
        await new Promise((r) => setTimeout(r, 450));
        data = await fetcher().catch(() => {
          throw err;
        });
      }
      const result = data && typeof data === 'object' ? data : {};
      if (Object.keys(result).length > 0) {
        this.setCache(cacheKey, result);
      }
      return result;
    })().finally(() => {
      this.inFlightInfo.delete(cacheKey);
    });

    this.inFlightInfo.set(cacheKey, req);
    return req;
  }

  public async getVodInfo(
    profile: PortalProfile,
    vodId: string
  ): Promise<Record<string, unknown>> {
    const cacheKey = `vod:${profile.id}:${vodId}`;
    return this.fetchInfoDeduplicated(
      cacheKey,
      () =>
        this.requestJson(profile, 'get_vod_info', { vod_id: vodId }, 15000) as Promise<Record<
          string,
          unknown
        > | null>
    );
  }

  public async getSeriesInfo(
    profile: PortalProfile,
    seriesId: string
  ): Promise<Record<string, unknown>> {
    const cacheKey = `series:${profile.id}:${seriesId}`;
    return this.fetchInfoDeduplicated(
      cacheKey,
      () =>
        this.requestJson(profile, 'get_series_info', { series_id: seriesId }, 15000) as Promise<
          Record<string, unknown> | null
        >
    );
  }

  private setCache(key: string, value: Record<string, unknown>): void {
    if (this.infoCache.size >= 80) {
      const oldest = this.infoCache.keys().next().value;
      if (oldest) this.infoCache.delete(oldest);
    }
    this.infoCache.set(key, value);
  }

  public async getShortEpg(
    profile: PortalProfile,
    streamId: string,
    limit = 10
  ): Promise<EpgProgram[]> {
    const data = (await this.requestJson(
      profile,
      'get_short_epg',
      { stream_id: streamId, limit },
      8000
    )) as { epg_listings?: Array<Record<string, unknown>> } | null;
    return this.mapEpgListings(streamId, data?.epg_listings);
  }

  public async getArchiveEpg(profile: PortalProfile, streamId: string): Promise<EpgProgram[]> {
    const data = (await this.requestJson(
      profile,
      'get_simple_data_table',
      { stream_id: streamId },
      12000
    )) as { epg_listings?: Array<Record<string, unknown>> } | null;
    return this.mapEpgListings(streamId, data?.epg_listings);
  }

  private mapEpgListings(
    streamId: string,
    listings?: Array<Record<string, unknown>>
  ): EpgProgram[] {
    if (!Array.isArray(listings)) return [];
    return listings.map((row) => ({
      id: row.id ? String(row.id) : undefined,
      channelId: String(row.channel_id || streamId),
      title: decodeXtreamBase64Text(String(row.title || '')),
      desc: row.description ? decodeXtreamBase64Text(String(row.description)) : undefined,
      startSec: Number(row.start_timestamp) || 0,
      stopSec: Number(row.stop_timestamp) || 0,
    }));
  }
}
