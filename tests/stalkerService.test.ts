import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveMagIdentity, getMagHardwareSpec } from '../electron/services/magIdentity';
import {
  applyLiveStreamFormatPreference,
  getCandidatePortalUrls,
  StalkerService,
} from '../electron/services/stalkerService';
import type { PortalProfile } from '../src/shared/types/profile';

describe('StalkerService — MAG250/254/322 auth, endpoint failover, 401 refresh & create_link', () => {
  let server: http.Server;
  let baseUrl = '';
  let handshakeCount = 0;
  let currentValidToken = '';
  let forceNextAuthExpired = false;
  let lastStbTypeSeen = '';
  let lastXUserAgentSeen = '';
  let portalPhpHits = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');

      // Simulate primary /portal.php returning 404 so StalkerService must fail over to /stalker_portal/server/load.php
      if (u.pathname === '/portal.php') {
        portalPhpHits++;
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      if (u.pathname === '/stalker_portal/server/load.php') {
        const type = u.searchParams.get('type');
        const action = u.searchParams.get('action');
        lastXUserAgentSeen = String(req.headers['x-user-agent'] || '');

        if (type === 'stb' && action === 'handshake') {
          handshakeCount++;
          currentValidToken = `TOKEN_${handshakeCount}`;
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': `PHPSESSID=sess_${handshakeCount}; Path=/`,
          });
          res.end(JSON.stringify({ js: { token: currentValidToken } }));
          return;
        }

        const authHeader = String(req.headers.authorization || '');
        const tokenParam = u.searchParams.get('token') || '';
        const tokenOk =
          authHeader === `Bearer ${currentValidToken}` && tokenParam === currentValidToken;

        if (forceNextAuthExpired && action !== 'get_profile') {
          forceNextAuthExpired = false;
          res.writeHead(401, { 'Content-Type': 'text/plain' });
          res.end('Authorization failed.');
          return;
        }

        if (!tokenOk) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ text: 'Authorization failed' }));
          return;
        }

        if (type === 'stb' && action === 'get_profile') {
          lastStbTypeSeen = u.searchParams.get('stb_type') || '';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              js: {
                id: 1,
                parent_password: '1234',
                expire_billing_date: '2027-12-31',
              },
            })
          );
          return;
        }

        if (type === 'itv' && action === 'get_genres') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              js: [
                { id: '*', title: 'All' },
                { id: '10', title: 'Sports' },
              ],
            })
          );
          return;
        }

        if (action === 'create_link') {
          const cmd = u.searchParams.get('cmd') || '';
          if (type === 'vod' && cmd.startsWith('ffrt')) {
            // Return localhost to exercise vod -> series + prefix-strip fallback
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ js: { cmd: 'http://localhost/broken.mp4' } }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              js: { cmd: `ffmpeg http://127.0.0.1:9999/play/${type}/${encodeURIComponent(cmd)}.ts` },
            })
          );
          return;
        }
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('derives deterministic MAG250/254/322 hardware identities and candidate URLs', () => {
    const id254 = deriveMagIdentity('00:1A:79:12:34:56', 'MAG254');
    const id254Repeat = deriveMagIdentity('00:1a:79:12:34:56', 'MAG254');
    expect(id254.sn).toBe(id254Repeat.sn);
    expect(id254.sn).toMatch(/^022018[0-9A-F]{7}$/);
    expect(id254.device_id).toHaveLength(64);
    expect(id254.signature).toHaveLength(64);
    expect(getMagHardwareSpec('MAG322').xUserAgent).toBe('Model: MAG322; Link: WiFi');

    expect(getCandidatePortalUrls('http://example.com/c/')).toEqual([
      'http://example.com/portal.php',
      'http://example.com/stalker_portal/server/load.php',
      'http://example.com/server/load.php',
    ]);
  });

  it('fails over from /portal.php to /stalker_portal/server/load.php and authenticates with MAG254', async () => {
    const stalker = new StalkerService({ allowLoopbackUpstream: true });
    const profile: PortalProfile = {
      id: 'p_stalker_1',
      name: 'Test MAG254',
      type: 'stalker',
      portal: `${baseUrl}/c/`,
      mac: '00:1A:79:AA:BB:CC',
      magModel: 'MAG254',
    };

    const auth = await stalker.authenticate(profile);
    expect(portalPhpHits).toBeGreaterThanOrEqual(1);
    expect(auth.endpointUrl).toBe(`${baseUrl}/stalker_portal/server/load.php`);
    expect(auth.token).toBe('TOKEN_1');
    expect(auth.parentalPin).toBe('1234');
    expect(auth.expiry).toBe('2027-12-31');
    expect(lastStbTypeSeen).toBe('MAG254');
    expect(lastXUserAgentSeen).toBe('Model: MAG254; Link: WiFi');

    // Simulate token expiring -> 401 -> automatic re-handshake & retry succeeds transparently
    forceNextAuthExpired = true;
    const genres = await stalker.getGenres(profile);
    expect(handshakeCount).toBe(2);
    expect(stalker.getCachedToken(profile.portal!, profile.mac!)).toBe('TOKEN_2');
    expect(genres).toHaveLength(2);
    expect(genres[1].name).toBe('Sports');

    // create_link fallback: vod returns localhost -> strips prefix & falls back to series
    const vodLink = await stalker.createLink(profile, {
      cmd: 'ffrt /media/file_777.mkv',
      streamType: 'vod',
    });
    expect(vodLink.url).toContain('/play/series/');

    // Live TS <-> HLS format switcher
    expect(applyLiveStreamFormatPreference('http://tv.test/live/101.ts', 'hls')).toBe(
      'http://tv.test/live/101.m3u8'
    );
    expect(applyLiveStreamFormatPreference('http://tv.test/live/101.ts?extension=ts', 'auto', true)).toBe(
      'http://tv.test/live/101.m3u8?extension=ts'
    );
  });
});
