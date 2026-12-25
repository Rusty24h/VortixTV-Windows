import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createGlyphRgbaBitmap } from '../electron/services/windowsTaskbarControls';
import {
  buildMediaSessionArtwork,
  buildMediaSessionPayload,
  createSilentWavDataUrl,
  findAdjacentSeriesEpisode,
  inferArtworkMimeType,
} from '../src/core/mediaSessionBridge';
import type { ActivePlaybackMedia } from '../src/core/desktopBridge';
import type { SeriesSeason } from '../src/shared/types/media';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const wingetTool = require('../scripts/update-winget-manifest.cjs') as {
  buildWingetManifestFiles: (opts: {
    version: string;
    sha256: string;
    releaseDate?: string;
  }) => Record<string, string>;
  writeWingetManifests: (opts: {
    version: string;
    sha256: string;
    releaseDate?: string;
    outRoot: string;
  }) => { dir: string; files: string[] };
};

const cleanupFns: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanupFns.length > 0) {
    await cleanupFns.pop()!();
  }
});

describe('v1.3.0 — Windows SMTC Lock-Screen Controls, Taskbar Thumbar & Winget Manifests', () => {
  it('generates a valid silent PCM WAV keepalive data URL for Embedded MPV SMTC', () => {
    const url = createSilentWavDataUrl();
    expect(url.startsWith('data:audio/wav;base64,')).toBe(true);
    const raw = Buffer.from(url.slice('data:audio/wav;base64,'.length), 'base64');
    expect(raw.length).toBe(4044);
    expect(raw.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(raw.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(raw.subarray(36, 40).toString('ascii')).toBe('data');
    expect(raw[44]).toBe(0x80);
    expect(raw[4043]).toBe(0x80);
  });

  it('builds rich SMTC lock-screen metadata & artwork with EPG Now show, Series SxxExx, and fallback icon', () => {
    expect(inferArtworkMimeType('https://cdn.example.com/poster.jpg?w=500')).toBe('image/jpeg');
    expect(inferArtworkMimeType('https://cdn.example.com/logo.webp')).toBe('image/webp');
    expect(inferArtworkMimeType('https://cdn.example.com/icon.png')).toBe('image/png');

    const liveMedia: ActivePlaybackMedia = {
      id: 'ch_1',
      kind: 'live',
      title: 'Sky Sports Main',
      proxyUrl: 'http://127.0.0.1:9999/s',
      originalUrl: 'http://example.com/s',
      logo: 'https://cdn.example.com/sky.png',
    };
    const livePayload = buildMediaSessionPayload({
      media: liveMedia,
      nowProgramTitle: 'Premier League Live',
      profileName: 'Home Portal',
      fallbackArtworkUrl: './icon.png',
    });
    expect(livePayload.title).toBe('Sky Sports Main');
    expect(livePayload.artist).toBe('On Now: Premier League Live');
    expect(livePayload.album).toBe('VortixTV · Home Portal');
    expect(livePayload.artwork[0].src).toBe('https://cdn.example.com/sky.png');
    expect(livePayload.artwork[0].type).toBe('image/png');

    // Missing poster falls back cleanly to VortixTV icon
    const fallbackArt = buildMediaSessionArtwork([undefined, '', 'javascript:alert(1)'], './assets/icon.png');
    expect(fallbackArt).toHaveLength(1);
    expect(fallbackArt[0].src).toBe('./assets/icon.png');
    expect(fallbackArt[0].type).toBe('image/png');
  });

  it('steps Series episodes cleanly across season boundaries for Next/Previous hardware media keys', () => {
    const seasons: SeriesSeason[] = [
      {
        seasonNum: 1,
        name: 'Season 1',
        episodes: [
          { id: 'ep1', seasonNum: 1, episodeNum: 1, title: 'Pilot', cmd: 'http://a/1.mp4' },
          { id: 'ep2', seasonNum: 1, episodeNum: 2, title: 'Finale', cmd: 'http://a/2.mp4' },
        ],
      },
      {
        seasonNum: 2,
        name: 'Season 2',
        episodes: [
          { id: 'ep3', seasonNum: 2, episodeNum: 1, title: 'Premiere', cmd: 'http://a/3.mp4' },
        ],
      },
    ];
    expect(findAdjacentSeriesEpisode(seasons, seasons[0].episodes[0], -1)).toBeNull();
    expect(findAdjacentSeriesEpisode(seasons, seasons[0].episodes[1], 1)?.id).toBe('ep3');
    expect(findAdjacentSeriesEpisode(seasons, seasons[1].episodes[0], -1)?.id).toBe('ep2');
    expect(findAdjacentSeriesEpisode(seasons, seasons[1].episodes[0], 1)).toBeNull();
  });

  it('renders crisp non-empty 24x24 RGBA bitmaps for Windows Taskbar Thumbar buttons', () => {
    for (const kind of ['prev', 'play', 'pause', 'next'] as const) {
      const bmp = createGlyphRgbaBitmap(kind, 24);
      expect(bmp.length).toBe(24 * 24 * 4);
      let opaquePixels = 0;
      for (let i = 3; i < bmp.length; i += 4) {
        if (bmp[i] === 255) opaquePixels += 1;
      }
      expect(opaquePixels).toBeGreaterThan(25);
    }
  });

  it('generates valid Winget v1.6.0 multi-file manifests with exact release URL and SHA-256', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-winget-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }));
    const fakeHash = 'A'.repeat(64);
    const out = wingetTool.writeWingetManifests({
      version: '1.3.0',
      sha256: fakeHash,
      releaseDate: '2026-12-25',
      outRoot: tmpDir,
    });
    expect(out.files).toEqual([
      'Rusty24h.VortixTV.yaml',
      'Rusty24h.VortixTV.installer.yaml',
      'Rusty24h.VortixTV.locale.en-US.yaml',
    ]);
    const installerYaml = await fs.readFile(
      path.join(out.dir, 'Rusty24h.VortixTV.installer.yaml'),
      'utf8'
    );
    expect(installerYaml).toContain('PackageIdentifier: Rusty24h.VortixTV');
    expect(installerYaml).toContain('PackageVersion: 1.3.0');
    expect(installerYaml).toContain('VortixTV-1.3.0-win-x64-setup.exe');
    expect(installerYaml).toContain(`InstallerSha256: ${fakeHash}`);
    expect(installerYaml).toContain('InstallerType: nullsoft');
  });
});
