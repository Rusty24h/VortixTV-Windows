import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {
  DetectedPlayerInfo,
  ExternalControlCommand,
  ExternalLaunchRequest,
  ExternalLaunchResult,
  ExternalPlaybackStateEvent,
  PlaybackTrack,
  PlayerDetectionSource,
} from '../../src/shared/types/playback';
import type { PlaybackProgressStore } from './progressStore';

export interface VlcDetectionOptions {
  customPath?: string;
  resourcesPath?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  isFile?: (candidatePath: string) => boolean;
}

function defaultIsFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function stripSurroundingQuotes(raw: string): string {
  return String(raw || '').trim().replace(/^["']+|["']+$/g, '').trim();
}

export function detectVlcExecutable(opts: VlcDetectionOptions = {}): DetectedPlayerInfo {
  const isFile = opts.isFile ?? defaultIsFile;
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const resourcesPath =
    opts.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const cwd = opts.cwd ?? process.cwd();
  const exeNames = platform === 'win32' ? ['vlc.exe', 'vlc'] : ['vlc'];

  const candidates: Array<{ filePath: string; source: PlayerDetectionSource }> = [];
  const push = (p: string | undefined, source: PlayerDetectionSource) => {
    const clean = stripSurroundingQuotes(p || '');
    if (clean) candidates.push({ filePath: clean, source });
  };

  // 1. Custom path
  if (opts.customPath) {
    push(opts.customPath, 'custom');
  }

  // 2. Bundled resources/vlc/vlc.exe
  if (resourcesPath) {
    push(path.join(resourcesPath, 'vlc', 'vlc.exe'), 'bundled');
  }
  push(path.join(cwd, 'resources', 'vlc', 'vlc.exe'), 'bundled');

  // 3. PATH
  const pathEnv = env.PATH || env.Path || '';
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of pathEnv.split(sep)) {
    const cleanDir = stripSurroundingQuotes(dir);
    if (!cleanDir) continue;
    for (const name of exeNames) {
      push(path.join(cleanDir, name), 'path');
    }
  }

  // 4. Program Files & LocalAppData
  const progFiles = env.ProgramFiles || 'C:\\Program Files';
  const progFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  push(path.join(progFiles, 'VideoLAN', 'VLC', 'vlc.exe'), 'program-files');
  push(path.join(progFilesX86, 'VideoLAN', 'VLC', 'vlc.exe'), 'program-files');
  if (env.LOCALAPPDATA) {
    push(path.join(env.LOCALAPPDATA, 'Programs', 'VideoLAN', 'VLC', 'vlc.exe'), 'program-files');
  }

  // 5. Scoop & Chocolatey
  const userProfile = env.USERPROFILE || os.homedir();
  if (env.SCOOP) {
    push(path.join(env.SCOOP, 'apps', 'vlc', 'current', 'vlc.exe'), 'scoop');
    push(path.join(env.SCOOP, 'shims', 'vlc.exe'), 'scoop');
  }
  if (userProfile) {
    push(path.join(userProfile, 'scoop', 'apps', 'vlc', 'current', 'vlc.exe'), 'scoop');
    push(path.join(userProfile, 'scoop', 'shims', 'vlc.exe'), 'scoop');
  }
  if (env.ChocolateyInstall) {
    push(path.join(env.ChocolateyInstall, 'bin', 'vlc.exe'), 'chocolatey');
  }
  push('C:\\ProgramData\\chocolatey\\bin\\vlc.exe', 'chocolatey');

  const seen = new Set<string>();
  for (const cand of candidates) {
    const key = platform === 'win32' ? cand.filePath.toLowerCase() : cand.filePath;
    if (seen.has(key)) continue;
    seen.add(key);
    if (isFile(cand.filePath)) {
      return {
        player: 'vlc',
        found: true,
        exePath: cand.filePath,
        source: cand.source,
      };
    }
  }

  return {
    player: 'vlc',
    found: false,
    exePath: null,
    source: 'none',
  };
}

export function allocateEphemeralLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as AddressInfo | null;
      const port = addr?.port || 0;
      srv.close((closeErr) => {
        if (closeErr || !port) {
          reject(closeErr || new Error('Failed to allocate ephemeral port'));
        } else {
          resolve(port);
        }
      });
    });
  });
}

export function buildVlcBasicAuthHeader(password: string): string {
  // VLC HTTP interface authenticates with an empty username and the --http-password
  return `Basic ${Buffer.from(`:${password}`, 'utf8').toString('base64')}`;
}

export function buildVlcArgs(opts: {
  httpPort: number;
  httpPassword: string;
  proxyUrl: string;
  resumeSec?: number;
  title?: string;
  extraArgs?: string[];
}): string[] {
  const args: string[] = [
    '--extraintf=http',
    '--http-host=127.0.0.1',
    `--http-port=${opts.httpPort}`,
    `--http-password=${opts.httpPassword}`,
  ];

  if (typeof opts.resumeSec === 'number' && Number.isFinite(opts.resumeSec) && opts.resumeSec > 0) {
    args.push(`--start-time=${Math.floor(opts.resumeSec)}`);
  }
  if (opts.title && opts.title.trim()) {
    args.push(`--meta-title=${opts.title.trim()}`);
  }
  if (Array.isArray(opts.extraArgs)) {
    for (const raw of opts.extraArgs) {
      const trimmed = String(raw || '').trim();
      if (trimmed) args.push(trimmed);
    }
  }
  args.push(opts.proxyUrl);
  return args;
}

export interface VlcSpawnFn {
  (command: string, args: string[], options: { shell: false; stdio: ['ignore', 'pipe', 'pipe'] }): ChildProcess;
}

export interface VlcControllerOptions {
  progressStore?: PlaybackProgressStore;
  onStateChange?: (event: ExternalPlaybackStateEvent) => void;
  spawnFn?: VlcSpawnFn;
  pollIntervalMs?: number;
  progressThrottleMs?: number;
  killGraceMs?: number;
}

interface ActiveVlcSession {
  sessionId: string;
  httpPort: number;
  httpPassword: string;
  mediaId?: string;
  child: ChildProcess;
  state: ExternalPlaybackStateEvent;
  pollTimer: ReturnType<typeof setInterval> | null;
  polling: boolean;
  sawPlaying: boolean;
  lastPositionRatio: number;
  lastPersistedAt: number;
  ended: boolean;
  disposed: boolean;
}

function forceKillProcessTree(pid: number): void {
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.unref();
    } catch {
      // ignore
    }
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ignore
    }
  }
}

function parseVlcTracks(statusJson: Record<string, unknown>): PlaybackTrack[] {
  const info = statusJson.information as Record<string, unknown> | undefined;
  const category = info?.category as Record<string, unknown> | undefined;
  if (!category || typeof category !== 'object') return [];

  const tracks: PlaybackTrack[] = [];
  for (const [key, val] of Object.entries(category)) {
    if (!/^Stream\s+\d+$/i.test(key) || !val || typeof val !== 'object') continue;
    const streamObj = val as Record<string, unknown>;
    const rawType = String(streamObj.Type || '').toLowerCase();
    const type: PlaybackTrack['type'] | null =
      rawType === 'audio' ? 'audio' : rawType === 'subtitle' ? 'sub' : rawType === 'video' ? 'video' : null;
    if (!type) continue;
    const idMatch = key.match(/\d+/);
    const id = idMatch ? Number(idMatch[0]) : key;
    tracks.push({
      id,
      type,
      lang: typeof streamObj.Language === 'string' ? streamObj.Language : undefined,
      title: typeof streamObj.Description === 'string' ? streamObj.Description : undefined,
      codec: typeof streamObj.Codec === 'string' ? streamObj.Codec : undefined,
      selected: false,
    });
  }
  return tracks;
}

export class VlcPlayerController {
  private readonly progressStore?: PlaybackProgressStore;
  private readonly onStateChange?: (event: ExternalPlaybackStateEvent) => void;
  private readonly spawnFn: VlcSpawnFn;
  private readonly pollIntervalMs: number;
  private readonly progressThrottleMs: number;
  private readonly killGraceMs: number;

  private readonly sessions = new Map<string, ActiveVlcSession>();
  private latestSessionId: string | null = null;

  constructor(opts: VlcControllerOptions = {}) {
    this.progressStore = opts.progressStore;
    this.onStateChange = opts.onStateChange;
    this.spawnFn =
      opts.spawnFn ??
      ((command, args, spawnOpts) =>
        spawn(command, args, {
          shell: spawnOpts.shell,
          stdio: spawnOpts.stdio,
          windowsHide: false,
        }));
    this.pollIntervalMs = opts.pollIntervalMs ?? 1200;
    this.progressThrottleMs = opts.progressThrottleMs ?? 5000;
    this.killGraceMs = opts.killGraceMs ?? 700;
  }

  public detect(opts?: VlcDetectionOptions): DetectedPlayerInfo {
    return detectVlcExecutable(opts);
  }

  public getSessionState(sessionId?: string): ExternalPlaybackStateEvent | null {
    const id = sessionId || this.latestSessionId;
    if (!id) return null;
    const s = this.sessions.get(id);
    return s ? { ...s.state, tracks: s.state.tracks.slice() } : null;
  }

  public hasActiveSessions(): boolean {
    return this.sessions.size > 0;
  }

  public async launch(
    req: ExternalLaunchRequest,
    opts?: { httpPortOverride?: number; httpPasswordOverride?: string; sessionIdOverride?: string }
  ): Promise<ExternalLaunchResult> {
    const detected = this.detect({ customPath: req.customExePath });
    if (!detected.found || !detected.exePath) {
      throw new Error('VLC executable (vlc.exe) not found. Configure a custom path in Settings.');
    }

    if (this.sessions.size > 0) {
      await this.disposeAll();
    }

    const sessionId = opts?.sessionIdOverride || crypto.randomUUID().slice(0, 12);
    const httpPort = opts?.httpPortOverride ?? (await allocateEphemeralLoopbackPort());
    const httpPassword = opts?.httpPasswordOverride ?? crypto.randomBytes(16).toString('hex');

    const args = buildVlcArgs({
      httpPort,
      httpPassword,
      proxyUrl: req.proxyUrl,
      resumeSec: req.resumeSec,
      title: req.title,
      extraArgs: req.extraArgs,
    });

    const child = this.spawnFn(detected.exePath, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const initialState: ExternalPlaybackStateEvent = {
      sessionId,
      player: 'vlc',
      mediaId: req.mediaId,
      state: 'starting',
      positionSec: Math.max(0, req.resumeSec || 0),
      durationSec: 0,
      paused: false,
      tracks: [],
      eof: false,
      updatedAt: Date.now(),
    };

    const session: ActiveVlcSession = {
      sessionId,
      httpPort,
      httpPassword,
      mediaId: req.mediaId,
      child,
      state: initialState,
      pollTimer: null,
      polling: false,
      sawPlaying: false,
      lastPositionRatio: 0,
      lastPersistedAt: 0,
      ended: false,
      disposed: false,
    };

    this.sessions.set(sessionId, session);
    this.latestSessionId = sessionId;
    this.emitState(session);

    child.once('error', (err) => {
      session.state.state = 'error';
      session.state.endReason = 'error';
      session.state.error = err.message;
      session.state.updatedAt = Date.now();
      this.emitState(session);
      this.cleanupSession(session);
    });

    child.once('exit', () => {
      if (!session.ended) {
        session.ended = true;
        session.state.eof = false;
        session.state.endReason = 'manual';
        session.state.state = 'closed';
        session.state.updatedAt = Date.now();
        void this.persistProgress(session, false, true);
        this.emitState(session);
      }
      this.cleanupSession(session);
    });

    session.pollTimer = setInterval(() => {
      void this.pollStatus(session);
    }, this.pollIntervalMs);
    void this.pollStatus(session);

    return {
      sessionId,
      player: 'vlc',
      pid: typeof child.pid === 'number' ? child.pid : null,
      exePath: detected.exePath,
    };
  }

  private requestVlcStatus(
    session: ActiveVlcSession,
    query?: string
  ): Promise<Record<string, unknown>> {
    const reqPath = query ? `/requests/status.json?${query}` : '/requests/status.json';
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: session.httpPort,
          path: reqPath,
          method: 'GET',
          headers: {
            Authorization: buildVlcBasicAuthHeader(session.httpPassword),
            Accept: 'application/json',
          },
          timeout: 2500,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer | string) =>
            chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
          );
          res.on('end', () => {
            if ((res.statusCode || 500) >= 400) {
              reject(new Error(`VLC HTTP ${res.statusCode}`));
              return;
            }
            try {
              const json = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
                string,
                unknown
              >;
              resolve(json);
            } catch {
              reject(new Error('Invalid VLC status JSON'));
            }
          });
          res.on('error', reject);
        }
      );
      req.once('timeout', () => req.destroy(new Error('VLC status poll timed out')));
      req.once('error', reject);
      req.end();
    });
  }

  private async pollStatus(session: ActiveVlcSession): Promise<void> {
    if (session.disposed || session.polling || session.ended) return;
    session.polling = true;
    try {
      const status = await this.requestVlcStatus(session);
      if (session.disposed || session.ended) return;

      const rawState = String(status.state || '').toLowerCase();
      const timeSec = typeof status.time === 'number' && Number.isFinite(status.time) ? status.time : session.state.positionSec;
      const lengthSec =
        typeof status.length === 'number' && Number.isFinite(status.length) && status.length > 0
          ? status.length
          : session.state.durationSec;
      const posRatio =
        typeof status.position === 'number' && Number.isFinite(status.position)
          ? status.position
          : session.lastPositionRatio;

      if (rawState === 'playing' || rawState === 'paused') {
        session.sawPlaying = true;
        session.state.positionSec = Math.max(0, timeSec);
        session.state.durationSec = Math.max(0, lengthSec);
        session.lastPositionRatio = posRatio;
        session.state.paused = rawState === 'paused';
        session.state.state = rawState;
        const tracks = parseVlcTracks(status);
        if (tracks.length > 0) {
          session.state.tracks = tracks;
        }
        session.state.updatedAt = Date.now();
        await this.persistProgress(session, false, rawState === 'paused');
        this.emitState(session);
      } else if (rawState === 'stopped' && session.sawPlaying) {
        const reachedEnd =
          (session.state.durationSec > 0 &&
            session.state.positionSec >= session.state.durationSec - 3) ||
          session.lastPositionRatio >= 0.98;

        session.ended = true;
        session.state.eof = reachedEnd;
        session.state.endReason = reachedEnd ? 'eof' : 'manual';
        session.state.state = reachedEnd ? 'ended' : 'closed';
        if (reachedEnd && session.state.durationSec > 0) {
          session.state.positionSec = session.state.durationSec;
        }
        session.state.updatedAt = Date.now();
        await this.persistProgress(session, reachedEnd, true);
        this.emitState(session);
      }
    } catch {
      // VLC may still be booting its HTTP interface; ignore transient poll errors
    } finally {
      session.polling = false;
    }
  }

  public async control(command: ExternalControlCommand, sessionId?: string): Promise<boolean> {
    const id = sessionId || this.latestSessionId;
    const session = id ? this.sessions.get(id) : undefined;
    if (!session) return false;

    switch (command.action) {
      case 'pause':
        await this.requestVlcStatus(session, 'command=pl_forcepause');
        return true;
      case 'resume':
        await this.requestVlcStatus(session, 'command=pl_forceresume');
        return true;
      case 'togglePause':
        await this.requestVlcStatus(session, 'command=pl_pause');
        return true;
      case 'seek':
        await this.requestVlcStatus(
          session,
          `command=seek&val=${encodeURIComponent(String(Math.max(0, Math.round(command.positionSec))))}`
        );
        return true;
      case 'seekBy': {
        const rounded = Math.round(command.deltaSec);
        const signed = rounded >= 0 ? `+${rounded}` : `${rounded}`;
        await this.requestVlcStatus(session, `command=seek&val=${encodeURIComponent(signed)}`);
        return true;
      }
      case 'setVolume': {
        // VLC HTTP volume scale is 0..256 for 0..100%
        const vlcVol = Math.round((Math.max(0, Math.min(100, command.volume)) / 100) * 256);
        await this.requestVlcStatus(session, `command=volume&val=${vlcVol}`);
        return true;
      }
      case 'setAudioTrack':
        await this.requestVlcStatus(
          session,
          `command=audio_track&val=${encodeURIComponent(String(command.trackId))}`
        );
        return true;
      case 'setSubtitleTrack':
        await this.requestVlcStatus(
          session,
          `command=subtitle_track&val=${encodeURIComponent(
            command.trackId === 'no' ? '-1' : String(command.trackId)
          )}`
        );
        return true;
      case 'stop':
        await this.stopSession(session.sessionId);
        return true;
    }
  }

  public async stopSession(sessionId?: string): Promise<void> {
    const id = sessionId || this.latestSessionId;
    if (!id) return;
    const session = this.sessions.get(id);
    if (!session) return;

    session.disposed = true;
    if (session.pollTimer) {
      clearInterval(session.pollTimer);
      session.pollTimer = null;
    }

    if (!session.ended) {
      session.ended = true;
      session.state.eof = false;
      session.state.endReason = 'manual';
      session.state.state = 'closed';
      session.state.updatedAt = Date.now();
      await this.persistProgress(session, false, true);
      this.emitState(session);
    }

    await this.requestVlcStatus(session, 'command=pl_stop').catch(() => undefined);

    const child = session.child;
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill();
      } catch {
        // ignore
      }
      await Promise.race([
        new Promise<void>((resolve) => child.once('exit', () => resolve())),
        new Promise<void>((resolve) => setTimeout(resolve, this.killGraceMs)),
      ]);
      if (child.exitCode === null && typeof child.pid === 'number') {
        forceKillProcessTree(child.pid);
      }
    }

    this.cleanupSession(session);
  }

  public async disposeAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.allSettled(ids.map((id) => this.stopSession(id)));
  }

  private cleanupSession(session: ActiveVlcSession): void {
    session.disposed = true;
    if (session.pollTimer) {
      clearInterval(session.pollTimer);
      session.pollTimer = null;
    }
    this.sessions.delete(session.sessionId);
    if (this.latestSessionId === session.sessionId) {
      this.latestSessionId = null;
    }
  }

  private async persistProgress(
    session: ActiveVlcSession,
    completed: boolean,
    force: boolean
  ): Promise<void> {
    if (!this.progressStore || !session.mediaId) return;
    const now = Date.now();
    if (!force && now - session.lastPersistedAt < this.progressThrottleMs) {
      return;
    }
    session.lastPersistedAt = now;
    try {
      await this.progressStore.save({
        mediaId: session.mediaId,
        positionSec: completed ? 0 : session.state.positionSec,
        durationSec: session.state.durationSec,
        completed,
        player: 'vlc',
      });
    } catch {
      // ignore
    }
  }

  private emitState(session: ActiveVlcSession): void {
    if (!this.onStateChange) return;
    this.onStateChange({
      ...session.state,
      tracks: session.state.tracks.slice(),
    });
  }
}
