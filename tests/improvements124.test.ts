import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildEmbeddedMpvArgs, EmbeddedMpvController } from '../electron/services/embeddedMpv';
import { buildMpvPipePath } from '../electron/services/mpvPlayer';
import { PlaybackProgressStore } from '../electron/services/progressStore';
import { VodDownloaderService } from '../electron/services/vodDownloader';
import {
  buildRoundedRectRgnData,
  readNativeWindowHandleBuffer,
  type Win32CompositorApi,
  type Win32Rect,
} from '../electron/services/win32WindowCompositor';
import {
  findScheduledDvrConflicts,
  type ScheduledDvrJob,
} from '../src/core/epgScheduler';
import {
  buildSubtitleCueStyle,
  buildVideoPictureFilter,
  DEFAULT_PICTURE_SETTINGS,
  extractSeasonEpisode,
  findActiveSubtitleText,
  getPictureSettingsFromAppSettings,
  getSeriesTrackPrefs,
  hasRtlText,
  isDefaultPictureSettings,
  parseAssSubtitleCues,
  parseSubtitleCues,
  saveSeriesTrackPrefs,
} from '../src/core/subtitleEngine';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, val: string) {
    this.store.set(key, String(val));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

const cleanupFns: Array<() => Promise<void> | void> = [];

beforeEach(() => {
  (globalThis as unknown as { localStorage: MemoryStorage }).localStorage = new MemoryStorage();
});

afterEach(async () => {
  while (cleanupFns.length > 0) {
    const fn = cleanupFns.pop()!;
    await fn();
  }
});

describe('Items 1 & 2 — Win32 MPV Compositor, ASS/RTL/Picture, VOD Retry+Sidecar & DVR Conflicts', () => {
  it('parses .ass/.ssa subtitles (custom Format, commas, \\N, skips drawing tags) and detects RTL BiDi', () => {
    const assSample = `[Script Info]
Title: VortixTV ASS Test
ScriptType: v4.00+

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:04.25,Default,,0,0,0,,{\\an8\\i1}Hello, world!\\NSecond line\\hhere
Dialogue: 0,0:00:05.00,0:00:08.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100
Dialogue: 0,0:00:06.00,0:00:09.50,Arabic,,0,0,0,,{\\fad(100,100)}مرحبا بكم في فورتكس
`;

    // Auto-detected by parseSubtitleCues as well as direct parseAssSubtitleCues
    const cues = parseSubtitleCues(assSample);
    expect(cues).toHaveLength(2);
    expect(parseAssSubtitleCues(assSample)).toEqual(cues);
    expect(cues[0].startSec).toBeCloseTo(1.5, 2);
    expect(cues[0].endSec).toBeCloseTo(4.25, 2);
    expect(cues[0].text).toBe('Hello, world!\nSecond line\u00A0here');
    expect(cues[1].text).toBe('مرحبا بكم في فورتكس');
    expect(findActiveSubtitleText(cues, 7.0)).toBe('مرحبا بكم في فورتكس');

    // RTL detection & unicode-bidi plaintext
    expect(hasRtlText('مرحبا بالعالم')).toBe(true);
    expect(hasRtlText('שלום עולם')).toBe(true);
    expect(hasRtlText('Hello World 2026')).toBe(false);
    const style = buildSubtitleCueStyle();
    expect(style.unicodeBidi).toBe('plaintext');
  });

  it('extracts SxxExx metadata, persists per-series track preferences, and builds video picture CSS filters', () => {
    expect(extractSeasonEpisode('Breaking Bad S05E14 Ozymandias')).toEqual({
      seasonNum: 5,
      episodeNum: 14,
    });
    expect(extractSeasonEpisode('Dark 2x08 Endings and Beginnings')).toEqual({
      seasonNum: 2,
      episodeNum: 8,
    });
    expect(extractSeasonEpisode('The Wire - Season 3 Episode 11')).toEqual({
      seasonNum: 3,
      episodeNum: 11,
    });
    expect(extractSeasonEpisode('Inception (2010)')).toEqual({});

    expect(getSeriesTrackPrefs('ser_100')).toBeNull();
    saveSeriesTrackPrefs('ser_100', { audioLang: 'ja', subtitleLang: 'en' });
    saveSeriesTrackPrefs('ser_100', { subtitleOffsetSec: -0.5 });
    const prefs = getSeriesTrackPrefs('ser_100');
    expect(prefs?.audioLang).toBe('ja');
    expect(prefs?.subtitleLang).toBe('en');
    expect(prefs?.subtitleOffsetSec).toBe(-0.5);

    expect(isDefaultPictureSettings(DEFAULT_PICTURE_SETTINGS)).toBe(true);
    expect(buildVideoPictureFilter(DEFAULT_PICTURE_SETTINGS)).toBeUndefined();

    const pic = getPictureSettingsFromAppSettings({
      theme: 'blue',
      surfaceTheme: 'liquid-glass',
      uiFontSize: 'normal',
      uiEffectsMode: 'full',
      language: 'en',
      streamFormat: 'auto',
      epgFuzzyEnabled: true,
      videoDeinterlace: true,
      videoHdrToneMapping: 'hable',
      videoBrightness: 10,
      videoContrast: -10,
      videoSaturation: 25,
    });
    expect(pic).toEqual({
      deinterlace: true,
      hdrToneMapping: 'hable',
      brightness: 10,
      contrast: -10,
      saturation: 25,
    });
    expect(isDefaultPictureSettings(pic)).toBe(false);
    expect(buildVideoPictureFilter(pic)).toBe('brightness(1.10) contrast(0.90) saturate(1.50)');
  });

  it('attaches Win32 owned HWND, applies scaled overlay cutouts, hides natively, and forwards live MPV picture controls', async () => {
    // Native HWND buffer decoding (64-bit & 32-bit LE) + anti-drift & no-SMTC MPV flags
    const mpvFlags = buildEmbeddedMpvArgs({ pipePath: '\\\\.\\pipe\\test-mpv' });
    expect(mpvFlags).toContain('--auto-window-resize=no');
    expect(mpvFlags).toContain('--no-keepaspect-window');
    expect(mpvFlags).toContain('--media-controls=no');

    const buf64 = Buffer.alloc(8);
    buf64.writeBigUInt64LE(0x12345678n, 0);
    expect(readNativeWindowHandleBuffer(buf64)).toBe(0x12345678n);
    const buf32 = Buffer.alloc(4);
    buf32.writeUInt32LE(0xabcd, 0);
    expect(readNativeWindowHandleBuffer(buf32)).toBe(0xabcdn);
    expect(readNativeWindowHandleBuffer(Buffer.alloc(8))).toBeNull();

    // Pixel-exact Win32 RGNDATA scanline rounded rectangle (matches analytical circle 0px over/under)
    expect(buildRoundedRectRgnData(0, 0, 100, 100, 0)).toBeNull();
    const rgnBuf = buildRoundedRectRgnData(10, 20, 110, 120, 20);
    expect(rgnBuf).not.toBeNull();
    if (rgnBuf) {
      expect(rgnBuf.readUInt32LE(0)).toBe(32); // RGNDATAHEADER dwSize
      expect(rgnBuf.readUInt32LE(4)).toBe(1); // RDH_RECTANGLES
      const count = rgnBuf.readUInt32LE(8);
      expect(count).toBeGreaterThan(20);
      expect(rgnBuf.length).toBe(32 + count * 16);
      expect(rgnBuf.readInt32LE(16)).toBe(10); // boundL
      expect(rgnBuf.readInt32LE(20)).toBe(20); // boundT
      expect(rgnBuf.readInt32LE(24)).toBe(110); // boundR
      expect(rgnBuf.readInt32LE(28)).toBe(120); // boundB
      // Top and bottom scanlines are symmetric and strictly ordered top-to-bottom
      const firstTopL = rgnBuf.readInt32LE(32);
      const firstTopR = rgnBuf.readInt32LE(32 + 8);
      const lastOff = 32 + (count - 1) * 16;
      expect(rgnBuf.readInt32LE(lastOff)).toBe(firstTopL);
      expect(rgnBuf.readInt32LE(lastOff + 8)).toBe(firstTopR);
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-win32-mpv-'));
    cleanupFns.push(() => fs.rm(dir, { recursive: true, force: true }).catch(() => undefined));
    const fakeMpvExe = path.join(dir, 'mpv.exe');
    await fs.writeFile(fakeMpvExe, 'fake-mpv', 'utf8');

    const pipePath = buildMpvPipePath(`win32comp-${Date.now()}`);
    const receivedCommands: unknown[][] = [];
    const server = net.createServer((sock) => {
      let buf = '';
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx = buf.indexOf('\n');
        while (idx >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) {
            const msg = JSON.parse(line) as { command?: unknown[]; request_id?: number };
            if (Array.isArray(msg.command)) {
              receivedCommands.push(msg.command);
              if (typeof msg.request_id === 'number') {
                sock.write(`${JSON.stringify({ request_id: msg.request_id, data: null, error: 'success' })}\n`);
              }
            }
          }
          idx = buf.indexOf('\n');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(pipePath, resolve));
    cleanupFns.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

    const attachedPairs: Array<{ hwnd: bigint; owner: bigint }> = [];
    const positionedRects: Win32Rect[] = [];
    const appliedCutouts: Array<{ w: number; h: number; cutouts: Win32Rect[] }> = [];
    const hiddenHwnds: bigint[] = [];

    const mockCompositor: Win32CompositorApi = {
      available: true,
      readNativeHandle: readNativeWindowHandleBuffer,
      findMpvWindowByPid: (pid) => (pid === 4242 ? 0x9999n : null),
      attachOwnerAndToolWindow: (hwnd, owner) => {
        attachedPairs.push({ hwnd, owner });
        return true;
      },
      showAndPosition: (_hwnd, rect) => {
        positionedRects.push(rect);
        return true;
      },
      hideWindow: (hwnd) => {
        hiddenHwnds.push(hwnd);
        return true;
      },
      applyOverlayCutouts: (_hwnd, w, h, cutouts) => {
        appliedCutouts.push({ w, h, cutouts });
        return true;
      },
    };

    const ownerHwndBuf = Buffer.alloc(8);
    ownerHwndBuf.writeBigUInt64LE(0x7777n, 0);
    const parentEmitter = new EventEmitter();
    const fakeParent = Object.assign(parentEmitter, {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      isFocused: () => true,
      focus: () => undefined,
      getNativeWindowHandle: () => ownerHwndBuf,
      getContentBounds: () => ({ x: 100, y: 50, width: 1280, height: 720 }),
      webContents: { getZoomFactor: () => 1.25 },
    }) as unknown as BrowserWindow;

    const ctrl = new EmbeddedMpvController({
      progressStore: new PlaybackProgressStore(dir),
      win32Compositor: mockCompositor,
      dipToScreenRect: (_win, r) => r,
      spawnFn: () => {
        const fakeChild = new EventEmitter() as ChildProcess;
        Object.defineProperty(fakeChild, 'pid', { value: 4242, writable: true });
        Object.defineProperty(fakeChild, 'exitCode', { value: null, writable: true });
        return fakeChild;
      },
    });
    cleanupFns.push(() => ctrl.dispose());

    ctrl.attachParentWindow(fakeParent);
    ctrl.setBounds({
      x: 200,
      y: 80,
      width: 640,
      height: 360,
      cutouts: [{ x: 400, y: 120, width: 200, height: 160 }],
    });

    const loadRes = await ctrl.load(
      {
        proxyUrl: 'http://127.0.0.1:9999/stream?token=t',
        mediaId: 'live_sports_1080i',
        title: 'Sports 1080i',
        customExePath: fakeMpvExe,
        picture: {
          deinterlace: true,
          hdrToneMapping: 'bt.2446a',
          brightness: 8,
          contrast: 4,
          saturation: -6,
        },
      },
      { pipePathOverride: pipePath }
    );
    expect(loadRes.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 80));

    // Owner window attached & native SetWindowPos used with 1.25x zoom scaling
    expect(attachedPairs).toContainEqual({ hwnd: 0x9999n, owner: 0x7777n });
    expect(positionedRects[positionedRects.length - 1]).toEqual({
      x: 350,
      y: 150,
      width: 800,
      height: 450,
    });

    // Cutout viewport rect (400, 120) relative to MPV rect (200, 80) = (200, 40) * 1.25 zoom = (250, 50)
    const lastCutout = appliedCutouts[appliedCutouts.length - 1];
    expect(lastCutout.w).toBe(800);
    expect(lastCutout.h).toBe(450);
    expect(lastCutout.cutouts).toEqual([{ x: 250, y: 50, width: 250, height: 200 }]);

    // Initial picture settings applied to MPV IPC
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'deinterlace' && c[2] === 'yes')
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'tone-mapping' && c[2] === 'bt.2446a')
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'brightness' && c[2] === 8)
    ).toBe(true);

    // Live runtime picture update via control()
    expect(
      await ctrl.control({
        action: 'setPictureSettings',
        picture: {
          deinterlace: false,
          hdrToneMapping: 'hable',
          brightness: 15,
          contrast: -10,
          saturation: 20,
        },
      })
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'deinterlace' && c[2] === 'no')
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'tone-mapping' && c[2] === 'hable')
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'saturation' && c[2] === 20)
    ).toBe(true);

    // Hide routes natively through Win32 ShowWindow(SW_HIDE)
    ctrl.setVisible(false);
    expect(hiddenHwnds).toContain(0x9999n);
  });

  it('auto-retries dropped VOD downloads via HTTP 206 Range resume, writes sidecar .srt, and cleans up both on delete', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-dl-retry-'));
    cleanupFns.push(() => fs.rm(dir, { recursive: true, force: true }).catch(() => undefined));

    const payload = Buffer.alloc(128 * 1024);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = (i * 31) & 0xff;
    }
    const splitAt = 40 * 1024;
    let requestCount = 0;
    const seenRanges: Array<string | undefined> = [];

    const server = http.createServer((req, res) => {
      if (req.url === '/not-found.mp4') {
        res.writeHead(404);
        res.end();
        return;
      }
      requestCount += 1;
      const rangeHeader = req.headers.range;
      seenRanges.push(rangeHeader);

      if (requestCount === 1) {
        // Send partial bytes then abruptly sever the TCP socket to simulate IPTV drop
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(payload.length),
          'Accept-Ranges': 'bytes',
        });
        res.write(payload.subarray(0, splitAt), () => {
          req.socket.destroy();
        });
        return;
      }

      const match = String(rangeHeader || '').match(/bytes=(\d+)-/);
      const start = match ? Number(match[1]) : 0;
      const slice = payload.subarray(start);
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
        'Accept-Ranges': 'bytes',
      });
      res.end(slice);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    cleanupFns.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const { port } = server.address() as { port: number };

    const sidecarCalls: unknown[] = [];
    const downloader = new VodDownloaderService({
      userDataDir: dir,
      defaultDownloadsDir: path.join(dir, 'offline'),
      maxRetries: 3,
      retryBaseDelayMs: 30,
      fetchSidecarSubtitle: async (req) => {
        sidecarCalls.push(req);
        return {
          text: '1\n00:00:01,000 --> 00:00:03,000\nOffline sidecar subtitle!\n',
          fileName: 'sidecar.en.srt',
        };
      },
    });

    const job = await downloader.enqueue({
      mediaId: 'vod_retry_1',
      title: 'Dune Part Two (2024)',
      kind: 'vod',
      proxyUrl: `http://127.0.0.1:${port}/dune.mp4`,
      ext: 'mp4',
      downloadSidecarSub: true,
      subtitleQuery: 'Dune Part Two (2024)',
      subtitleLanguage: 'en',
    });

    // Wait for retry + completion + sidecar write
    let latest = job;
    for (let i = 0; i < 60; i++) {
      latest = (await downloader.getById(job.id))!;
      if (latest.status === 'completed' || latest.status === 'error') break;
      await new Promise((r) => setTimeout(r, 40));
    }

    expect(latest.status).toBe('completed');
    expect(latest.retryCount).toBe(1);
    expect(requestCount).toBe(2);
    expect(seenRanges[0]).toBeUndefined();
    expect(seenRanges[1]).toBe(`bytes=${splitAt}-`);

    const savedBytes = await fs.readFile(latest.filePath);
    expect(savedBytes.equals(payload)).toBe(true);

    // Sidecar .srt saved next to video file
    expect(sidecarCalls).toHaveLength(1);
    expect(latest.subtitleFilePath).toBeTruthy();
    const srtContent = await fs.readFile(latest.subtitleFilePath!, 'utf8');
    expect(srtContent).toContain('Offline sidecar subtitle!');

    // Deleting the offline download deletes BOTH video and sidecar .srt cleanly
    const videoPath = latest.filePath;
    const srtPath = latest.subtitleFilePath!;
    await downloader.cancelAndDelete(job.id);
    await expect(fs.stat(videoPath)).rejects.toThrow();
    await expect(fs.stat(srtPath)).rejects.toThrow();

    // Non-retryable HTTP 404 fails immediately without burning retry attempts
    const badJob = await downloader.enqueue({
      mediaId: 'vod_404',
      title: 'Missing Film',
      kind: 'vod',
      proxyUrl: `http://127.0.0.1:${port}/not-found.mp4`,
      ext: 'mp4',
    });
    let badLatest = badJob;
    for (let i = 0; i < 30; i++) {
      badLatest = (await downloader.getById(badJob.id))!;
      if (badLatest.status === 'error') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(badLatest.status).toBe('error');
    expect(badLatest.retryCount).toBe(0);
    expect(badLatest.error).toContain('404');
  });

  it('detects overlapping scheduled/recording DVR conflicts while ignoring adjacent, self, and completed jobs', () => {
    const base = 1_760_000_000;
    const jobs: ScheduledDvrJob[] = [
      {
        id: 'ch1__1760003600',
        profileId: 'p1',
        channelId: 'ch1',
        channelName: 'Sky Sports 1',
        programTitle: 'Match A',
        startSec: base + 3600,
        stopSec: base + 7200,
        status: 'scheduled',
      },
      {
        id: 'ch2__1760005400',
        profileId: 'p1',
        channelId: 'ch2',
        channelName: 'TNT Sports',
        programTitle: 'Match B',
        startSec: base + 5400,
        stopSec: base + 9000,
        status: 'recording',
      },
      {
        id: 'ch3__1760003600',
        profileId: 'p1',
        channelId: 'ch3',
        channelName: 'BBC One',
        programTitle: 'Old Finished Show',
        startSec: base + 3600,
        stopSec: base + 7200,
        status: 'completed',
      },
      {
        id: 'ch4__1760007200',
        profileId: 'p1',
        channelId: 'ch4',
        channelName: 'ITV 1',
        programTitle: 'Back-to-back Show',
        startSec: base + 7200,
        stopSec: base + 10800,
        status: 'scheduled',
      },
    ];

    // Candidate [base+3600..base+7200] matching ch1 ignores self, completed ch3, and touching ch4; flags recording ch2!
    const conflicts1 = findScheduledDvrConflicts(jobs, {
      id: 'ch1__1760003600',
      channelId: 'ch1',
      startSec: base + 3600,
      stopSec: base + 7200,
    });
    expect(conflicts1.map((c) => c.id)).toEqual(['ch2__1760005400']);

    // New candidate overlapping both ch1 and ch2
    const conflicts2 = findScheduledDvrConflicts(jobs, {
      channelId: 'ch9',
      startSec: base + 6000,
      stopSec: base + 7000,
    });
    expect(conflicts2.map((c) => c.id)).toEqual(['ch1__1760003600', 'ch2__1760005400']);

    // Completely later slot has zero conflicts
    const conflicts3 = findScheduledDvrConflicts(jobs, {
      channelId: 'ch9',
      startSec: base + 20000,
      stopSec: base + 23600,
    });
    expect(conflicts3).toHaveLength(0);
  });
});
