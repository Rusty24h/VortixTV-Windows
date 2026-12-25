import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type {
  DetectedPlayerInfo,
  ExternalControlCommand,
  ExternalEndReason,
  ExternalLaunchRequest,
  ExternalLaunchResult,
  ExternalPlaybackStateEvent,
  PlaybackTrack,
  PlayerDetectionSource,
} from '../../src/shared/types/playback';
import type { PlaybackProgressStore } from './progressStore';

export interface MpvDetectionOptions {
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

export function detectMpvExecutable(opts: MpvDetectionOptions = {}): DetectedPlayerInfo {
  const isFile = opts.isFile ?? defaultIsFile;
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const resourcesPath = opts.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const cwd = opts.cwd ?? process.cwd();
  const exeNames = platform === 'win32' ? ['mpv.exe', 'mpv.com', 'mpv'] : ['mpv'];

  const candidates: Array<{ filePath: string; source: PlayerDetectionSource }> = [];
  const push = (p: string | undefined, source: PlayerDetectionSource) => {
    const clean = stripSurroundingQuotes(p || '');
    if (clean) candidates.push({ filePath: clean, source });
  };

  // 1. Custom user path
  if (opts.customPath) {
    push(opts.customPath, 'custom');
  }

  // 2. Bundled resources/mpv/mpv.exe
  if (resourcesPath) {
    push(path.join(resourcesPath, 'mpv', 'mpv.exe'), 'bundled');
  }
  push(path.join(cwd, 'resources', 'mpv', 'mpv.exe'), 'bundled');

  // 3. PATH lookup
  const pathEnv = env.PATH || env.Path || '';
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of pathEnv.split(sep)) {
    const cleanDir = stripSurroundingQuotes(dir);
    if (!cleanDir) continue;
    for (const name of exeNames) {
      push(path.join(cleanDir, name), 'path');
    }
  }

  // 4. Scoop
  const userProfile = env.USERPROFILE || os.homedir();
  if (env.SCOOP) {
    push(path.join(env.SCOOP, 'apps', 'mpv', 'current', 'mpv.exe'), 'scoop');
    push(path.join(env.SCOOP, 'shims', 'mpv.exe'), 'scoop');
  }
  if (userProfile) {
    push(path.join(userProfile, 'scoop', 'apps', 'mpv', 'current', 'mpv.exe'), 'scoop');
    push(path.join(userProfile, 'scoop', 'shims', 'mpv.exe'), 'scoop');
  }
  push('C:\\ProgramData\\scoop\\apps\\mpv\\current\\mpv.exe', 'scoop');

  // 5. Chocolatey
  if (env.ChocolateyInstall) {
    push(path.join(env.ChocolateyInstall, 'bin', 'mpv.exe'), 'chocolatey');
    push(path.join(env.ChocolateyInstall, 'lib', 'mpvio.install', 'tools', 'mpv.exe'), 'chocolatey');
  }
  push('C:\\ProgramData\\chocolatey\\bin\\mpv.exe', 'chocolatey');
  push('C:\\ProgramData\\chocolatey\\lib\\mpvio.install\\tools\\mpv.exe', 'chocolatey');

  // 6. Program Files & LocalAppData
  const progFiles = env.ProgramFiles || 'C:\\Program Files';
  const progFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  push(path.join(progFiles, 'mpv', 'mpv.exe'), 'program-files');
  push(path.join(progFilesX86, 'mpv', 'mpv.exe'), 'program-files');
  if (env.LOCALAPPDATA) {
    push(path.join(env.LOCALAPPDATA, 'Programs', 'mpv', 'mpv.exe'), 'program-files');
  }

  const seen = new Set<string>();
  for (const cand of candidates) {
    const key = platform === 'win32' ? cand.filePath.toLowerCase() : cand.filePath;
    if (seen.has(key)) continue;
    seen.add(key);
    if (isFile(cand.filePath)) {
      return {
        player: 'mpv',
        found: true,
        exePath: cand.filePath,
        source: cand.source,
      };
    }
  }

  return {
    player: 'mpv',
    found: false,
    exePath: null,
    source: 'none',
  };
}

export function buildMpvPipePath(sessionId: string, platform: NodeJS.Platform = process.platform): string {
  const safeId = String(sessionId || crypto.randomUUID()).replace(/[^A-Za-z0-9_-]/g, '');
  if (platform === 'win32') {
    return `\\\\.\\pipe\\vortix-mpv-${safeId}`;
  }
  return path.join(os.tmpdir(), `vortix-mpv-${safeId}.sock`);
}

export function buildMpvArgs(opts: {
  pipePath: string;
  proxyUrl: string;
  resumeSec?: number;
  title?: string;
  extraArgs?: string[];
}): string[] {
  const args: string[] = [
    `--input-ipc-server=${opts.pipePath}`,
    '--force-window=yes',
    '--volume-max=200',
    '--ytdl=no',
    '--hwdec=auto-safe',
  ];

  if (typeof opts.resumeSec === 'number' && Number.isFinite(opts.resumeSec) && opts.resumeSec > 0) {
    args.push(`--start=${Math.round(opts.resumeSec * 100) / 100}`);
  }
  if (opts.title && opts.title.trim()) {
    args.push(`--force-media-title=${opts.title.trim()}`);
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

function parseMpvTrackList(rawList: unknown): PlaybackTrack[] {
  if (!Array.isArray(rawList)) return [];
  const out: PlaybackTrack[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rawType = String(row.type || '');
    if (rawType !== 'audio' && rawType !== 'sub' && rawType !== 'video') continue;
    const id = row.id;
    if (typeof id !== 'number' && typeof id !== 'string') continue;
    out.push({
      id,
      type: rawType,
      title: typeof row.title === 'string' && row.title ? row.title : undefined,
      lang: typeof row.lang === 'string' && row.lang ? row.lang : undefined,
      codec: typeof row.codec === 'string' && row.codec ? row.codec : undefined,
      selected: Boolean(row.selected),
      external: Boolean(row.external),
    });
  }
  return out;
}

export interface MpvSpawnFn {
  (command: string, args: string[], options: { shell: false; stdio: ['ignore', 'pipe', 'pipe'] }): ChildProcess;
}

export interface MpvControllerOptions {
  progressStore?: PlaybackProgressStore;
  onStateChange?: (event: ExternalPlaybackStateEvent) => void;
  spawnFn?: MpvSpawnFn;
  connectTimeoutMs?: number;
  initialBackoffMs?: number;
  progressThrottleMs?: number;
  killGraceMs?: number;
}

interface ActiveMpvSession {
  sessionId: string;
  pipePath: string;
  mediaId?: string;
  child: ChildProcess;
  socket: net.Socket | null;
  state: ExternalPlaybackStateEvent;
  lastPersistedAt: number;
  endedByEvent: boolean;
  disposed: boolean;
  nextRequestId: number;
  pendingCommands: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>;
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

export class MpvPlayerController {
  private readonly progressStore?: PlaybackProgressStore;
  private readonly onStateChange?: (event: ExternalPlaybackStateEvent) => void;
  private readonly spawnFn: MpvSpawnFn;
  private readonly connectTimeoutMs: number;
  private readonly initialBackoffMs: number;
  private readonly progressThrottleMs: number;
  private readonly killGraceMs: number;

  private readonly sessions = new Map<string, ActiveMpvSession>();
  private latestSessionId: string | null = null;

  constructor(opts: MpvControllerOptions = {}) {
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
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 8000;
    this.initialBackoffMs = opts.initialBackoffMs ?? 60;
    this.progressThrottleMs = opts.progressThrottleMs ?? 5000;
    this.killGraceMs = opts.killGraceMs ?? 700;
  }

  public detect(opts?: Omit<MpvDetectionOptions, 'customPath'> & { customPath?: string }): DetectedPlayerInfo {
    return detectMpvExecutable(opts);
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
    opts?: { pipePathOverride?: string; sessionIdOverride?: string }
  ): Promise<ExternalLaunchResult> {
    const detected = this.detect({ customPath: req.customExePath });
    if (!detected.found || !detected.exePath) {
      throw new Error('MPV executable (mpv.exe) not found. Configure a custom path in Settings.');
    }

    // Stop any previous active MPV session to avoid lingering background windows
    if (this.sessions.size > 0) {
      await this.disposeAll();
    }

    const sessionId = opts?.sessionIdOverride || crypto.randomUUID().slice(0, 12);
    const pipePath = opts?.pipePathOverride || buildMpvPipePath(sessionId);
    const args = buildMpvArgs({
      pipePath,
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
      player: 'mpv',
      mediaId: req.mediaId,
      state: 'starting',
      positionSec: Math.max(0, req.resumeSec || 0),
      durationSec: 0,
      paused: false,
      tracks: [],
      eof: false,
      updatedAt: Date.now(),
    };

    const session: ActiveMpvSession = {
      sessionId,
      pipePath,
      mediaId: req.mediaId,
      child,
      socket: null,
      state: initialState,
      lastPersistedAt: 0,
      endedByEvent: false,
      disposed: false,
      nextRequestId: 100,
      pendingCommands: new Map(),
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
      if (!session.endedByEvent) {
        session.state.eof = false;
        session.state.endReason = 'manual';
        session.state.state = 'closed';
        session.state.updatedAt = Date.now();
        void this.persistProgress(session, false, true);
        this.emitState(session);
      }
      this.cleanupSession(session);
    });

    // Connect asynchronously via net.connect() with retry/backoff
    try {
      const socket = await this.connectPipeWithBackoff(session);
      if (!session.disposed) {
        this.attachIpcSocket(session, socket);
      } else {
        socket.destroy();
      }
    } catch (err) {
      if (!session.disposed && session.state.state === 'starting') {
        session.state.error = (err as Error).message;
        session.state.updatedAt = Date.now();
        this.emitState(session);
      }
    }

    return {
      sessionId,
      player: 'mpv',
      pid: typeof child.pid === 'number' ? child.pid : null,
      exePath: detected.exePath,
    };
  }

  private async connectPipeWithBackoff(session: ActiveMpvSession): Promise<net.Socket> {
    const deadline = Date.now() + this.connectTimeoutMs;
    let delayMs = this.initialBackoffMs;
    let lastError: Error = new Error(`Timed out connecting to MPV IPC pipe ${session.pipePath}`);

    while (Date.now() < deadline) {
      if (session.disposed || session.child.exitCode !== null) {
        throw new Error('MPV process exited before IPC pipe became ready');
      }
      try {
        const socket = await new Promise<net.Socket>((resolve, reject) => {
          const sock = net.connect(session.pipePath);
          const onConnect = () => {
            sock.removeListener('error', onError);
            resolve(sock);
          };
          const onError = (err: Error) => {
            sock.removeListener('connect', onConnect);
            sock.destroy();
            reject(err);
          };
          sock.once('connect', onConnect);
          sock.once('error', onError);
        });
        return socket;
      } catch (err) {
        lastError = err as Error;
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await new Promise((r) => setTimeout(r, Math.min(delayMs, remaining)));
        delayMs = Math.min(250, Math.round(delayMs * 1.5));
      }
    }
    throw lastError;
  }

  private attachIpcSocket(session: ActiveMpvSession, socket: net.Socket): void {
    session.socket = socket;
    if (session.state.state === 'starting') {
      session.state.state = 'playing';
      session.state.updatedAt = Date.now();
      this.emitState(session);
    }

    let buffer = '';
    socket.on('data', (chunk: Buffer | string) => {
      buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk;
      let nl = buffer.indexOf('\n');
      while (nl !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          this.handleIpcMessage(session, line);
        }
        nl = buffer.indexOf('\n');
      }
    });

    socket.on('error', () => {
      // Pipe disconnect handled on close / child exit
    });

    socket.on('close', () => {
      for (const pending of session.pendingCommands.values()) {
        pending.reject(new Error('MPV IPC socket closed'));
      }
      session.pendingCommands.clear();
      if (session.socket === socket) {
        session.socket = null;
      }
    });

    // Observe core playback properties
    this.writeRawCommand(session, ['observe_property', 1, 'time-pos']);
    this.writeRawCommand(session, ['observe_property', 2, 'duration']);
    this.writeRawCommand(session, ['observe_property', 3, 'pause']);
    this.writeRawCommand(session, ['observe_property', 4, 'track-list']);
  }

  private handleIpcMessage(session: ActiveMpvSession, rawLine: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(rawLine) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof msg.request_id === 'number' && session.pendingCommands.has(msg.request_id)) {
      const pending = session.pendingCommands.get(msg.request_id)!;
      session.pendingCommands.delete(msg.request_id);
      if (msg.error === 'success' || msg.error === undefined) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(String(msg.error)));
      }
      return;
    }

    const event = typeof msg.event === 'string' ? msg.event : '';
    if (event === 'property-change') {
      const propName = String(msg.name || '');
      const val = msg.data;
      let changed = false;

      if (propName === 'time-pos' && typeof val === 'number' && Number.isFinite(val)) {
        session.state.positionSec = Math.max(0, val);
        changed = true;
        void this.persistProgress(session, false, false);
      } else if (propName === 'duration' && typeof val === 'number' && Number.isFinite(val)) {
        session.state.durationSec = Math.max(0, val);
        changed = true;
      } else if (propName === 'pause' && typeof val === 'boolean') {
        session.state.paused = val;
        if (session.state.state !== 'ended' && session.state.state !== 'closed') {
          session.state.state = val ? 'paused' : 'playing';
        }
        changed = true;
        if (val) {
          void this.persistProgress(session, false, true);
        }
      } else if (propName === 'track-list') {
        session.state.tracks = parseMpvTrackList(val);
        changed = true;
      }

      if (changed) {
        session.state.updatedAt = Date.now();
        this.emitState(session);
      }
      return;
    }

    if (event === 'end-file') {
      const reasonRaw = String(msg.reason || 'unknown').toLowerCase();
      session.endedByEvent = true;

      let endReason: ExternalEndReason = 'unknown';
      if (reasonRaw === 'eof') {
        endReason = 'eof';
        session.state.eof = true;
        session.state.state = 'ended';
        if (session.state.durationSec > 0) {
          session.state.positionSec = session.state.durationSec;
        }
        void this.persistProgress(session, true, true);
      } else if (reasonRaw === 'stop' || reasonRaw === 'quit') {
        endReason = 'manual';
        session.state.eof = false;
        session.state.state = 'closed';
        void this.persistProgress(session, false, true);
      } else if (reasonRaw === 'error') {
        endReason = 'error';
        session.state.eof = false;
        session.state.state = 'error';
        session.state.error = String(msg.file_error || 'MPV playback failed');
        void this.persistProgress(session, false, true);
      } else {
        endReason = 'unknown';
        session.state.eof = false;
        session.state.state = 'closed';
        void this.persistProgress(session, false, true);
      }

      session.state.endReason = endReason;
      session.state.updatedAt = Date.now();
      this.emitState(session);
    }
  }

  private writeRawCommand(session: ActiveMpvSession, command: unknown[], requestId?: number): boolean {
    if (!session.socket || session.socket.destroyed) return false;
    const payload: Record<string, unknown> = { command };
    if (requestId !== undefined) {
      payload.request_id = requestId;
    }
    try {
      session.socket.write(`${JSON.stringify(payload)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  public sendCommand(sessionId: string | undefined, command: unknown[]): Promise<unknown> {
    const id = sessionId || this.latestSessionId;
    const session = id ? this.sessions.get(id) : undefined;
    if (!session || !session.socket || session.socket.destroyed) {
      return Promise.reject(new Error('No connected MPV session'));
    }
    const reqId = session.nextRequestId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pendingCommands.delete(reqId);
        reject(new Error('MPV IPC command timed out'));
      }, 2500);

      session.pendingCommands.set(reqId, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });

      if (!this.writeRawCommand(session, command, reqId)) {
        clearTimeout(timer);
        session.pendingCommands.delete(reqId);
        reject(new Error('Failed to write MPV IPC command'));
      }
    });
  }

  public async control(
    command: ExternalControlCommand,
    sessionId?: string
  ): Promise<boolean> {
    const id = sessionId || this.latestSessionId;
    const session = id ? this.sessions.get(id) : undefined;
    if (!session) return false;

    switch (command.action) {
      case 'pause':
        await this.sendCommand(session.sessionId, ['set_property', 'pause', true]);
        return true;
      case 'resume':
        await this.sendCommand(session.sessionId, ['set_property', 'pause', false]);
        return true;
      case 'togglePause':
        await this.sendCommand(session.sessionId, ['cycle', 'pause']);
        return true;
      case 'seek':
        await this.sendCommand(session.sessionId, ['seek', command.positionSec, 'absolute']);
        return true;
      case 'seekBy':
        await this.sendCommand(session.sessionId, ['seek', command.deltaSec, 'relative']);
        return true;
      case 'setVolume':
        await this.sendCommand(session.sessionId, [
          'set_property',
          'volume',
          Math.max(0, Math.min(200, command.volume)),
        ]);
        return true;
      case 'setAudioTrack':
        await this.sendCommand(session.sessionId, ['set_property', 'aid', command.trackId]);
        return true;
      case 'setSubtitleTrack':
        await this.sendCommand(session.sessionId, ['set_property', 'sid', command.trackId]);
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
    if (!session.endedByEvent) {
      session.endedByEvent = true;
      session.state.eof = false;
      session.state.endReason = 'manual';
      session.state.state = 'closed';
      session.state.updatedAt = Date.now();
      await this.persistProgress(session, false, true);
      this.emitState(session);
    }

    this.writeRawCommand(session, ['quit']);
    if (session.socket && !session.socket.destroyed) {
      session.socket.end();
    }

    const child = session.child;
    if (child.exitCode === null && !child.killed) {
      await Promise.race([
        new Promise<void>((resolve) => child.once('exit', () => resolve())),
        new Promise<void>((resolve) => setTimeout(resolve, this.killGraceMs)),
      ]);
      if (child.exitCode === null) {
        try {
          child.kill();
        } catch {
          // ignore
        }
        if (typeof child.pid === 'number' && child.exitCode === null) {
          forceKillProcessTree(child.pid);
        }
      }
    }

    this.cleanupSession(session);
  }

  public async disposeAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.allSettled(ids.map((id) => this.stopSession(id)));
  }

  private cleanupSession(session: ActiveMpvSession): void {
    session.disposed = true;
    if (session.socket && !session.socket.destroyed) {
      session.socket.destroy();
    }
    session.socket = null;
    this.sessions.delete(session.sessionId);
    if (this.latestSessionId === session.sessionId) {
      this.latestSessionId = null;
    }
  }

  private async persistProgress(
    session: ActiveMpvSession,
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
        player: 'mpv',
      });
    } catch {
      // ignore persistence failure
    }
  }

  private emitState(session: ActiveMpvSession): void {
    if (!this.onStateChange) return;
    this.onStateChange({
      ...session.state,
      tracks: session.state.tracks.slice(),
    });
  }
}
