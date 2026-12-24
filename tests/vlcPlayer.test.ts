import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PlaybackProgressStore } from '../electron/services/progressStore';
import {
  buildVlcArgs,
  buildVlcBasicAuthHeader,
  detectVlcExecutable,
  VlcPlayerController,
} from '../electron/services/vlcPlayer';
import type { ExternalPlaybackStateEvent } from '../src/shared/types/playback';

class MockVlcProcess extends EventEmitter {
  public pid = 51515;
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
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Timed out waiting for VLC condition');
}

describe('VlcPlayerController — Windows detection & mock HTTP Basic Auth polling', () => {
  let tmpDir: string;
  let server: http.Server | null = null;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-vlc-'));
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('auto-detects vlc.exe in Program Files and builds HTTP interface CLI arguments cleanly', () => {
    const progVlc = 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe';
    expect(
      detectVlcExecutable({
        platform: 'win32',
        env: { PATH: '', ProgramFiles: 'C:\\Program Files' },
        isFile: (p) => p === progVlc,
      })
    ).toEqual({
      player: 'vlc',
      found: true,
      exePath: progVlc,
      source: 'program-files',
    });

    expect(buildVlcBasicAuthHeader('secretPass')).toBe(
      `Basic ${Buffer.from(':secretPass', 'utf8').toString('base64')}`
    );

    const args = buildVlcArgs({
      httpPort: 54321,
      httpPassword: 'rnd-password',
      proxyUrl: 'http://127.0.0.1:41234/stream?token=t&url=http%3A%2F%2Ftv.test%2Fch.ts',
      resumeSec: 300,
      title: 'Action Movie',
    });
    expect(args).toContain('--extraintf=http');
    expect(args).toContain('--http-host=127.0.0.1');
    expect(args).toContain('--http-port=54321');
    expect(args).toContain('--http-password=rnd-password');
    expect(args).toContain('--start-time=300');
    expect(args).toContain('--meta-title=Action Movie');
  });

  it('polls /requests/status.json with Basic Auth, sends control commands, and tracks resume & EOF', async () => {
    const progressStore = new PlaybackProgressStore(tmpDir);
    const events: ExternalPlaybackStateEvent[] = [];
    const expectedPassword = 'vlc_test_password_99';
    const expectedAuth = buildVlcBasicAuthHeader(expectedPassword);
    const receivedQueries: string[] = [];

    let vlcState = 'playing';
    let vlcTime = 180;
    const vlcLength = 1200;
    let vlcPosition = 0.15;

    server = http.createServer((req, res) => {
      if (req.headers.authorization !== expectedAuth) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="VLC stream"' });
        res.end('Unauthorized');
        return;
      }
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname !== '/requests/status.json') {
        res.writeHead(404);
        res.end();
        return;
      }
      if (u.search) {
        receivedQueries.push(u.search);
        const cmd = u.searchParams.get('command');
        if (cmd === 'pl_forcepause') vlcState = 'paused';
        else if (cmd === 'pl_forceresume') vlcState = 'playing';
        else if (cmd === 'seek') {
          const val = u.searchParams.get('val') || '0';
          if (val.startsWith('+') || val.startsWith('-')) {
            vlcTime = Math.max(0, vlcTime + Number(val));
          } else {
            vlcTime = Number(val);
          }
          vlcPosition = vlcTime / vlcLength;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          state: vlcState,
          time: vlcTime,
          length: vlcLength,
          position: vlcPosition,
          volume: 256,
          information: {
            category: {
              'Stream 0': { Type: 'Video', Codec: 'HEVC' },
              'Stream 1': { Type: 'Audio', Language: 'English', Codec: 'A52 Audio (aka AC3)' },
            },
          },
        })
      );
    });

    let port = 0;
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(0, '127.0.0.1', () => {
        port = (server!.address() as AddressInfo).port;
        resolve();
      });
    });

    const fakeVlcExe = path.join(tmpDir, 'VideoLAN', 'VLC', 'vlc.exe');
    await fs.mkdir(path.dirname(fakeVlcExe), { recursive: true });
    await fs.writeFile(fakeVlcExe, 'stub');

    const mockChild = new MockVlcProcess();
    let spawnShell: boolean | undefined;
    let spawnArgs: string[] = [];

    const controller = new VlcPlayerController({
      progressStore,
      onStateChange: (e) => events.push(e),
      pollIntervalMs: 40,
      progressThrottleMs: 0,
      killGraceMs: 50,
      spawnFn: (_cmd, args, opts) => {
        spawnShell = opts.shell;
        spawnArgs = args;
        return mockChild as unknown as ChildProcess;
      },
    });

    await controller.launch(
      {
        player: 'vlc',
        proxyUrl: 'http://127.0.0.1:41234/stream?token=t1&url=http%3A%2F%2Fcdn.test%2Ffilm.mkv',
        mediaId: 'vod_vlc_1',
        resumeSec: 180,
        customExePath: fakeVlcExe,
      },
      { httpPortOverride: port, httpPasswordOverride: expectedPassword, sessionIdOverride: 'vlc-1' }
    );

    expect(spawnShell).toBe(false);
    expect(spawnArgs).toContain(`--http-port=${port}`);
    expect(spawnArgs).toContain(`--http-password=${expectedPassword}`);
    expect(spawnArgs).toContain('--start-time=180');

    // Wait for status poll
    await waitFor(() => controller.getSessionState('vlc-1')?.durationSec === 1200);
    const snap = controller.getSessionState('vlc-1')!;
    expect(snap.positionSec).toBe(180);
    expect(snap.tracks).toHaveLength(2);
    expect(snap.tracks[1].codec).toContain('AC3');

    // Control via HTTP Basic Auth
    await controller.control({ action: 'pause' }, 'vlc-1');
    await controller.control({ action: 'seek', positionSec: 540 }, 'vlc-1');
    await controller.control({ action: 'setVolume', volume: 50 }, 'vlc-1');

    expect(receivedQueries).toContain('?command=pl_forcepause');
    expect(receivedQueries).toContain('?command=seek&val=540');
    expect(receivedQueries).toContain('?command=volume&val=128');

    await waitFor(() => controller.getSessionState('vlc-1')?.positionSec === 540);
    const midProgress = await progressStore.get('vod_vlc_1');
    expect(midProgress?.positionSec).toBe(540);
    expect(midProgress?.completed).toBe(false);

    // Simulate reaching end-of-file (stopped at end)
    vlcTime = 1199;
    vlcPosition = 0.999;
    vlcState = 'playing';
    await waitFor(() => controller.getSessionState('vlc-1')?.positionSec === 1199);
    vlcState = 'stopped';

    await waitFor(() => events.some((e) => e.state === 'ended' && e.eof === true));
    const endProgress = await progressStore.get('vod_vlc_1');
    expect(endProgress?.completed).toBe(true);

    // Ensure disposeAll kills process cleanly
    await controller.disposeAll();
    expect(mockChild.killCalls).toBeGreaterThanOrEqual(1);
  });
});
