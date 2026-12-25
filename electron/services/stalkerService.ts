import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import type {
  CatalogCategory,
  CatalogItem,
  EpgProgram,
  MagModel,
  SeriesEpisode,
  SeriesSeason,
  StreamFormatPreference,
} from '../../src/shared/types/media';
import type { PortalProfile } from '../../src/shared/types/profile';
import type {
  StalkerArchiveLinkRequest,
  StalkerAuthResult,
  StalkerCreateLinkRequest,
} from '../../src/shared/types/ipc';
import {
  buildMagRequestHeaders,
  deriveMagIdentity,
  MAG_FALLBACK_UA,
  normalizeMagModel,
} from './magIdentity';
import {
  isCrossOrigin,
  resolveSafeTarget,
  sanitizeHeaders,
  sanitizeHeaderValue,
  stripSensitiveHeadersForCrossOrigin,
} from './urlSafety';

const MAX_PORTAL_REDIRECTS = 5;

export interface StalkerServiceOptions {
  allowLoopbackUpstream?: boolean;
  timeoutMs?: number;
}

interface SessionState {
  token: string;
  endpointUrl: string;
  seriesModule: 'series' | 'vod';
  cookies: Map<string, string>;
  expiry?: string;
  parentalPin?: string;
}

export function getCandidatePortalUrls(rawPortal: string): string[] {
  let clean = String(rawPortal || '').trim();
  if (!clean) return [];
  if (!/^https?:\/\//i.test(clean)) {
    clean = 'http://' + clean;
  }
  if (/\.php(?:\?|$)/i.test(clean)) {
    return [clean.split('?')[0]];
  }
  const hasStalkerPortal = /\/stalker_portal(?:\/|$)/i.test(clean);
  const base = clean
    .replace(/\/stalker_portal\/c\/?$/i, '')
    .replace(/\/stalker_portal\/?$/i, '')
    .replace(/\/c\/?$/i, '')
    .replace(/\/+$/, '');

  if (hasStalkerPortal) {
    return [
      `${base}/stalker_portal/server/load.php`,
      `${base}/portal.php`,
      `${base}/server/load.php`,
    ];
  }
  return [
    `${base}/portal.php`,
    `${base}/stalker_portal/server/load.php`,
    `${base}/server/load.php`,
  ];
}

export function cleanStalkerCmdPrefix(rawCmd: string): string {
  return String(rawCmd || '')
    .trim()
    .replace(/^(?:ffmpeg|ffrt\d*|auto|solution)\s+/i, '')
    .trim();
}

export function extractStalkerStreamUrl(rawCmd: string, portalBase: string): string {
  const cleaned = cleanStalkerCmdPrefix(rawCmd);
  if (!cleaned) return '';
  const httpMatch = cleaned.match(/https?:\/\/\S+/i);
  if (httpMatch) {
    return httpMatch[0];
  }
  if (cleaned.startsWith('/') && portalBase) {
    return `${portalBase.replace(/\/+$/, '')}${cleaned}`;
  }
  return cleaned;
}

export function isLocalhostOrInvalidStreamUrl(u: string, allowLoopbackIp = false): boolean {
  if (!u || u === 'error' || !u.includes('://')) {
    return true;
  }
  if (allowLoopbackIp) {
    return /:\/\/localhost(?:[:/]|$)/i.test(u);
  }
  return /:\/\/(?:localhost|127\.0\.0\.1)(?:[:/]|$)/i.test(u);
}

export function applyLiveStreamFormatPreference(
  rawUrl: string,
  pref: StreamFormatPreference = 'auto',
  alternate = false
): string {
  let url = String(rawUrl || '').trim();
  if (!url || /\.mpd(?:$|[?#])/i.test(url) || /\/timeshift\//i.test(url)) {
    return url;
  }
  if (pref === 'hls') {
    if (/\.ts(?=$|[?#])/i.test(url)) {
      url = url.replace(/\.ts(?=$|[?#])/i, '.m3u8');
    } else if (/([?&](?:output|type|extension)=)(?:ts|mpegts)(?=&|$)/i.test(url)) {
      url = url.replace(/([?&](?:output|type|extension)=)(?:ts|mpegts)(?=&|$)/i, '$1m3u8');
    }
  } else if (pref === 'ts') {
    if (/\.m3u8(?=$|[?#])/i.test(url)) {
      url = url.replace(/\.m3u8(?=$|[?#])/i, '.ts');
    } else if (/([?&](?:output|type|extension)=)m3u8(?=&|$)/i.test(url)) {
      url = url.replace(/([?&](?:output|type|extension)=)m3u8(?=&|$)/i, '$1ts');
    }
  }

  if (alternate) {
    if (/\.ts(?=$|[?#])/i.test(url)) {
      return url.replace(/\.ts(?=$|[?#])/i, '.m3u8');
    }
    if (/\.m3u8(?=$|[?#])/i.test(url)) {
      return url.replace(/\.m3u8(?=$|[?#])/i, '.ts');
    }
    if (/([?&](?:output|type|extension)=)m3u8(?=&|$)/i.test(url)) {
      return url.replace(/([?&](?:output|type|extension)=)m3u8(?=&|$)/gi, '$1ts');
    }
    if (/([?&](?:output|type|extension)=)(?:ts|mpegts)(?=&|$)/i.test(url)) {
      return url.replace(/([?&](?:output|type|extension)=)(?:ts|mpegts)(?=&|$)/gi, '$1m3u8');
    }
  }
  return url;
}

function extractExpiryFromObject(obj: Record<string, unknown> | null | undefined): string {
  if (!obj || typeof obj !== 'object') return '';
  const candidates = [
    obj.expire_billing_date,
    obj.exp_date,
    obj.end_date,
    obj.expire_date,
    obj.phone,
  ];
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed && !trimmed.startsWith('0000-00-00')) {
        return trimmed;
      }
    }
    if (typeof val === 'number' && val > 0) {
      return new Date(val * 1000).toISOString();
    }
  }
  return '';
}

function decodeBody(buf: Buffer, encoding?: string): Promise<Buffer> {
  const enc = String(encoding || '').toLowerCase();
  return new Promise((resolve) => {
    const done = (err: Error | null, out?: Buffer) => resolve(err || !out ? buf : out);
    if (enc.includes('gzip')) zlib.gunzip(buf, done);
    else if (enc.includes('br')) zlib.brotliDecompress(buf, done);
    else if (enc.includes('deflate')) zlib.inflate(buf, done);
    else resolve(buf);
  });
}

function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export class StalkerAuthError extends Error {
  constructor(message = 'AUTH_FAILED') {
    super(message);
    this.name = 'StalkerAuthError';
  }
}

export class StalkerService {
  private readonly allowLoopbackUpstream: boolean;
  private readonly defaultTimeoutMs: number;
  private readonly sessions = new Map<string, SessionState>();
  private readonly authInFlight = new Map<string, Promise<StalkerAuthResult>>();

  constructor(opts: StalkerServiceOptions = {}) {
    this.allowLoopbackUpstream = Boolean(opts.allowLoopbackUpstream);
    this.defaultTimeoutMs = opts.timeoutMs ?? 15000;
  }

  private getSessionKey(portal: string, mac: string): string {
    return `${String(portal || '').trim().toLowerCase()}|${String(mac || '').trim().toUpperCase()}`;
  }

  private getOrCreateSession(portal: string, mac: string): SessionState {
    const key = this.getSessionKey(portal, mac);
    let session = this.sessions.get(key);
    if (!session) {
      session = {
        token: '',
        endpointUrl: '',
        seriesModule: 'series',
        cookies: new Map<string, string>(),
      };
      this.sessions.set(key, session);
    }
    return session;
  }

  public getCachedToken(portal: string, mac: string): string {
    return this.sessions.get(this.getSessionKey(portal, mac))?.token || '';
  }

  public clearSession(portal: string, mac: string): void {
    this.sessions.delete(this.getSessionKey(portal, mac));
  }

  public async authenticate(profile: PortalProfile): Promise<StalkerAuthResult> {
    const portal = String(profile.portal || '').trim();
    const mac = String(profile.mac || '').trim();
    if (!portal || !mac) {
      throw new Error('Stalker portal URL and MAC address are required');
    }

    const key = this.getSessionKey(portal, mac);
    const existing = this.authInFlight.get(key);
    if (existing) {
      return existing;
    }

    const promise = this.performAuthFlow(profile).finally(() => {
      this.authInFlight.delete(key);
    });
    this.authInFlight.set(key, promise);
    return promise;
  }

  private async performAuthFlow(profile: PortalProfile): Promise<StalkerAuthResult> {
    const portal = String(profile.portal || '').trim();
    const mac = String(profile.mac || '').trim();
    const model: MagModel = normalizeMagModel(profile.magModel);
    const session = this.getOrCreateSession(portal, mac);
    session.token = '';
    session.cookies.clear();

    const handshakeJs = (await this.portalRequest(
      profile,
      { type: 'stb', action: 'handshake', token: '', prehash: '0' },
      { skipAuth: true, keepCandidates: true }
    )) as Record<string, unknown> | null;

    const token = String(handshakeJs?.token || '').trim();
    if (!token) {
      throw new Error('Stalker handshake did not return a session token');
    }
    session.token = token;

    const identity = deriveMagIdentity(mac, model);
    const tz = getLocalTimezone();
    let profileJs: Record<string, unknown> = {};
    try {
      const res = await this.portalRequest(
        profile,
        {
          type: 'stb',
          action: 'get_profile',
          hd: '1',
          ver: identity.spec.ver,
          num_banks: '2',
          sn: identity.sn,
          stb_type: identity.spec.stbType,
          image_version: identity.spec.imageVersion,
          video_out: 'hdmi',
          device_id: identity.device_id,
          device_id2: identity.device_id2,
          signature: identity.signature,
          auth_second_step: '0',
          hw_version: identity.spec.hwVersion,
          not_valid_token: '0',
          client_type: 'STB',
          hw_version_2: identity.sn,
          timestamp: String(Math.floor(Date.now() / 1000)),
          timezone: tz,
        },
        { skipAuth: true }
      );
      if (res && typeof res === 'object') {
        profileJs = res as Record<string, unknown>;
      }
    } catch {
      // Some minimal portals allow playback right after handshake even if get_profile fails
    }

    let expiry = extractExpiryFromObject(profileJs);
    if (!expiry) {
      try {
        const acct = (await this.portalRequest(
          profile,
          { type: 'account_info', action: 'get_main_info' },
          { skipAuth: true }
        )) as Record<string, unknown> | null;
        expiry = extractExpiryFromObject(acct);
      } catch {
        // optional
      }
    }

    const parentalPin =
      typeof profileJs.parent_password === 'string' && profileJs.parent_password.trim()
        ? profileJs.parent_password.trim()
        : '0000';

    session.expiry = expiry || undefined;
    session.parentalPin = parentalPin;

    return {
      token: session.token,
      endpointUrl: session.endpointUrl,
      expiry: session.expiry,
      parentalPin: session.parentalPin,
      profile: profileJs,
    };
  }

  public async portalRequest(
    profile: PortalProfile,
    params: Record<string, string | number | undefined>,
    opts?: { skipAuth?: boolean; keepCandidates?: boolean; isRetry?: boolean; timeoutMs?: number }
  ): Promise<unknown> {
    const portal = String(profile.portal || '').trim();
    const mac = String(profile.mac || '').trim();
    if (!portal || !mac) {
      throw new Error('Portal URL or MAC not configured');
    }

    const session = this.getOrCreateSession(portal, mac);
    const isHandshakeOrProfile =
      params.action === 'handshake' ||
      params.action === 'get_profile' ||
      params.action === 'get_main_info';

    if (!opts?.skipAuth && !isHandshakeOrProfile && !session.token) {
      await this.authenticate(profile);
    }

    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) {
        qs.set(k, String(v));
      }
    }
    qs.set('JsHttpRequest', '1-xml');
    if (session.token && params.action !== 'handshake' && !qs.has('token')) {
      qs.set('token', session.token);
    }

    const rawCandidates = getCandidatePortalUrls(portal);
    const candidates: string[] = [];
    if (session.endpointUrl) {
      candidates.push(session.endpointUrl);
    }
    if (!session.endpointUrl || opts?.keepCandidates) {
      for (const c of rawCandidates) {
        if (!candidates.includes(c)) {
          candidates.push(c);
        }
      }
    }

    const tz = getLocalTimezone();
    const extraCookie = Array.from(session.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

    let lastError: Error = new Error('All Stalker portal endpoints failed');

    for (const endpoint of candidates) {
      const targetUrl = `${endpoint}?${qs.toString()}`;
      const headers = buildMagRequestHeaders({
        mac,
        model: profile.magModel,
        timezone: tz,
        token: params.action === 'handshake' ? undefined : session.token,
        portal,
        referer: profile.httpReferer,
        origin: profile.httpOrigin,
        userAgent: profile.userAgent,
        extraCookie,
      });

      try {
        const { status, bodyText, setCookies } = await this.fetchWithRedirects(
          targetUrl,
          headers,
          opts?.timeoutMs ?? this.defaultTimeoutMs
        );

        for (const sc of setCookies) {
          const first = String(sc || '').split(';')[0];
          const eq = first.indexOf('=');
          if (eq > 0) {
            const ck = sanitizeHeaderValue(first.slice(0, eq));
            const cv = sanitizeHeaderValue(first.slice(eq + 1));
            if (ck && cv && ck.toLowerCase() !== 'mac') {
              session.cookies.set(ck, cv);
            }
          }
        }

        if (status === 401) {
          throw new StalkerAuthError('HTTP 401 Authorization failed');
        }
        if (status >= 400) {
          lastError = new Error(`Portal HTTP ${status} at ${endpoint}`);
          continue;
        }

        const trimmed = bodyText.trim();
        if (/authorization\s+failed|unauthorized\s+request|access\s+denied/i.test(trimmed)) {
          throw new StalkerAuthError('Authorization failed');
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          lastError = new Error(`Non-JSON response from ${endpoint}`);
          continue;
        }

        if (
          typeof parsed.text === 'string' &&
          /authorization\s+failed|access\s+denied/i.test(parsed.text)
        ) {
          throw new StalkerAuthError('Authorization failed');
        }
        if (parsed.error === 'AUTH_FAILED') {
          throw new StalkerAuthError('AUTH_FAILED');
        }

        session.endpointUrl = endpoint;
        return parsed.js !== undefined ? parsed.js : parsed;
      } catch (err) {
        if (err instanceof StalkerAuthError) {
          if (!opts?.isRetry && !isHandshakeOrProfile) {
            session.token = '';
            await this.authenticate(profile);
            return this.portalRequest(profile, params, {
              ...opts,
              isRetry: true,
              skipAuth: true,
            });
          }
          throw err;
        }
        lastError = err as Error;
      }
    }

    throw lastError;
  }

  private async fetchWithRedirects(
    initialUrl: string,
    initialHeaders: Record<string, string>,
    timeoutMs: number
  ): Promise<{ status: number; bodyText: string; setCookies: string[] }> {
    let currentUrl = initialUrl;
    let currentHeaders = sanitizeHeaders(initialHeaders);
    let redirectsUsed = 0;
    let retriedMagUa = false;
    const collectedCookies: string[] = [];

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
              'Accept-Encoding': 'gzip, deflate',
            },
            rejectUnauthorized: false,
            timeout: timeoutMs,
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
        req.once('timeout', () => {
          req.destroy(new Error('Stalker portal request timed out'));
        });
        req.once('error', reject);
        req.end();
      });

      if (Array.isArray(response.headers['set-cookie'])) {
        collectedCookies.push(...response.headers['set-cookie']);
      }

      if (
        (response.status === 301 ||
          response.status === 302 ||
          response.status === 303 ||
          response.status === 307 ||
          response.status === 308) &&
        response.headers.location
      ) {
        if (redirectsUsed >= MAX_PORTAL_REDIRECTS) {
          throw new Error(`Stalker portal exceeded max redirects (${MAX_PORTAL_REDIRECTS})`);
        }
        const nextUrl = new URL(response.headers.location, safeTarget.url);
        if (isCrossOrigin(safeTarget.url, nextUrl)) {
          currentHeaders = stripSensitiveHeadersForCrossOrigin(currentHeaders);
        }
        currentUrl = nextUrl.toString();
        redirectsUsed += 1;
        continue;
      }

      if (
        response.status === 401 &&
        !retriedMagUa &&
        !currentHeaders.Authorization &&
        /QtEmbedded/i.test(currentHeaders['User-Agent'] || '') &&
        currentHeaders['User-Agent'] !== MAG_FALLBACK_UA
      ) {
        retriedMagUa = true;
        currentHeaders = { ...currentHeaders, 'User-Agent': MAG_FALLBACK_UA };
        continue;
      }

      const decoded = await decodeBody(response.body, response.headers['content-encoding']);
      return {
        status: response.status,
        bodyText: decoded.toString('utf8'),
        setCookies: collectedCookies,
      };
    }
  }

  public async getGenres(profile: PortalProfile): Promise<CatalogCategory[]> {
    const js = await this.portalRequest(profile, { type: 'itv', action: 'get_genres' });
    const rows = Array.isArray(js) ? js : [];
    return rows.map((row: Record<string, unknown>) => ({
      id: String(row.id ?? '*'),
      name: String(row.title ?? row.name ?? 'All'),
      kind: 'live',
      censored: String(row.censored || '0') === '1',
    }));
  }

  public async getChannels(
    profile: PortalProfile,
    opts?: { genreId?: string; page?: number; forceAll?: boolean }
  ): Promise<{ items: CatalogItem[]; total: number }> {
    const useOrdered = Boolean(opts?.genreId && opts.genreId !== '*' && !opts?.forceAll);
    const js = (await this.portalRequest(
      profile,
      useOrdered
        ? {
            type: 'itv',
            action: 'get_ordered_list',
            genre: opts?.genreId || '*',
            force_ch_link_check: '0',
            fav: '0',
            sortby: 'number',
            hd: '0',
            p: opts?.page ?? 1,
          }
        : {
            type: 'itv',
            action: 'get_all_channels',
          },
      { timeoutMs: 35000 }
    )) as { data?: Array<Record<string, unknown>>; total_items?: number } | null;

    const rawRows = Array.isArray(js?.data) ? js.data : Array.isArray(js) ? js : [];
    const items: CatalogItem[] = rawRows.map((ch: Record<string, unknown>) => ({
      id: String(ch.id ?? ''),
      kind: 'live',
      name: String(ch.name ?? 'Unknown Channel'),
      categoryId: String(ch.tv_genre_id ?? opts?.genreId ?? '*'),
      num: Number(ch.number) || undefined,
      cmd: String(ch.cmd ?? ''),
      useTmpLink: String(ch.use_http_tmp_link || '0') === '1',
      logo: typeof ch.logo === 'string' && ch.logo ? ch.logo : undefined,
      epgChannelId: ch.xmltv_id ? String(ch.xmltv_id) : String(ch.id ?? ''),
      censored: String(ch.censored || '0') === '1',
      stalkerStreamType: 'itv',
    }));

    return {
      items,
      total: Number(js?.total_items) || items.length,
    };
  }

  public async getVodCategories(profile: PortalProfile): Promise<CatalogCategory[]> {
    const js = await this.portalRequest(profile, { type: 'vod', action: 'get_categories' });
    const rows = Array.isArray(js) ? js : [];
    return rows.map((row: Record<string, unknown>) => ({
      id: String(row.id ?? '*'),
      name: String(row.title ?? row.name ?? 'All'),
      kind: 'vod',
      censored: String(row.censored || '0') === '1',
    }));
  }

  public async getVodItems(
    profile: PortalProfile,
    opts?: { categoryId?: string; page?: number; sortBy?: string; search?: string }
  ): Promise<{ items: CatalogItem[]; total: number }> {
    const js = (await this.portalRequest(profile, {
      type: 'vod',
      action: 'get_ordered_list',
      category: opts?.categoryId || '*',
      p: opts?.page ?? 1,
      sortby: opts?.sortBy || 'added',
      search: opts?.search || undefined,
    })) as { data?: Array<Record<string, unknown>>; total_items?: number } | null;

    const rawRows = Array.isArray(js?.data) ? js.data : [];
    const items: CatalogItem[] = rawRows
      .filter((row) => String(row.is_series || '0') !== '1')
      .map((row) => ({
        id: String(row.id ?? ''),
        kind: 'vod',
        name: String(row.name ?? row.o_name ?? 'Untitled'),
        categoryId: String(row.category_id ?? opts?.categoryId ?? '*'),
        cmd: String(row.cmd ?? ''),
        poster: typeof row.screenshot_uri === 'string' ? row.screenshot_uri : undefined,
        year: row.year ? String(row.year) : undefined,
        rating: row.rating_imdb ? String(row.rating_imdb) : undefined,
        desc: typeof row.description === 'string' ? row.description : undefined,
        genre: typeof row.genres_str === 'string' ? row.genres_str : undefined,
        director: typeof row.director === 'string' ? row.director : undefined,
        cast: typeof row.actors === 'string' ? row.actors : undefined,
        censored: String(row.censored || '0') === '1',
        stalkerStreamType: 'vod',
      }));

    return { items, total: Number(js?.total_items) || items.length };
  }

  public async getSeriesCategories(profile: PortalProfile): Promise<CatalogCategory[]> {
    const session = this.getOrCreateSession(profile.portal || '', profile.mac || '');
    try {
      const js = await this.portalRequest(profile, { type: 'series', action: 'get_categories' });
      if (Array.isArray(js) && js.length > 0) {
        session.seriesModule = 'series';
        return js.map((row: Record<string, unknown>) => ({
          id: String(row.id ?? '*'),
          name: String(row.title ?? row.name ?? 'All'),
          kind: 'series',
          censored: String(row.censored || '0') === '1',
        }));
      }
    } catch {
      // fall through to vod module
    }
    session.seriesModule = 'vod';
    const vodCats = await this.getVodCategories(profile);
    return vodCats.map((c) => ({ ...c, kind: 'series' }));
  }

  public async getSeriesItems(
    profile: PortalProfile,
    opts?: { categoryId?: string; page?: number; sortBy?: string; search?: string }
  ): Promise<{ items: CatalogItem[]; total: number }> {
    const session = this.getOrCreateSession(profile.portal || '', profile.mac || '');
    const mod = session.seriesModule || 'series';
    const js = (await this.portalRequest(profile, {
      type: mod,
      action: 'get_ordered_list',
      category: opts?.categoryId || '*',
      p: opts?.page ?? 1,
      sortby: opts?.sortBy || 'added',
      search: opts?.search || undefined,
    })) as { data?: Array<Record<string, unknown>>; total_items?: number } | null;

    const rawRows = Array.isArray(js?.data) ? js.data : [];
    const filtered =
      mod === 'vod' ? rawRows.filter((row) => String(row.is_series || '0') === '1') : rawRows;

    const items: CatalogItem[] = filtered.map((row) => ({
      id: String(row.id ?? ''),
      kind: 'series',
      name: String(row.name ?? row.o_name ?? 'Untitled Series'),
      categoryId: String(row.category_id ?? opts?.categoryId ?? '*'),
      cmd: String(row.cmd ?? ''),
      poster: typeof row.screenshot_uri === 'string' ? row.screenshot_uri : undefined,
      year: row.year ? String(row.year) : undefined,
      rating: row.rating_imdb ? String(row.rating_imdb) : undefined,
      desc: typeof row.description === 'string' ? row.description : undefined,
      stalkerStreamType: mod,
    }));

    return { items, total: Number(js?.total_items) || items.length };
  }

  public async getSeriesSeasons(
    profile: PortalProfile,
    seriesId: string,
    streamType?: 'vod' | 'series'
  ): Promise<SeriesSeason[]> {
    const session = this.getOrCreateSession(profile.portal || '', profile.mac || '');
    const mod = streamType || session.seriesModule || 'series';
    const rawSeasons: Array<Record<string, unknown>> = [];

    for (let page = 1; page <= 5; page += 1) {
      const js = (await this.portalRequest(profile, {
        type: mod,
        action: 'get_ordered_list',
        movie_id: seriesId,
        p: page,
      })) as { data?: Array<Record<string, unknown>>; total_items?: number } | null;

      const rows = Array.isArray(js?.data) ? js.data : [];
      if (rows.length === 0) break;
      rawSeasons.push(...rows);
      const total = Number(js?.total_items) || rawSeasons.length;
      if (rawSeasons.length >= total) break;
    }

    const seasons: SeriesSeason[] = [];
    for (let idx = 0; idx < rawSeasons.length; idx += 1) {
      const row = rawSeasons[idx];
      const nameStr = String(row.name ?? row.o_name ?? `Season ${idx + 1}`).trim();
      const idStr = String(row.id ?? `${seriesId}:${idx + 1}`);
      const nameMatch = nameStr.match(/(\d+)/);
      const idMatch = idStr.match(/:(\d+)$/);
      const seasonNum =
        Number(row.season_number) ||
        (nameMatch ? Number(nameMatch[1]) : 0) ||
        (idMatch ? Number(idMatch[1]) : 0) ||
        idx + 1;

      const inlineSeries = Array.isArray(row.series) ? row.series : [];
      let episodes: SeriesEpisode[] = [];

      if (inlineSeries.length > 0) {
        const seasonCmd = String(row.cmd ?? '');
        episodes = inlineSeries.map((epVal, epIdx) => {
          const epNum = Number(epVal) || epIdx + 1;
          return {
            id: `st_ep_${seriesId}_s${seasonNum}_e${epNum}`,
            seasonNum,
            episodeNum: epNum,
            title: `Episode ${epNum}`,
            cmd: seasonCmd,
            seriesNum: epNum,
            plot: typeof row.description === 'string' ? row.description : undefined,
          };
        });
      } else {
        try {
          const epJs = (await this.portalRequest(profile, {
            type: mod,
            action: 'get_ordered_list',
            movie_id: seriesId,
            season_id: idStr,
            p: 1,
          })) as { data?: Array<Record<string, unknown>> } | null;
          const epRows = Array.isArray(epJs?.data) ? epJs.data : [];
          episodes = epRows.map((epRow, epIdx) => {
            const epNum = Number(epRow.series_number) || epIdx + 1;
            return {
              id: `st_ep_${String(epRow.id ?? `${seriesId}_s${seasonNum}_e${epNum}`)}`,
              seasonNum,
              episodeNum: epNum,
              title: String(epRow.name ?? epRow.o_name ?? `Episode ${epNum}`),
              cmd: String(epRow.cmd ?? row.cmd ?? ''),
              seriesNum: epRow.series_number ? Number(epRow.series_number) : undefined,
              plot: typeof epRow.description === 'string' ? epRow.description : undefined,
            };
          });
        } catch {
          // ignore sub-query failure
        }
      }

      if (episodes.length > 0) {
        seasons.push({
          seasonNum,
          name: nameStr || `Season ${seasonNum}`,
          episodes,
        });
      }
    }

    seasons.sort((a, b) => a.seasonNum - b.seasonNum);
    return seasons;
  }

  public async createLink(
    profile: PortalProfile,
    req: StalkerCreateLinkRequest
  ): Promise<{ url: string }> {
    const portalBase = String(profile.portal || '')
      .trim()
      .replace(/\/(portal|load)\.php.*$/i, '')
      .replace(/\/stalker_portal\/server.*$/i, '')
      .replace(/\/c\/?$/i, '');

    const rawCmd = String(req.cmd || '').trim();
    const directUrl = extractStalkerStreamUrl(rawCmd, portalBase);
    const primaryType = req.streamType || 'itv';
    const isLive = primaryType === 'itv';
    const formatUrl = (u: string) =>
      isLive
        ? applyLiveStreamFormatPreference(u, req.formatPreference || 'auto', Boolean(req.alternateFormat))
        : u;

    const needsCreateLink = isLive
      ? Boolean(
          req.useTmpLink ||
            isLocalhostOrInvalidStreamUrl(directUrl, this.allowLoopbackUpstream) ||
            req.alternateFormat
        )
      : true;

    if (!needsCreateLink) {
      return { url: formatUrl(directUrl) };
    }

    try {
      const res = (await this.portalRequest(profile, {
        type: primaryType,
        action: 'create_link',
        cmd: rawCmd,
        series: req.seriesNum !== undefined ? String(req.seriesNum) : undefined,
      })) as Record<string, unknown> | null;

      const returnedCmd = String(res?.cmd || res?.url || '');
      const resolved = extractStalkerStreamUrl(returnedCmd, portalBase);
      if (!isLocalhostOrInvalidStreamUrl(resolved, this.allowLoopbackUpstream)) {
        return { url: formatUrl(resolved) };
      }
      throw new Error('create_link returned empty or localhost URL');
    } catch {
      const altType = primaryType === 'vod' ? 'series' : primaryType === 'series' ? 'vod' : 'itv';
      const stripped = cleanStalkerCmdPrefix(rawCmd);
      const altCmd = stripped && stripped !== rawCmd ? stripped : rawCmd;
      try {
        const res2 = (await this.portalRequest(profile, {
          type: altType,
          action: 'create_link',
          cmd: altCmd,
          forced_storage: 'undefined',
          disable_ad: '0',
          series: req.seriesNum !== undefined ? String(req.seriesNum) : undefined,
        })) as Record<string, unknown> | null;
        const ret2 = String(res2?.cmd || res2?.url || '');
        const resolved2 = extractStalkerStreamUrl(ret2, portalBase);
        if (!isLocalhostOrInvalidStreamUrl(resolved2, this.allowLoopbackUpstream)) {
          return { url: formatUrl(resolved2) };
        }
      } catch {
        // fall back to directUrl if usable
      }
      if (!isLocalhostOrInvalidStreamUrl(directUrl, this.allowLoopbackUpstream)) {
        return { url: formatUrl(directUrl) };
      }
      throw new Error('Failed to resolve Stalker stream link');
    }
  }

  public async createArchiveLink(
    profile: PortalProfile,
    req: StalkerArchiveLinkRequest
  ): Promise<{ url: string }> {
    const portalBase = String(profile.portal || '')
      .trim()
      .replace(/\/(portal|load)\.php.*$/i, '')
      .replace(/\/c\/?$/i, '');

    try {
      const res = (await this.portalRequest(profile, {
        type: 'tv_archive',
        action: 'create_link',
        cmd: `auto /media/${req.programId || req.channelId}.mpg`,
        ch_id: req.channelId,
        start: req.startSec,
        duration: req.durationSec,
      })) as Record<string, unknown> | null;
      if (res?.cmd) {
        const resolved = extractStalkerStreamUrl(String(res.cmd), portalBase);
        if (!isLocalhostOrInvalidStreamUrl(resolved, this.allowLoopbackUpstream)) {
          return { url: resolved };
        }
      }
      throw new Error('Fallback to itv create_link');
    } catch {
      const { url } = await this.createLink(profile, {
        cmd: req.channelCmd,
        streamType: 'itv',
        useTmpLink: true,
      });
      if (req.startSec > 0 && !url.includes('utc=')) {
        const sep = url.includes('?') ? '&' : '?';
        return { url: `${url}${sep}utc=${req.startSec}&lutc=${Math.floor(Date.now() / 1000)}` };
      }
      return { url };
    }
  }

  public async getShortEpg(
    profile: PortalProfile,
    channelId: string,
    size = 10
  ): Promise<EpgProgram[]> {
    const js = await this.portalRequest(
      profile,
      { type: 'itv', action: 'get_short_epg', ch_id: channelId, size },
      { timeoutMs: 8000 }
    );
    const rows = Array.isArray(js) ? js : [];
    return rows.map((p: Record<string, unknown>) => ({
      id: p.id ? String(p.id) : undefined,
      channelId,
      title: String(p.name ?? p.title ?? ''),
      desc: typeof p.descr === 'string' ? p.descr : undefined,
      startSec: Number(p.start_timestamp) || 0,
      stopSec: Number(p.stop_timestamp) || 0,
    }));
  }

  public async getFullEpg(
    profile: PortalProfile,
    periodHours = 24
  ): Promise<Record<string, EpgProgram[]>> {
    const js = (await this.portalRequest(
      profile,
      { type: 'itv', action: 'get_epg_info', period: periodHours },
      { timeoutMs: 25000 }
    )) as { data?: Record<string, Array<Record<string, unknown>>> } | null;

    const map: Record<string, EpgProgram[]> = {};
    const dataObj = js?.data && typeof js.data === 'object' ? js.data : {};
    for (const [chId, list] of Object.entries(dataObj)) {
      if (!Array.isArray(list)) continue;
      map[chId] = list.map((p) => ({
        id: p.id ? String(p.id) : undefined,
        channelId: chId,
        title: String(p.name ?? p.title ?? ''),
        desc: typeof p.descr === 'string' ? p.descr : undefined,
        startSec: Number(p.start_timestamp) || 0,
        stopSec: Number(p.stop_timestamp) || 0,
      }));
    }
    return map;
  }

  /**
   * Called by LocalProxyService when a Stalker stream returns HTTP 401.
   * Re-authenticates the Stalker session and (if cmd provided) re-issues create_link.
   */
  public async refreshForProxy(
    profile: PortalProfile,
    cmd?: string,
    streamType?: 'itv' | 'vod' | 'series'
  ): Promise<{ token: string; url?: string }> {
    const auth = await this.authenticate(profile);
    if (cmd) {
      const link = await this.createLink(profile, {
        cmd,
        streamType: streamType || 'itv',
        useTmpLink: true,
      });
      return { token: auth.token, url: link.url };
    }
    return { token: auth.token };
  }
}
