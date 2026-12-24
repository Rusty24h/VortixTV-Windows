import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, powerSaveBlocker, screen, session, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { ExternalPlaybackStateEvent } from '../src/shared/types/playback';
import type { AutoUpdateStatus } from '../src/shared/types/profile';
import { IPC_CHANNELS } from './ipc/channels';
import { getWindowStateSnapshot, registerIpcHandlers } from './ipc/registerHandlers';
import { CatalogIndexClient } from './services/catalogIndexClient';
import { DvrRecorderService } from './services/dvrRecorder';
import { EpgMappingStore } from './services/epgMappingStore';
import { LocalProxyService } from './services/localProxy';
import { M3uService } from './services/m3uService';
import { MpvPlayerController } from './services/mpvPlayer';
import { OpenSubtitlesService } from './services/openSubtitlesService';
import { ProfileStore } from './services/profileStore';
import { PlaybackProgressStore } from './services/progressStore';
import { StalkerService } from './services/stalkerService';
import { TmdbService } from './services/tmdbService';
import { TraktService } from './services/traktService';
import { VlcPlayerController } from './services/vlcPlayer';
import { VodDownloaderService } from './services/vodDownloader';
import { XmltvService } from './services/xmltvService';
import { XtreamService } from './services/xtreamService';

// Prevent Chromium from auto-upgrading http:// IPTV streams behind Cloudflare to https:// (HTTP 521)
app.commandLine.appendSwitch('disable-features', 'UseDnsHttpsSvcb');
// Ensure WebAudio (built-in Dolby AC-3/E-AC-3 WASM audio bridge) starts unmuted without gesture suspension
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const DEV_SERVER_URL = process.env.VORTIX_DEV_URL || 'http://127.0.0.1:5173';

let mainWindow: BrowserWindow | null = null;
let localProxy: LocalProxyService | null = null;
let catalogIndex: CatalogIndexClient | null = null;
let mpvPlayer: MpvPlayerController | null = null;
let vlcPlayer: VlcPlayerController | null = null;
let dvrRecorder: DvrRecorderService | null = null;
let vodDownloader: VodDownloaderService | null = null;
let pendingPlaylistFile: string | null = null;

const EXTERNAL_PLAYBACK_KEEP_AWAKE_ID = -1;

// Ref-counted display keep-awake during active playback
const keepAwakeHolders = new Set<number>();
let powerSaveBlockerId: number | null = null;

function updateKeepAwake(webContentsId: number, active: boolean): boolean {
  if (active) {
    keepAwakeHolders.add(webContentsId);
  } else {
    keepAwakeHolders.delete(webContentsId);
  }

  if (keepAwakeHolders.size > 0) {
    if (powerSaveBlockerId === null || !powerSaveBlocker.isStarted(powerSaveBlockerId)) {
      powerSaveBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
    return true;
  }

  if (powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId)) {
    powerSaveBlocker.stop(powerSaveBlockerId);
  }
  powerSaveBlockerId = null;
  return false;
}

function releaseAllKeepAwake(): void {
  keepAwakeHolders.clear();
  if (powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId)) {
    powerSaveBlocker.stop(powerSaveBlockerId);
  }
  powerSaveBlockerId = null;
}

function getPackagedRendererEntry(): string {
  return path.join(app.getAppPath(), 'dist', 'renderer', 'index.html');
}

export function isAllowedNavigationUrl(rawUrl: string, isPackaged: boolean): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (!isPackaged) {
    try {
      const devOrigin = new URL(DEV_SERVER_URL).origin.toLowerCase();
      if (parsed.origin.toLowerCase() === devOrigin) {
        return true;
      }
    } catch {
      // ignore malformed dev URL
    }
  }

  if (parsed.protocol === 'file:') {
    const allowedFileUrl = pathToFileURL(path.resolve(getPackagedRendererEntry())).href;
    const normalizedTarget = `${parsed.origin}${parsed.pathname}`.toLowerCase();
    const normalizedAllowed = new URL(allowedFileUrl);
    return normalizedTarget === `${normalizedAllowed.origin}${normalizedAllowed.pathname}`.toLowerCase();
  }

  return false;
}

function isSafeExternalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractM3uArg(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue;
    if (/\.m3u8?$/i.test(arg)) {
      return path.resolve(arg);
    }
  }
  return null;
}

function attachWindowNavigationGuards(win: BrowserWindow): void {
  const wc = win.webContents;

  wc.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalHttpUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  wc.on('will-navigate', (event, targetUrl) => {
    if (isAllowedNavigationUrl(targetUrl, app.isPackaged)) {
      return;
    }
    event.preventDefault();
    if (isSafeExternalHttpUrl(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
  });

  wc.on('will-redirect', (event, targetUrl) => {
    if (isAllowedNavigationUrl(targetUrl, app.isPackaged)) {
      return;
    }
    event.preventDefault();
  });
}

function createMainWindow(): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(1360, workArea.width);
  const height = Math.min(820, workArea.height);

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#060913',
    icon: path.join(app.getAppPath(), 'build', 'icon.png'),
    title: 'VortixTV',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: true,
    },
  });

  win.setMenu(null);
  attachWindowNavigationGuards(win);

  const pushState = () => {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.WINDOW_STATE_CHANGED, getWindowStateSnapshot(win));
    }
  };

  win.on('maximize', pushState);
  win.on('unmaximize', pushState);
  win.on('enter-full-screen', pushState);
  win.on('leave-full-screen', pushState);
  win.on('minimize', pushState);
  win.on('restore', pushState);

  const wcId = win.webContents.id;
  win.on('closed', () => {
    updateKeepAwake(wcId, false);
    if (mainWindow === win) {
      mainWindow = null;
    }
  });
  win.webContents.on('render-process-gone', () => {
    updateKeepAwake(wcId, false);
  });

  win.once('ready-to-show', () => {
    win.show();
    if (pendingPlaylistFile) {
      win.webContents.send(IPC_CHANNELS.APP_OPEN_PLAYLIST_FILE, pendingPlaylistFile);
      pendingPlaylistFile = null;
    }
  });

  if (app.isPackaged) {
    void win.loadFile(getPackagedRendererEntry());
  } else {
    void win.loadURL(DEV_SERVER_URL).catch(() => {
      // Renderer UI is scaffolded in Prompt 3; load fallback if dev server is not running
      void win.loadFile(getPackagedRendererEntry()).catch(() => undefined);
    });
  }

  return win;
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  pendingPlaylistFile = extractM3uArg(process.argv);

  app.on('second-instance', (_event, argv) => {
    const openedFile = extractM3uArg(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (openedFile) {
        mainWindow.webContents.send(IPC_CHANNELS.APP_OPEN_PLAYLIST_FILE, openedFile);
      }
    } else if (openedFile) {
      pendingPlaylistFile = openedFile;
    }
  });

  app.whenReady().then(async () => {
    // YouTube embed iframes inside packaged file:// Electron windows require an https Referer to avoid Error 153
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['https://www.youtube-nocookie.com/embed/*', 'https://www.youtube.com/embed/*'] },
      (details, callback) => {
        details.requestHeaders.Referer = 'https://www.youtube-nocookie.com/';
        callback({ requestHeaders: details.requestHeaders });
      }
    );

    const userDataDir = app.getPath('userData');
    const profileStore = new ProfileStore(userDataDir);
    const progressStore = new PlaybackProgressStore(userDataDir);
    const epgMappings = new EpgMappingStore(userDataDir);
    const stalker = new StalkerService();
    const xtream = new XtreamService();
    const m3u = new M3uService();
    const xmltv = new XmltvService(epgMappings);
    const tmdb = new TmdbService();
    const trakt = new TraktService();
    const openSubtitles = new OpenSubtitlesService();

    const defaultRecordingsDir = path.join(app.getPath('videos'), 'VortixTV Recordings');
    const defaultDownloadsDir = path.join(app.getPath('downloads'), 'VortixTV Downloads');

    dvrRecorder = new DvrRecorderService({
      userDataDir,
      defaultRecordingsDir,
      onStateChange: (recordings) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.DVR_STATE_CHANGED, recordings);
        }
      },
    });
    vodDownloader = new VodDownloaderService({
      userDataDir,
      defaultDownloadsDir,
      onStateChange: (downloads) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.DOWNLOADS_STATE_CHANGED, downloads);
        }
      },
    });

    const broadcastExternalState = (evt: ExternalPlaybackStateEvent) => {
      updateKeepAwake(EXTERNAL_PLAYBACK_KEEP_AWAKE_ID, evt.state === 'playing');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.PLAYERS_PLAYBACK_STATE, evt);
      }
    };

    mpvPlayer = new MpvPlayerController({
      progressStore,
      onStateChange: broadcastExternalState,
    });
    vlcPlayer = new VlcPlayerController({
      progressStore,
      onStateChange: broadcastExternalState,
    });

    catalogIndex = new CatalogIndexClient({
      userDataDir,
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
    });

    localProxy = new LocalProxyService({
      onStalkerAuthFailure: async (ctx) => {
        const profile = ctx.profileId
          ? await profileStore.getProfileById(ctx.profileId)
          : ctx.portal && ctx.mac
            ? {
                id: 'transient',
                name: 'Stalker',
                type: 'stalker' as const,
                portal: ctx.portal,
                mac: ctx.mac,
              }
            : null;
        if (!profile) return null;
        const streamType =
          ctx.streamType === 'vod' || ctx.streamType === 'series' ? ctx.streamType : 'itv';
        return stalker.refreshForProxy(profile, ctx.cmd, streamType);
      },
    });
    await localProxy.start();

    let updaterStatus: AutoUpdateStatus = {
      state: app.isPackaged ? 'idle' : 'dev-mode',
      currentVersion: app.getVersion(),
      message: app.isPackaged
        ? 'Ready to check GitHub Releases for updates.'
        : 'Running unpacked dev build — auto-updater activates in packaged installers.',
    };

    const publishUpdaterStatus = (patch: Partial<AutoUpdateStatus>) => {
      updaterStatus = {
        ...updaterStatus,
        ...patch,
        currentVersion: app.getVersion(),
      };
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC_CHANNELS.UPDATER_STATUS_CHANGED, updaterStatus);
      }
    };

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.on('checking-for-update', () => {
      publishUpdaterStatus({ state: 'checking', message: 'Checking GitHub Releases…' });
    });
    autoUpdater.on('update-available', (info) => {
      publishUpdaterStatus({
        state: 'available',
        availableVersion: info.version,
        releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined,
        message: `Update v${info.version} is available.`,
      });
    });
    autoUpdater.on('update-not-available', () => {
      publishUpdaterStatus({
        state: 'not-available',
        message: `VortixTV v${app.getVersion()} is up to date.`,
      });
    });
    autoUpdater.on('download-progress', (p) => {
      publishUpdaterStatus({
        state: 'downloading',
        progressPct: Math.round(p.percent * 10) / 10,
        bytesPerSecond: p.bytesPerSecond,
        message: `Downloading update (${Math.round(p.percent)}%)…`,
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      publishUpdaterStatus({
        state: 'downloaded',
        availableVersion: info.version,
        progressPct: 100,
        message: `v${info.version} downloaded — restart VortixTV to install.`,
      });
    });
    autoUpdater.on('error', (err) => {
      publishUpdaterStatus({
        state: 'error',
        message: err?.message || 'Unable to check for updates.',
      });
    });

    const updaterController = {
      getStatus: () => updaterStatus,
      check: async (): Promise<AutoUpdateStatus> => {
        if (!app.isPackaged) {
          publishUpdaterStatus({
            state: 'dev-mode',
            message: 'Auto-updater runs in packaged installer builds (v' + app.getVersion() + ').',
          });
          return updaterStatus;
        }
        try {
          publishUpdaterStatus({ state: 'checking', message: 'Checking GitHub Releases…' });
          await autoUpdater.checkForUpdates();
        } catch (err) {
          publishUpdaterStatus({
            state: 'error',
            message: err instanceof Error ? err.message : String(err),
          });
        }
        return updaterStatus;
      },
      download: async (): Promise<{ ok: boolean; error?: string }> => {
        if (!app.isPackaged) {
          return { ok: false, error: 'Download is available only in packaged builds.' };
        }
        try {
          await autoUpdater.downloadUpdate();
          return { ok: true };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      },
      install: (): boolean => {
        if (!app.isPackaged || updaterStatus.state !== 'downloaded') {
          return false;
        }
        autoUpdater.quitAndInstall(false, true);
        return true;
      },
    };

    registerIpcHandlers({
      localProxy,
      stalker,
      xtream,
      m3u,
      xmltv,
      epgMappings,
      catalogIndex,
      profileStore,
      progressStore,
      mpvPlayer,
      vlcPlayer,
      tmdb,
      trakt,
      dvrRecorder,
      vodDownloader,
      openSubtitles,
      updater: updaterController,
      setKeepAwake: updateKeepAwake,
    });

    mainWindow = createMainWindow();

    // Optional forward-only update check on packaged builds (disabled during --smoke-test)
    if (app.isPackaged && !process.argv.includes('--smoke-test')) {
      void autoUpdater.checkForUpdates().catch(() => undefined);
    }

    // Smoke-test mode verifies renderer load, zero console errors, localProxy, and unpacked catalogWorker
    if (process.argv.includes('--smoke-test') && mainWindow) {
      const smokeWin = mainWindow;
      const consoleErrors: string[] = [];
      smokeWin.webContents.on('console-message', (_e, level, message) => {
        if (level >= 3) {
          consoleErrors.push(message);
        }
      });
      smokeWin.webContents.once('did-finish-load', async () => {
        try {
          await new Promise((r) => setTimeout(r, 800));
          const stats = await catalogIndex?.getStats('__smoke_check__');
          const proxyInfo = localProxy?.getInfo();
          const hasBridge = await smokeWin.webContents.executeJavaScript(
            'Boolean(window.vortixDesktop && typeof window.vortixDesktop.detectPlayers === "function")'
          );
          const rootRendered = await smokeWin.webContents.executeJavaScript(
            'Boolean(document.getElementById("root") && document.getElementById("root").children.length > 0)'
          );
          const summary = {
            smokeOk:
              consoleErrors.length === 0 &&
              Boolean(stats) &&
              Boolean(proxyInfo?.port) &&
              Boolean(hasBridge) &&
              Boolean(rootRendered),
            packaged: app.isPackaged,
            workerPath: catalogIndex?.getWorkerPath(),
            workerStatsOk: Boolean(stats),
            proxyPort: proxyInfo?.port || 0,
            hasBridge: Boolean(hasBridge),
            rootRendered: Boolean(rootRendered),
            consoleErrors,
          };
          console.log(JSON.stringify(summary));
          if (process.env.VORTIX_SMOKE_REPORT) {
            fs.writeFileSync(process.env.VORTIX_SMOKE_REPORT, JSON.stringify(summary, null, 2), 'utf8');
          }
          if (!summary.smokeOk) {
            app.exit(1);
            return;
          }
          app.quit();
        } catch (err) {
          console.error('SMOKE_TEST_FAILED', err);
          app.exit(1);
        }
      });
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  let isShuttingDown = false;
  app.on('will-quit', (event) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    event.preventDefault();
    releaseAllKeepAwake();
    Promise.race([
      Promise.allSettled([
        dvrRecorder ? dvrRecorder.stopAll() : Promise.resolve(),
        vodDownloader ? vodDownloader.pauseAll() : Promise.resolve(),
        mpvPlayer ? mpvPlayer.disposeAll() : Promise.resolve(),
        vlcPlayer ? vlcPlayer.disposeAll() : Promise.resolve(),
        localProxy ? localProxy.stop() : Promise.resolve(),
        catalogIndex ? catalogIndex.shutdown() : Promise.resolve(),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ]).finally(() => {
      app.exit(0);
    });
  });
}
