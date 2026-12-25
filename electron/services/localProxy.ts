import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import type { MagModel } from '../../src/shared/types/media';
import type { ProxyInfo, ProxyUrlRequest } from '../../src/shared/types/ipc';
import {
  buildMagCookieString,
  buildPortalReferer,
  getMagHardwareSpec,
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

export const MAX_PROXY_REDIRECTS = 5;
const MAX_M3U8_BYTES = 12 * 1024 * 1024;
const MAX_POST_BODY_BYTES = 2 * 1024 * 1024;
const VLC_UA = 'VLC/3.0.20 LibVLC/3.0.20';

const AUTH_QUERY_PARAM_NAMES = new Set([
  '__hdnea__',
  'hdnea',
  'hdntl',
  'hdnts',
  'token',
  'auth',
  'policy',
  'signature',
  'key-pair-id',
  'hmac',
  'st',
  'exp',
  'sig',
  'session',
  'dvr',
  'wmsauthsign',
]);

export interface StalkerAuthRefreshContext {
  profileId?: string;
  portal?: string;
  mac?: string;
  url: string;
  cmd?: string;
  streamType?: string;
}

export interface StalkerAuthRefreshResult {
  token?: string;
  url?: string;
  cookie?: string;
}

export interface LocalProxyOptions {
  token?: string;
  allowLoopbackUpstream?: boolean;
  onStalkerAuthFailure?: (
    ctx: StalkerAuthRefreshContext
  ) => Promise<StalkerAuthRefreshResult | null>;
}

export function createTimingSafeTokenVerifier(expectedToken: string): (candidate: string) => boolean {
  const expectedHash = crypto.createHash('sha256').update(expectedToken, 'utf8').digest();
  return (candidate: string): boolean => {
    if (typeof candidate !== 'string' || candidate.length === 0) {
      return false;
    }
    const candidateHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
    return crypto.timingSafeEqual(expectedHash, candidateHash);
  };
}

export function extractAuthQueryFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const rawSearch = parsed.search.startsWith('?') ? parsed.search.slice(1) : '';
    if (!rawSearch) return '';
    const out: string[] = [];
    const seen = new Set<string>();
    for (const seg of rawSearch.split('&')) {
      if (!seg) continue;
      const eq = seg.indexOf('=');
      if (eq <= 0) continue;
      const key = seg.slice(0, eq);
      const val = seg.slice(eq + 1);
      const low = key.toLowerCase();
      if (AUTH_QUERY_PARAM_NAMES.has(low) && val && !seen.has(low)) {
        seen.add(low);
        out.push(`${key}=${val}`);
      }
    }
    return out.join('&');
  } catch {
    return '';
  }
}

function appendMissingAuthQuery(targetUrl: string, authQuery: string): string {
  if (!authQuery) return targetUrl;
  try {
    const parsed = new URL(targetUrl);
    const existingKeys = new Set<string>();
    for (const k of parsed.searchParams.keys()) {
      existingKeys.add(k.toLowerCase());
    }
    const toAppend: string[] = [];
    for (const seg of authQuery.split('&')) {
      const eq = seg.indexOf('=');
      if (eq <= 0) continue;
      const key = seg.slice(0, eq);
      if (!existingKeys.has(key.toLowerCase())) {
        toAppend.push(seg);
      }
    }
    if (toAppend.length === 0) return targetUrl;
    const hashIdx = targetUrl.indexOf('#');
    const basePart = hashIdx >= 0 ? targetUrl.slice(0, hashIdx) : targetUrl;
    const hashPart = hashIdx >= 0 ? targetUrl.slice(hashIdx) : '';
    const sep = basePart.includes('?') ? '&' : '?';
    return `${basePart}${sep}${toAppend.join('&')}${hashPart}`;
  } catch {
    return targetUrl;
  }
}

export interface RewriteHlsOptions {
  proxyBaseUrl: string;
  authToken: string;
  baseStreamUrl: string;
  forwardQueryParams?: Record<string, string>;
}

function buildRewrittenProxyStreamUrl(
  proxyBaseUrl: string,
  authToken: string,
  targetUrl: string,
  forwardQueryParams?: Record<string, string>,
  isSegment = false
): string {
  const params = new URLSearchParams();
  params.set('token', authToken);
  params.set('url', targetUrl);
  if (forwardQueryParams) {
    for (const [k, v] of Object.entries(forwardQueryParams)) {
      if (k !== 'token' && k !== 'url' && v) {
        params.set(k, v);
      }
    }
  }
  if (isSegment) {
    params.set('hlsseg', '1');
  }
  return `${proxyBaseUrl.replace(/\/+$/, '')}/stream?${params.toString()}`;
}

/**
 * Rewrites all HLS child playlist URIs, segment URIs, and tag-embedded URI="..."
 * attributes (including #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF,
 * #EXT-X-PART, #EXT-X-PRELOAD-HINT, #EXT-X-RENDITION-REPORT), preserving the loopback
 * auth token and forwarding headers on every rewritten URL.
 */
export function rewriteHlsManifest(manifestText: string, opts: RewriteHlsOptions): string {
  const inheritedAuth = extractAuthQueryFromUrl(opts.baseStreamUrl);
  const lines = String(manifestText || '').split(/\r?\n/);
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      const isPlaylistTag = /^#(?:EXT-X-MEDIA|EXT-X-I-FRAME-STREAM-INF|EXT-X-RENDITION-REPORT)\b/i.test(
        trimmed
      );
      const rewrittenLine = line.replace(
        /\bURI=(?:"([^"]+)"|'([^']+)'|([^,\s]+))/gi,
        (
          fullMatch,
          dqUri: string | undefined,
          sqUri: string | undefined,
          bareUri: string | undefined
        ) => {
          const cleanUri = String(dqUri ?? sqUri ?? bareUri ?? '').trim();
          if (!cleanUri || /^(?:data:|skd:|blob:)/i.test(cleanUri)) {
            return fullMatch;
          }
          let absUri: string;
          try {
            absUri = new URL(cleanUri, opts.baseStreamUrl).toString();
          } catch {
            return fullMatch;
          }
          if (inheritedAuth && !/^https?:\/\//i.test(cleanUri)) {
            absUri = appendMissingAuthQuery(absUri, inheritedAuth);
          }
          const looksLikePlaylist = isPlaylistTag || /\.m3u8?(?:$|[?#])/i.test(absUri);
          const proxied = buildRewrittenProxyStreamUrl(
            opts.proxyBaseUrl,
            opts.authToken,
            absUri,
            opts.forwardQueryParams,
            !looksLikePlaylist
          );
          return `URI="${proxied}"`;
        }
      );
      out.push(rewrittenLine);
      continue;
    }

    let absSegmentUrl: string;
    try {
      absSegmentUrl = new URL(trimmed, opts.baseStreamUrl).toString();
    } catch {
      out.push(line);
      continue;
    }
    if (inheritedAuth && !/^https?:\/\//i.test(trimmed)) {
      absSegmentUrl = appendMissingAuthQuery(absSegmentUrl, inheritedAuth);
    }
    const isChildPlaylist = /\.m3u8?(?:$|[?#])/i.test(absSegmentUrl);
    out.push(
      buildRewrittenProxyStreamUrl(
        opts.proxyBaseUrl,
        opts.authToken,
        absSegmentUrl,
        opts.forwardQueryParams,
        !isChildPlaylist
      )
    );
  }

  return out.join('\n');
}

function decodeCompressedBuffer(buf: Buffer, contentEncoding?: string): Promise<Buffer> {
  const enc = String(contentEncoding || '').toLowerCase().trim();
  if (!enc || enc === 'identity') {
    return Promise.resolve(buf);
  }
  return new Promise((resolve) => {
    const done = (err: Error | null, decoded?: Buffer) => {
      resolve(err || !decoded ? buf : decoded);
    };
    if (enc.includes('gzip')) {
      zlib.gunzip(buf, done);
    } else if (enc.includes('br')) {
      zlib.brotliDecompress(buf, done);
    } else if (enc.includes('deflate')) {
      zlib.inflate(buf, done);
    } else {
      resolve(buf);
    }
  });
}

function mergeCookieStrings(existing: string, incomingSetCookies?: string[]): string {
  const map = new Map<string, string>();
  const addPairs = (raw: string) => {
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = sanitizeHeaderValue(part.slice(0, idx));
      const v = sanitizeHeaderValue(part.slice(idx + 1));
      if (k && v) {
        map.set(k, v);
      }
    }
  };
  if (existing) addPairs(existing);
  if (Array.isArray(incomingSetCookies)) {
    for (const sc of incomingSetCookies) {
      const firstSeg = String(sc || '').split(';')[0];
      if (firstSeg) addPairs(firstSeg);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function readRequestBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += b.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Request body exceeds limit'));
        return;
      }
      chunks.push(b);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Pure pass-through HTTP loopback proxy bound strictly to 127.0.0.1:<ephemeral>.
 * NEVER performs FFmpeg transcoding or TS-to-HLS remuxing.
 */
export class LocalProxyService {
  private readonly sessionToken: string;
  private readonly verifyToken: (candidate: string) => boolean;
  private readonly allowLoopbackUpstream: boolean;
  private onStalkerAuthFailure?: LocalProxyOptions['onStalkerAuthFailure'];

  private server: http.Server | null = null;
  private listenPort = 0;
  private readonly activeUpstreamRequests = new Set<http.ClientRequest>();
  private readonly activeLiveStreamCleanups = new Set<() => void>();
  private readonly cookieJarByOrigin = new Map<string, string>();
  private readonly localFiles = new Map<string, string>();

  private readonly httpAgent = new http.Agent({
    keepAlive: true,
    maxSockets: 64,
  });

  private readonly httpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 64,
    rejectUnauthorized: false,
  });

  constructor(opts: LocalProxyOptions = {}) {
    this.sessionToken = opts.token || crypto.randomBytes(32).toString('hex');
    this.verifyToken = createTimingSafeTokenVerifier(this.sessionToken);
    this.allowLoopbackUpstream = Boolean(opts.allowLoopbackUpstream);
    this.onStalkerAuthFailure = opts.onStalkerAuthFailure;
  }

  public setStalkerAuthRefresher(fn?: LocalProxyOptions['onStalkerAuthFailure']): void {
    this.onStalkerAuthFailure = fn;
  }

  public async start(): Promise<ProxyInfo> {
    if (this.server && this.listenPort > 0) {
      return this.getInfo();
    }
    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    server.on('connection', (socket) => {
      socket.setNoDelay(true);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const addr = server.address() as AddressInfo | null;
    if (!addr || typeof addr.port !== 'number') {
      throw new Error('Failed to bind local loopback proxy');
    }
    this.server = server;
    this.listenPort = addr.port;
    return this.getInfo();
  }

  public getInfo(): ProxyInfo {
    return {
      baseUrl: `http://127.0.0.1:${this.listenPort}`,
      port: this.listenPort,
      token: this.sessionToken,
    };
  }

  public buildProxyUrl(req: ProxyUrlRequest): string {
    const route = req.kind === 'dash' ? '/dash-proxy' : '/stream';
    const params = new URLSearchParams();
    params.set('token', this.sessionToken);
    params.set('url', req.url);
    if (req.userAgent) params.set('ua', req.userAgent);
    if (req.referer) params.set('referer', req.referer);
    if (req.origin) params.set('origin', req.origin);
    if (req.cookie) params.set('cookie', req.cookie);
    if (req.magModel) params.set('magModel', normalizeMagModel(req.magModel));
    if (req.profileId) params.set('profileId', req.profileId);
    if (req.portal) params.set('portal', req.portal);
    if (req.mac) params.set('mac', req.mac);
    if (req.cmd) params.set('cmd', req.cmd);
    if (req.streamType) params.set('streamType', req.streamType);
    if (req.live) params.set('live', '1');
    if (req.multiView) params.set('multiview', '1');
    if (req.headers && Object.keys(req.headers).length > 0) {
      params.set('hdrs', JSON.stringify(sanitizeHeaders(req.headers)));
    }
    return `http://127.0.0.1:${this.listenPort}${route}?${params.toString()}`;
  }

  /**
   * Registers an explicitly created DVR recording or Offline VOD download file so it can be
   * streamed with HTTP Range/206 support via /local-file without exposing arbitrary filesystem paths.
   */
  public registerLocalFile(id: string, absoluteFilePath: string): string {
    if (!this.listenPort) {
      throw new Error('LocalProxyService must be started before registering local files');
    }
    this.localFiles.set(id, path.resolve(absoluteFilePath));
    const params = new URLSearchParams();
    params.set('token', this.sessionToken);
    params.set('id', id);
    return `http://127.0.0.1:${this.listenPort}/local-file?${params.toString()}`;
  }

  public unregisterLocalFile(id: string): void {
    this.localFiles.delete(id);
  }

  public abortActiveStreams(): void {
    for (const cleanup of Array.from(this.activeLiveStreamCleanups)) {
      try {
        cleanup();
      } catch {
        // ignore
      }
    }
    this.activeLiveStreamCleanups.clear();
    for (const upReq of Array.from(this.activeUpstreamRequests)) {
      try {
        upReq.destroy();
      } catch {
        // ignore already destroyed sockets
      }
    }
    this.activeUpstreamRequests.clear();
  }

  public clearCookieJar(): void {
    this.cookieJarByOrigin.clear();
  }

  public async stop(): Promise<void> {
    this.abortActiveStreams();
    this.httpAgent.destroy();
    this.httpsAgent.destroy();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.listenPort = 0;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
    });
  }

  private isAuthorized(req: http.IncomingMessage, parsedUrl: URL): boolean {
    const queryToken = parsedUrl.searchParams.get('token') || '';
    const headerToken = sanitizeHeaderValue(req.headers['x-vortix-token']);
    return this.verifyToken(queryToken || headerToken);
  }

  private setCorsHeaders(res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Range, If-Range, Content-Type, Accept, Authorization, X-Vortix-Token, X-Proxy-UA, X-Proxy-Referer, X-Proxy-Origin, X-Proxy-Cookie'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges, Content-Type, Date, X-Final-Url'
    );
  }

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    this.setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${this.listenPort}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'Malformed request URL' }));
      return;
    }

    if (!this.isAuthorized(req, parsedUrl)) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'Unauthorized loopback proxy request' }));
      return;
    }

    if (parsedUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, port: this.listenPort }));
      return;
    }

    if (parsedUrl.pathname === '/abort-streams' && req.method === 'POST') {
      this.abortActiveStreams();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (parsedUrl.pathname === '/local-file' && (req.method === 'GET' || req.method === 'HEAD')) {
      const fileId = parsedUrl.searchParams.get('id') || '';
      const resolvedPath = this.localFiles.get(fileId);
      if (!resolvedPath) {
        res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Local media file not registered' }));
        return;
      }
      await this.serveLocalFile(req, res, resolvedPath);
      return;
    }

    if (parsedUrl.pathname === '/stream' || parsedUrl.pathname === '/dash-proxy') {
      const targetUrl = parsedUrl.searchParams.get('url') || '';
      if (!targetUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'Missing target url parameter' }));
        return;
      }
      const isDashRoute = parsedUrl.pathname === '/dash-proxy';
      let requestBody: Buffer | undefined;
      if (isDashRoute && req.method === 'POST') {
        try {
          requestBody = await readRequestBody(req, MAX_POST_BODY_BYTES);
        } catch (err) {
          res.writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: (err as Error).message }));
          return;
        }
      }
      await this.proxyUpstream({
        clientReq: req,
        clientRes: res,
        parsedClientUrl: parsedUrl,
        targetUrl,
        isDashRoute,
        requestBody,
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }

  private buildInitialUpstreamHeaders(
    clientReq: http.IncomingMessage,
    parsedClientUrl: URL,
    targetUrl: URL,
    isDashRoute: boolean
  ): {
    headers: Record<string, string>;
    forwardParams: Record<string, string>;
    stalkerCtx: StalkerAuthRefreshContext | null;
  } {
    const q = parsedClientUrl.searchParams;
    const forwardParams: Record<string, string> = {};

    const extraHdrsRaw = q.get('hdrs');
    let extraHdrs: Record<string, string> = {};
    if (extraHdrsRaw) {
      try {
        const parsed = JSON.parse(extraHdrsRaw) as Record<string, unknown>;
        extraHdrs = sanitizeHeaders(parsed);
        forwardParams.hdrs = JSON.stringify(extraHdrs);
      } catch {
        // ignore malformed hdrs JSON
      }
    }

    const ua = sanitizeHeaderValue(clientReq.headers['x-proxy-ua'] || q.get('ua'));
    const ref = sanitizeHeaderValue(
      clientReq.headers['x-proxy-referer'] || q.get('referer') || q.get('ref')
    );
    const origin = sanitizeHeaderValue(
      clientReq.headers['x-proxy-origin'] || q.get('origin')
    );
    const cookie = sanitizeHeaderValue(
      clientReq.headers['x-proxy-cookie'] || q.get('cookie')
    );
    const authHeader = sanitizeHeaderValue(clientReq.headers['authorization']);
    const proxyAuthHeader = sanitizeHeaderValue(clientReq.headers['proxy-authorization']);

    const magModelRaw = q.get('magModel') || '';
    const profileId = sanitizeHeaderValue(q.get('profileId'));
    const portal = sanitizeHeaderValue(q.get('portal'));
    const mac = sanitizeHeaderValue(q.get('mac'));
    const cmd = sanitizeHeaderValue(q.get('cmd'));
    const streamType = sanitizeHeaderValue(q.get('streamType'));

    if (ua) forwardParams.ua = ua;
    if (ref) forwardParams.referer = ref;
    if (origin) forwardParams.origin = origin;
    if (cookie) forwardParams.cookie = cookie;
    if (magModelRaw) forwardParams.magModel = normalizeMagModel(magModelRaw);
    if (profileId) forwardParams.profileId = profileId;
    if (portal) forwardParams.portal = portal;
    if (mac) forwardParams.mac = mac;
    if (cmd) forwardParams.cmd = cmd;
    if (streamType) forwardParams.streamType = streamType;

    const isVodPath = /\.(?:mkv|mp4|avi|mov)(?:\?|$)/i.test(targetUrl.pathname) ||
      /\/(?:movie|series)\//i.test(targetUrl.pathname);

    const headers: Record<string, string> = {
      Accept: '*/*',
      Connection: 'keep-alive',
      ...extraHdrs,
    };

    if (magModelRaw || mac || portal) {
      const magSpec = getMagHardwareSpec(magModelRaw as MagModel);
      if (!headers['User-Agent']) {
        headers['User-Agent'] = ua || magSpec.userAgent;
      }
      if (!headers['X-User-Agent']) {
        headers['X-User-Agent'] = magSpec.xUserAgent;
      }
      if (mac) {
        const magCookie = buildMagCookieString(mac, 'UTC', cookie || headers.Cookie || '');
        headers.Cookie = magCookie;
      }
      if (!headers.Referer && (ref || portal)) {
        headers.Referer = ref || buildPortalReferer(portal);
      }
    }

    if (ua) headers['User-Agent'] = ua;
    if (!headers['User-Agent']) {
      headers['User-Agent'] = isVodPath ? VLC_UA : getMagHardwareSpec('MAG250').userAgent;
    }
    if (ref) headers.Referer = ref;
    if (origin) headers.Origin = origin;

    const jarCookie = this.cookieJarByOrigin.get(targetUrl.origin.toLowerCase()) || '';
    const explicitCookie = cookie || headers.Cookie || '';
    const combinedCookie = mergeCookieStrings(jarCookie, explicitCookie ? [explicitCookie] : undefined);
    if (combinedCookie) {
      headers.Cookie = combinedCookie;
    }

    if (authHeader && !headers.Authorization) {
      headers.Authorization = authHeader;
    }
    if (proxyAuthHeader && !headers['Proxy-Authorization']) {
      headers['Proxy-Authorization'] = proxyAuthHeader;
    }

    const range = sanitizeHeaderValue(clientReq.headers.range);
    if (range) {
      headers.Range = range;
    }
    const ifRange = sanitizeHeaderValue(clientReq.headers['if-range']);
    if (ifRange) {
      headers['If-Range'] = ifRange;
    }
    if (isDashRoute && clientReq.headers['content-type']) {
      const ct = sanitizeHeaderValue(clientReq.headers['content-type']);
      if (ct) headers['Content-Type'] = ct;
    }

    const stalkerCtx: StalkerAuthRefreshContext | null =
      profileId || portal || mac
        ? {
            profileId: profileId || undefined,
            portal: portal || undefined,
            mac: mac || undefined,
            url: targetUrl.toString(),
            cmd: cmd || undefined,
            streamType: streamType || undefined,
          }
        : null;

    return {
      headers: sanitizeHeaders(headers),
      forwardParams,
      stalkerCtx,
    };
  }

  private async serveLocalFile(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    filePath: string
  ): Promise<void> {
    let stat: fs.Stats;
    try {
      stat = await fs.promises.stat(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'Local media file missing on disk' }));
      return;
    }

    const total = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      ext === '.ts'
        ? 'video/mp2t'
        : ext === '.mkv'
          ? 'video/x-matroska'
          : ext === '.webm'
            ? 'video/webm'
            : 'video/mp4';

    const rangeHeader = String(req.headers.range || '');
    if (rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.slice(6).split('-');
      const start = startStr ? parseInt(startStr, 10) : Math.max(0, total - parseInt(endStr || '0', 10));
      const end = endStr && startStr ? Math.min(total - 1, parseInt(endStr, 10)) : total - 1;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Type': contentType,
        'Content-Length': chunkSize,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath, { start, end });
      req.once('close', () => stream.destroy());
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': total,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    req.once('close', () => stream.destroy());
    stream.pipe(res);
  }

  private async proxyUpstream(opts: {
    clientReq: http.IncomingMessage;
    clientRes: http.ServerResponse;
    parsedClientUrl: URL;
    targetUrl: string;
    isDashRoute: boolean;
    requestBody?: Buffer;
  }): Promise<void> {
    const { clientReq, clientRes, parsedClientUrl, isDashRoute } = opts;

    let initialUrl: URL;
    try {
      initialUrl = new URL(opts.targetUrl);
    } catch {
      clientRes.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      clientRes.end(JSON.stringify({ error: 'Invalid target URL' }));
      return;
    }

    const initial = this.buildInitialUpstreamHeaders(
      clientReq,
      parsedClientUrl,
      initialUrl,
      isDashRoute
    );

    const isPrimaryLiveStream =
      !isDashRoute &&
      parsedClientUrl.searchParams.get('live') === '1' &&
      parsedClientUrl.searchParams.get('hlsseg') !== '1' &&
      parsedClientUrl.searchParams.get('multiview') !== '1';

    // Immediately free 1-connection IPTV server slots when switching live channels
    if (isPrimaryLiveStream && this.activeLiveStreamCleanups.size > 0) {
      for (const abortPrev of Array.from(this.activeLiveStreamCleanups)) {
        try {
          abortPrev();
        } catch {
          // ignore
        }
      }
      this.activeLiveStreamCleanups.clear();
    }

    let currentUrl = initialUrl.toString();
    let currentMethod = (clientReq.method || 'GET').toUpperCase();
    let currentHeaders = initial.headers;
    let currentBody = opts.requestBody;
    let redirectsUsed = 0;
    let hasRefreshedStalker = false;
    let hasRetriedMagUa = false;
    let hasRetriedDashGet = false;

    while (true) {
      let safeTarget;
      try {
        safeTarget = await resolveSafeTarget(currentUrl, {
          allowLoopback: this.allowLoopbackUpstream,
        });
      } catch (err) {
        if (!clientRes.headersSent) {
          clientRes.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          clientRes.end(JSON.stringify({ error: (err as Error).message }));
        }
        return;
      }

      if (clientRes.writableEnded || clientReq.destroyed) {
        return;
      }

      const outgoingHeaders: Record<string, string> = {
        ...sanitizeHeaders(currentHeaders),
        Host: safeTarget.url.host,
      };
      if (currentBody && currentMethod === 'POST') {
        outgoingHeaders['Content-Length'] = String(currentBody.length);
      } else {
        delete outgoingHeaders['Content-Length'];
      }

      let upRes: http.IncomingMessage;
      let upReq: http.ClientRequest;
      try {
        const result = await this.issueSingleUpstreamRequest({
          safeTarget,
          method: currentMethod,
          headers: outgoingHeaders,
          body: currentBody,
          clientReq,
        });
        upReq = result.upReq;
        upRes = result.upRes;
      } catch (err) {
        if (!clientRes.headersSent && !clientRes.writableEnded) {
          clientRes.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          clientRes.end(JSON.stringify({ error: (err as Error).message || 'Upstream request failed' }));
        }
        return;
      }

      const status = upRes.statusCode || 502;
      const setCookies = upRes.headers['set-cookie'];
      if (setCookies && setCookies.length > 0) {
        const originKey = safeTarget.url.origin.toLowerCase();
        const prev = this.cookieJarByOrigin.get(originKey) || '';
        this.cookieJarByOrigin.set(originKey, mergeCookieStrings(prev, setCookies));
      }

      // 1. Handle HTTP Redirects (max 5; strip sensitive headers across origins)
      if (
        (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
        upRes.headers.location
      ) {
        upRes.resume();
        this.activeUpstreamRequests.delete(upReq);
        if (redirectsUsed >= MAX_PROXY_REDIRECTS) {
          clientRes.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          clientRes.end(JSON.stringify({ error: `Too many redirects (max ${MAX_PROXY_REDIRECTS})` }));
          return;
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(upRes.headers.location, safeTarget.url);
        } catch {
          clientRes.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          clientRes.end(JSON.stringify({ error: 'Invalid redirect Location header' }));
          return;
        }

        if (isCrossOrigin(safeTarget.url, nextUrl)) {
          currentHeaders = stripSensitiveHeadersForCrossOrigin(currentHeaders);
        } else if (setCookies && setCookies.length > 0) {
          const originKey = nextUrl.origin.toLowerCase();
          const updatedCookie = this.cookieJarByOrigin.get(originKey);
          if (updatedCookie) {
            currentHeaders = { ...currentHeaders, Cookie: updatedCookie };
          }
        }

        if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
          currentMethod = 'GET';
          currentBody = undefined;
        }
        currentUrl = nextUrl.toString();
        redirectsUsed += 1;
        continue;
      }

      // 2. Stalker 401 token refresh (one-shot retry) + MAG QtEmbedded 401 UA fallback
      if (status === 401) {
        if (!hasRefreshedStalker && this.onStalkerAuthFailure && initial.stalkerCtx) {
          upRes.resume();
          this.activeUpstreamRequests.delete(upReq);
          hasRefreshedStalker = true;
          const refreshed = await this.onStalkerAuthFailure({
            ...initial.stalkerCtx,
            url: currentUrl,
          }).catch(() => null);
          if (refreshed && (refreshed.token || refreshed.url || refreshed.cookie)) {
            const nextHeaders = { ...currentHeaders };
            if (refreshed.token) {
              nextHeaders.Authorization = `Bearer ${sanitizeHeaderValue(refreshed.token)}`;
            }
            if (refreshed.cookie) {
              nextHeaders.Cookie = sanitizeHeaderValue(refreshed.cookie);
            }
            currentHeaders = nextHeaders;
            if (refreshed.url) {
              currentUrl = refreshed.url;
            }
            redirectsUsed = 0;
            continue;
          }
        }
        const sentUa = currentHeaders['User-Agent'] || '';
        if (!hasRetriedMagUa && /QtEmbedded/i.test(sentUa) && sentUa !== MAG_FALLBACK_UA) {
          upRes.resume();
          this.activeUpstreamRequests.delete(upReq);
          hasRetriedMagUa = true;
          currentHeaders = { ...currentHeaders, 'User-Agent': MAG_FALLBACK_UA };
          continue;
        }
      }

      // 3. DASH ClearKey POST -> GET fallback (ported from VortixTV proxy.js)
      if (
        isDashRoute &&
        currentMethod === 'POST' &&
        !hasRetriedDashGet &&
        [400, 403, 404, 405, 406, 501].includes(status)
      ) {
        upRes.resume();
        this.activeUpstreamRequests.delete(upReq);
        hasRetriedDashGet = true;
        currentMethod = 'GET';
        currentBody = undefined;
        continue;
      }

      // 4. HLS Manifest URI Rewriting (preserves auth token on segments, #EXT-X-KEY, #EXT-X-MAP, etc.)
      const contentType = String(upRes.headers['content-type'] || '').toLowerCase();
      const isHlsSegmentReq = parsedClientUrl.searchParams.get('hlsseg') === '1';
      const isTsPath = /\.ts(?:\?|$)/i.test(safeTarget.path);
      const isDashManifest =
        contentType.includes('dash+xml') || /\.mpd(?:\?|$)/i.test(safeTarget.path);
      const explicitHls =
        !isDashRoute &&
        !isDashManifest &&
        currentMethod === 'GET' &&
        (status === 200 || status === 206) &&
        (contentType.includes('mpegurl') ||
          contentType.includes('m3u') ||
          (!isTsPath && /\.m3u8(?:\?|$)/i.test(safeTarget.path)));

      // Some IPTV panels serve an #EXTM3U playlist on extensionless or .ts URLs with text/plain or octet-stream.
      // Peek only the first chunk for non-segment live/ambiguous GET responses to detect #EXTM3U without buffering video streams.
      const shouldSniffHls =
        !explicitHls &&
        !isDashRoute &&
        !isDashManifest &&
        !isHlsSegmentReq &&
        currentMethod === 'GET' &&
        (status === 200 || status === 206) &&
        (isPrimaryLiveStream ||
          !contentType ||
          contentType.includes('text/plain') ||
          contentType.includes('application/octet-stream'));

      let peekedFirstChunk: Buffer | null = null;
      let peekEnded = false;
      let sniffedHls = false;
      if (shouldSniffHls) {
        peekedFirstChunk = await new Promise<Buffer | null>((resolve) => {
          let settled = false;
          const onData = (chunk: Buffer | string) => {
            upRes.pause();
            upRes.removeListener('error', onErr);
            if (!settled) {
              settled = true;
              resolve(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
          };
          const onEnd = () => {
            peekEnded = true;
            upRes.removeListener('data', onData);
            upRes.removeListener('error', onErr);
            if (!settled) {
              settled = true;
              resolve(null);
            }
          };
          const onErr = () => {
            peekEnded = true;
            upRes.removeListener('data', onData);
            upRes.removeListener('end', onEnd);
            if (!settled) {
              settled = true;
              resolve(null);
            }
          };
          upRes.once('data', onData);
          upRes.once('end', onEnd);
          upRes.once('error', onErr);
        });
        if (peekedFirstChunk && peekedFirstChunk.length > 0) {
          const headSample = peekedFirstChunk.subarray(0, 64).toString('utf8').replace(/^\uFEFF/, '').trimStart();
          if (headSample.startsWith('#EXTM3U')) {
            sniffedHls = true;
          }
        }
      }

      if (explicitHls || sniffedHls) {
        const chunks: Buffer[] = peekedFirstChunk ? [peekedFirstChunk] : [];
        let byteTotal = peekedFirstChunk ? peekedFirstChunk.length : 0;
        let overflowed = false;
        if (!peekEnded && !upRes.readableEnded) {
          await new Promise<void>((resolve) => {
            upRes.on('data', (chunk: Buffer | string) => {
              const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              byteTotal += b.length;
              if (byteTotal <= MAX_M3U8_BYTES) {
                chunks.push(b);
              } else {
                overflowed = true;
              }
            });
            upRes.once('end', () => resolve());
            upRes.once('error', () => resolve());
            upRes.resume();
          });
        }
        this.activeUpstreamRequests.delete(upReq);

        if (clientRes.writableEnded) {
          return;
        }
        const rawBuf = Buffer.concat(chunks);
        const decoded = await decodeCompressedBuffer(rawBuf, upRes.headers['content-encoding']);
        const text = decoded.toString('utf8');
        if (!overflowed && /#EXTM3U/i.test(text)) {
          const rewritten = rewriteHlsManifest(text, {
            proxyBaseUrl: `http://127.0.0.1:${this.listenPort}`,
            authToken: this.sessionToken,
            baseStreamUrl: safeTarget.url.toString(),
            forwardQueryParams: initial.forwardParams,
          });
          const outBuf = Buffer.from(rewritten, 'utf8');
          clientRes.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Content-Length': String(outBuf.length),
            'Cache-Control': 'no-cache',
            'X-Final-Url': safeTarget.url.toString(),
          });
          clientRes.end(outBuf);
          return;
        }

        const fallbackHeaders: Record<string, string> = {
          'Content-Type': sanitizeHeaderValue(upRes.headers['content-type']) || 'application/octet-stream',
          'Content-Length': String(decoded.length),
          'X-Final-Url': safeTarget.url.toString(),
        };
        clientRes.writeHead(status, fallbackHeaders);
        clientRes.end(decoded);
        return;
      }

      // 5. Pure Pass-Through Streaming (Range/206, live TS, MP4/MKV, DASH segments, DRM license)
      const responseHeaders: Record<string, string> = {
        'X-Final-Url': safeTarget.url.toString(),
      };
      const passHeaderNames = [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'content-encoding',
        'etag',
        'last-modified',
        'cache-control',
        'date',
      ];
      for (const hName of passHeaderNames) {
        const val = upRes.headers[hName];
        if (val !== undefined) {
          const clean = sanitizeHeaderValue(val);
          if (clean) {
            responseHeaders[hName] = clean;
          }
        }
      }

      clientRes.writeHead(status, responseHeaders);

      const cleanup = () => {
        this.activeUpstreamRequests.delete(upReq);
        this.activeLiveStreamCleanups.delete(onClientClose);
      };
      const onClientClose = () => {
        cleanup();
        try {
          upReq.destroy();
          upRes.destroy();
        } catch {
          // ignore
        }
        try {
          if (!clientRes.writableEnded) clientRes.end();
        } catch {
          // ignore
        }
      };

      if (peekEnded || upRes.readableEnded) {
        cleanup();
        if (peekedFirstChunk && peekedFirstChunk.length > 0 && !clientRes.writableEnded) {
          clientRes.end(peekedFirstChunk);
        } else if (!clientRes.writableEnded) {
          clientRes.end();
        }
        return;
      }

      if (isPrimaryLiveStream) {
        this.activeLiveStreamCleanups.add(onClientClose);
      }

      clientRes.once('close', onClientClose);
      upRes.once('end', () => {
        clientRes.removeListener('close', onClientClose);
        cleanup();
      });
      upRes.once('error', () => {
        clientRes.removeListener('close', onClientClose);
        cleanup();
        if (!clientRes.writableEnded) {
          clientRes.end();
        }
      });

      if (peekedFirstChunk && peekedFirstChunk.length > 0 && !clientRes.writableEnded) {
        clientRes.write(peekedFirstChunk);
      }
      upRes.pipe(clientRes);
      upRes.resume();
      return;
    }
  }

  private issueSingleUpstreamRequest(opts: {
    safeTarget: Awaited<ReturnType<typeof resolveSafeTarget>>;
    method: string;
    headers: Record<string, string>;
    body?: Buffer;
    clientReq: http.IncomingMessage;
  }): Promise<{ upReq: http.ClientRequest; upRes: http.IncomingMessage }> {
    const { safeTarget, method, headers, body, clientReq } = opts;
    return new Promise((resolve, reject) => {
      const client = safeTarget.isHttps ? https : http;
      const reqOptions: https.RequestOptions = {
        hostname: safeTarget.resolvedIp,
        port: safeTarget.port,
        path: safeTarget.path,
        method,
        headers,
        servername: safeTarget.hostname,
        agent: safeTarget.isHttps ? this.httpsAgent : this.httpAgent,
        timeout: 20000,
      };

      let settled = false;
      const upReq = client.request(reqOptions, (upRes) => {
        if (settled) return;
        settled = true;
        clientReq.removeListener('aborted', onAbort);
        resolve({ upReq, upRes });
      });

      this.activeUpstreamRequests.add(upReq);

      const onAbort = () => {
        if (settled) return;
        settled = true;
        this.activeUpstreamRequests.delete(upReq);
        upReq.destroy();
        reject(new Error('Client aborted'));
      };
      clientReq.once('aborted', onAbort);

      upReq.once('timeout', () => {
        if (settled) return;
        settled = true;
        clientReq.removeListener('aborted', onAbort);
        this.activeUpstreamRequests.delete(upReq);
        upReq.destroy();
        reject(new Error('Upstream request timed out'));
      });

      upReq.once('error', (err) => {
        if (settled) return;
        settled = true;
        clientReq.removeListener('aborted', onAbort);
        this.activeUpstreamRequests.delete(upReq);
        reject(err);
      });

      if (body && method === 'POST') {
        upReq.write(body);
      }
      upReq.end();
    });
  }
}
