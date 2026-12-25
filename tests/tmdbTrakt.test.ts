import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanMediaTitleForTmdb,
  extractYoutubeVideoId,
  TmdbService,
} from '../electron/services/tmdbService';
import { TraktService } from '../electron/services/traktService';

const servers: http.Server[] = [];

function startMockServer(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void
): Promise<string> {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => handler(req, Buffer.concat(chunks).toString('utf8'), res));
    });
    servers.push(srv);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

describe('TMDB & Trakt Services — title cleaning, rich metadata, trailers, device auth & scrobbling', () => {
  it('cleans noisy IPTV titles and safely extracts YouTube video IDs', () => {
    expect(cleanMediaTitleForTmdb('4K-AR - The Matrix (1999)')).toEqual({
      title: 'The Matrix',
      year: '1999',
    });
    expect(cleanMediaTitleForTmdb('EN-TOP - 16. The Matrix (1999) [MULTI-SUB]')).toEqual({
      title: 'The Matrix',
      year: '1999',
    });
    expect(cleanMediaTitleForTmdb('4K-NF - Raising the Cannons (2026) (US)')).toEqual({
      title: 'Raising the Cannons',
      year: '2026',
    });
    expect(cleanMediaTitleForTmdb('EN - Breaking Bad (2008)')).toEqual({
      title: 'Breaking Bad',
      year: '2008',
    });

    expect(extractYoutubeVideoId('vKQi3bBA1y8')).toBe('vKQi3bBA1y8');
    expect(extractYoutubeVideoId('https://www.youtube.com/watch?v=vKQi3bBA1y8&t=10')).toBe(
      'vKQi3bBA1y8'
    );
    expect(extractYoutubeVideoId('https://youtu.be/vKQi3bBA1y8')).toBe('vKQi3bBA1y8');
    expect(extractYoutubeVideoId('javascript:alert(1)')).toBeUndefined();
  });

  it('fetches and caches rich TMDB backdrop, cast, director, runtime, and trailer metadata', async () => {
    let searchCalls = 0;
    const baseUrl = await startMockServer((req, _body, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/configuration') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ images: { secure_base_url: 'https://image.tmdb.org/t/p/' } }));
        return;
      }
      if (url.pathname === '/search/movie') {
        searchCalls += 1;
        expect(url.searchParams.get('query')).toBe('The Matrix');
        expect(url.searchParams.get('year')).toBe('1999');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ results: [{ id: 603, title: 'The Matrix' }] }));
        return;
      }
      if (url.pathname === '/movie/603') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 603,
            imdb_id: 'tt0133093',
            title: 'The Matrix',
            tagline: 'Free your mind',
            overview: 'A computer hacker learns about the true nature of reality.',
            release_date: '1999-03-31',
            runtime: 136,
            vote_average: 8.23,
            vote_count: 25000,
            genres: [{ id: 28, name: 'Action' }, { id: 878, name: 'Science Fiction' }],
            poster_path: '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
            backdrop_path: '/icmmSD4vTTDKOq2vvdulafOGw93.jpg',
            credits: {
              cast: [
                { name: 'Keanu Reeves', character: 'Neo', profile_path: '/keanu.jpg' },
                { name: 'Laurence Fishburne', character: 'Morpheus', profile_path: '/laurence.jpg' },
              ],
              crew: [{ job: 'Director', name: 'Lana Wachowski' }],
            },
            videos: {
              results: [
                { site: 'YouTube', type: 'Trailer', official: true, key: 'vKQi3bBA1y8', name: 'Official Trailer' },
              ],
            },
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const tmdb = new TmdbService({ baseUrl });
    expect((await tmdb.testApiKey('test-v3-key')).ok).toBe(true);

    const meta = await tmdb.lookup({
      apiKey: 'test-v3-key',
      kind: 'vod',
      title: '4K-AR - The Matrix (1999)',
    });
    expect(meta).not.toBeNull();
    expect(meta?.tmdbId).toBe(603);
    expect(meta?.imdbId).toBe('tt0133093');
    expect(meta?.director).toBe('Lana Wachowski');
    expect(meta?.runtimeMin).toBe(136);
    expect(meta?.rating).toBe(8.2);
    expect(meta?.trailerYoutubeId).toBe('vKQi3bBA1y8');
    expect(meta?.backdropUrl).toBe('https://image.tmdb.org/t/p/w1280/icmmSD4vTTDKOq2vvdulafOGw93.jpg');
    expect(meta?.cast[0]).toEqual({
      name: 'Keanu Reeves',
      character: 'Neo',
      profileUrl: 'https://image.tmdb.org/t/p/w185/keanu.jpg',
    });

    // Cached lookup does not hit /search/movie again
    await tmdb.lookup({
      apiKey: 'test-v3-key',
      kind: 'vod',
      title: '4K-AR - The Matrix (1999)',
    });
    expect(searchCalls).toBe(1);
  });

  it('completes Trakt Device Auth flow, scrobbles start/stop, marks watched, and adds to watchlist', async () => {
    let pollAttempt = 0;
    const receivedPaths: Array<{ path: string; body: Record<string, unknown> }> = [];

    const baseUrl = await startMockServer((req, body, res) => {
      const parsedBody = body ? (JSON.parse(body) as Record<string, unknown>) : {};
      receivedPaths.push({ path: req.url || '', body: parsedBody });

      if (req.url === '/oauth/device/code') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            device_code: 'dev_123',
            user_code: 'VTX-9000',
            verification_url: 'https://trakt.tv/activate',
            expires_in: 600,
            interval: 5,
          })
        );
        return;
      }
      if (req.url === '/oauth/device/token') {
        pollAttempt += 1;
        if (pollAttempt === 1) {
          res.writeHead(400);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'tok_abc', refresh_token: 'ref_xyz' }));
        return;
      }
      if (req.url === '/users/settings') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ user: { username: 'rusty_tv' } }));
        return;
      }
      if (
        req.url === '/scrobble/start' ||
        req.url === '/scrobble/stop' ||
        req.url === '/sync/history' ||
        req.url === '/sync/watchlist'
      ) {
        expect(req.headers.authorization).toBe('Bearer tok_abc');
        res.writeHead(201, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const trakt = new TraktService({ baseUrl });
    const start = await trakt.startDeviceAuth('cid_1');
    expect(start.userCode).toBe('VTX-9000');

    const poll1 = await trakt.pollDeviceAuth('cid_1', undefined, start.deviceCode);
    expect(poll1.status).toBe('pending');
    // Verify client_secret is completely omitted for secret-less PKCE apps
    const firstTokenReq = receivedPaths.find((r) => r.path === '/oauth/device/token');
    expect(firstTokenReq?.body.client_id).toBe('cid_1');
    expect('client_secret' in (firstTokenReq?.body || {})).toBe(false);

    const poll2 = await trakt.pollDeviceAuth('cid_1', 'csec_1', start.deviceCode);
    expect(poll2.status).toBe('authorized');
    expect(poll2.username).toBe('rusty_tv');

    const creds = { clientId: 'cid_1', accessToken: poll2.accessToken };
    const scrStart = await trakt.scrobble(
      creds,
      'start',
      { kind: 'vod', title: '4K-AR - The Matrix (1999)', tmdbId: 603 },
      0
    );
    expect(scrStart.ok).toBe(true);

    const scrStop = await trakt.scrobble(
      creds,
      'stop',
      {
        kind: 'series',
        title: 'EN - Breaking Bad (2008)',
        tmdbId: 1396,
        seasonNum: 1,
        episodeNum: 1,
      },
      92.4
    );
    expect(scrStop.ok).toBe(true);

    const watched = await trakt.markWatched(creds, {
      kind: 'vod',
      title: 'The Matrix',
      tmdbId: 603,
    });
    expect(watched.ok).toBe(true);

    const watchlist = await trakt.addToWatchlist(creds, {
      kind: 'series',
      title: 'Breaking Bad',
      tmdbId: 1396,
    });
    expect(watchlist.ok).toBe(true);

    const stopCall = receivedPaths.find((r) => r.path === '/scrobble/stop');
    expect((stopCall?.body.episode as Record<string, unknown>)?.season).toBe(1);
    expect(stopCall?.body.progress).toBe(92.4);
  });
});
