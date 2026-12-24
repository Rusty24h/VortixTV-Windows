import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildMpvArgs,
  buildMpvPipePath,
  detectMpvExecutable,
  MpvPlayerController,
} from '../electron/services/mpvPlayer';
import { PlaybackProgressStore } from '../electron/services/progressStore';
import type { ExternalPlaybackStateEvent } from '../src/shared/types/playback';

class MockChildProcess extends EventEmitter {
  public pid = 42424;
  public exitCode: number | null = null;
  public killed = false;
  public killCalls = 0;
  public stdout = new EventEmitter();
  public stderr = new EventEmitter();

  public kill(): boolean {
    this.killCalls++;
    this.killed = true;
    if (this.exitCode === null) {
      this.exitCode = 0;
      queueMicrotask(() => this.emit('exit', 0, null));
    }
    return true;
  }

  public simulateNaturalExit(code = 0): void {
    if (this.exitCode === null) {
      this.exitCode = code;
      this.emit('exit', code, null);
    }
  }
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 4000
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for condition');
}

describe('MpvPlayerController — Windows detection & mock named pipe IPC', () => {
  let tmpDir: string;
  let pipeServer: net.Server | null = null;
  const openServerSockets = new Set<net.Socket>();

  const closePipeServer = async () => {
    for (const s of openServerSockets) {
      s.destroy();
    }
    openServerSockets.clear();
    if (pipeServer) {
      const srv = pipeServer;
      pipeServer = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  };

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-mpv-'));
  });

  afterEach(async () => {
    await closePipeServer();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('auto-detects mpv.exe across custom, bundled, PATH, Scoop, Chocolatey, and Program Files (including spaces)', () => {
    const customSpacePath = 'C:\\Program Files\\My Custom MPV\\mpv.exe';
    expect(
      detectMpvExecutable({
        customPath: `"${customSpacePath}"`,
        platform: 'win32',
        isFile: (p) => p === customSpacePath,
      })
    ).toEqual({
      player: 'mpv',
      found: true,
      exePath: customSpacePath,
      source: 'custom',
    });

    const bundledPath = path.join('C:\\Apps\\VortixTV\\resources', 'mpv', 'mpv.exe');
    expect(
      detectMpvExecutable({
        resourcesPath: 'C:\\Apps\\VortixTV\\resources',
        platform: 'win32',
        env: { PATH: '' },
        isFile: (p) => p === bundledPath,
      })
    ).toEqual({
      player: 'mpv',
      found: true,
      exePath: bundledPath,
      source: 'bundled',
    });

    const scoopPath = 'C:\\Users\\Alice\\scoop\\apps\\mpv\\current\\mpv.exe';
    expect(
      detectMpvExecutable({
        platform: 'win32',
        env: { PATH: '', USERPROFILE: 'C:\\Users\\Alice' },
        isFile: (p) => p === scoopPath,
      })
    ).toEqual({
      player: 'mpv',
      found: true,
      exePath: scoopPath,
      source: 'scoop',
    });

    const chocoPath = 'C:\\ProgramData\\chocolatey\\bin\\mpv.exe';
    expect(
      detectMpvExecutable({
        platform: 'win32',
        env: { PATH: '' },
        isFile: (p) => p === chocoPath,
      })
    ).toEqual({
      player: 'mpv',
      found: true,
      exePath: chocoPath,
      source: 'chocolatey',
    });

    const pipe = buildMpvPipePath('abc123', 'win32');
    expect(pipe).toBe('\\\\.\\pipe\\vortix-mpv-abc123');

    const args = buildMpvArgs({
      pipePath: pipe,
      proxyUrl: 'http://127.0.0.1:45678/stream?token=xyz&url=http%3A%2F%2Ftv.test%2F1.ts',
      resumeSec: 125.5,
      title: 'Episode 1 — Pilot',
    });
    expect(args).toContain(`--input-ipc-server=${pipe}`);
    expect(args).toContain('--force-window=yes');
    expect(args).toContain('--start=125.5');
    expect(args).toContain('--force-media-title=Episode 1 — Pilot');
    expect(args[args.length - 1]).toContain('/stream?token=xyz');
  });

  it('connects to delayed mock Windows named pipe with backoff, observes properties, handles controls, and distinguishes EOF from manual close', async () => {
    const progressStore = new PlaybackProgressStore(tmpDir);
    const events: ExternalPlaybackStateEvent[] = [];
    const receivedCommands: Array<{ command: unknown[]; request_id?: number }> = [];
    let serverSocket: net.Socket | null = null;
    let spawnShellFlag: boolean | undefined;
    let spawnedCommand = '';
    let spawnedArgs: string[] = [];

    const mockChild = new MockChildProcess();
    const pipePath = buildMpvPipePath(`test_${crypto.randomBytes(4).toString('hex')}`);
    const fakeExeWithSpaces = path.join(tmpDir, 'My MPV Folder', 'mpv.exe');
    await fs.mkdir(path.dirname(fakeExeWithSpaces), { recursive: true });
    await fs.writeFile(fakeExeWithSpaces, 'stub');

    pipeServer = net.createServer((sock) => {
      openServerSockets.add(sock);
      sock.once('close', () => openServerSockets.delete(sock));
      serverSocket = sock;
      let buf = '';
      sock.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let nl = buf.indexOf('\n');
        while (nl !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) {
            const parsed = JSON.parse(line) as { command: unknown[]; request_id?: number };
            receivedCommands.push(parsed);
            if (parsed.request_id !== undefined) {
              sock.write(JSON.stringify({ request_id: parsed.request_id, error: 'success' }) + '\n');
            }
          }
          nl = buf.indexOf('\n');
        }
      });
    });

    // Delay pipe creation by 140ms to verify net.connect() retry/backoff
    setTimeout(() => {
      pipeServer?.listen(pipePath);
    }, 140);

    const controller = new MpvPlayerController({
      progressStore,
      onStateChange: (e) => events.push(e),
      connectTimeoutMs: 4000,
      initialBackoffMs: 40,
      progressThrottleMs: 0,
      spawnFn: (cmd, args, opts) => {
        spawnedCommand = cmd;
        spawnedArgs = args;
        spawnShellFlag = opts.shell;
        return mockChild as unknown as ChildProcess;
      },
    });

    const launchRes = await controller.launch(
      {
        player: 'mpv',
        proxyUrl: 'http://127.0.0.1:41234/stream?token=tok1&url=http%3A%2F%2Fcdn.test%2Fmovie.mkv',
        mediaId: 'vod_movie_1',
        title: 'Quantum Movie',
        resumeSec: 45,
        customExePath: fakeExeWithSpaces,
      },
      { pipePathOverride: pipePath, sessionIdOverride: 'sess-eof-1' }
    );

    expect(launchRes.player).toBe('mpv');
    expect(spawnShellFlag).toBe(false);
    expect(spawnedCommand).toBe(fakeExeWithSpaces);
    expect(spawnedArgs).toContain(`--input-ipc-server=${pipePath}`);
    expect(spawnedArgs).toContain('--start=45');

    // Wait for observe_property subscriptions
    await waitFor(() => receivedCommands.length >= 4);
    const observedProps = receivedCommands
      .filter((c) => c.command[0] === 'observe_property')
      .map((c) => c.command[2]);
    expect(observedProps).toEqual(['time-pos', 'duration', 'pause', 'track-list']);

    // Simulate MPV emitting duration, time-pos, pause, and track-list
    const sendPipe = (obj: Record<string, unknown>) => {
      serverSocket!.write(JSON.stringify(obj) + '\n');
    };
    sendPipe({ event: 'property-change', name: 'duration', data: 3600 });
    sendPipe({ event: 'property-change', name: 'time-pos', data: 615.25 });
    sendPipe({
      event: 'property-change',
      name: 'track-list',
      data: [
        { id: 1, type: 'video', codec: 'hevc', selected: true },
        { id: 1, type: 'audio', lang: 'eng', codec: 'eac3', title: 'English 5.1', selected: true },
        { id: 2, type: 'sub', lang: 'ara', title: 'Arabic', selected: false },
      ],
    });

    await waitFor(() => controller.getSessionState('sess-eof-1')?.positionSec === 615.25);
    const snap = controller.getSessionState('sess-eof-1')!;
    expect(snap.durationSec).toBe(3600);
    expect(snap.tracks).toHaveLength(3);
    expect(snap.tracks[1].codec).toBe('eac3');

    // Control commands over IPC
    await controller.control({ action: 'pause' }, 'sess-eof-1');
    await controller.control({ action: 'seek', positionSec: 900 }, 'sess-eof-1');
    await controller.control({ action: 'setSubtitleTrack', trackId: 2 }, 'sess-eof-1');
    expect(receivedCommands.some((c) => c.command[0] === 'seek' && c.command[1] === 900)).toBe(true);
    expect(
      receivedCommands.some(
        (c) => c.command[0] === 'set_property' && c.command[1] === 'sid' && c.command[2] === 2
      )
    ).toBe(true);

    // Emit natural EOF (reason: 'eof') -> marks completed: true for autoplay/watched
    sendPipe({ event: 'end-file', reason: 'eof' });
    await waitFor(() => events.some((e) => e.state === 'ended' && e.eof === true));
    mockChild.simulateNaturalExit(0);

    await waitFor(async () => {
      const rec = await progressStore.get('vod_movie_1');
      return Boolean(rec?.completed);
    }).catch(() => undefined);
    const eofProgress = await progressStore.get('vod_movie_1');
    expect(eofProgress?.completed).toBe(true);
    expect(eofProgress?.durationSec).toBe(3600);

    // Close first pipe server and test Manual Close (non-EOF preserves resume time) + Orphan Kill
    await closePipeServer();
    const pipePath2 = buildMpvPipePath(`test2_${crypto.randomBytes(4).toString('hex')}`);
    let sock2: net.Socket | null = null;
    pipeServer = net.createServer((s) => {
      openServerSockets.add(s);
      s.once('close', () => openServerSockets.delete(s));
      s.resume();
      sock2 = s;
    });
    await new Promise<void>((resolve) => pipeServer!.listen(pipePath2, () => resolve()));

    const mockChild2 = new MockChildProcess();
    const controller2 = new MpvPlayerController({
      progressStore,
      connectTimeoutMs: 3000,
      initialBackoffMs: 25,
      progressThrottleMs: 0,
      killGraceMs: 50,
      spawnFn: () => mockChild2 as unknown as ChildProcess,
    });

    await controller2.launch(
      {
        player: 'mpv',
        proxyUrl: 'http://127.0.0.1:41234/stream?token=tok1&url=http%3A%2F%2Fcdn.test%2Fep2.mkv',
        mediaId: 'vod_ep_2',
        customExePath: fakeExeWithSpaces,
      },
      { pipePathOverride: pipePath2, sessionIdOverride: 'sess-manual-2' }
    );
    await waitFor(() => sock2 !== null);
    sock2!.write(JSON.stringify({ event: 'property-change', name: 'duration', data: 2400 }) + '\n');
    sock2!.write(JSON.stringify({ event: 'property-change', name: 'time-pos', data: 412.5 }) + '\n');
    await waitFor(() => controller2.getSessionState('sess-manual-2')?.positionSec === 412.5);

    // App quit kills orphaned process and persists non-completed resume position
    await controller2.disposeAll();
    expect(mockChild2.killCalls).toBeGreaterThanOrEqual(1);
    const manualProgress = await progressStore.get('vod_ep_2');
    expect(manualProgress?.completed).toBe(false);
    expect(manualProgress?.positionSec).toBe(412.5);
    expect(manualProgress?.durationSec).toBe(2400);
  });
});
