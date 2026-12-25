import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { buildEmbeddedMpvArgs } from '../electron/services/embeddedMpv';
import { EpgMappingStore } from '../electron/services/epgMappingStore';
import { LocalProxyService } from '../electron/services/localProxy';
import { M3uService } from '../electron/services/m3uService';
import { buildMagRequestHeaders } from '../electron/services/magIdentity';
import { buildMpvArgs } from '../electron/services/mpvPlayer';
import { ProfileStore } from '../electron/services/profileStore';
import { encodeVtxSyncCode } from '../electron/services/vtxSync';
import { buildCatalogFromProgramMap, XmltvService } from '../electron/services/xmltvService';
import { XtreamService } from '../electron/services/xtreamService';
import { applyVideoAudioEffects, getGlobalAudioEffects } from '../src/core/audioEffects';
import {
  classifyDroppedFile,
  computeProgramProgressPct,
  getChannelVolume,
  isSeparatorChannelName,
  resolveAdjacentChannel,
  saveChannelVolume,
} from '../src/core/cinemaHelpers';
import { classifyTerminalHttpError } from '../src/core/playerController';
import { buildQrCodeSvg, QR_MAX_UTF8_BYTES } from '../src/core/qrSvg';
import { buildSparklinePath, formatBitrateLabel } from '../src/components/player/StreamHealthPopover';
import type { CatalogItem } from '../src/shared/types/media';
import type { PortalProfile } from '../src/shared/types/profile';

const cleanupFns: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanupFns.length > 0) {
    const fn = cleanupFns.pop();
    if (fn) await fn();
  }
});

describe('Roadmap items 3, 4, 5, and 7', () => {
  it('forwards per-profile User-Agent, Referer, and Origin across MAG, M3U, Xtream, and LocalProxy', async () => {
    const magHeaders = buildMagRequestHeaders({
      mac: '00:1A:79:AA:BB:CC',
      model: 'MAG254',
      userAgent: 'CustomPlayer/9.9',
      referer: 'https://portal.example.test/app/',
      origin: 'https://portal.example.test',
    });
    expect(magHeaders['User-Agent']).toBe('CustomPlayer/9.9');
    expect(magHeaders.Referer).toBe('https://portal.example.test/app/');
    expect(magHeaders.Origin).toBe('https://portal.example.test');

    const captured: Array<{ path: string; ua?: string; ref?: string; origin?: string }> = [];
    const server = http.createServer((req, res) => {
      captured.push({
        path: req.url || '',
        ua: String(req.headers['user-agent'] || ''),
        ref: String(req.headers.referer || ''),
        origin: String(req.headers.origin || ''),
      });
      if ((req.url || '').startsWith('/playlist.m3u')) {
        res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' });
        res.end('#EXTM3U\n#EXTINF:-1,Header Test\nhttp://127.0.0.1/live.ts\n');
        return;
      }
      if ((req.url || '').startsWith('/player_api.php')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ user_info: { auth: 1, status: 'Active' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'video/mp2t' });
      res.end('OK');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanupFns.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as AddressInfo).port;

    const m3u = new M3uService({ allowLoopbackUpstream: true });
    await m3u.fetchFromUrl({
      url: `http://127.0.0.1:${port}/playlist.m3u`,
      userAgent: 'M3uCustomUA/2.0',
      referer: 'https://m3u.ref.test/',
      origin: 'https://m3u.ref.test',
    });

    const xtream = new XtreamService({ allowLoopbackUpstream: true });
    const prof: PortalProfile = {
      id: 'xt_hdr',
      name: 'Xtream Custom Headers',
      type: 'xtream',
      xtreamUrl: `http://127.0.0.1:${port}`,
      xtreamUser: 'u',
      xtreamPass: 'p',
      userAgent: 'XtreamUA/3.0',
      httpReferer: 'https://xt.ref.test/',
      httpOrigin: 'https://xt.ref.test',
    };
    await xtream.requestJson(prof);

    const proxy = new LocalProxyService({ allowLoopbackUpstream: true });
    await proxy.start();
    cleanupFns.push(() => proxy.stop());
    const proxyUrl = proxy.buildProxyUrl({
      url: `http://127.0.0.1:${port}/stream.ts`,
      userAgent: 'ProxyUA/4.0',
      referer: 'https://proxy.ref.test/',
      origin: 'https://proxy.ref.test',
    });
    const proxyRes = await fetch(proxyUrl);
    expect(proxyRes.status).toBe(200);

    expect(captured[0]).toMatchObject({
      ua: 'M3uCustomUA/2.0',
      ref: 'https://m3u.ref.test/',
      origin: 'https://m3u.ref.test',
    });
    expect(captured[1]).toMatchObject({
      ua: 'XtreamUA/3.0',
      ref: 'https://xt.ref.test/',
      origin: 'https://xt.ref.test',
    });
    expect(captured[2]).toMatchObject({
      ua: 'ProxyUA/4.0',
      ref: 'https://proxy.ref.test/',
      origin: 'https://proxy.ref.test',
    });
  });

  it('resolves adjacent channels with wrap-around and computes clamped EPG progress for LiveZapBanner', () => {
    const chs: CatalogItem[] = [
      { id: 'c1', kind: 'live', name: 'One', categoryId: '1', cmd: 'http://a/1' },
      { id: 'c2', kind: 'live', name: 'Two', categoryId: '1', cmd: 'http://a/2' },
      { id: 'c3', kind: 'live', name: 'Three', categoryId: '1', cmd: 'http://a/3' },
    ];
    expect(resolveAdjacentChannel(chs, 'c1', 1)?.id).toBe('c2');
    expect(resolveAdjacentChannel(chs, 'c3', 1)?.id).toBe('c1');
    expect(resolveAdjacentChannel(chs, 'c1', -1)?.id).toBe('c3');
    expect(resolveAdjacentChannel(chs, 'unknown', 1)?.id).toBe('c1');
    expect(resolveAdjacentChannel([chs[0]], 'c1', 1)).toBeNull();

    // Skips decorative IPTV separator banners when zapping
    const withSep: CatalogItem[] = [
      { id: 's0', kind: 'live', name: '##### 4K UHD 3840P #####', categoryId: '1', cmd: 'http://a/0' },
      chs[0],
      { id: 's1', kind: 'live', name: '=== SPORTS ===', categoryId: '1', cmd: 'http://a/s1' },
      chs[1],
    ];
    expect(isSeparatorChannelName('##### 4K UHD 3840P #####')).toBe(true);
    expect(isSeparatorChannelName('## NOW TV ENTERTAINMENT ##')).toBe(true);
    expect(isSeparatorChannelName('4K: V SPORT UHD')).toBe(false);
    expect(resolveAdjacentChannel(withSep, 'c1', 1)?.id).toBe('c2');
    expect(resolveAdjacentChannel(withSep, 'c1', -1)?.id).toBe('c2');

    // Portal-level HTTP 458/456/429 fail fast without hammering format fallback
    const e458 = classifyTerminalHttpError(458);
    expect(e458.terminal).toBe(true);
    expect(e458.skipFormatFallback).toBe(true);
    expect(e458.kind).toBe('connection-limit');
    expect(classifyTerminalHttpError(456).kind).toBe('account-expired');
    expect(classifyTerminalHttpError(429).kind).toBe('rate-limited');

    expect(computeProgramProgressPct(1500, 1000, 2000)).toBe(50);
    expect(computeProgramProgressPct(500, 1000, 2000)).toBe(0);
    expect(computeProgramProgressPct(2500, 1000, 2000)).toBe(100);
    expect(computeProgramProgressPct(1500, 2000, 2000)).toBe(0);
  });

  it('searches live and upcoming XMLTV EPG programs and prioritizes On Air matches', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-epg-search-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined));

    const nowSec = Math.floor(Date.now() / 1000);
    const fmt = (sec: number) => {
      const d = new Date(sec * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(
        d.getUTCHours()
      )}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())} +0000`;
    };

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="sports.uk"><display-name>Sky Sports Main</display-name></channel>
  <channel id="news.us"><display-name>World News 24</display-name></channel>
  <programme start="${fmt(nowSec - 7200)}" stop="${fmt(nowSec - 3600)}" channel="sports.uk">
    <title>Expired Champions League Replay</title>
  </programme>
  <programme start="${fmt(nowSec + 3600)}" stop="${fmt(nowSec + 7200)}" channel="sports.uk">
    <title>Champions League Post-Match Show</title>
    <category>Sports</category>
  </programme>
  <programme start="${fmt(nowSec - 600)}" stop="${fmt(nowSec + 3000)}" channel="sports.uk">
    <title>UEFA Champions League Live</title>
    <desc>Quarter-final football broadcast</desc>
    <category>Sports</category>
  </programme>
  <programme start="${fmt(nowSec - 300)}" stop="${fmt(nowSec + 1800)}" channel="news.us">
    <title>Evening World News</title>
    <category>News</category>
  </programme>
</tv>`;

    const xmlServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.end(xml);
    });
    await new Promise<void>((resolve) => xmlServer.listen(0, '127.0.0.1', resolve));
    cleanupFns.push(() => new Promise<void>((resolve) => xmlServer.close(() => resolve())));
    const port = (xmlServer.address() as AddressInfo).port;

    const svc = new XmltvService(new EpgMappingStore(tmpDir), {
      allowLoopbackUpstream: true,
      cacheDir: tmpDir,
    });
    await svc.loadFromUrls([`http://127.0.0.1:${port}/guide.xml`]);

    const channels = [
      { id: 'ch_sports', channelKey: 'ch_sports', epgChannelId: 'sports.uk', name: 'Sky Sports Main' },
      { id: 'ch_news', channelKey: 'ch_news', epgChannelId: 'news.us', name: 'World News 24' },
    ];

    const hits = await svc.searchPrograms({
      query: 'champions league',
      channels,
      nowSec,
    });
    expect(hits).toHaveLength(2);
    // Live match ranked first, expired program excluded
    expect(hits[0].program.title).toBe('UEFA Champions League Live');
    expect(hits[0].isLiveNow).toBe(true);
    expect(hits[0].channelId).toBe('ch_sports');
    expect(hits[1].program.title).toBe('Champions League Post-Match Show');
    expect(hits[1].isLiveNow).toBe(false);

    // Empty query lists currently On Air programs only
    const onAir = await svc.searchPrograms({ query: '', channels, nowSec });
    expect(onAir.every((h) => h.isLiveNow)).toBe(true);
    expect(onAir.length).toBe(2);
  });

  it('encodes VTX1 sync codes into scannable SVGs and supports compactQr storage stripping', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-qr-sync-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined));

    const store = new ProfileStore(tmpDir);
    await store.saveProfile({
      id: 'p1',
      name: 'Living Room',
      type: 'm3u',
      m3uUrl: 'https://example.com/list.m3u8',
      userAgent: 'VLC/3.0.20',
      httpOrigin: 'https://example.com',
    });
    await store.applyBackupPayload({
      version: 2,
      exportedAt: new Date().toISOString(),
      profiles: [],
      activeProfileId: 'p1',
      theme: 'cyan',
      uiFontSize: 'normal',
      uiEffectsMode: 'full',
      storage: { fav_big_list: 'x'.repeat(3200) },
    });

    const fullCode = encodeVtxSyncCode(await store.exportBackupPayload());
    const fullQr = buildQrCodeSvg(fullCode);
    expect(fullQr.ok).toBe(false);
    expect(fullQr.byteLength).toBeGreaterThan(QR_MAX_UTF8_BYTES);

    const compactPayload = await store.exportBackupPayload({ compactQr: true });
    expect(Object.keys(compactPayload.storage)).toHaveLength(0);
    expect(compactPayload.profiles[0]?.httpOrigin).toBe('https://example.com');

    const compactCode = encodeVtxSyncCode(compactPayload);
    const compactQr = buildQrCodeSvg(compactCode);
    expect(compactQr.ok).toBe(true);
    expect(compactQr.size).toBeGreaterThanOrEqual(21);
    expect(compactQr.version).toBeGreaterThanOrEqual(1);
    expect(compactQr.pathData).toContain('M');
    expect(compactQr.svgMarkup).toContain('<svg');
    expect(compactQr.svgMarkup).toContain('</svg>');

    const kofiQr = buildQrCodeSvg('https://ko-fi.com/rusty24h');
    expect(kofiQr.ok).toBe(true);
    expect(kofiQr.version).toBeLessThanOrEqual(3);
    expect(kofiQr.pathData).toContain('M');

    expect(buildQrCodeSvg('').ok).toBe(false);
  });

  it('ingests Stalker portal get_epg_info programs, matches by channelKey, caches to disk, and persists hideDividerChannels', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-portal-epg-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined));

    const nowSec = Math.floor(Date.now() / 1000);
    const cat = buildCatalogFromProgramMap(
      {
        '526153': [
          {
            channelId: '526153',
            title: 'Stalker Late News',
            startSec: nowSec + 1800,
            stopSec: nowSec + 5400,
          },
          {
            channelId: '526153',
            title: 'Stalker Prime Live',
            startSec: nowSec - 600,
            stopSec: nowSec + 1800,
          },
        ],
      },
      'stalker://get_epg_info',
      nowSec
    );
    // Sorted chronologically
    expect(cat.programsByChannel['526153'][0].title).toBe('Stalker Prime Live');
    expect(cat.programsByChannel['526153'][1].title).toBe('Stalker Late News');

    const svc = new XmltvService(new EpgMappingStore(tmpDir), { cacheDir: tmpDir });
    svc.ingestPortalPrograms('prof_stalker', cat.programsByChannel, 'stalker://get_epg_info');

    // Matches Stalker channel by channelKey ("526153") even when epgChannelId is a different xmltv_id
    const batch = await svc.getNowNextBatch({
      profileId: 'prof_stalker',
      channels: [
        {
          channelKey: '526153',
          epgChannelId: 'TF1.fr',
          name: 'FR| TF1 4K',
        },
      ],
      nowSec,
    });
    expect(batch[0].matchStrategy).toBe('exact');
    expect(batch[0].now?.title).toBe('Stalker Prime Live');
    expect(batch[0].next?.title).toBe('Stalker Late News');

    // Searchable in Ctrl+K Guide search too
    const hits = await svc.searchPrograms({
      query: 'prime live',
      profileId: 'prof_stalker',
      channels: [
        {
          id: '526153',
          channelKey: '526153',
          epgChannelId: 'TF1.fr',
          name: 'FR| TF1 4K',
        },
      ],
      nowSec,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].isLiveNow).toBe(true);
    expect(hits[0].channelId).toBe('526153');

    // hideDividerChannels defaults to false and persists when toggled
    const store = new ProfileStore(tmpDir);
    expect((await store.getSettings()).hideDividerChannels).toBe(false);
    const updated = await store.updateSettings({ hideDividerChannels: true });
    expect(updated.hideDividerChannels).toBe(true);
    const reloaded = new ProfileStore(tmpDir);
    expect((await reloaded.getSettings()).hideDividerChannels).toBe(true);
  });

  it('supports 200% software volume boost, MPV --volume-max=200, and per-channel volume memory', () => {
    expect(buildEmbeddedMpvArgs({ pipePath: '\\\\.\\pipe\\test-mpv' })).toContain('--volume-max=200');
    expect(
      buildMpvArgs({ pipePath: '\\\\.\\pipe\\test-mpv', proxyUrl: 'http://127.0.0.1/stream' })
    ).toContain('--volume-max=200');

    applyVideoAudioEffects(null, { nightMode: false, delayMs: 0, volumeGain: 1.75 });
    expect(getGlobalAudioEffects().volumeGain).toBe(1.75);
    applyVideoAudioEffects(null, { volumeGain: 3.5 });
    expect(getGlobalAudioEffects().volumeGain).toBe(2);
    applyVideoAudioEffects(null, { volumeGain: 1 });
    expect(getGlobalAudioEffects().volumeGain).toBe(1);

    // Per-channel volume memory with localStorage
    const store = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    cleanupFns.push(() => {
      (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
    });

    expect(getChannelVolume('ch_quiet')).toBeNull();
    expect(saveChannelVolume('ch_quiet', 165)).toBe(165);
    expect(getChannelVolume('ch_quiet')).toBe(165);
    expect(saveChannelVolume('ch_loud', 310)).toBe(200);
    expect(getChannelVolume('ch_loud')).toBe(200);
    expect(saveChannelVolume('ch_mute', -12)).toBe(0);
    expect(getChannelVolume('ch_mute')).toBe(0);
  });

  it('builds Stream Health Graph sparkline geometry cleanly across normal and edge cases', () => {
    const empty = buildSparklinePath([], 288, 62);
    expect(empty.linePoints).toBe('');
    expect(empty.max).toBe(0);

    const single = buildSparklinePath([12500], 288, 62);
    expect(single.min).toBe(12500);
    expect(single.max).toBe(12500);
    expect(single.linePoints).toContain('0,');
    expect(single.linePoints).toContain('288,');
    expect(single.linePoints).not.toContain('NaN');

    const series = buildSparklinePath([8000, 12000, 10000, 16000], 288, 62);
    expect(series.min).toBe(8000);
    expect(series.max).toBe(16000);
    expect(series.avg).toBe(11500);
    expect(series.latest).toBe(16000);
    expect(series.linePoints.split(' ')).toHaveLength(4);
    expect(series.areaPoints).toContain('288,62');
    expect(series.linePoints).not.toContain('NaN');

    expect(formatBitrateLabel(0)).toBe('—');
    expect(formatBitrateLabel(850)).toBe('850 kbps');
    expect(formatBitrateLabel(15400)).toBe('15.4 Mbps');
  });

  it('classifies drag-and-drop local videos, subtitles, and playlists and streams local files via Range proxy', async () => {
    expect(classifyDroppedFile('C:\\Movies\\Dune.Part.Two.2024.2160p.MKV')).toEqual({
      kind: 'video',
      ext: '.mkv',
      preferEmbeddedMpv: true,
    });
    expect(classifyDroppedFile('C:\\Clips\\sample.mp4')).toEqual({
      kind: 'video',
      ext: '.mp4',
      preferEmbeddedMpv: false,
    });
    expect(classifyDroppedFile('D:\\Subs\\movie.ar.srt')).toEqual({
      kind: 'subtitle',
      ext: '.srt',
      preferEmbeddedMpv: false,
    });
    expect(classifyDroppedFile('D:\\Lists\\iptv.m3u8')).toEqual({
      kind: 'playlist',
      ext: '.m3u8',
      preferEmbeddedMpv: false,
    });
    expect(classifyDroppedFile('C:\\Temp\\readme.txt')).toEqual({
      kind: 'unsupported',
      ext: '.txt',
      preferEmbeddedMpv: false,
    });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-local-drop-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined));
    const samplePath = path.join(tmpDir, 'clip.mp4');
    const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
    await fs.writeFile(samplePath, payload);

    const proxy = new LocalProxyService({ allowLoopbackUpstream: true });
    await proxy.start();
    cleanupFns.push(() => proxy.stop());
    const playUrl = proxy.registerLocalFile('local_test_clip', samplePath);
    const res = await fetch(playUrl, { headers: { Range: 'bytes=10-19' } });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe('abcdefghij');
  });
});
