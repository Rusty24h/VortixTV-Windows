import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildXtreamStreamUrl,
  buildXtreamTimeshiftUrl,
  decodeXtreamBase64Text,
  XtreamService,
} from '../electron/services/xtreamService';
import type { PortalProfile } from '../src/shared/types/profile';

describe('XtreamService — auth, catalog fetching, Base64 EPG & stream builders', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname !== '/player_api.php') {
        res.writeHead(404);
        res.end();
        return;
      }

      const action = u.searchParams.get('action') || '';
      if (!action) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            user_info: { auth: 1, status: 'Active', exp_date: '1800000000', active_cons: '0', max_connections: '2' },
            server_info: { server_protocol: 'http', port: '80', timezone: 'UTC' },
          })
        );
        return;
      }

      if (action === 'get_live_categories') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ category_id: '1', category_name: 'News' }]));
        return;
      }

      if (action === 'get_live_streams') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              num: 1,
              name: 'CNN HD',
              stream_id: 501,
              category_id: '1',
              epg_channel_id: 'cnn.us',
              tv_archive: 1,
              tv_archive_duration: 3,
            },
          ])
        );
        return;
      }

      if (action === 'get_short_epg') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            epg_listings: [
              {
                id: '10',
                channel_id: 'cnn.us',
                title: Buffer.from('Breaking News Live', 'utf8').toString('base64'),
                description: Buffer.from('Top headlines worldwide.', 'utf8').toString('base64'),
                start_timestamp: 1700000000,
                stop_timestamp: 1700003600,
              },
            ],
          })
        );
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('[]');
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

  it('authenticates, loads live streams, decodes UTF-8 Base64 EPG, and formats stream/timeshift URLs', async () => {
    const profile: PortalProfile = {
      id: 'xt_1',
      name: 'Xtream Test',
      type: 'xtream',
      xtreamUrl: baseUrl,
      xtreamUser: 'demo',
      xtreamPass: 'pass',
    };

    const xt = new XtreamService({ allowLoopbackUpstream: true });
    const auth = await xt.authenticate(profile);
    expect(auth.authenticated).toBe(true);
    expect(auth.maxConnections).toBe(2);

    const cats = await xt.getCategories(profile, 'live');
    expect(cats).toEqual([{ id: '1', name: 'News', kind: 'live' }]);

    const streams = await xt.getStreams(profile, 'live', undefined, 'hls');
    expect(streams).toHaveLength(1);
    expect(streams[0].cmd).toBe(`${baseUrl}/live/demo/pass/501.m3u8`);

    const epg = await xt.getShortEpg(profile, '501');
    expect(epg[0].title).toBe('Breaking News Live');
    expect(epg[0].desc).toBe('Top headlines worldwide.');

    expect(decodeXtreamBase64Text('Plain Title With Spaces')).toBe('Plain Title With Spaces');
    expect(buildXtreamStreamUrl(profile, 'movie', '88', 'mkv')).toBe(
      `${baseUrl}/movie/demo/pass/88.mkv`
    );
    expect(
      buildXtreamTimeshiftUrl(profile, '501', Math.floor(Date.UTC(2026, 11, 24, 17, 5, 0) / 1000), 3600)
    ).toBe(`${baseUrl}/timeshift/demo/pass/60/2026-12-24:17-05/501.ts`);
  });
});
