import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EpgMappingStore } from '../electron/services/epgMappingStore';
import { parseXmltvBuffer, parseXmltvDateSec, XmltvService } from '../electron/services/xmltvService';

const SAMPLE_XMLTV = `<?xml version="1.0" encoding="UTF-8"?>
<tv generator-info-name="VortixTest">
  <channel id="bbc1.uk">
    <display-name>BBC One HD</display-name>
    <display-name>BBC 1</display-name>
    <icon src="https://img.test/bbc1.png" />
  </channel>
  <channel id="sky.sports.main">
    <display-name>Sky Sports Main Event</display-name>
  </channel>
  <programme start="20261224170000 +0000" stop="20261224180000 +0000" channel="bbc1.uk">
    <title>Evening News &amp; Weather</title>
    <desc>Live coverage from London.</desc>
    <category>News</category>
  </programme>
  <programme start="20261224180000 +0000" stop="20261224190000 +0000" channel="bbc1.uk">
    <title>Doctor Who Special</title>
  </programme>
  <programme start="20261224170000 +0000" stop="20261224190000 +0000" channel="sky.sports.main">
    <title>Premier League Live</title>
  </programme>
</tv>`;

describe('XmltvService (.xml & .xml.gz) & EpgMappingStore persistence', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-epg-'));
    const gzPayload = zlib.gzipSync(Buffer.from(SAMPLE_XMLTV, 'utf8'));

    server = http.createServer((req, res) => {
      if (req.url === '/guide.xml.gz') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(gzPayload);
        return;
      }
      if (req.url === '/guide.xml') {
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(SAMPLE_XMLTV);
        return;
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
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses XMLTV timestamps with timezone offsets and decompresses .xml.gz buffers/HTTP streams', async () => {
    expect(parseXmltvDateSec('20261224170000 +0000')).toBe(
      Math.floor(Date.UTC(2026, 11, 24, 17, 0, 0) / 1000)
    );
    expect(parseXmltvDateSec('20261224190000 +0200')).toBe(
      Math.floor(Date.UTC(2026, 11, 24, 17, 0, 0) / 1000)
    );

    const gzBuf = zlib.gzipSync(Buffer.from(SAMPLE_XMLTV, 'utf8'));
    const fromBuf = await parseXmltvBuffer(gzBuf, 'guide.xml.gz');
    expect(Object.keys(fromBuf.channelsById)).toEqual(['bbc1.uk', 'sky.sports.main']);
    expect(fromBuf.programsByChannel['bbc1.uk']).toHaveLength(2);
    expect(fromBuf.programsByChannel['bbc1.uk'][0].title).toBe('Evening News & Weather');

    // Load real .xml.gz over HTTP without Content-Encoding header (magic-byte sniffed)
    const mappingStore = new EpgMappingStore(tmpDir);
    const xmltv = new XmltvService(mappingStore, { allowLoopbackUpstream: true });
    const loaded = await xmltv.loadFromUrls([`${baseUrl}/guide.xml.gz`]);
    expect(loaded.channelsById['bbc1.uk'].icon).toBe('https://img.test/bbc1.png');
    expect(loaded.programsByChannel['sky.sports.main'][0].title).toBe('Premier League Live');
  });

  it('persists manual channel-to-EPG mappings across reloads and supports fuzzy matching', async () => {
    const store1 = new EpgMappingStore(tmpDir);
    await store1.set({
      channelKey: 'xtream:prof1:999',
      epgChannelId: 'sky.sports.main',
      profileId: 'prof1',
    });

    // Reload from disk in a fresh store instance
    const store2 = new EpgMappingStore(tmpDir);
    const reloaded = await store2.get('xtream:prof1:999', 'prof1');
    expect(reloaded?.epgChannelId).toBe('sky.sports.main');

    const xmltv = new XmltvService(store2, { allowLoopbackUpstream: true });
    await xmltv.loadFromUrls([`${baseUrl}/guide.xml`]);

    // Manual override beats channel name
    const manualMatch = await xmltv.matchChannel(
      { channelKey: 'xtream:prof1:999', name: 'Random Unmatched Channel' },
      'prof1'
    );
    expect(manualMatch.strategy).toBe('manual');
    expect(manualMatch.epgChannelId).toBe('sky.sports.main');

    // Fuzzy trigram match for noisy IPTV channel name
    const fuzzyMatch = await xmltv.matchChannel(
      { channelKey: 'ch_sports', name: 'UK: Sky Sport Main Events [FHD 50FPS]' },
      'prof1',
      true
    );
    expect(fuzzyMatch.epgChannelId).toBe('sky.sports.main');
    expect(['normalized', 'fuzzy']).toContain(fuzzyMatch.strategy);

    // Now / Next query at 17:30 UTC
    const nowSec = Math.floor(Date.UTC(2026, 11, 24, 17, 30, 0) / 1000);
    const batch = await xmltv.getNowNextBatch({
      profileId: 'prof1',
      nowSec,
      channels: [{ channelKey: 'ch_bbc', epgChannelId: 'bbc1.uk', name: 'BBC One' }],
    });
    expect(batch[0].now?.title).toBe('Evening News & Weather');
    expect(batch[0].next?.title).toBe('Doctor Who Special');
  });

  it('persists parsed XMLTV catalog to disk cache and reloads immediately while pruning expired items', async () => {
    const cacheDir = path.join(tmpDir, 'epg-cache');
    const mappingStore = new EpgMappingStore(tmpDir);
    const writer = new XmltvService(mappingStore, { allowLoopbackUpstream: true, cacheDir });

    const nowSec = Math.floor(Date.now() / 1000);
    const liveCatalog = {
      channelsById: {
        'ch.live': { id: 'ch.live', displayNames: ['Live News'], icon: 'https://img.test/live.png' },
      },
      programsByChannel: {
        'ch.live': [
          {
            channelId: 'ch.live',
            title: 'Expired 3 Days Ago',
            startSec: nowSec - 72 * 3600,
            stopSec: nowSec - 71 * 3600,
          },
          {
            channelId: 'ch.live',
            title: 'Current Broadcast',
            startSec: nowSec - 600,
            stopSec: nowSec + 1800,
          },
        ],
      },
      sourceUrls: ['http://epg.test/live.xml.gz'],
      fetchedAt: Date.now(),
    };
    await writer.saveToDiskCache('prof_cache_test', liveCatalog);

    // Cold reload in a fresh XmltvService instance
    const reader = new XmltvService(mappingStore, { allowLoopbackUpstream: true, cacheDir });
    const cached = await reader.loadFromDiskCache('prof_cache_test');
    expect(cached).not.toBeNull();
    expect(cached!.programsByChannel['ch.live']).toHaveLength(1);
    expect(cached!.programsByChannel['ch.live'][0].title).toBe('Current Broadcast');

    const batch = await reader.getNowNextBatch({
      profileId: 'prof_cache_test',
      channels: [{ channelKey: 'live_1', epgChannelId: 'ch.live', name: 'Live News' }],
      nowSec,
    });
    expect(batch[0].now?.title).toBe('Current Broadcast');
  });

  it('loads multiple XMLTV feeds concurrently and tolerates dead/404 feeds without aborting the batch', async () => {
    const mappingStore = new EpgMappingStore(tmpDir);
    const xmltv = new XmltvService(mappingStore, { allowLoopbackUpstream: true });
    const loaded = await xmltv.loadFromUrls([
      `${baseUrl}/missing-feed-404.xml.gz`,
      `${baseUrl}/guide.xml.gz`,
      `${baseUrl}/another-dead-feed.xml`,
    ]);
    expect(Object.keys(loaded.channelsById)).toContain('bbc1.uk');
    expect(loaded.programsByChannel['sky.sports.main']).toHaveLength(1);
  });
});
