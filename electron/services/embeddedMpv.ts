import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import { screen, type BrowserWindow } from 'electron';
import type {
  EmbeddedMpvBounds,
  EmbeddedMpvControlCommand,
  EmbeddedMpvInputEvent,
  EmbeddedMpvLoadRequest,
  EmbeddedMpvStateEvent,
  EmbeddedMpvSubtitleStyle,
  PlaybackTrack,
  VideoPictureSettings,
} from '../../src/shared/types/playback';
import { buildMpvPipePath, detectMpvExecutable, type MpvSpawnFn } from './mpvPlayer';
import type { PlaybackProgressStore } from './progressStore';
import {
  createWin32WindowCompositor,
  type Win32CompositorApi,
  type Win32Rect,
} from './win32WindowCompositor';

export interface EmbeddedMpvControllerOptions {
  progressStore?: PlaybackProgressStore;
  onStateChange?: (event: EmbeddedMpvStateEvent) => void;
  onInput?: (event: EmbeddedMpvInputEvent) => void;
  spawnFn?: MpvSpawnFn;
  win32Compositor?: Win32CompositorApi;
  dipToScreenRect?: (win: BrowserWindow, rect: EmbeddedMpvBounds) => EmbeddedMpvBounds;
  getDisplayWorkAreaOrigin?: (win: BrowserWindow, dipRect: EmbeddedMpvBounds) => { x: number; y: number };
  connectTimeoutMs?: number;
  initialBackoffMs?: number;
  progressThrottleMs?: number;
}

/**
 * Formats an MPV --geometry / set_property geometry string relative to MPV's current monitor origin.
 * Always prefixes X and Y with '+' (so negative offsets become "+-1720", never right-edge "-1720").
 */
export function formatMpvGeometry(
  bounds: EmbeddedMpvBounds,
  monitorOrigin: { x: number; y: number } = { x: 0, y: 0 }
): string {
  const w = Math.max(64, Math.round(bounds.width));
  const h = Math.max(48, Math.round(bounds.height));
  const lx = Math.round(bounds.x - monitorOrigin.x);
  const ly = Math.round(bounds.y - monitorOrigin.y);
  return `${w}x${h}+${lx}+${ly}`;
}

/**
 * Builds flags for hardware-accelerated borderless D3D11 MPV docked seamlessly over VortixTV's
 * video stage (avoids Electron 35's Chromium Views black-screen occlusion on cross-process --wid).
 */
export function buildEmbeddedMpvArgs(opts: { pipePath: string }): string[] {
  return [
    `--input-ipc-server=${opts.pipePath}`,
    '--no-border',
    '--no-window-dragging',
    '--no-taskbar-progress',
    '--auto-window-resize=no',
    '--no-keepaspect-window',
    '--media-controls=no',
    '--window-minimized=yes',
    '--idle=yes',
    '--keep-open=no',
    '--osc=no',
    '--osd-bar=no',
    '--osd-level=1',
    '--osd-font-size=32',
    '--input-default-bindings=no',
    '--cursor-autohide=no',
    '--ytdl=no',
    '--vo=gpu',
    '--gpu-context=d3d11',
    '--hwdec=auto-safe',
    '--force-window=yes',
    '--volume-max=200',
    '--cache=yes',
    '--demuxer-max-bytes=96MiB',
    '--demuxer-max-back-bytes=32MiB',
    '--network-timeout=20',
  ];
}

function parseTrackList(rawList: unknown): PlaybackTrack[] {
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

function forceKillPid(pid: number): void {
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

function createInitialState(): EmbeddedMpvStateEvent {
  return {
    state: 'idle',
    positionSec: 0,
    durationSec: 0,
    paused: true,
    buffering: false,
    playbackRate: 1,
    width: 0,
    height: 0,
    fps: 0,
    bitrateKbps: 0,
    bufferedSec: 0,
    droppedFrames: 0,
    videoCodec: '',
    audioCodec: '',
    tracks: [],
    eof: false,
    updatedAt: Date.now(),
  };
}

export class EmbeddedMpvController {
  private readonly progressStore?: PlaybackProgressStore;
  private readonly onStateChange?: (event: EmbeddedMpvStateEvent) => void;
  private readonly onInput?: (event: EmbeddedMpvInputEvent) => void;
  private readonly spawnFn: MpvSpawnFn;
  private readonly win32Compositor: Win32CompositorApi;
  private readonly dipToScreenRectFn: (
    win: BrowserWindow,
    rect: EmbeddedMpvBounds
  ) => EmbeddedMpvBounds;
  private readonly getDisplayWorkAreaOriginFn: (
    win: BrowserWindow,
    dipRect: EmbeddedMpvBounds
  ) => { x: number; y: number };
  private readonly connectTimeoutMs: number;
  private readonly initialBackoffMs: number;
  private readonly progressThrottleMs: number;

  private parentWin: BrowserWindow | null = null;
  private parentListeners: Array<{ event: string; fn: () => void }> = [];
  private child: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private pipePath: string | null = null;
  private activeExePath: string | null = null;
  private mpvNativeHwnd: bigint | null = null;
  private nativeOwnerAttached = false;
  private lastCutoutsKey = '';
  private lastAppliedSizeKey = '';
  private loadGeneration = 0;
  private ignoringOldFileEvents = false;
  private hasLoadedCurrentFile = false;

  private state: EmbeddedMpvStateEvent = createInitialState();
  private currentIsLive = false;
  private lastDomBounds: EmbeddedMpvBounds | null = null;
  private lastAppliedPhysicalRect = '';
  private currentMpvMonitorOrigin: { x: number; y: number } = { x: 0, y: 0 };
  private lastAppliedVisible: boolean | null = null;
  private lastAppliedOntop: boolean | null = null;
  private desiredVisible = false;
  private activeLoad = false;
  private mpvWindowFocused = false;
  private lastMouseX = -9999;
  private lastMouseY = -9999;
  private lastMouseEmitAt = 0;
  private blurTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPersistedAt = 0;
  private nextReqId = 100;
  private pendingCommands = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private startPromise: Promise<string> | null = null;

  constructor(opts: EmbeddedMpvControllerOptions = {}) {
    this.progressStore = opts.progressStore;
    this.onStateChange = opts.onStateChange;
    this.onInput = opts.onInput;
    this.win32Compositor = opts.win32Compositor ?? createWin32WindowCompositor();
    this.spawnFn =
      opts.spawnFn ??
      ((command, args, spawnOpts) =>
        spawn(command, args, {
          shell: spawnOpts.shell,
          stdio: spawnOpts.stdio,
          windowsHide: false,
        }));
    this.dipToScreenRectFn =
      opts.dipToScreenRect ??
      ((win, rect) => {
        try {
          if (typeof screen?.dipToScreenRect === 'function') {
            return screen.dipToScreenRect(win, rect);
          }
        } catch {
          // fallback to 1:1 DIP rect
        }
        return rect;
      });
    this.getDisplayWorkAreaOriginFn =
      opts.getDisplayWorkAreaOrigin ??
      ((win, dipRect) => {
        try {
          if (typeof screen?.getDisplayMatching === 'function') {
            const disp = screen.getDisplayMatching(dipRect);
            const wa = disp.workArea || disp.bounds;
            if (typeof screen.dipToScreenRect === 'function') {
              const physWa = screen.dipToScreenRect(win, wa);
              return { x: Math.round(physWa.x), y: Math.round(physWa.y) };
            }
            return { x: Math.round(wa.x), y: Math.round(wa.y) };
          }
        } catch {
          // fallback to primary monitor origin
        }
        return { x: 0, y: 0 };
      });
    this.connectTimeoutMs = opts.connectTimeoutMs ?? 9000;
    this.initialBackoffMs = opts.initialBackoffMs ?? 50;
    this.progressThrottleMs = opts.progressThrottleMs ?? 5000;
  }

  public attachParentWindow(win: BrowserWindow | null): void {
    this.detachParentListeners();
    this.parentWin = win;
    if (!win || win.isDestroyed()) return;

    const sync = () => this.applyHostBoundsAndVisibility();
    const onHideOrMin = () => {
      this.hideMpvWindow();
    };
    const onShowOrRestore = () => {
      setTimeout(() => this.applyHostBoundsAndVisibility(true), 45);
    };
    const onFocus = () => {
      if (this.blurTimer) {
        clearTimeout(this.blurTimer);
        this.blurTimer = null;
      }
      this.applyHostBoundsAndVisibility(true);
    };
    const onBlur = () => {
      if (this.blurTimer) clearTimeout(this.blurTimer);
      // Short debounce so clicking directly on the MPV viewport doesn't drop ontop while focus returns
      this.blurTimer = setTimeout(() => {
        this.blurTimer = null;
        if (!this.parentWin || this.parentWin.isDestroyed()) return;
        if (!this.parentWin.isFocused() && !this.mpvWindowFocused && this.activeLoad) {
          this.setMpvOntop(false);
        }
      }, 150);
    };

    const bind = (event: string, fn: () => void) => {
      (win as unknown as { on: (e: string, cb: () => void) => void }).on(event, fn);
      this.parentListeners.push({ event, fn });
    };

    bind('move', sync);
    bind('resize', sync);
    bind('maximize', onShowOrRestore);
    bind('unmaximize', onShowOrRestore);
    bind('enter-full-screen', onShowOrRestore);
    bind('leave-full-screen', onShowOrRestore);
    bind('minimize', onHideOrMin);
    bind('hide', onHideOrMin);
    bind('restore', onShowOrRestore);
    bind('show', onShowOrRestore);
    bind('focus', onFocus);
    bind('blur', onBlur);
  }

  private detachParentListeners(): void {
    if (this.blurTimer) {
      clearTimeout(this.blurTimer);
      this.blurTimer = null;
    }
    if (this.parentWin && !this.parentWin.isDestroyed()) {
      for (const { event, fn } of this.parentListeners) {
        (this.parentWin as unknown as { off: (e: string, cb: () => void) => void }).off(event, fn);
      }
    }
    this.parentListeners = [];
  }

  public getState(): EmbeddedMpvStateEvent {
    return {
      ...this.state,
      tracks: this.state.tracks.slice(),
    };
  }

  public isActive(): boolean {
    return (
      this.activeLoad &&
      (this.state.state === 'loading' ||
        this.state.state === 'playing' ||
        this.state.state === 'buffering' ||
        this.state.state === 'paused')
    );
  }

  public setBounds(bounds: EmbeddedMpvBounds): boolean {
    const cleanCutouts = Array.isArray(bounds.cutouts)
      ? bounds.cutouts
          .filter((c) => c && c.width > 1 && c.height > 1)
          .map((c) => ({
            x: Math.round(c.x),
            y: Math.round(c.y),
            width: Math.round(c.width),
            height: Math.round(c.height),
            ...(typeof c.radius === 'number' && c.radius > 0 ? { radius: Math.round(c.radius) } : {}),
          }))
      : [];
    const clean: EmbeddedMpvBounds = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
      cutouts: cleanCutouts,
    };
    this.lastDomBounds = clean;
    this.applyHostBoundsAndVisibility();
    return true;
  }

  public setVisible(visible: boolean): boolean {
    this.desiredVisible = Boolean(visible);
    this.applyHostBoundsAndVisibility();
    return true;
  }

  private ensureNativeWindowAttached(): bigint | null {
    if (!this.win32Compositor.available) return null;
    const pid = this.child?.pid;
    if (!pid || pid <= 0) return null;

    if (!this.mpvNativeHwnd) {
      this.mpvNativeHwnd = this.win32Compositor.findMpvWindowByPid(pid);
    }
    if (!this.mpvNativeHwnd) return null;

    if (!this.nativeOwnerAttached && this.parentWin && !this.parentWin.isDestroyed()) {
      const getNative = (this.parentWin as unknown as { getNativeWindowHandle?: () => Buffer })
        .getNativeWindowHandle;
      const ownerHwnd =
        typeof getNative === 'function'
          ? this.win32Compositor.readNativeHandle(getNative.call(this.parentWin))
          : 0n;
      this.nativeOwnerAttached = this.win32Compositor.attachOwnerAndToolWindow(
        this.mpvNativeHwnd,
        ownerHwnd || 0n
      );
    }
    return this.mpvNativeHwnd;
  }

  private computePhysicalPlacement(): {
    rect: EmbeddedMpvBounds;
    monitorOrigin: { x: number; y: number };
    cutouts: Win32Rect[];
  } | null {
    if (!this.parentWin || this.parentWin.isDestroyed()) return null;
    const b = this.lastDomBounds;
    if (!b || b.width < 32 || b.height < 24) return null;

    const zoom =
      typeof this.parentWin.webContents?.getZoomFactor === 'function'
        ? this.parentWin.webContents.getZoomFactor() || 1
        : 1;

    // On real Windows, Win32 ClientToScreen + GetClientRect + GetDpiForWindow gives exact physical
    // coordinates with 0px offset even when Electron's frameless window is maximized at (-8, -8).
    const getNative = (this.parentWin as unknown as { getNativeWindowHandle?: () => Buffer })
      .getNativeWindowHandle;
    if (
      this.win32Compositor.available &&
      typeof this.win32Compositor.getClientScreenRect === 'function' &&
      typeof getNative === 'function'
    ) {
      const ownerHwnd = this.win32Compositor.readNativeHandle(getNative.call(this.parentWin));
      const clientPhys = ownerHwnd ? this.win32Compositor.getClientScreenRect(ownerHwnd) : null;
      if (clientPhys && clientPhys.width > 64 && clientPhys.height > 48) {
        const physScale = ((clientPhys.dpi || 96) / 96) * zoom;
        const rawX = clientPhys.x + Math.round(b.x * physScale);
        const rawY = clientPhys.y + Math.round(b.y * physScale);
        const rawW = Math.max(64, Math.round(b.width * physScale));
        const rawH = Math.max(48, Math.round(b.height * physScale));

        const clampedX = Math.max(clientPhys.x, Math.min(clientPhys.x + clientPhys.width - 64, rawX));
        const clampedY = Math.max(clientPhys.y, Math.min(clientPhys.y + clientPhys.height - 48, rawY));
        const clampedW = Math.max(64, Math.min(clientPhys.x + clientPhys.width - clampedX, rawW));
        const clampedH = Math.max(48, Math.min(clientPhys.y + clientPhys.height - clampedY, rawH));

        const physRect: EmbeddedMpvBounds = {
          x: clampedX,
          y: clampedY,
          width: clampedW,
          height: clampedH,
        };
        const cutouts: Win32Rect[] = [];
        for (const c of b.cutouts || []) {
          const cx1 = clientPhys.x + Math.round(c.x * physScale) - clampedX;
          const cy1 = clientPhys.y + Math.round(c.y * physScale) - clampedY;
          const cx2 = clientPhys.x + Math.round((c.x + c.width) * physScale) - clampedX;
          const cy2 = clientPhys.y + Math.round((c.y + c.height) * physScale) - clampedY;
          const cw = cx2 - cx1;
          const ch = cy2 - cy1;
          if (cw <= 1 || ch <= 1) continue;
          const cr = c.radius ? Math.round(c.radius * physScale * 10) / 10 : 0;
          cutouts.push({ x: cx1, y: cy1, width: cw, height: ch, ...(cr > 0 ? { radius: cr } : {}) });
        }
        return { rect: physRect, monitorOrigin: { x: 0, y: 0 }, cutouts };
      }
    }

    const cb = this.parentWin.getContentBounds();
    const screenX = cb.x + Math.round(b.x * zoom);
    const screenY = cb.y + Math.round(b.y * zoom);
    const screenW = Math.max(64, Math.round(b.width * zoom));
    const screenH = Math.max(48, Math.round(b.height * zoom));

    const clampedX = Math.max(cb.x, Math.min(cb.x + cb.width - 64, screenX));
    const clampedY = Math.max(cb.y, Math.min(cb.y + cb.height - 48, screenY));
    const clampedW = Math.max(64, Math.min(cb.x + cb.width - clampedX, screenW));
    const clampedH = Math.max(48, Math.min(cb.y + cb.height - clampedY, screenH));

    const dipRect: EmbeddedMpvBounds = {
      x: clampedX,
      y: clampedY,
      width: clampedW,
      height: clampedH,
    };
    const physRect = this.dipToScreenRectFn(this.parentWin, dipRect);
    const monitorOrigin = this.getDisplayWorkAreaOriginFn(this.parentWin, dipRect);

    const scaleX = dipRect.width > 0 ? physRect.width / dipRect.width : 1;
    const scaleY = dipRect.height > 0 ? physRect.height / dipRect.height : 1;
    const cutouts: Win32Rect[] = [];
    for (const c of b.cutouts || []) {
      const lx1 = Math.round((cb.x + c.x * zoom - clampedX) * scaleX);
      const ly1 = Math.round((cb.y + c.y * zoom - clampedY) * scaleY);
      const lx2 = Math.round((cb.x + (c.x + c.width) * zoom - clampedX) * scaleX);
      const ly2 = Math.round((cb.y + (c.y + c.height) * zoom - clampedY) * scaleY);
      const cw = lx2 - lx1;
      const ch = ly2 - ly1;
      if (cw <= 1 || ch <= 1) continue;
      const cr = c.radius ? Math.round(c.radius * zoom * Math.min(scaleX, scaleY) * 10) / 10 : 0;
      cutouts.push({
        x: lx1,
        y: ly1,
        width: cw,
        height: ch,
        ...(cr > 0 ? { radius: cr } : {}),
      });
    }

    return { rect: physRect, monitorOrigin, cutouts };
  }

  private setMpvOntop(ontop: boolean): void {
    if (!this.socket || this.socket.destroyed) return;
    if (this.lastAppliedOntop === ontop) return;
    this.lastAppliedOntop = ontop;
    if (this.mpvNativeHwnd && this.nativeOwnerAttached && this.win32Compositor.available) {
      if (typeof this.win32Compositor.setTopmost === 'function') {
        this.win32Compositor.setTopmost(this.mpvNativeHwnd, ontop);
        return;
      }
    }
    this.sendRaw(['set_property', 'ontop', ontop]);
  }

  private hideMpvWindow(): void {
    if (!this.socket || this.socket.destroyed) return;
    if (this.lastAppliedVisible === false) return;
    this.lastAppliedVisible = false;
    this.lastCutoutsKey = '';
    this.lastAppliedSizeKey = '';
    this.setMpvOntop(false);
    if (this.mpvNativeHwnd && this.win32Compositor.available) {
      this.win32Compositor.hideWindow(this.mpvNativeHwnd);
    } else {
      this.sendRaw(['set_property', 'window-minimized', true]);
    }
  }

  private applyHostBoundsAndVisibility(force = false): void {
    if (!this.socket || this.socket.destroyed) return;
    if (!this.parentWin || this.parentWin.isDestroyed()) {
      this.hideMpvWindow();
      return;
    }

    const parentVisible = this.parentWin.isVisible() && !this.parentWin.isMinimized();
    const placement = this.computePhysicalPlacement();

    if (!this.activeLoad || !this.desiredVisible || !parentVisible || !placement) {
      this.hideMpvWindow();
      return;
    }

    const { rect: physRect, monitorOrigin, cutouts } = placement;
    const rectKey = `${Math.round(physRect.x)},${Math.round(physRect.y)},${Math.round(physRect.width)}x${Math.round(physRect.height)}`;
    const sizeKey = `${Math.round(physRect.width)}x${Math.round(physRect.height)}`;
    const cutoutsKey = cutouts
      .map((c) => `${c.x},${c.y},${c.width}x${c.height}r${c.radius || 0}`)
      .join(';');
    const becomingVisible = this.lastAppliedVisible !== true;
    const rectChanged = rectKey !== this.lastAppliedPhysicalRect;
    const sizeChanged = sizeKey !== this.lastAppliedSizeKey;
    const appActive =
      typeof this.parentWin.isFocused === 'function'
        ? this.parentWin.isFocused() ||
          this.mpvWindowFocused ||
          (typeof this.parentWin.isAlwaysOnTop === 'function' && this.parentWin.isAlwaysOnTop())
        : true;

    const nativeHwnd = this.ensureNativeWindowAttached();
    const useNative = Boolean(nativeHwnd && this.nativeOwnerAttached);

    if (useNative && nativeHwnd) {
      let drifted = false;
      if (typeof this.win32Compositor.getWindowRect === 'function') {
        const curRect = this.win32Compositor.getWindowRect(nativeHwnd);
        if (
          curRect &&
          (Math.abs(curRect.x - Math.round(physRect.x)) > 1 ||
            Math.abs(curRect.y - Math.round(physRect.y)) > 1 ||
            Math.abs(curRect.width - Math.round(physRect.width)) > 1 ||
            Math.abs(curRect.height - Math.round(physRect.height)) > 1)
        ) {
          drifted = true;
        }
      }
      if (becomingVisible || force) {
        this.lastAppliedVisible = true;
        this.sendRaw(['set_property', 'window-minimized', false]);
      }
      if (rectChanged || drifted || becomingVisible || force || this.lastAppliedOntop !== appActive) {
        this.lastAppliedPhysicalRect = rectKey;
        this.lastAppliedSizeKey = sizeKey;
        this.lastAppliedOntop = appActive;
        this.currentMpvMonitorOrigin = monitorOrigin;
        this.win32Compositor.showAndPosition(nativeHwnd, physRect, { topmost: appActive });
      }
      if (cutoutsKey !== this.lastCutoutsKey || sizeChanged || becomingVisible) {
        this.lastCutoutsKey = cutoutsKey;
        this.lastAppliedSizeKey = sizeKey;
        this.win32Compositor.applyOverlayCutouts(nativeHwnd, physRect.width, physRect.height, cutouts);
      }
      return;
    }

    // Standard MPV IPC fallback (used when Win32 native handle isn't attached yet or in tests)
    if (becomingVisible || force) {
      this.lastAppliedVisible = true;
      this.sendRaw(['set_property', 'window-minimized', false]);
    }

    if (rectKey !== this.lastAppliedPhysicalRect || becomingVisible || force) {
      // MPV's Win32 geometry is relative to whichever monitor the MPV window is currently on
      const geom = formatMpvGeometry(physRect, this.currentMpvMonitorOrigin);
      this.lastAppliedPhysicalRect = rectKey;
      this.lastAppliedSizeKey = sizeKey;
      this.currentMpvMonitorOrigin = monitorOrigin;
      this.sendRaw(['set_property', 'geometry', geom]);
    }

    this.setMpvOntop(appActive);
  }

  private async ensureProcessReady(
    customExePath?: string,
    pipePathOverride?: string
  ): Promise<string> {
    if (this.socket && !this.socket.destroyed && this.child && !this.child.killed) {
      return this.activeExePath || 'mpv';
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = (async () => {
      const detected = detectMpvExecutable({ customPath: customExePath });
      if (!detected.found || !detected.exePath) {
        throw new Error(
          'MPV executable (mpv.exe) not found. Configure a custom path in Settings → Playback.'
        );
      }

      if (!this.parentWin || this.parentWin.isDestroyed()) {
        throw new Error('Main desktop window is unavailable for embedded MPV playback.');
      }

      const sessionToken = crypto.randomUUID().slice(0, 10);
      const pipePath = pipePathOverride || buildMpvPipePath(`embed-${sessionToken}`);
      this.pipePath = pipePath;
      this.activeExePath = detected.exePath;

      // MPV spawns minimized on the primary monitor origin (0,0); applyHostBoundsAndVisibility()
      // immediately positions it cleanly on whichever monitor VortixTV occupies.
      this.lastAppliedPhysicalRect = '';
      this.currentMpvMonitorOrigin = { x: 0, y: 0 };
      this.lastAppliedVisible = false;
      this.lastAppliedOntop = false;

      const args = buildEmbeddedMpvArgs({ pipePath });
      const child = this.spawnFn(detected.exePath, args, {
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.child = child;

      child.once('error', (err) => {
        this.state.state = 'error';
        this.state.error = err.message;
        this.state.updatedAt = Date.now();
        this.emitState();
        this.cleanupProcess();
      });

      child.once('exit', () => {
        const wasPlaying = this.activeLoad;
        this.cleanupProcess();
        if (wasPlaying) {
          this.activeLoad = false;
          this.state.state = 'ended';
          this.state.paused = true;
          this.state.updatedAt = Date.now();
          this.emitState();
        }
      });

      const sock = await this.connectPipeWithBackoff(pipePath, child);
      this.socket = sock;
      this.attachSocketListeners(sock);

      // Observe rich telemetry properties + window focus state over persistent named pipe
      const observedProps = [
        'time-pos',
        'duration',
        'pause',
        'paused-for-cache',
        'track-list',
        'video-params',
        'video-codec',
        'audio-codec-name',
        'estimated-vf-fps',
        'video-bitrate',
        'demuxer-cache-duration',
        'frame-drop-count',
        'speed',
        'focused',
        'mouse-pos',
      ];
      observedProps.forEach((prop, idx) => {
        this.sendRaw(['observe_property', idx + 1, prop]);
      });

      // Forward essential player keys & mouse clicks over Named Pipe IPC so fullscreen Esc / Back / Arrows / Space
      // work immediately even when Windows OS focus is on the MPV video surface (zero Alt-Tab needed).
      const keyBindings: Array<[string, string]> = [
        ['ESC', 'Escape'],
        ['BS', 'Backspace'],
        ['SPACE', 'Space'],
        ['LEFT', 'ArrowLeft'],
        ['Shift+LEFT', 'Shift+ArrowLeft'],
        ['RIGHT', 'ArrowRight'],
        ['Shift+RIGHT', 'Shift+ArrowRight'],
        ['UP', 'ArrowUp'],
        ['DOWN', 'ArrowDown'],
        ['PGUP', 'PageUp'],
        ['PGDWN', 'PageDown'],
        ['i', 'i'],
        ['I', 'i'],
        ['l', 'l'],
        ['L', 'l'],
        ['f', 'f'],
        ['F', 'f'],
        ['a', 'a'],
        ['A', 'a'],
        ['c', 'c'],
        ['C', 'c'],
        ['e', 'e'],
        ['E', 'e'],
        ['g', 'g'],
        ['G', 'g'],
        ['[', '['],
        [']', ']'],
        ['b', 'b'],
        ['B', 'b'],
        ['MBTN_LEFT', 'Click'],
        ['MBTN_LEFT_DBL', 'DblClick'],
      ];
      for (const [mpvKey, token] of keyBindings) {
        this.sendRaw(['keybind', mpvKey, `script-message vortix-key ${token}`]);
      }

      return detected.exePath;
    })();

    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  public async load(
    req: EmbeddedMpvLoadRequest,
    opts?: { pipePathOverride?: string }
  ): Promise<{ ok: boolean; exePath?: string; error?: string }> {
    const myGen = ++this.loadGeneration;
    try {
      const wasActive = this.activeLoad;
      const exePath = await this.ensureProcessReady(req.customExePath, opts?.pipePathOverride);
      if (myGen !== this.loadGeneration) {
        return { ok: true, exePath };
      }
      // Block all in-flight time-pos / duration / end-file events from the previous episode
      // until the previous file is halted and loadfile replace for the new mediaId begins.
      this.ignoringOldFileEvents = true;
      this.hasLoadedCurrentFile = false;
      this.currentIsLive = Boolean(req.isLive);
      this.activeLoad = true;
      this.desiredVisible = true;
      this.state = {
        ...createInitialState(),
        state: 'loading',
        mediaId: req.mediaId,
        positionSec: Math.max(0, req.resumeSec || 0),
        paused: false,
        playbackRate: req.playbackRate || 1,
        updatedAt: Date.now(),
      };
      this.emitState();
      this.applyHostBoundsAndVisibility(true);

      if (wasActive) {
        await this.sendCommand(['stop']).catch(() => undefined);
        if (myGen !== this.loadGeneration) return { ok: true, exePath };
      }

      if (typeof req.volume === 'number') {
        await this.sendCommand(['set_property', 'volume', Math.max(0, Math.min(200, req.volume))]);
      }
      if (req.title) {
        await this.sendCommand(['set_property', 'force-media-title', req.title]);
      }
      await this.sendCommand(['set_property', 'pause', false]);
      if (typeof req.playbackRate === 'number' && !req.isLive) {
        await this.sendCommand([
          'set_property',
          'speed',
          Math.max(0.5, Math.min(2, req.playbackRate)),
        ]);
      } else {
        await this.sendCommand(['set_property', 'speed', 1]);
      }
      if (req.aspectMode) {
        await this.applyAspectMode(req.aspectMode);
      }
      if (typeof req.nightMode === 'boolean') {
        await this.applyNightMode(req.nightMode);
      }
      if (typeof req.audioDelayMs === 'number') {
        await this.sendCommand(['set_property', 'audio-delay', req.audioDelayMs / 1000]);
      }
      if (typeof req.subDelaySec === 'number') {
        await this.sendCommand(['set_property', 'sub-delay', req.subDelaySec]);
      }
      if (req.picture) {
        await this.applyPictureSettings(req.picture);
      }

      if (myGen !== this.loadGeneration) {
        return { ok: true, exePath };
      }

      // Re-enable IPC event processing right before queuing the new file
      this.ignoringOldFileEvents = false;

      const loadOpts: Record<string, string> = {};
      if (!req.isLive && typeof req.resumeSec === 'number' && req.resumeSec > 1) {
        loadOpts.start = String(Math.round(req.resumeSec * 100) / 100);
      }
      if (Object.keys(loadOpts).length > 0) {
        await this.sendCommand(['loadfile', req.proxyUrl, 'replace', -1, loadOpts]).catch(
          async () => {
            await this.sendCommand([
              'loadfile',
              req.proxyUrl,
              'replace',
              `start=${loadOpts.start}`,
            ]);
          }
        );
      } else {
        await this.sendCommand(['loadfile', req.proxyUrl, 'replace']);
      }

      // Return keyboard focus to VortixTV mainWindow so ArrowLeft/ArrowRight, Space, F, Esc always work
      if (this.parentWin && !this.parentWin.isDestroyed() && typeof this.parentWin.focus === 'function') {
        setTimeout(() => {
          if (myGen === this.loadGeneration && this.parentWin && !this.parentWin.isDestroyed() && this.activeLoad) {
            this.parentWin.focus();
            this.applyHostBoundsAndVisibility(true);
          }
        }, 120);
      }

      return { ok: true, exePath };
    } catch (err) {
      if (myGen !== this.loadGeneration) {
        return { ok: false, error: 'Superseded by newer load' };
      }
      this.ignoringOldFileEvents = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.activeLoad = false;
      this.state.state = 'error';
      this.state.error = msg;
      this.state.updatedAt = Date.now();
      this.emitState();
      this.hideMpvWindow();
      return { ok: false, error: msg };
    }
  }

  public async stop(): Promise<boolean> {
    this.loadGeneration += 1;
    this.ignoringOldFileEvents = true;
    this.hasLoadedCurrentFile = false;
    if (this.state.mediaId && !this.currentIsLive && this.state.positionSec > 1) {
      await this.persistProgress(false, true);
    }
    this.activeLoad = false;
    this.desiredVisible = false;
    this.hideMpvWindow();

    const child = this.child;
    const sock = this.socket;
    if (sock && !sock.destroyed) {
      this.sendRaw(['quit']);
      try {
        sock.end();
        sock.destroy();
      } catch {
        // ignore
      }
    }

    const pid = child?.pid;
    if (child && child.exitCode === null && pid) {
      const exited = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 350);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      if (!exited && child.exitCode === null) {
        forceKillPid(pid);
      }
    }

    this.cleanupProcess();
    this.state = createInitialState();
    this.emitState();
    return true;
  }

  public async control(command: EmbeddedMpvControlCommand): Promise<boolean> {
    if (!this.socket || this.socket.destroyed) return false;
    try {
      switch (command.action) {
        case 'play':
          await this.sendCommand(['set_property', 'pause', false]);
          return true;
        case 'pause':
          await this.sendCommand(['set_property', 'pause', true]);
          return true;
        case 'togglePause':
          await this.sendCommand(['cycle', 'pause']);
          return true;
        case 'stop':
          return this.stop();
        case 'seek':
          await this.sendCommand(['seek', Math.max(0, command.positionSec), 'absolute']);
          return true;
        case 'seekBy':
          await this.sendCommand(['seek', command.deltaSec, 'relative']);
          this.sendRaw([
            'show-text',
            `${command.deltaSec >= 0 ? '>> +' : '<< '}${Math.round(command.deltaSec)}s`,
            1100,
          ]);
          return true;
        case 'setVolume': {
          const vol = Math.max(0, Math.min(200, Math.round(command.volume)));
          await this.sendCommand(['set_property', 'volume', vol]);
          if (command.showOsd) {
            this.sendRaw([
              'show-text',
              vol === 0 ? 'Muted (0%)' : vol > 100 ? `Boost: ${vol}%` : `Volume: ${vol}%`,
              1100,
            ]);
          }
          return true;
        }
        case 'setMute':
          await this.sendCommand(['set_property', 'mute', Boolean(command.muted)]);
          return true;
        case 'setSpeed':
          await this.sendCommand([
            'set_property',
            'speed',
            Math.max(0.5, Math.min(2, Math.round(command.speed * 100) / 100)),
          ]);
          return true;
        case 'setAspectMode':
          await this.applyAspectMode(command.mode);
          return true;
        case 'setNightMode':
          await this.applyNightMode(command.enabled);
          return true;
        case 'setAudioDelay':
          await this.sendCommand(['set_property', 'audio-delay', command.delayMs / 1000]);
          return true;
        case 'setSubDelay':
          await this.sendCommand(['set_property', 'sub-delay', command.delaySec]);
          return true;
        case 'setAudioTrack':
          await this.sendCommand(['set_property', 'aid', command.trackId]);
          return true;
        case 'setSubtitleTrack':
          await this.sendCommand([
            'set_property',
            'sid',
            command.trackId === 'no' ? 'no' : command.trackId,
          ]);
          return true;
        case 'addSubtitleFile':
          if (command.secondary) {
            await this.sendCommand(['sub-add', command.filePath, 'auto']);
            await this.sendCommand(['set_property', 'secondary-sid', 'auto']).catch(() => undefined);
          } else {
            await this.sendCommand(['sub-add', command.filePath, 'select']);
          }
          return true;
        case 'setSubtitleStyle':
          await this.applySubtitleStyle(command.style);
          return true;
        case 'setPictureSettings':
          await this.applyPictureSettings(command.picture);
          return true;
        default:
          return false;
      }
    } catch {
      return false;
    }
  }

  private async applyAspectMode(mode: 'fit' | '16:9' | 'zoom' | 'stretch'): Promise<void> {
    if (mode === 'zoom') {
      await this.sendCommand(['set_property', 'keepaspect', true]);
      await this.sendCommand(['set_property', 'video-aspect-override', '-1']);
      await this.sendCommand(['set_property', 'panscan', 1.0]);
    } else if (mode === 'stretch') {
      await this.sendCommand(['set_property', 'panscan', 0.0]);
      await this.sendCommand(['set_property', 'video-aspect-override', '-1']);
      await this.sendCommand(['set_property', 'keepaspect', false]);
    } else if (mode === '16:9') {
      await this.sendCommand(['set_property', 'panscan', 0.0]);
      await this.sendCommand(['set_property', 'keepaspect', true]);
      await this.sendCommand(['set_property', 'video-aspect-override', '16:9']);
    } else {
      await this.sendCommand(['set_property', 'panscan', 0.0]);
      await this.sendCommand(['set_property', 'keepaspect', true]);
      await this.sendCommand(['set_property', 'video-aspect-override', '-1']);
    }
  }

  private async applyNightMode(enabled: boolean): Promise<void> {
    if (enabled) {
      await this.sendCommand([
        'set_property',
        'af',
        'lavfi=[acompressor=threshold=-20dB:ratio=6:attack=5:release=150]',
      ]).catch(() => undefined);
    } else {
      await this.sendCommand(['set_property', 'af', '']).catch(() => undefined);
    }
  }

  private async applySubtitleStyle(style: EmbeddedMpvSubtitleStyle): Promise<void> {
    const fontSize = Math.max(20, Math.min(96, Math.round(style.fontSize || 48)));
    const color = /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '#ffffff';
    const bgHex = /^#[0-9a-f]{6}$/i.test(style.bgColor) ? style.bgColor.slice(1) : '000000';
    const alphaByte = Math.max(0, Math.min(255, Math.round(((style.bgOpacity ?? 68) / 100) * 255)))
      .toString(16)
      .padStart(2, '0');
    // MPV accepts #AARRGGBB for sub-back-color
    const mpvBg = `#${alphaByte}${bgHex}`;
    const borderSize = style.edge === 'outline' ? 2.6 : style.edge === 'raised' ? 1.5 : 0;
    const shadowOff = style.edge === 'shadow' ? 2 : style.edge === 'raised' ? 1.5 : 0;
    const subPos = style.position === 'top' ? 10 : style.position === 'raised' ? 84 : 96;

    await Promise.allSettled([
      this.sendCommand(['set_property', 'sub-font-size', fontSize]),
      this.sendCommand(['set_property', 'sub-color', color]),
      this.sendCommand(['set_property', 'sub-back-color', mpvBg]),
      this.sendCommand(['set_property', 'sub-border-size', borderSize]),
      this.sendCommand(['set_property', 'sub-shadow-offset', shadowOff]),
      this.sendCommand(['set_property', 'sub-pos', subPos]),
    ]);
  }

  private async applyPictureSettings(picture: VideoPictureSettings): Promise<void> {
    const deinterlace = picture.deinterlace ? 'yes' : 'no';
    const validToneModes = new Set(['auto', 'bt.2446a', 'hable', 'clip']);
    const toneMode = validToneModes.has(picture.hdrToneMapping) ? picture.hdrToneMapping : 'auto';
    const brightness = Math.max(-50, Math.min(50, Math.round(picture.brightness || 0)));
    const contrast = Math.max(-50, Math.min(50, Math.round(picture.contrast || 0)));
    const saturation = Math.max(-50, Math.min(50, Math.round(picture.saturation || 0)));

    await Promise.allSettled([
      this.sendCommand(['set_property', 'deinterlace', deinterlace]),
      this.sendCommand(['set_property', 'tone-mapping', toneMode]),
      this.sendCommand(['set_property', 'brightness', brightness]),
      this.sendCommand(['set_property', 'contrast', contrast]),
      this.sendCommand(['set_property', 'saturation', saturation]),
    ]);
  }

  public async dispose(): Promise<void> {
    this.activeLoad = false;
    this.desiredVisible = false;
    this.detachParentListeners();
    if (this.socket && !this.socket.destroyed) {
      this.sendRaw(['quit']);
      try {
        this.socket.end();
        this.socket.destroy();
      } catch {
        // ignore
      }
    }
    const pid = this.child?.pid;
    if (pid) {
      forceKillPid(pid);
    }
    this.cleanupProcess();
  }

  private cleanupProcess(): void {
    for (const pending of this.pendingCommands.values()) {
      pending.reject(new Error('Embedded MPV IPC closed'));
    }
    this.pendingCommands.clear();
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.child = null;
    this.pipePath = null;
    this.mpvNativeHwnd = null;
    this.nativeOwnerAttached = false;
    this.lastCutoutsKey = '';
    this.lastAppliedSizeKey = '';
    this.lastAppliedPhysicalRect = '';
    this.currentMpvMonitorOrigin = { x: 0, y: 0 };
    this.lastAppliedVisible = null;
    this.lastAppliedOntop = null;
    this.mpvWindowFocused = false;
    this.ignoringOldFileEvents = false;
    this.hasLoadedCurrentFile = false;
  }

  private async connectPipeWithBackoff(
    pipePath: string,
    child: ChildProcess
  ): Promise<net.Socket> {
    const deadline = Date.now() + this.connectTimeoutMs;
    let delayMs = this.initialBackoffMs;
    let lastError: Error | null = null;

    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Embedded MPV exited before IPC connected (code ${child.exitCode})`);
      }
      try {
        const socket = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.connect(pipePath);
          const onError = (err: Error) => {
            s.removeListener('connect', onConnect);
            s.destroy();
            reject(err);
          };
          const onConnect = () => {
            s.removeListener('error', onError);
            resolve(s);
          };
          s.once('error', onError);
          s.once('connect', onConnect);
        });
        return socket;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        await new Promise((r) => setTimeout(r, delayMs));
        delayMs = Math.min(300, Math.round(delayMs * 1.5));
      }
    }
    throw lastError || new Error('Timed out connecting to embedded MPV IPC pipe');
  }

  private attachSocketListeners(socket: net.Socket): void {
    let buffer = '';
    socket.on('data', (chunk: Buffer | string) => {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      let nlIdx = buffer.indexOf('\n');
      while (nlIdx >= 0) {
        const line = buffer.slice(0, nlIdx).trim();
        buffer = buffer.slice(nlIdx + 1);
        if (line) {
          this.handleIpcMessage(line);
        }
        nlIdx = buffer.indexOf('\n');
      }
    });
    socket.on('error', () => {
      // handled on close/exit
    });
  }

  private handleIpcMessage(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof msg.request_id === 'number' && this.pendingCommands.has(msg.request_id)) {
      const pending = this.pendingCommands.get(msg.request_id)!;
      this.pendingCommands.delete(msg.request_id);
      if (msg.error && msg.error !== 'success') {
        pending.reject(new Error(String(msg.error)));
      } else {
        pending.resolve(msg.data);
      }
      return;
    }

    const evt = String(msg.event || '');
    if (evt === 'client-message' && Array.isArray(msg.args) && msg.args[0] === 'vortix-key') {
      const token = String(msg.args[1] || '');
      if (token === 'Click') {
        this.onInput?.({ kind: 'click' });
      } else if (token === 'DblClick') {
        this.onInput?.({ kind: 'dblclick' });
      } else if (token.startsWith('Shift+')) {
        this.onInput?.({ kind: 'key', key: token.slice(6), shiftKey: true });
      } else if (token) {
        if (
          (token === 'Escape' || token === 'Backspace') &&
          this.parentWin &&
          !this.parentWin.isDestroyed() &&
          typeof this.parentWin.focus === 'function'
        ) {
          this.parentWin.focus();
        }
        this.onInput?.({ kind: 'key', key: token });
      }
      return;
    }

    if (evt === 'property-change') {
      const name = String(msg.name || '');
      const data = msg.data;
      let changed = false;

      if (name === 'mouse-pos' && data && typeof data === 'object') {
        const mp = data as { x?: number; y?: number; hover?: boolean };
        if (mp.hover && typeof mp.x === 'number' && typeof mp.y === 'number') {
          const dist = Math.hypot(mp.x - this.lastMouseX, mp.y - this.lastMouseY);
          const now = Date.now();
          if (dist >= 6 && now - this.lastMouseEmitAt >= 100) {
            this.lastMouseX = mp.x;
            this.lastMouseY = mp.y;
            this.lastMouseEmitAt = now;
            this.onInput?.({ kind: 'mouse-move', x: mp.x, y: mp.y });
          }
        }
        return;
      }

      if (name === 'focused' && typeof data === 'boolean') {
        this.mpvWindowFocused = data;
        if (data && this.activeLoad && this.parentWin && !this.parentWin.isDestroyed()) {
          // Clicking the video surface bounces keyboard focus back to VortixTV so shortcuts keep working
          if (typeof this.parentWin.focus === 'function') {
            this.parentWin.focus();
          }
          this.setMpvOntop(true);
        } else if (
          !data &&
          this.parentWin &&
          !this.parentWin.isDestroyed() &&
          typeof this.parentWin.isFocused === 'function' &&
          !this.parentWin.isFocused()
        ) {
          this.setMpvOntop(false);
        }
        return;
      }

      if (this.ignoringOldFileEvents) {
        return;
      }

      if (name === 'time-pos' && typeof data === 'number' && Number.isFinite(data)) {
        this.state.positionSec = data;
        if (data > 0) this.hasLoadedCurrentFile = true;
        if (this.activeLoad && this.state.state === 'loading') {
          this.state.state = this.state.paused ? 'paused' : 'playing';
        }
        changed = true;
        void this.persistProgress(false, false);
      } else if (name === 'duration' && typeof data === 'number' && Number.isFinite(data)) {
        this.state.durationSec = data;
        changed = true;
      } else if (name === 'pause' && typeof data === 'boolean') {
        this.state.paused = data;
        if (this.activeLoad && this.state.state !== 'ended') {
          this.state.state = data ? 'paused' : this.state.buffering ? 'buffering' : 'playing';
        }
        changed = true;
        if (data) void this.persistProgress(false, true);
      } else if (name === 'paused-for-cache' && typeof data === 'boolean') {
        this.state.buffering = data;
        if (this.activeLoad && !this.state.paused) {
          this.state.state = data ? 'buffering' : 'playing';
        }
        changed = true;
      } else if (name === 'track-list') {
        this.state.tracks = parseTrackList(data);
        changed = true;
      } else if (name === 'video-params' && data && typeof data === 'object') {
        const vp = data as Record<string, unknown>;
        if (typeof vp.w === 'number' && vp.w > 0) this.state.width = vp.w;
        if (typeof vp.h === 'number' && vp.h > 0) this.state.height = vp.h;
        this.applyHostBoundsAndVisibility(true);
        changed = true;
      } else if (name === 'video-codec' && typeof data === 'string') {
        this.state.videoCodec = data.split(' ')[0] || data;
        changed = true;
      } else if (name === 'audio-codec-name' && typeof data === 'string') {
        this.state.audioCodec = data;
        changed = true;
      } else if (name === 'estimated-vf-fps' && typeof data === 'number' && Number.isFinite(data)) {
        this.state.fps = Math.round(data * 10) / 10;
        changed = true;
      } else if (name === 'video-bitrate' && typeof data === 'number' && Number.isFinite(data)) {
        this.state.bitrateKbps = Math.round(data / 1000);
        changed = true;
      } else if (
        name === 'demuxer-cache-duration' &&
        typeof data === 'number' &&
        Number.isFinite(data)
      ) {
        this.state.bufferedSec = Math.max(0, Math.round(data * 10) / 10);
        changed = true;
      } else if (name === 'frame-drop-count' && typeof data === 'number') {
        this.state.droppedFrames = data;
        changed = true;
      } else if (name === 'speed' && typeof data === 'number' && Number.isFinite(data)) {
        this.state.playbackRate = Math.round(data * 100) / 100;
        changed = true;
      }

      if (changed) {
        this.state.updatedAt = Date.now();
        this.emitState();
      }
      return;
    }

    if ((evt === 'playback-restart' || evt === 'file-loaded') && this.activeLoad && !this.ignoringOldFileEvents) {
      this.hasLoadedCurrentFile = true;
      if (evt === 'playback-restart') {
        this.state.state = this.state.paused ? 'paused' : 'playing';
        this.state.buffering = false;
        this.state.updatedAt = Date.now();
        this.emitState();
      }
      this.applyHostBoundsAndVisibility(true);
      setTimeout(() => {
        if (this.activeLoad) this.applyHostBoundsAndVisibility(true);
      }, 150);
      return;
    }

    if (evt === 'end-file') {
      if (this.ignoringOldFileEvents) return;
      const reason = String(msg.reason || '');
      if (reason === 'stop' || reason === 'redirect') return;
      const isEof = reason === 'eof';
      const isErr = reason === 'error';
      if (isErr && this.activeLoad) {
        this.state.state = 'error';
        this.state.error = msg.file_error ? String(msg.file_error) : 'MPV playback error';
        this.state.updatedAt = Date.now();
        this.emitState();
        return;
      }
      if (isEof && this.activeLoad && this.hasLoadedCurrentFile) {
        this.state.eof = true;
        this.state.state = 'ended';
        this.state.paused = true;
        this.state.updatedAt = Date.now();
        void this.persistProgress(true, true);
        this.emitState();
      }
    }
  }

  private sendRaw(command: unknown[]): void {
    if (!this.socket || this.socket.destroyed) return;
    try {
      this.socket.write(`${JSON.stringify({ command })}\n`);
    } catch {
      // ignore
    }
  }

  private sendCommand(command: unknown[]): Promise<unknown> {
    if (!this.socket || this.socket.destroyed) {
      return Promise.reject(new Error('Embedded MPV IPC not connected'));
    }
    const requestId = this.nextReqId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingCommands.has(requestId)) {
          this.pendingCommands.delete(requestId);
          reject(new Error('Embedded MPV IPC command timed out'));
        }
      }, 4000);
      this.pendingCommands.set(requestId, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        this.socket!.write(`${JSON.stringify({ command, request_id: requestId })}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pendingCommands.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async persistProgress(completed: boolean, force: boolean): Promise<void> {
    if (!this.progressStore || !this.state.mediaId || this.currentIsLive) return;
    const now = Date.now();
    if (!force && now - this.lastPersistedAt < this.progressThrottleMs) return;
    this.lastPersistedAt = now;
    try {
      await this.progressStore.save({
        mediaId: this.state.mediaId,
        positionSec: completed ? 0 : this.state.positionSec,
        durationSec: this.state.durationSec,
        completed,
        player: 'mpv-embedded',
      });
    } catch {
      // ignore
    }
  }

  private emitState(): void {
    this.onStateChange?.(this.getState());
  }
}
