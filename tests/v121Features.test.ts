import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildEmbeddedMpvArgs,
  EmbeddedMpvController,
  formatMpvGeometry,
} from '../electron/services/embeddedMpv';
import { buildMpvPipePath } from '../electron/services/mpvPlayer';
import { PlaybackProgressStore } from '../electron/services/progressStore';
import { VodDownloaderService } from '../electron/services/vodDownloader';
import { PlayerController } from '../src/core/playerController';
import {
  isEpgPresetActive,
  MAX_EPG_SOURCE_URLS,
  parseEpgUrlLines,
  REGIONAL_EPG_PRESETS,
  toggleEpgPresetUrl,
} from '../src/core/epgPresets';
import {
  findBackupChannels,
  normalizeChannelTitleForBackup,
  rankChannelQuality,
} from '../src/core/liveFailover';
import {
  createCustomList,
  deleteCustomList,
  getProfileLists,
  isItemInList,
  removeItemFromList,
  renameCustomList,
  toggleItemInList,
  WATCHLIST_ID,
} from '../src/core/watchlistStore';
import {
  clampMiniPlayerLayout,
  computeCornerPosition,
} from '../src/components/FloatingMiniPlayer';
import type { CatalogItem } from '../src/shared/types/media';

const cleanupFns: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanupFns.length > 0) {
    const fn = cleanupFns.pop()!;
    await fn();
  }
});

describe('v1.2.1 Features — Embedded MPV, Smart Failover, EPG Presets, Mini-Player & Local Watchlist', () => {
  it('docks borderless D3D11 MPV via mock Windows Named Pipe IPC, scales physical geometry with UI zoom & DPI, and handles controls/occlusion', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-embed-mpv-'));
    cleanupFns.push(() => fs.rm(dir, { recursive: true, force: true }).catch(() => undefined));

    const fakeMpvExe = path.join(dir, 'mpv.exe');
    await fs.writeFile(fakeMpvExe, 'fake-mpv', 'utf8');

    const pipePath = buildMpvPipePath(`embedtest-${Date.now()}`);
    const receivedCommands: unknown[][] = [];
    let activeServerSocket: net.Socket | null = null;

    const server = net.createServer((sock) => {
      activeServerSocket = sock;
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
              if (msg.command[0] === 'loadfile') {
                sock.write(
                  `${JSON.stringify({ event: 'property-change', name: 'video-params', data: { w: 3840, h: 2160 } })}\n`
                );
                sock.write(
                  `${JSON.stringify({ event: 'property-change', name: 'video-codec', data: 'hevc' })}\n`
                );
                sock.write(
                  `${JSON.stringify({ event: 'property-change', name: 'audio-codec-name', data: 'eac3' })}\n`
                );
                sock.write(
                  `${JSON.stringify({ event: 'property-change', name: 'time-pos', data: 42.5 })}\n`
                );
                sock.write(
                  `${JSON.stringify({ event: 'property-change', name: 'duration', data: 5400 })}\n`
                );
                sock.write(`${JSON.stringify({ event: 'playback-restart' })}\n`);
              }
            }
          }
          idx = buf.indexOf('\n');
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(pipePath, resolve));
    cleanupFns.push(
      () =>
        new Promise<void>((resolve) => {
          try {
            activeServerSocket?.destroy();
          } catch {}
          server.close(() => resolve());
        })
    );

    expect(formatMpvGeometry({ x: 350, y: 150, width: 800, height: 450 })).toBe('800x450+350+150');
    // Multi-monitor negative-X monitor uses explicit "+-X" left-anchored syntax (never right-aligned "-X")
    expect(formatMpvGeometry({ x: -1720, y: 126, width: 1224, height: 644 }, { x: 0, y: 0 })).toBe(
      '1224x644+-1720+126'
    );
    expect(
      formatMpvGeometry({ x: -1500, y: 200, width: 500, height: 300 }, { x: -1920, y: 0 })
    ).toBe('500x300+420+200');
    const argsSample = buildEmbeddedMpvArgs({ pipePath });
    expect(argsSample).toContain('--no-border');
    expect(argsSample).toContain('--window-minimized=yes');
    expect(argsSample).toContain('--vo=gpu');
    expect(argsSample).toContain('--gpu-context=d3d11');
    expect(argsSample.some((a) => a.startsWith('--wid='))).toBe(false);

    const parentEmitter = new EventEmitter();
    const fakeParent = Object.assign(parentEmitter, {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      isFocused: () => true,
      focus: () => undefined,
      getContentBounds: () => ({ x: 100, y: 50, width: 1280, height: 720 }),
      webContents: { getZoomFactor: () => 1.25 },
    }) as unknown as BrowserWindow;

    const progressStore = new PlaybackProgressStore(dir);
    const states: string[] = [];
    const inputEvents: unknown[] = [];
    const ctrl = new EmbeddedMpvController({
      progressStore,
      onStateChange: (ev) => states.push(ev.state),
      onInput: (ev) => inputEvents.push(ev),
      dipToScreenRect: (_win, r) => r,
      spawnFn: () => {
        const fakeChild = new EventEmitter() as ChildProcess;
        Object.defineProperty(fakeChild, 'exitCode', { value: null, writable: true });
        return fakeChild;
      },
    });
    cleanupFns.push(() => ctrl.dispose());

    ctrl.attachParentWindow(fakeParent);
    ctrl.setBounds({ x: 200, y: 80, width: 640, height: 360 });

    const res = await ctrl.load(
      {
        proxyUrl: 'http://127.0.0.1:9999/stream?token=t',
        mediaId: 'movie_4k_hdr',
        title: '4K HDR Demo',
        resumeSec: 30,
        aspectMode: 'zoom',
        nightMode: true,
        customExePath: fakeMpvExe,
      },
      { pipePathOverride: pipePath }
    );
    expect(res.ok).toBe(true);

    await new Promise((r) => setTimeout(r, 120));
    const snap = ctrl.getState();
    expect(snap.state).toBe('playing');
    expect(snap.width).toBe(3840);
    expect(snap.height).toBe(2160);
    expect(snap.videoCodec).toBe('hevc');
    expect(snap.audioCodec).toBe('eac3');
    expect(snap.positionSec).toBe(42.5);

    // Zoom factor 1.25 scales DOM rect (200, 80, 640, 360) -> (350, 150, 800, 450)
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'geometry' && c[2] === '800x450+350+150')
    ).toBe(true);

    // Controls forward cleanly over Named Pipe IPC
    expect(await ctrl.control({ action: 'pause' })).toBe(true);
    expect(await ctrl.control({ action: 'seek', positionSec: 120 })).toBe(true);
    expect(await ctrl.control({ action: 'setAspectMode', mode: '16:9' })).toBe(true);
    expect(receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'pause' && c[2] === true)).toBe(true);
    expect(receivedCommands.some((c) => c[0] === 'seek' && c[1] === 120)).toBe(true);

    // Occlusion hides native MPV window cleanly via window-minimized + ontop=false
    ctrl.setVisible(false);
    await new Promise((r) => setTimeout(r, 40));
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'window-minimized' && c[2] === true)
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'set_property' && c[1] === 'ontop' && c[2] === false)
    ).toBe(true);

    // Fullscreen keybind & mouse-pos forwarding over Named Pipe IPC (zero Alt-Tab needed)
    expect(
      receivedCommands.some((c) => c[0] === 'keybind' && c[1] === 'ESC' && c[2] === 'script-message vortix-key Escape')
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'keybind' && c[1] === 'UP' && c[2] === 'script-message vortix-key ArrowUp')
    ).toBe(true);
    expect(
      receivedCommands.some((c) => c[0] === 'keybind' && c[1] === 'DOWN' && c[2] === 'script-message vortix-key ArrowDown')
    ).toBe(true);
    const serverSock = activeServerSocket as net.Socket | null;
    serverSock?.write(
      `${JSON.stringify({ event: 'property-change', name: 'mouse-pos', data: { x: 420, y: 210, hover: true } })}\n`
    );
    serverSock?.write(
      `${JSON.stringify({ event: 'client-message', args: ['vortix-key', 'Escape'] })}\n`
    );
    await new Promise((r) => setTimeout(r, 40));
    expect(inputEvents).toContainEqual({ kind: 'mouse-move', x: 420, y: 210 });
    expect(inputEvents).toContainEqual({ kind: 'key', key: 'Escape' });

    // Stopping embedded MPV exits the MPV process cleanly (sends 'quit', not idle 'stop')
    await ctrl.stop();
    await new Promise((r) => setTimeout(r, 40));
    expect(receivedCommands.some((c) => c[0] === 'quit')).toBe(true);
    expect(ctrl.getState().state).toBe('idle');
    expect(states).toContain('playing');
  });

  it('normalizes live channel titles and ranks smart backup failover mirrors accurately', () => {
    expect(normalizeChannelTitleForBackup('UK: SKY SPORT NEWS ᴿᴬᵂ')).toBe('sky sport news');
    expect(normalizeChannelTitleForBackup('SKYGO: SKY SPORTS NEWS HD')).toBe('sky sports news');
    expect(normalizeChannelTitleForBackup('[FR] beIN SPORTS 1 (4K UHD 50FPS)')).toBe('bein sports 1');

    expect(rankChannelQuality('UK: SKY SPORT NEWS 4K')).toBeGreaterThan(
      rankChannelQuality('UK: SKY SPORT NEWS FHD')
    );
    expect(rankChannelQuality('UK: SKY SPORT NEWS FHD')).toBeGreaterThan(
      rankChannelQuality('UK: SKY SPORT NEWS SD')
    );

    const current: CatalogItem = {
      id: 'ch_1',
      kind: 'live',
      name: 'UK: SKY SPORT NEWS ᴿᴬᵂ',
      categoryId: 'sports',
      cmd: 'http://cdn.test/1.ts',
    };
    const pool: CatalogItem[] = [
      current,
      { id: 'ch_div', kind: 'live', name: '##### SKY SPORT NEWS #####', categoryId: 'sports', cmd: 'http://cdn.test/div.ts' },
      { id: 'ch_sd', kind: 'live', name: 'VIP: SKY SPORT NEWS SD', categoryId: 'sports', cmd: 'http://cdn.test/2.ts' },
      { id: 'ch_4k', kind: 'live', name: 'SKYGO: SKY SPORT NEWS 4K', categoryId: 'sports', cmd: 'http://cdn.test/3.ts' },
      { id: 'ch_hd', kind: 'live', name: 'NOW: SKY SPORTS NEWS HD', categoryId: 'sports', cmd: 'http://cdn.test/4.ts' },
      { id: 'ch_dup_url', kind: 'live', name: 'ALT: SKY SPORT NEWS FHD', categoryId: 'sports', cmd: 'http://cdn.test/3.ts' },
      { id: 'ch_other', kind: 'live', name: 'UK: BBC NEWS HD', categoryId: 'news', cmd: 'http://cdn.test/5.ts' },
    ];

    const backups = findBackupChannels(current, pool, new Set(['ch_1']), 5);
    expect(backups.map((b) => b.id)).toEqual(['ch_4k', 'ch_hd', 'ch_sd']);
  });

  it('manages one-click regional XMLTV EPG presets with deduplication and 5-feed cap', () => {
    expect(REGIONAL_EPG_PRESETS.length).toBeGreaterThanOrEqual(8);
    const us = REGIONAL_EPG_PRESETS[0].url;
    const uk = REGIONAL_EPG_PRESETS[1].url;

    const step1 = toggleEpgPresetUrl([], us);
    expect(step1.action).toBe('added');
    expect(isEpgPresetActive(step1.urls, us)).toBe(true);

    const step2 = toggleEpgPresetUrl(step1.urls, uk);
    expect(step2.urls).toEqual([us, uk]);

    // Toggle off removes cleanly
    const step3 = toggleEpgPresetUrl(step2.urls, us);
    expect(step3.action).toBe('removed');
    expect(step3.urls).toEqual([uk]);

    // Respects MAX_EPG_SOURCE_URLS cap
    const full = REGIONAL_EPG_PRESETS.slice(0, MAX_EPG_SOURCE_URLS).map((p) => p.url);
    const over = toggleEpgPresetUrl(full, REGIONAL_EPG_PRESETS[MAX_EPG_SOURCE_URLS].url);
    expect(over.action).toBe('limit-reached');
    expect(parseEpgUrlLines(`${us}\n${us}\n\n${uk}`)).toEqual([us, uk]);
  });

  it('clamps and corner-snaps FloatingMiniPlayer bounds cleanly across desktop window sizes', () => {
    const br = computeCornerPosition('bottom-right', 360, 1440, 900);
    expect(br.left).toBe(1440 - 360 - 16);
    expect(br.top).toBeGreaterThan(600);

    const clamped = clampMiniPlayerLayout(
      { left: 9999, top: -200, width: 999, corner: 'custom' },
      1280,
      720
    );
    expect(clamped.width).toBeLessThanOrEqual(680);
    expect(clamped.top).toBeGreaterThanOrEqual(52);
    expect(clamped.left + clamped.width).toBeLessThanOrEqual(1280);
  });

  it('persists offline Watchlist and custom Movie/Series collections per profile', () => {
    const store = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
        get length() {
          return store.size;
        },
        key: (i: number) => Array.from(store.keys())[i] ?? null,
      },
    });
    cleanupFns.push(() => {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevStorage });
    });

    const movie: CatalogItem = {
      id: 'vod_1',
      kind: 'vod',
      name: 'Interstellar',
      categoryId: 'scifi',
      cmd: 'http://cdn.test/movie.mkv',
    };

    const initial = getProfileLists('p1');
    expect(initial).toHaveLength(1);
    expect(initial[0].id).toBe(WATCHLIST_ID);

    const addedWl = toggleItemInList('p1', WATCHLIST_ID, movie);
    expect(addedWl.added).toBe(true);
    expect(isItemInList(addedWl.lists, WATCHLIST_ID, movie.id)).toBe(true);

    const { created } = createCustomList('p1', 'Weekend Sci-Fi');
    expect(created).not.toBeNull();
    const addedCustom = toggleItemInList('p1', created!.id, movie);
    expect(isItemInList(addedCustom.lists, created!.id, movie.id)).toBe(true);

    const renamed = renameCustomList('p1', created!.id, 'Best Sci-Fi');
    expect(renamed.find((l) => l.id === created!.id)?.name).toBe('Best Sci-Fi');

    const removed = removeItemFromList('p1', created!.id, movie.id);
    expect(isItemInList(removed, created!.id, movie.id)).toBe(false);

    // System watchlist cannot be deleted
    const afterTryDelSystem = deleteCustomList('p1', WATCHLIST_ID);
    expect(afterTryDelSystem.some((l) => l.id === WATCHLIST_ID)).toBe(true);

    const afterDelCustom = deleteCustomList('p1', created!.id);
    expect(afterDelCustom.some((l) => l.id === created!.id)).toBe(false);
  });

  it('supports rapid +/-10s relative seeking and detects silent HTML5 VOD audio for native MPV handoff', async () => {
    const silentEvents: Array<{ positionSec: number }> = [];
    const embeddedControls: unknown[] = [];

    const controller = new PlayerController({
      desktopBridge: {
        detectPlayers: async () => ({
          mpv: { player: 'mpv', found: true, exePath: 'C:\\mpv\\mpv.exe', source: 'bundled' },
          vlc: { player: 'vlc', found: false, exePath: null, source: 'none' },
        }),
        browsePlayerExe: async () => null,
        launchExternal: async () => {
          throw new Error('not expected');
        },
        controlExternal: async () => true,
        onPlaybackState: () => () => undefined,
        playback: {
          setKeepAwake: async () => true,
          getProxyInfo: async () => ({ baseUrl: 'http://127.0.0.1:9', port: 9, token: 't' }),
          buildProxyUrl: async () => 'http://127.0.0.1:9/stream',
          abortStreams: async () => undefined,
          getProgress: async () => null,
          saveProgress: async (r) => ({ ...r, updatedAt: Date.now() }),
          listProgress: async () => [],
        },
        embeddedMpv: {
          load: async () => ({ ok: true, exePath: 'C:\\mpv\\mpv.exe' }),
          stop: async () => true,
          setBounds: async () => true,
          setVisible: async () => true,
          control: async (cmd) => {
            embeddedControls.push(cmd);
            return true;
          },
          getState: async () => ({
            state: 'playing',
            positionSec: 50,
            durationSec: 3600,
            paused: false,
            buffering: false,
            playbackRate: 1,
            width: 1920,
            height: 1080,
            fps: 24,
            bitrateKbps: 6000,
            droppedFrames: 0,
            videoCodec: 'hevc',
            audioCodec: 'eac3',
            tracks: [],
            eof: false,
            updatedAt: Date.now(),
          }),
          onStateChanged: () => () => undefined,
          onInput: () => () => undefined,
        },
      },
      callbacks: {
        onSilentAudioDetected: (info) => silentEvents.push({ positionSec: info.positionSec }),
      },
    });
    cleanupFns.push(() => controller.destroy());

    // Fake Chromium HTML5 <video> decoding video frames but 0 audio bytes (AC-3/EAC-3/DTS in MKV)
    const listeners = new Map<string, Set<EventListener>>();
    const fakeVideoObj = {
      src: '',
      currentTime: 0,
      duration: 6000,
      paused: false,
      readyState: 4,
      videoWidth: 1920,
      videoHeight: 1080,
      playbackRate: 1,
      volume: 1,
      webkitAudioDecodedByteCount: 0,
      webkitVideoDecodedByteCount: 150000,
      buffered: { length: 0, end: () => 0 },
      addEventListener: (ev: string, fn: EventListener) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      removeEventListener: (ev: string, fn: EventListener) => {
        listeners.get(ev)?.delete(fn);
      },
      removeAttribute: () => undefined,
      load: () => undefined,
      play: async () => {
        fakeVideoObj.paused = false;
      },
      pause: () => {
        fakeVideoObj.paused = true;
      },
    };
    const fakeVideo = fakeVideoObj as unknown as HTMLVideoElement & {
      webkitAudioDecodedByteCount: number;
      webkitVideoDecodedByteCount: number;
    };

    await controller.load(
      {
        proxyUrl: 'http://127.0.0.1:9999/movie.mkv',
        originalUrl: 'http://cdn.test/movie.mkv',
        mediaId: 'vod_silent_test',
        title: 'Silent Dolby MKV',
        isLive: false,
      },
      fakeVideo
    );

    // Rapid +10s, +10s, -10s relative skips on HTML5 video
    expect(await controller.seekRelative(10)).toBe(10);
    expect(await controller.seekRelative(10)).toBe(20);
    expect(await controller.seekRelative(-10)).toBe(10);
    expect(fakeVideo.currentTime).toBe(10);

    // Advance video time realistically with webkitAudioDecodedByteCount staying 0 -> triggers handoff callback
    for (let i = 0; i < 6; i += 1) {
      fakeVideo.currentTime += 0.55;
      await new Promise((r) => setTimeout(r, 450));
      if (silentEvents.length > 0) break;
    }
    expect(silentEvents.length).toBe(1);
    expect(silentEvents[0].positionSec).toBeGreaterThanOrEqual(11);

    // Switch to embedded MPV and verify relative seek sends seekBy IPC command
    await controller.loadEmbeddedMpv({
      proxyUrl: 'http://127.0.0.1:9999/movie.mkv',
      mediaId: 'vod_silent_test',
      title: 'Silent Dolby MKV',
      isLive: false,
      resumeSec: 13,
    });
    await controller.seekRelative(10);
    await controller.seekRelative(-10);
    expect(embeddedControls).toContainEqual({ action: 'seekBy', deltaSec: 10 });
    expect(embeddedControls).toContainEqual({ action: 'seekBy', deltaSec: -10 });
  });

  it('saves offline VOD downloads into a user-selected custom outputDir', async () => {
    const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-vod-dir-'));
    const defaultDir = path.join(baseDir, 'default-downloads');
    const customDir = path.join(baseDir, 'my-custom-movies');
    cleanupFns.push(() => fs.rm(baseDir, { recursive: true, force: true }).catch(() => undefined));

    const svc = new VodDownloaderService({
      userDataDir: baseDir,
      defaultDownloadsDir: defaultDir,
      maxConcurrent: 0, // keep queued so no network fetch is attempted
    });
    expect(svc.getDefaultDirectory()).toBe(defaultDir);

    const rec = await svc.enqueue({
      mediaId: 'vod_custom_path_1',
      title: 'Custom Folder Test Movie',
      kind: 'vod',
      proxyUrl: 'http://127.0.0.1:1/movie.mp4',
      ext: 'mp4',
      outputDir: customDir,
    });
    expect(path.dirname(rec.filePath)).toBe(customDir);
    expect(rec.fileName).toBe('Custom Folder Test Movie.mp4');
  });

  it('notifies onEnded when external VLC closes manually so Live TV replays in Web, but ignores intentional stop()', async () => {
    const listenerHolder: {
      fn: ((evt: import('../src/shared/types/playback').ExternalPlaybackStateEvent) => void) | null;
    } = { fn: null };
    const endedEvents: Array<{ eof: boolean; engine: string }> = [];

    const controller = new PlayerController({
      desktopBridge: {
        detectPlayers: async () => ({
          mpv: { player: 'mpv', found: false, exePath: null, source: 'none' },
          vlc: { player: 'vlc', found: true, exePath: 'C:\\VLC\\vlc.exe', source: 'program-files' },
        }),
        browsePlayerExe: async () => null,
        launchExternal: async (req) => ({
          sessionId: `vlc_sess_${Date.now()}_${Math.random()}`,
          player: req.player,
          pid: 1234,
          exePath: 'C:\\VLC\\vlc.exe',
        }),
        controlExternal: async () => true,
        onPlaybackState: (cb) => {
          listenerHolder.fn = cb;
          return () => {
            listenerHolder.fn = null;
          };
        },
        playback: {
          setKeepAwake: async () => true,
          getProxyInfo: async () => ({ baseUrl: 'http://127.0.0.1:9', port: 9, token: 't' }),
          buildProxyUrl: async () => 'http://127.0.0.1:9/stream',
          abortStreams: async () => undefined,
          getProgress: async () => null,
          saveProgress: async (r) => ({ ...r, updatedAt: Date.now() }),
          listProgress: async () => [],
        },
      },
      callbacks: {
        onEnded: (info) => endedEvents.push({ eof: info.eof, engine: info.engine }),
      },
    });
    cleanupFns.push(() => controller.destroy());

    // 1. User closes VLC manually -> onEnded fires with engine='vlc'
    const res1 = await controller.launchExternal({
      player: 'vlc',
      proxyUrl: 'http://127.0.0.1:9/live.ts',
      mediaId: 'live_ch_1',
      title: 'Sky Sports',
    });
    listenerHolder.fn?.({
      sessionId: res1.sessionId,
      player: 'vlc',
      mediaId: 'live_ch_1',
      state: 'closed',
      positionSec: 0,
      durationSec: 0,
      paused: false,
      tracks: [],
      eof: false,
      updatedAt: Date.now(),
    });
    expect(endedEvents).toEqual([{ eof: false, engine: 'vlc' }]);

    // 2. Intentional stop() followed by late VLC 'closed' event -> suppressed (no spurious replay!)
    const res2 = await controller.launchExternal({
      player: 'vlc',
      proxyUrl: 'http://127.0.0.1:9/live.ts',
      mediaId: 'live_ch_2',
      title: 'BBC News',
    });
    await controller.stop();
    listenerHolder.fn?.({
      sessionId: res2.sessionId,
      player: 'vlc',
      mediaId: 'live_ch_2',
      state: 'closed',
      positionSec: 0,
      durationSec: 0,
      paused: false,
      tracks: [],
      eof: false,
      updatedAt: Date.now(),
    });
    expect(endedEvents).toHaveLength(1);
  });

  it('blocks stale Episode 1 MPV events during Episode 2 transition and marks >=95% watched episodes completed', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-mpv-ep-barrier-'));
    cleanupFns.push(() => fs.rm(dir, { recursive: true, force: true }).catch(() => undefined));

    // 1. PlaybackProgressStore marks >=95% watched (or last 15s) as completed so Up Next skips don't stick at EOF
    const progressStore = new PlaybackProgressStore(dir);
    const savedNearEnd = await progressStore.save({
      mediaId: 'ep_1',
      positionSec: 632,
      durationSec: 635,
      completed: false,
      player: 'mpv-embedded',
    });
    expect(savedNearEnd.completed).toBe(true);
    expect(savedNearEnd.positionSec).toBe(0);

    const savedMid = await progressStore.save({
      mediaId: 'ep_2',
      positionSec: 300,
      durationSec: 600,
      completed: false,
      player: 'mpv-embedded',
    });
    expect(savedMid.completed).toBe(false);
    expect(savedMid.positionSec).toBe(300);

    // 2. EmbeddedMpvController drops in-flight Episode 1 time-pos & EOF during Episode 2 load()
    const fakeMpvExe = path.join(dir, 'mpv.exe');
    await fs.writeFile(fakeMpvExe, 'fake-mpv', 'utf8');
    const pipePath = buildMpvPipePath(`epbarrier-${Date.now()}`);
    let serverSock: net.Socket | null = null;
    let loadCount = 0;

    const server = net.createServer((sock) => {
      serverSock = sock;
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
              // Simulate stale Episode 1 time-pos=632 & EOF arriving while Episode 2 is setting volume
              if (loadCount === 1 && msg.command[0] === 'set_property' && msg.command[1] === 'volume') {
                sock.write(`${JSON.stringify({ event: 'property-change', name: 'time-pos', data: 632 })}\n`);
                sock.write(`${JSON.stringify({ event: 'property-change', name: 'duration', data: 635 })}\n`);
                sock.write(`${JSON.stringify({ event: 'end-file', reason: 'eof' })}\n`);
              }
              if (typeof msg.request_id === 'number') {
                sock.write(`${JSON.stringify({ request_id: msg.request_id, data: null, error: 'success' })}\n`);
              }
              if (msg.command[0] === 'loadfile') {
                loadCount += 1;
                if (loadCount === 1) {
                  sock.write(`${JSON.stringify({ event: 'property-change', name: 'duration', data: 635 })}\n`);
                  sock.write(`${JSON.stringify({ event: 'property-change', name: 'time-pos', data: 625 })}\n`);
                  sock.write(`${JSON.stringify({ event: 'playback-restart' })}\n`);
                } else {
                  sock.write(`${JSON.stringify({ event: 'property-change', name: 'duration', data: 600 })}\n`);
                  sock.write(`${JSON.stringify({ event: 'property-change', name: 'time-pos', data: 1.5 })}\n`);
                  sock.write(`${JSON.stringify({ event: 'playback-restart' })}\n`);
                }
              }
            }
          }
          idx = buf.indexOf('\n');
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(pipePath, resolve));
    cleanupFns.push(
      () =>
        new Promise<void>((resolve) => {
          try {
            serverSock?.destroy();
          } catch {}
          server.close(() => resolve());
        })
    );

    const fakeParent = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      isVisible: () => true,
      isMinimized: () => false,
      isFocused: () => true,
      focus: () => undefined,
      getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 720 }),
      webContents: { getZoomFactor: () => 1 },
    }) as unknown as BrowserWindow;

    const ep2Events: Array<{ state: string; pos: number; dur: number; eof: boolean }> = [];
    const ctrl = new EmbeddedMpvController({
      progressStore,
      onStateChange: (ev) => {
        if (ev.mediaId === 'ser_ep2') {
          ep2Events.push({ state: ev.state, pos: ev.positionSec, dur: ev.durationSec, eof: ev.eof });
        }
      },
      dipToScreenRect: (_w, r) => r,
      spawnFn: () => {
        const fakeChild = new EventEmitter() as ChildProcess;
        Object.defineProperty(fakeChild, 'exitCode', { value: null, writable: true });
        return fakeChild;
      },
    });
    cleanupFns.push(() => ctrl.dispose());
    ctrl.attachParentWindow(fakeParent);
    ctrl.setBounds({ x: 0, y: 0, width: 800, height: 450 });

    await ctrl.load(
      { proxyUrl: 'http://127.0.0.1:9/ep1.mp4', mediaId: 'ser_ep1', title: 'S1E1', volume: 80, customExePath: fakeMpvExe },
      { pipePathOverride: pipePath }
    );
    await new Promise((r) => setTimeout(r, 40));

    await ctrl.load(
      { proxyUrl: 'http://127.0.0.1:9/ep2.mp4', mediaId: 'ser_ep2', title: 'S1E2', volume: 80, customExePath: fakeMpvExe },
      { pipePathOverride: pipePath }
    );
    await new Promise((r) => setTimeout(r, 60));

    // Zero stale pos=632 or eof=true leaked into ser_ep2!
    expect(ep2Events.some((e) => e.pos > 100 || e.eof)).toBe(false);
    expect(ctrl.getState().mediaId).toBe('ser_ep2');
    expect(ctrl.getState().positionSec).toBe(1.5);
    expect(ctrl.getState().durationSec).toBe(600);
  });
});
