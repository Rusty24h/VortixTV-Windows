import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildFavoritesM3u,
  classifySpeedTier,
  probeChannelsBatch,
  runNetworkSpeedTest,
} from '../electron/services/diagnosticsService';
import { ProfileStore } from '../electron/services/profileStore';
import { formatClockTime, formatLiveChannelDisplayName } from '../src/core/desktopBridge';
import {
  DEFAULT_KEYMAP,
  isBackupOverdue,
  resolveKeymap,
  setPreferredClockFormat,
} from '../src/core/systemTools';

describe('Group 5 — System Tools, Backups, M3U Export, Clock/Keymap & Network Diagnostics', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const payload = Buffer.alloc(512 * 1024, 0x47);
    server = http.createServer((req, res) => {
      if (req.url === '/speed') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(payload.length),
        });
        res.end(payload);
        return;
      }
      if (req.url === '/live-ok.ts') {
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        res.write(Buffer.alloc(188, 0x47));
        res.end();
        return;
      }
      if (req.url === '/live-dead.ts') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not Found');
        return;
      }
      res.writeHead(500);
      res.end();
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('exports and imports full JSON backups cleanly with renderer extras and rejects invalid JSON', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vtx-backup-'));
    try {
      const storeA = new ProfileStore(tmpDir);
      await storeA.saveProfile({
        id: 'prof_1',
        name: 'Living Room Xtream',
        type: 'xtream',
        xtreamUrl: 'http://example.invalid:8080',
        xtreamUser: 'demo',
        xtreamPass: 'pass',
      });
      await storeA.updateSettings({
        theme: 'cyan',
        clockFormat: '12h',
        startupMode: 'profile-picker',
      });
      await storeA.toggleFavorite({
        id: 'ch_1',
        profileId: 'prof_1',
        kind: 'live',
        item: {
          id: 'ch_1',
          kind: 'live',
          name: 'BBC News HD',
          categoryId: 'uk',
          cmd: 'http://example.invalid/bbc.m3u8',
        },
      });

      const exported = await storeA.exportFullJsonBackup({
        vtx_cat_prefs_v1: '{"pinned":["uk"]}',
      });
      const settingsAfterExport = await storeA.getSettings();
      expect(settingsAfterExport.lastBackupAt).toBeGreaterThan(0);

      // Import into a brand-new userData store
      const tmpDirB = await fs.mkdtemp(path.join(os.tmpdir(), 'vtx-restore-'));
      try {
        const storeB = new ProfileStore(tmpDirB);
        const bad = await storeB.importFullJsonBackup('{not-valid');
        expect(bad.ok).toBe(false);

        const res = await storeB.importFullJsonBackup(exported);
        expect(res.ok).toBe(true);
        expect(res.restoredProfiles).toBe(1);
        expect(res.restoredFavorites).toBe(1);
        expect(res.rendererExtras.vtx_cat_prefs_v1).toBe('{"pinned":["uk"]}');

        const restoredSettings = await storeB.getSettings();
        expect(restoredSettings.theme).toBe('cyan');
        expect(restoredSettings.clockFormat).toBe('12h');
        expect(restoredSettings.startupMode).toBe('profile-picker');

        // Verify UI Scale clamping (85..150), Black OLED surface, startup window mode & cover prefs
        const clampedHigh = await storeB.updateSettings({
          uiScale: 240,
          uiFontSize: 'xlarge',
          posterDensity: 'large',
          channelDensity: 'large',
          surfaceTheme: 'black-oled',
          showPosterTitles: false,
          stripChannelPrefixes: true,
          windowStartupMode: 'maximized',
          startupMode: 'last-view',
          uiEffectsMode: 'lite',
          reduceMotion: true,
        });
        expect(clampedHigh.uiScale).toBe(150);
        expect(clampedHigh.uiFontSize).toBe('xlarge');
        expect(clampedHigh.posterDensity).toBe('large');
        expect(clampedHigh.channelDensity).toBe('large');
        expect(clampedHigh.surfaceTheme).toBe('black-oled');
        expect(clampedHigh.showPosterTitles).toBe(false);
        expect(clampedHigh.stripChannelPrefixes).toBe(true);
        expect(clampedHigh.windowStartupMode).toBe('maximized');
        expect(clampedHigh.startupMode).toBe('last-view');
        expect(clampedHigh.uiEffectsMode).toBe('lite');
        expect(clampedHigh.reduceMotion).toBe(true);
        const clampedLow = await storeB.updateSettings({ uiScale: 40 });
        expect(clampedLow.uiScale).toBe(85);
        await storeB.updateSettings({ uiScale: 125 });

        // Verify cold-boot concurrent Promise.all([listProfiles, getSettings]) has no race condition
        const coldStore = new ProfileStore(tmpDirB);
        const [coldProfs, coldSettings] = await Promise.all([
          coldStore.listProfiles(),
          coldStore.getSettings(),
        ]);
        expect(coldProfs.profiles).toHaveLength(1);
        expect(coldSettings.theme).toBe('cyan');
        expect(coldSettings.clockFormat).toBe('12h');
        expect(coldSettings.uiScale).toBe(125);
        expect(coldSettings.surfaceTheme).toBe('black-oled');
        expect(coldSettings.windowStartupMode).toBe('maximized');
        expect(coldSettings.showPosterTitles).toBe(false);
        expect(coldSettings.stripChannelPrefixes).toBe(true);
      } finally {
        await fs.rm(tmpDirB, { recursive: true, force: true });
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates standard #EXTM3U playlists from Favorites', () => {
    const m3u = buildFavoritesM3u([
      {
        id: 'ch_1',
        profileId: 'p1',
        kind: 'live',
        addedAt: Date.now(),
        item: {
          id: 'ch_1',
          kind: 'live',
          name: 'Sky Sports Main',
          categoryId: 'sports',
          categoryName: 'UK Sports',
          epgChannelId: 'sky.sports.main',
          logo: 'http://cdn.example/logo.png',
          cmd: 'http://stream.example/live/1.ts',
        },
      },
      {
        id: 'ch_skip',
        profileId: 'p1',
        kind: 'live',
        addedAt: Date.now(),
        item: {
          id: 'ch_skip',
          kind: 'live',
          name: 'Stalker Raw Cmd',
          categoryId: 'uk',
          cmd: 'ffrt http://portal/ch/1',
        },
      },
    ]);

    expect(m3u).toContain('#EXTM3U');
    expect(m3u).toContain('tvg-id="sky.sports.main"');
    expect(m3u).toContain('group-title="UK Sports",Sky Sports Main');
    expect(m3u).toContain('http://stream.example/live/1.ts');
    expect(m3u).not.toContain('Stalker Raw Cmd');
  });

  it('resolves custom keymap, 12h/24h clock formatting, and backup overdue alerts', () => {
    const km = resolveKeymap({ epg: 'Y', aspect: '9', recall: 'INVALID' });
    expect(km.epg).toBe('y');
    expect(km.aspect).toBe('9');
    expect(km.recall).toBe(DEFAULT_KEYMAP.recall);

    const epochSec = Math.floor(new Date(2026, 5, 1, 15, 30, 0).getTime() / 1000);
    setPreferredClockFormat('12h');
    const t12 = formatClockTime(epochSec);
    expect(/3:30|03:30/.test(t12)).toBe(true);
    setPreferredClockFormat('24h');
    const t24 = formatClockTime(epochSec);
    expect(/15:30/.test(t24)).toBe(true);

    const now = Date.now();
    expect(
      isBackupOverdue({ backupReminderDays: 7, lastBackupAt: now - 8 * 86_400_000 } as never, now)
    ).toBe(true);
    expect(
      isBackupOverdue({ backupReminderDays: 30, lastBackupAt: now - 5 * 86_400_000 } as never, now)
    ).toBe(false);
    expect(
      isBackupOverdue({ backupReminderDays: 0, lastBackupAt: now - 90 * 86_400_000 } as never, now)
    ).toBe(false);

    // Strip country/group prefixes helper
    expect(formatLiveChannelDisplayName('US | ESPN HD', true)).toBe('ESPN HD');
    expect(formatLiveChannelDisplayName('UK - Sky Sports News', true)).toBe('Sky Sports News');
    expect(formatLiveChannelDisplayName('[FR] Canal+ Sport', true)).toBe('Canal+ Sport');
    expect(formatLiveChannelDisplayName('US | ESPN HD', false)).toBe('US | ESPN HD');
    expect(formatLiveChannelDisplayName('BBC One', true)).toBe('BBC One');
  });

  it('benchmarks speed and probes live vs dead channels against local mock HTTP server', async () => {
    expect(classifySpeedTier(35).tier).toBe('4K UHD Ready');
    expect(classifySpeedTier(14).tier).toBe('1080p HD Ready');
    expect(classifySpeedTier(6).tier).toBe('720p SD Ready');
    expect(classifySpeedTier(2).tier).toBe('Slow Connection');

    const speed = await runNetworkSpeedTest(`${baseUrl}/speed`, { maxBytes: 512 * 1024 });
    expect(speed.error).toBeUndefined();
    expect(speed.bytesDownloaded).toBe(512 * 1024);
    expect(speed.mbps).toBeGreaterThan(0);
    expect(speed.latencyMs).toBeGreaterThanOrEqual(1);

    const probes = await probeChannelsBatch([
      { id: 'alive_1', url: `${baseUrl}/live-ok.ts` },
      { id: 'dead_1', url: `${baseUrl}/live-dead.ts` },
      { id: 'bad_cmd', url: 'ffrt local' },
    ]);
    expect(probes).toHaveLength(3);
    expect(probes[0].ok).toBe(true);
    expect(probes[0].status).toBe(200);
    expect(probes[1].ok).toBe(false);
    expect(probes[1].status).toBe(404);
    expect(probes[2].ok).toBe(false);
  });
});
