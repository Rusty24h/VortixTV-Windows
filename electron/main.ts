import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  Notification,
  powerSaveBlocker,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import type { ExternalPlaybackStateEvent } from '../src/shared/types/playback';
import { IPC_CHANNELS } from './ipc/channels';
import { getWindowStateSnapshot, registerIpcHandlers } from './ipc/registerHandlers';
import { AppUpdateService, type ElectronUpdaterLike } from './services/appUpdateService';
import { CatalogIndexClient } from './services/catalogIndexClient';
import { DvrRecorderService } from './services/dvrRecorder';
import { EmbeddedMpvController } from './services/embeddedMpv';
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
let appTray: Tray | null = null;
let allowWindowClose = false;
let localProxy: LocalProxyService | null = null;
let catalogIndex: CatalogIndexClient | null = null;
let mpvPlayer: MpvPlayerController | null = null;
let vlcPlayer: VlcPlayerController | null = null;
let embeddedMpv: EmbeddedMpvController | null = null;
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

function createMainWindow(profileStore?: ProfileStore, initialSettings?: {
  surfaceTheme?: string;
  windowStartupMode?: 'last' | 'maximized' | 'fullscreen';
  windowBounds?: { width: number; height: number; x?: number; y?: number; maximized?: boolean };
}): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const savedBounds = initialSettings?.windowBounds;
  const startupMode = initialSettings?.windowStartupMode || 'last';

  let width = Math.min(1360, workArea.width);
  let height = Math.min(820, workArea.height);
  let x: number | undefined;
  let y: number | undefined;

  if (startupMode === 'last' && savedBounds && savedBounds.width >= 960 && savedBounds.height >= 600) {
    width = Math.min(savedBounds.width, workArea.width);
    height = Math.min(savedBounds.height, workArea.height);
    if (typeof savedBounds.x === 'number' && typeof savedBounds.y === 'number') {
      const displays = screen.getAllDisplays();
      const visibleOnDisplay = displays.some(
        (d) =>
          savedBounds.x! >= d.workArea.x - 100 &&
          savedBounds.x! < d.workArea.x + d.workArea.width - 100 &&
          savedBounds.y! >= d.workArea.y - 40 &&
          savedBounds.y! < d.workArea.y + d.workArea.height - 100
      );
      if (visibleOnDisplay) {
        x = savedBounds.x;
        y = savedBounds.y;
      }
    }
  }

  const win = new BrowserWindow({
    width,
    height,
    ...(x !== undefined && y !== undefined ? { x, y } : {}),
    minWidth: 960,
    minHeight: 600,
    frame: false,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: initialSettings?.surfaceTheme === 'black-oled' ? '#000000' : '#060913',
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

  let boundsSaveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleBoundsSave = () => {
    if (!profileStore || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      if (win.isDestroyed()) return;
      const maximized = win.isMaximized();
      const b = maximized ? win.getNormalBounds() : win.getBounds();
      void profileStore
        .updateSettings({
          windowBounds: {
            width: b.width,
            height: b.height,
            x: b.x,
            y: b.y,
            maximized,
          },
        })
        .catch(() => undefined);
    }, 500);
  };

  win.on('maximize', () => {
    pushState();
    scheduleBoundsSave();
  });
  win.on('unmaximize', () => {
    pushState();
    scheduleBoundsSave();
  });
  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);
  win.on('enter-full-screen', pushState);
  win.on('leave-full-screen', pushState);
  win.on('minimize', pushState);
  win.on('restore', pushState);

  const wcId = win.webContents.id;
  win.on('close', (event) => {
    if (allowWindowClose || process.argv.includes('--smoke-test')) {
      return;
    }
    const activeRecs = dvrRecorder ? dvrRecorder.getActiveCount() : 0;
    const activeDls = vodDownloader ? vodDownloader.getActiveCount() : 0;
    if (activeRecs > 0 || activeDls > 0) {
      event.preventDefault();
      const parts: string[] = [];
      if (activeRecs > 0) parts.push(`${activeRecs} live DVR recording${activeRecs > 1 ? 's' : ''}`);
      if (activeDls > 0) parts.push(`${activeDls} offline download${activeDls > 1 ? 's' : ''}`);
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning',
        title: 'Active Transfers Running',
        message: `VortixTV has ${parts.join(' and ')} in progress.`,
        detail: 'Minimize to the Windows system tray to keep transfers running in the background, or stop them and quit.',
        buttons: ['Minimize to Tray', 'Stop & Quit', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
      });
      if (choice === 0) {
        win.hide();
      } else if (choice === 1) {
        allowWindowClose = true;
        win.close();
      }
      return;
    }

    if (profileStore) {
      // Honor minimize-to-tray preference cleanly on normal close
      void profileStore
        .getSettings()
        .then((s) => {
          if (s.minimizeToTray && !allowWindowClose && !win.isDestroyed()) {
            win.hide();
          } else {
            allowWindowClose = true;
            if (!win.isDestroyed()) win.close();
          }
        })
        .catch(() => {
          allowWindowClose = true;
          if (!win.isDestroyed()) win.close();
        });
      event.preventDefault();
    }
  });

  win.on('closed', () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    updateKeepAwake(wcId, false);
    if (mainWindow === win) {
      mainWindow = null;
    }
  });
  win.webContents.on('render-process-gone', () => {
    updateKeepAwake(wcId, false);
  });

  let shownOnce = false;
  const revealMainWindow = () => {
    if (shownOnce || win.isDestroyed()) return;
    shownOnce = true;
    if (win.isMinimized()) win.restore();
    win.show();
    if (startupMode === 'fullscreen') {
      win.setFullScreen(true);
    } else if (startupMode === 'maximized' || (startupMode === 'last' && savedBounds?.maximized)) {
      win.maximize();
    }
    if (!process.argv.includes('--smoke-test')) {
      win.moveTop();
      win.focus();
    }
    if (pendingPlaylistFile) {
      win.webContents.send(IPC_CHANNELS.APP_OPEN_PLAYLIST_FILE, pendingPlaylistFile);
      pendingPlaylistFile = null;
    }
  };

  win.once('ready-to-show', revealMainWindow);
  win.webContents.once('did-finish-load', () => {
    if (!shownOnce) revealMainWindow();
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
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.moveTop();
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
    const xmltv = new XmltvService(epgMappings, {
      cacheDir: path.join(userDataDir, 'epg-cache'),
    });
    const tmdb = new TmdbService();
    const trakt = new TraktService();
    const openSubtitles = new OpenSubtitlesService();

    const defaultRecordingsDir = path.join(app.getPath('videos'), 'VortixTV Recordings');
    const defaultDownloadsDir = path.join(app.getPath('downloads'), 'VortixTV Downloads');
    const isSmokeTest = process.argv.includes('--smoke-test');
    const iconPath = path.join(app.getAppPath(), 'build', 'icon.png');

    const showDesktopNotification = async (title: string, body: string): Promise<boolean> => {
      if (isSmokeTest || !Notification.isSupported()) return false;
      try {
        const s = await profileStore.getSettings().catch(() => undefined);
        if (s?.desktopNotifications === false) return false;
        const notif = new Notification({
          title: title.slice(0, 120),
          body: body.slice(0, 240),
          icon: iconPath,
        });
        notif.on('click', () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
        });
        notif.show();
        return true;
      } catch {
        return false;
      }
    };

    let lastDvrStatuses = new Map<string, string>();
    let lastDownloadStatuses = new Map<string, string>();
    let latestDvrSnapshot: Array<{ id: string; channelName: string; status: string }> = [];
    let latestDownloadsSnapshot: Array<{ id: string; title: string; status: string }> = [];
    let refreshTrayUi = () => {};

    dvrRecorder = new DvrRecorderService({
      userDataDir,
      defaultRecordingsDir,
      onStateChange: (recordings) => {
        latestDvrSnapshot = recordings;
        for (const r of recordings) {
          const prev = lastDvrStatuses.get(r.id);
          if (prev !== r.status) {
            lastDvrStatuses.set(r.id, r.status);
            if (!prev && r.status === 'recording') {
              void showDesktopNotification('DVR Recording Started', `Recording ${r.channelName}`);
            } else if (prev === 'recording' && (r.status === 'completed' || r.status === 'stopped')) {
              void showDesktopNotification('DVR Recording Saved', `${r.channelName} (${r.fileName})`);
            }
          }
        }
        refreshTrayUi();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.DVR_STATE_CHANGED, recordings);
        }
      },
    });
    vodDownloader = new VodDownloaderService({
      userDataDir,
      defaultDownloadsDir,
      fetchSidecarSubtitle: async (subReq) => {
        const settings = await profileStore.getSettings().catch(() => undefined);
        const hits = await openSubtitles.search({
          apiKey: settings?.openSubtitlesApiKey || '',
          query: subReq.query,
          language: subReq.language || 'en',
          kind: subReq.kind,
          seasonNum: subReq.seasonNum,
          episodeNum: subReq.episodeNum,
          tmdbId: subReq.tmdbId,
          imdbId: subReq.imdbId,
          provider: 'free',
        });
        const first = hits[0];
        if (!first) return null;
        const dl = await openSubtitles.download({
          apiKey: settings?.openSubtitlesApiKey || '',
          fileId: first.fileId,
          downloadUrl: first.downloadUrl,
          fileName: first.fileName,
          source: first.source || 'free',
        });
        return { text: dl.text, fileName: dl.fileName };
      },
      onStateChange: (downloads) => {
        latestDownloadsSnapshot = downloads;
        for (const d of downloads) {
          const prev = lastDownloadStatuses.get(d.id);
          if (prev !== d.status) {
            lastDownloadStatuses.set(d.id, d.status);
            if (prev === 'downloading' && d.status === 'completed') {
              void showDesktopNotification(
                'Offline Download Complete',
                d.subtitleFilePath
                  ? `${d.title} (with .srt subtitle)`
                  : `${d.title} is ready for offline playback`
              );
            }
          }
        }
        refreshTrayUi();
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
    embeddedMpv = new EmbeddedMpvController({
      progressStore,
      onStateChange: (evt) => {
        updateKeepAwake(-2, evt.state === 'playing' || evt.state === 'buffering');
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.EMBEDDED_MPV_STATE_CHANGED, evt);
        }
      },
      onInput: (evt) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.EMBEDDED_MPV_INPUT, evt);
        }
      },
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

    const appUpdateService = new AppUpdateService({
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      updater: autoUpdater as unknown as ElectronUpdaterLike,
      getCheckOnStartup: async () =>
        (await profileStore.getSettings()).checkUpdatesOnStartup !== false,
      onStatusChange: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.UPDATER_STATUS_CHANGED, status);
        }
      },
    });

    const updaterController = {
      getStatus: () => appUpdateService.getStatus(),
      check: () => appUpdateService.checkForUpdates(),
      download: () => appUpdateService.downloadUpdate(),
      install: () => appUpdateService.installUpdate(),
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
      embeddedMpv,
      tmdb,
      trakt,
      dvrRecorder,
      vodDownloader,
      openSubtitles,
      updater: updaterController,
      setKeepAwake: updateKeepAwake,
      showNotification: showDesktopNotification,
    });

    const initialSettings = await profileStore.getSettings().catch(() => undefined);
    mainWindow = createMainWindow(profileStore, initialSettings);
    embeddedMpv.attachParentWindow(mainWindow);

    // Windows System Tray for background DVR/downloads & quick restore
    if (!isSmokeTest) {
      try {
        const trayIcon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
        appTray = new Tray(trayIcon);
        appTray.setToolTip('VortixTV');
        const showApp = () => {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        };
        const rebuildTrayMenu = () => {
          if (!appTray) return;
          const pinned = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isAlwaysOnTop());
          const activeRecs = latestDvrSnapshot.filter((r) => r.status === 'recording');
          const activeDls = latestDownloadsSnapshot.filter(
            (d) => d.status === 'downloading' || d.status === 'queued'
          );

          const tipParts: string[] = [];
          if (activeRecs.length > 0) {
            tipParts.push(`${activeRecs.length} DVR recording${activeRecs.length > 1 ? 's' : ''}`);
          }
          if (activeDls.length > 0) {
            tipParts.push(`${activeDls.length} download${activeDls.length > 1 ? 's' : ''}`);
          }
          appTray.setToolTip(tipParts.length > 0 ? `VortixTV — ${tipParts.join(' · ')}` : 'VortixTV');

          const template: Electron.MenuItemConstructorOptions[] = [
            { label: 'Open VortixTV', click: showApp },
          ];
          if (activeRecs.length > 0 || activeDls.length > 0) {
            template.push({ type: 'separator' });
            if (activeRecs.length > 0) {
              template.push({
                label: `● Recording: ${activeRecs.map((r) => r.channelName).slice(0, 2).join(', ')}`,
                enabled: false,
              });
            }
            if (activeDls.length > 0) {
              template.push({
                label: `↓ Active Downloads: ${activeDls.length}`,
                enabled: false,
              });
              template.push({
                label: 'Pause All Downloads',
                click: () => {
                  void vodDownloader?.pauseAll();
                },
              });
            }
          }
          template.push(
            { type: 'separator' },
            {
              label: 'Always on Top (PiP)',
              type: 'checkbox',
              checked: pinned,
              click: () => {
                if (!mainWindow || mainWindow.isDestroyed()) return;
                mainWindow.setAlwaysOnTop(!mainWindow.isAlwaysOnTop(), 'screen-saver');
                mainWindow.webContents.send(
                  IPC_CHANNELS.WINDOW_STATE_CHANGED,
                  getWindowStateSnapshot(mainWindow)
                );
                rebuildTrayMenu();
              },
            },
            { type: 'separator' },
            {
              label: 'Quit VortixTV',
              click: () => {
                allowWindowClose = true;
                app.quit();
              },
            }
          );
          appTray.setContextMenu(Menu.buildFromTemplate(template));
        };
        refreshTrayUi = rebuildTrayUi;
        function rebuildTrayUi() {
          rebuildTrayMenu();
        }
        rebuildTrayMenu();
        appTray.on('click', showApp);
        appTray.on('double-click', showApp);
      } catch {
        // non-fatal tray creation failure
      }
    }

    // Forward-only startup update check (honors checkUpdatesOnStartup setting)
    if (app.isPackaged && !process.argv.includes('--smoke-test')) {
      void appUpdateService.checkOnStartup().catch(() => undefined);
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
  app.on('before-quit', () => {
    allowWindowClose = true;
  });
  app.on('will-quit', (event) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    event.preventDefault();
    if (appTray) {
      try {
        appTray.destroy();
      } catch {
        // ignore
      }
      appTray = null;
    }
    releaseAllKeepAwake();
    Promise.race([
      Promise.allSettled([
        dvrRecorder ? dvrRecorder.stopAll() : Promise.resolve(),
        vodDownloader ? vodDownloader.pauseAll() : Promise.resolve(),
        mpvPlayer ? mpvPlayer.disposeAll() : Promise.resolve(),
        vlcPlayer ? vlcPlayer.disposeAll() : Promise.resolve(),
        embeddedMpv ? embeddedMpv.dispose() : Promise.resolve(),
        localProxy ? localProxy.stop() : Promise.resolve(),
        catalogIndex ? catalogIndex.shutdown() : Promise.resolve(),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ]).finally(() => {
      app.exit(0);
    });
  });
}
