import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTimingSafeTokenVerifier,
  LocalProxyService,
  rewriteHlsManifest,
} from '../electron/services/localProxy';
import { sanitizeHeaderValue } from '../electron/services/urlSafety';

function startTestServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<{ server: http.Server; port: number; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function httpGet(
  url: string,
  headers?: Record<string, string>
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer | string) =>
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
      );
      res.on('end', () =>
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        })
      );
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

describe('LocalProxyService — pure pass-through loopback proxy', () => {
  let originA: { server: http.Server; port: number; baseUrl: string };
  let originB: { server: http.Server; port: number; baseUrl: string };
  let proxy: LocalProxyService;
  let lastOriginBHeaders: http.IncomingHttpHeaders = {};
  let lastOriginAHeaders: http.IncomingHttpHeaders = {};
  let stalkerRefreshCalls = 0;

  beforeAll(async () => {
    originB = await startTestServer((req, res) => {
      lastOriginBHeaders = req.headers;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('origin-b-ok');
    });

    originA = await startTestServer((req, res) => {
      lastOriginAHeaders = req.headers;
      const u = new URL(req.url || '/', 'http://127.0.0.1');

      if (u.pathname === '/echo-headers') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(req.headers));
        return;
      }

      if (u.pathname === '/range-video.mp4') {
        const payload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
        const range = req.headers.range;
        if (range) {
          const m = String(range).match(/bytes=(\d+)-(\d*)/);
          if (m) {
            const start = Number(m[1]);
            const end = m[2] ? Number(m[2]) : payload.length - 1;
            const slice = payload.subarray(start, end + 1);
            res.writeHead(206, {
              'Content-Type': 'video/mp4',
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${start}-${end}/${payload.length}`,
              'Content-Length': String(slice.length),
            });
            res.end(slice);
            return;
          }
        }
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(payload.length),
        });
        res.end(payload);
        return;
      }

      if (u.pathname === '/redirect-cross-origin') {
        res.writeHead(302, { Location: `${originB.baseUrl}/final` });
        res.end();
        return;
      }

      if (u.pathname === '/redirect-same-origin') {
        res.writeHead(302, { Location: '/echo-headers' });
        res.end();
        return;
      }

      if (u.pathname.startsWith('/hop/')) {
        const hop = Number(u.pathname.slice(5));
        if (hop > 0) {
          res.writeHead(302, { Location: `/hop/${hop - 1}` });
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('hop-done');
        }
        return;
      }

      if (u.pathname === '/stalker-protected') {
        if (req.headers.authorization === 'Bearer FRESH_TOKEN_999') {
          res.writeHead(200, { 'Content-Type': 'video/mp2t' });
          res.end('STALKER_STREAM_OK');
        } else {
          res.writeHead(401, { 'Content-Type': 'text/plain' });
          res.end('Unauthorized');
        }
        return;
      }

      if (u.pathname === '/live/master.m3u8') {
        const manifest = [
          '#EXTM3U',
          '#EXT-X-VERSION:7',
          '#EXT-X-KEY:METHOD=AES-128,URI="../keys/enc.key",IV=0x1234',
          '#EXT-X-MAP:URI="init/header.mp4",BYTERANGE="720@0"',
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="EN",URI="audio/en.m3u8"',
          '#EXT-X-STREAM-INF:BANDWIDTH=4000000',
          '720p/playlist.m3u8',
          '#EXTINF:4.0,',
          'seg001.m4s',
        ].join('\n');
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end(manifest);
        return;
      }

      if (u.pathname === '/live/disguised-hls.ts') {
        const manifest = ['#EXTM3U', '#EXT-X-TARGETDURATION:6', '#EXTINF:6.0,', 'chunk01.ts'].join(
          '\n'
        );
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(manifest);
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    proxy = new LocalProxyService({
      allowLoopbackUpstream: true,
      onStalkerAuthFailure: async () => {
        stalkerRefreshCalls += 1;
        return { token: 'FRESH_TOKEN_999' };
      },
    });
    await proxy.start();
  });

  afterAll(async () => {
    await proxy.stop();
    await closeServer(originA.server);
    await closeServer(originB.server);
  });

  it('binds strictly to 127.0.0.1 ephemeral port and enforces timing-safe auth tokens', async () => {
    const info = proxy.getInfo();
    expect(info.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(info.port).toBeGreaterThan(0);
    expect(info.token.length).toBeGreaterThanOrEqual(32);

    const verify = createTimingSafeTokenVerifier(info.token);
    expect(verify(info.token)).toBe(true);
    expect(verify('short')).toBe(false);
    expect(verify(info.token.slice(0, -1) + (info.token.endsWith('0') ? '1' : '0'))).toBe(false);

    // Missing token -> 401
    const noToken = await httpGet(`${info.baseUrl}/health`);
    expect(noToken.status).toBe(401);

    // Wrong token -> 401
    const wrongToken = await httpGet(`${info.baseUrl}/health?token=invalid`);
    expect(wrongToken.status).toBe(401);

    // Valid query token -> 200
    const okQuery = await httpGet(`${info.baseUrl}/health?token=${info.token}`);
    expect(okQuery.status).toBe(200);

    // Valid header token -> 200
    const okHeader = await httpGet(`${info.baseUrl}/health`, { 'x-vortix-token': info.token });
    expect(okHeader.status).toBe(200);
  });

  it('sanitizes CRLF headers, forwards MAG322 headers, and passes through Range/206', async () => {
    expect(sanitizeHeaderValue('GoodUA\r\nX-Injected: evil\n')).toBe('GoodUAX-Injected: evil');

    const echoUrl = proxy.buildProxyUrl({
      url: `${originA.baseUrl}/echo-headers`,
      magModel: 'MAG322',
      mac: '00:1A:79:11:22:33',
      referer: 'http://portal.example.com/c/\r\nX-Evil: 1',
      origin: 'http://portal.example.com',
    });
    const echoRes = await httpGet(echoUrl);
    expect(echoRes.status).toBe(200);
    const echoed = JSON.parse(echoRes.body.toString('utf8')) as Record<string, string>;
    expect(echoed['x-user-agent']).toBe('Model: MAG322; Link: WiFi');
    expect(echoed['cookie']).toContain('mac=00%3A1A%3A79%3A11%3A22%3A33');
    expect(echoed['x-evil']).toBeUndefined();
    expect(echoed['referer']).not.toContain('\r');
    expect(echoed['referer']).not.toContain('\n');

    // Range / 206 Partial Content pass-through
    const rangeUrl = proxy.buildProxyUrl({ url: `${originA.baseUrl}/range-video.mp4` });
    const rangeRes = await httpGet(rangeUrl, { Range: 'bytes=10-15' });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers['content-range']).toBe('bytes 10-15/36');
    expect(rangeRes.body.toString('utf8')).toBe('ABCDEF');
  });

  it('strips Authorization, Cookie, and Proxy-Authorization on cross-origin redirects and caps at 5 hops', async () => {
    // Same-origin redirect preserves Authorization & Cookie
    const sameOriginUrl = proxy.buildProxyUrl({
      url: `${originA.baseUrl}/redirect-same-origin`,
      cookie: 'session=abc123',
    });
    const sameRes = await httpGet(sameOriginUrl, {
      Authorization: 'Bearer SAME_ORIGIN_SECRET',
    });
    expect(sameRes.status).toBe(200);
    const sameHeaders = JSON.parse(sameRes.body.toString('utf8')) as Record<string, string>;
    expect(sameHeaders.authorization).toBe('Bearer SAME_ORIGIN_SECRET');
    expect(sameHeaders.cookie).toContain('session=abc123');

    // Cross-origin redirect strips Authorization, Cookie, Proxy-Authorization
    lastOriginBHeaders = {};
    const crossOriginUrl = proxy.buildProxyUrl({
      url: `${originA.baseUrl}/redirect-cross-origin`,
      cookie: 'session=secret_cookie',
    });
    const crossRes = await httpGet(crossOriginUrl, {
      Authorization: 'Bearer TOP_SECRET',
      'Proxy-Authorization': 'Basic dXNlcjpwYXNz',
    });
    expect(crossRes.status).toBe(200);
    expect(crossRes.body.toString('utf8')).toBe('origin-b-ok');
    expect(lastOriginBHeaders.authorization).toBeUndefined();
    expect(lastOriginBHeaders.cookie).toBeUndefined();
    expect(lastOriginBHeaders['proxy-authorization']).toBeUndefined();

    // Exactly 5 redirects succeeds
    const hop5 = await httpGet(proxy.buildProxyUrl({ url: `${originA.baseUrl}/hop/5` }));
    expect(hop5.status).toBe(200);
    expect(hop5.body.toString('utf8')).toBe('hop-done');

    // 6 redirects fails with 502
    const hop6 = await httpGet(proxy.buildProxyUrl({ url: `${originA.baseUrl}/hop/6` }));
    expect(hop6.status).toBe(502);
  });

  it('triggers one-shot Stalker 401 token refresh inside the proxy', async () => {
    stalkerRefreshCalls = 0;
    const url = proxy.buildProxyUrl({
      url: `${originA.baseUrl}/stalker-protected`,
      portal: originA.baseUrl,
      mac: '00:1A:79:AA:BB:CC',
    });
    const res = await httpGet(url, { Authorization: 'Bearer EXPIRED_TOKEN' });
    expect(res.status).toBe(200);
    expect(res.body.toString('utf8')).toBe('STALKER_STREAM_OK');
    expect(stalkerRefreshCalls).toBe(1);
    expect(lastOriginAHeaders.authorization).toBe('Bearer FRESH_TOKEN_999');
  });

  it('rewrites HLS child playlists, #EXT-X-KEY, #EXT-X-MAP, and #EXT-X-MEDIA preserving auth token', async () => {
    const info = proxy.getInfo();
    const hlsProxyUrl = proxy.buildProxyUrl({
      url: `${originA.baseUrl}/live/master.m3u8?__hdnea__=st=1~exp=2`,
      userAgent: 'TestPlayer/1.0',
    });
    const res = await httpGet(hlsProxyUrl);
    expect(res.status).toBe(200);
    const body = res.body.toString('utf8');

    const keyMatch = body.match(/#EXT-X-KEY:[^\n]*URI="([^"]+)"/);
    expect(keyMatch).toBeTruthy();
    const keyUrl = new URL(keyMatch![1]);
    expect(keyUrl.origin).toBe(info.baseUrl);
    expect(keyUrl.searchParams.get('token')).toBe(info.token);
    expect(keyUrl.searchParams.get('url')).toBe(`${originA.baseUrl}/keys/enc.key?__hdnea__=st=1~exp=2`);

    const mapMatch = body.match(/#EXT-X-MAP:[^\n]*URI="([^"]+)"/);
    expect(mapMatch).toBeTruthy();
    const mapUrl = new URL(mapMatch![1]);
    expect(mapUrl.searchParams.get('token')).toBe(info.token);
    expect(mapUrl.searchParams.get('url')).toContain('/live/init/header.mp4');

    const mediaMatch = body.match(/#EXT-X-MEDIA:[^\n]*URI="([^"]+)"/);
    expect(mediaMatch).toBeTruthy();
    expect(new URL(mediaMatch![1]).searchParams.get('token')).toBe(info.token);

    const lines = body.split('\n').filter((l) => l && !l.startsWith('#'));
    expect(lines.length).toBe(2);
    for (const line of lines) {
      const segUrl = new URL(line);
      expect(segUrl.origin).toBe(info.baseUrl);
      expect(segUrl.searchParams.get('token')).toBe(info.token);
      expect(segUrl.searchParams.get('ua')).toBe('TestPlayer/1.0');
    }

    // Unquoted #EXT-X-KEY URI (e.g. Bento4 fMP4 AES-128 `URI=key0.bin`) is rewritten and quoted properly
    const unquotedHls = [
      '#EXTM3U',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-KEY:METHOD=AES-128,URI=key0.bin',
      '#EXTINF:4.0,',
      'seg-1.m4s',
    ].join('\n');
    const unquotedOut = rewriteHlsManifest(unquotedHls, {
      proxyBaseUrl: info.baseUrl,
      authToken: info.token,
      baseStreamUrl: 'https://cdn.example.com/hls/video/1/media.m3u8',
    });
    const unquotedKeyMatch = unquotedOut.match(/#EXT-X-KEY:METHOD=AES-128,URI="([^"]+)"/);
    expect(unquotedKeyMatch).toBeTruthy();
    const unquotedKeyUrl = new URL(unquotedKeyMatch![1]);
    expect(unquotedKeyUrl.searchParams.get('token')).toBe(info.token);
    expect(unquotedKeyUrl.searchParams.get('url')).toBe(
      'https://cdn.example.com/hls/video/1/key0.bin'
    );

    // Pure helper preserves data: and skd: URIs untouched
    const sample = '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://fairplay-key"\nseg.ts';
    const out = rewriteHlsManifest(sample, {
      proxyBaseUrl: info.baseUrl,
      authToken: info.token,
      baseStreamUrl: 'https://cdn.example.com/hls/live.m3u8',
    });
    expect(out).toContain('URI="skd://fairplay-key"');
    expect(out).toContain(`token=${info.token}`);

    // Disguised #EXTM3U served on a .ts live URL with application/octet-stream is sniffed & rewritten cleanly
    const disguisedUrl = proxy.buildProxyUrl({
      url: `${originA.baseUrl}/live/disguised-hls.ts`,
      live: true,
    });
    const disguisedRes = await httpGet(disguisedUrl);
    expect(disguisedRes.status).toBe(200);
    expect(String(disguisedRes.headers['content-type'])).toContain('mpegurl');
    const disguisedBody = disguisedRes.body.toString('utf8');
    expect(disguisedBody).toContain(`token=${info.token}`);
    expect(disguisedBody).toContain('chunk01.ts');
  });
});
