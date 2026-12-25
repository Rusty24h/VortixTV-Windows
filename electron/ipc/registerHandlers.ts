import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import type {
  CatalogCategory,
  CatalogItem,
  CatalogKind,
  EpgChannelMapping,
  RichMediaMetadata,
} from '../../src/shared/types/media';
import type {
  AppSettings,
  AutoUpdateStatus,
  FavoriteEntry,
  PortalProfile,
  VortixBackupPayload,
  WatchHistoryEntry,
  WindowStateSnapshot,
} from '../../src/shared/types/profile';
import type {
  CatalogPageRequest,
  CatalogSearchRequest,
  ProxyUrlRequest,
  StalkerArchiveLinkRequest,
  StalkerCreateLinkRequest,
  WindowMediaControlsState,
  XmltvLoadRequest,
} from '../../src/shared/types/ipc';
import type {
  EmbeddedMpvBounds,
  EmbeddedMpvControlCommand,
  EmbeddedMpvLoadRequest,
  ExternalControlRequest,
  ExternalLaunchRequest,
  ExternalPlayerKind,
  PlaybackProgressRecord,
} from '../../src/shared/types/playback';
import { IPC_CHANNELS } from './channels';
import type { CatalogIndexClient } from '../services/catalogIndexClient';
import {
  buildFavoritesM3u,
  probeChannelsBatch,
  runNetworkSpeedTest,
} from '../services/diagnosticsService';
import { applyWindowsTaskbarMediaControls } from '../services/windowsTaskbarControls';
import type { DvrRecorderService } from '../services/dvrRecorder';
import type { EmbeddedMpvController } from '../services/embeddedMpv';
import type { EpgMappingStore } from '../services/epgMappingStore';
import { buildXtreamXmltvUrl } from '../services/xtreamService';
import type { LocalProxyService } from '../services/localProxy';
import type { M3uService } from '../services/m3uService';
import type { MpvPlayerController } from '../services/mpvPlayer';
import { decodeSubtitleBytes, type OpenSubtitlesService } from '../services/openSubtitlesService';
import type { ProfileStore } from '../services/profileStore';
import type { PlaybackProgressStore } from '../services/progressStore';
import type { StalkerService } from '../services/stalkerService';
import { extractYoutubeVideoId, type TmdbService } from '../services/tmdbService';
import type { TraktService } from '../services/traktService';
import type { VlcPlayerController } from '../services/vlcPlayer';
import type { VodDownloaderService } from '../services/vodDownloader';
import { encodeVtxSyncCode, validateAndImportVtxSyncCode } from '../services/vtxSync';
import type { XmltvService } from '../services/xmltvService';
import { buildXtreamTimeshiftUrl, type XtreamService } from '../services/xtreamService';

export interface BackendServices {
  localProxy: LocalProxyService;
  stalker: StalkerService;
  xtream: XtreamService;
  m3u: M3uService;
  xmltv: XmltvService;
  epgMappings: EpgMappingStore;
  catalogIndex: CatalogIndexClient;
  profileStore: ProfileStore;
  progressStore: PlaybackProgressStore;
  mpvPlayer: MpvPlayerController;
  vlcPlayer: VlcPlayerController;
  embeddedMpv: EmbeddedMpvController;
  tmdb: TmdbService;
  trakt: TraktService;
  dvrRecorder: DvrRecorderService;
  vodDownloader: VodDownloaderService;
  openSubtitles: OpenSubtitlesService;
  updater: {
    getStatus: () => AutoUpdateStatus;
    check: () => Promise<AutoUpdateStatus>;
    download: () => Promise<{ ok: boolean; error?: string }>;
    install: () => boolean;
  };
  setKeepAwake: (webContentsId: number, active: boolean) => boolean;
  showNotification?: (title: string, body: string) => Promise<boolean> | boolean;
}

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'github.com',
  'ko-fi.com',
  'www.ko-fi.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'trakt.tv',
  'www.trakt.tv',
  'auth.trakt.tv',
  'developer.trakt.tv',
  'themoviedb.org',
  'www.themoviedb.org',
]);

function extractPortalMetadata(
  portalInfo?: Record<string, unknown>
): RichMediaMetadata | null {
  if (!portalInfo || typeof portalInfo !== 'object') return null;
  const info =
    portalInfo.info && typeof portalInfo.info === 'object'
      ? (portalInfo.info as Record<string, unknown>)
      : portalInfo;

  const backdropList = Array.isArray(info.backdrop_path)
    ? (info.backdrop_path as unknown[]).filter((x): x is string => typeof x === 'string' && /^https?:\/\//i.test(x))
    : typeof info.backdrop_path === 'string' && /^https?:\/\//i.test(info.backdrop_path)
      ? [info.backdrop_path]
      : [];

  const posterRaw = info.movie_image || info.cover_big || info.cover || info.poster;
  const posterUrl = typeof posterRaw === 'string' && /^https?:\/\//i.test(posterRaw) ? posterRaw : undefined;
  const overview = String(info.plot || info.description || '').trim() || undefined;
  const director = String(info.director || '').trim() || undefined;
  const genreStr = String(info.genre || info.genres_str || '').trim();
  const genres = genreStr
    ? genreStr
        .split(/[,/|]/)
        .map((g) => g.trim())
        .filter(Boolean)
    : [];

  const castStr = String(info.cast || info.actors || '').trim();
  const cast = castStr
    ? castStr
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean)
        .slice(0, 8)
        .map((name) => ({ name }))
    : [];

  let runtimeMin: number | undefined;
  if (typeof info.duration_secs === 'number' && info.duration_secs > 60) {
    runtimeMin = Math.round(info.duration_secs / 60);
  } else if (typeof info.duration === 'string') {
    const hms = info.duration.match(/^(\d+):(\d+):(\d+)/);
    if (hms) {
      runtimeMin = Number(hms[1]) * 60 + Number(hms[2]);
    } else {
      const mins = parseInt(info.duration, 10);
      if (Number.isFinite(mins) && mins > 0) runtimeMin = mins;
    }
  } else if (typeof info.episode_run_time === 'string' || typeof info.episode_run_time === 'number') {
    const mins = parseInt(String(info.episode_run_time), 10);
    if (Number.isFinite(mins) && mins > 0) runtimeMin = mins;
  }

  const ratingNum = Number(info.rating || info.rating_imdb || 0);
  const tmdbNum = Number(info.tmdb_id || info.tmdb || 0);
  const trailerYoutubeId = extractYoutubeVideoId(String(info.youtube_trailer || ''));
  const relDate = String(info.releasedate || info.releaseDate || info.release_date || '').trim();

  if (!overview && !backdropList[0] && !director && cast.length === 0 && !trailerYoutubeId && !tmdbNum) {
    return null;
  }

  return {
    source: 'portal',
    tmdbId: Number.isFinite(tmdbNum) && tmdbNum > 0 ? tmdbNum : undefined,
    title: typeof info.name === 'string' ? info.name : undefined,
    overview,
    releaseDate: relDate || undefined,
    year: relDate ? relDate.slice(0, 4) : undefined,
    runtimeMin,
    rating: Number.isFinite(ratingNum) && ratingNum > 0 ? Math.round(ratingNum * 10) / 10 : undefined,
    genres,
    director,
    cast,
    posterUrl,
    backdropUrl: backdropList[0],
    trailerYoutubeId,
  };
}

function getSenderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

export function getWindowStateSnapshot(win: BrowserWindow | null): WindowStateSnapshot {
  if (!win || win.isDestroyed()) {
    return { isMaximized: false, isFullScreen: false, isMinimized: false, isAlwaysOnTop: false };
  }
  return {
    isMaximized: win.isMaximized(),
    isFullScreen: win.isFullScreen(),
    isMinimized: win.isMinimized(),
    isAlwaysOnTop: win.isAlwaysOnTop(),
  };
}

export function registerIpcHandlers(services: BackendServices): void {
  const allowedM3uFilePaths = new Set<string>();

  // App
  ipcMain.handle(IPC_CHANNELS.APP_GET_VERSION, () => app.getVersion());
  ipcMain.handle(IPC_CHANNELS.APP_GET_USER_DATA_PATH, () => app.getPath('userData'));
  ipcMain.handle(IPC_CHANNELS.APP_OPEN_EXTERNAL, async (_e, rawUrl: string) => {
    try {
      const parsed = new URL(String(rawUrl || '').trim());
      if (parsed.protocol !== 'https:' || !ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
        return false;
      }
      await shell.openExternal(parsed.toString());
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle(
    IPC_CHANNELS.APP_NOTIFY,
    async (_e, req: { title: string; body: string }) => {
      if (!services.showNotification || !req?.title) return false;
      return Boolean(await services.showNotification(String(req.title), String(req.body || '')));
    }
  );

  // Window controls (sender-scoped)
  ipcMain.handle(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    getSenderWindow(event)?.minimize();
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, (event) => {
    const win = getSenderWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_FULLSCREEN, (event) => {
    const win = getSenderWindow(event);
    if (!win) return;
    win.setFullScreen(!win.isFullScreen());
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    getSenderWindow(event)?.close();
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_GET_STATE, (event) =>
    getWindowStateSnapshot(getSenderWindow(event))
  );
  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_ZOOM_FACTOR, (event, factor: number) => {
    const clamped = Math.max(0.85, Math.min(1.5, Number(factor) || 1));
    event.sender.setZoomFactor(clamped);
    return clamped;
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_ALWAYS_ON_TOP, (event, active: boolean) => {
    const win = getSenderWindow(event);
    if (!win || win.isDestroyed()) return false;
    win.setAlwaysOnTop(Boolean(active), 'screen-saver');
    const next = win.isAlwaysOnTop();
    win.webContents.send(IPC_CHANNELS.WINDOW_STATE_CHANGED, getWindowStateSnapshot(win));
    return next;
  });
  ipcMain.handle(
    IPC_CHANNELS.WINDOW_SET_MEDIA_CONTROLS,
    (event, state: WindowMediaControlsState) => {
      const win = getSenderWindow(event);
      if (!win || win.isDestroyed()) return false;
      return applyWindowsTaskbarMediaControls(win, state, (action) => {
        if (!win.isDestroyed()) {
          win.webContents.send(IPC_CHANNELS.WINDOW_MEDIA_CONTROL_ACTION, action);
        }
      });
    }
  );

  // Playback & Pure Pass-Through Loopback Proxy
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_KEEP_AWAKE, (event, active: boolean) =>
    services.setKeepAwake(event.sender.id, Boolean(active))
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_GET_PROXY_INFO, () => services.localProxy.getInfo());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_BUILD_PROXY_URL, (_event, req: ProxyUrlRequest) =>
    services.localProxy.buildProxyUrl(req)
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_ABORT_STREAMS, () => {
    services.localProxy.abortActiveStreams();
  });
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_GET_PROGRESS, (_e, mediaId: string) =>
    services.progressStore.get(mediaId)
  );
  ipcMain.handle(
    IPC_CHANNELS.PLAYBACK_SAVE_PROGRESS,
    (_e, record: Omit<PlaybackProgressRecord, 'updatedAt'>) =>
      services.progressStore.save(record)
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_LIST_PROGRESS, () => services.progressStore.list());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_OPEN_LOCAL_VIDEO, async (_e, filePath: string) => {
    const allowedVideoExts = new Set([
      '.mp4',
      '.mkv',
      '.m4v',
      '.mov',
      '.webm',
      '.ts',
      '.m2ts',
      '.avi',
      '.flv',
      '.wmv',
      '.mpg',
      '.mpeg',
      '.ogv',
    ]);
    const mpvPreferredExts = new Set([
      '.mkv',
      '.avi',
      '.wmv',
      '.flv',
      '.ts',
      '.m2ts',
      '.mpg',
      '.mpeg',
    ]);
    const resolved = path.resolve(String(filePath || '').trim());
    const ext = path.extname(resolved).toLowerCase();
    if (!resolved || !allowedVideoExts.has(ext)) {
      throw new Error(`Unsupported local video extension: ${ext || '(none)'}`);
    }
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) {
      throw new Error('Dropped path is not a readable video file.');
    }
    const id = `local_${crypto.createHash('sha1').update(resolved.toLowerCase()).digest('hex').slice(0, 12)}`;
    const playUrl = services.localProxy.registerLocalFile(id, resolved);
    const fileName = path.basename(resolved);
    const title = ext ? fileName.slice(0, -ext.length) : fileName;

    // Auto-detect sibling sidecar subtitle (.srt / .vtt / .ass) matching the dropped video filename
    let sidecarSub: { fileName: string; text: string; encoding: string } | null = null;
    const stem = ext ? resolved.slice(0, -ext.length) : resolved;
    for (const subExt of ['.srt', '.vtt', '.ass', '.ssa']) {
      try {
        const subPath = `${stem}${subExt}`;
        const subStat = await fs.stat(subPath);
        if (subStat.isFile() && subStat.size <= 10 * 1024 * 1024) {
          const buf = await fs.readFile(subPath);
          const decoded = decodeSubtitleBytes(buf);
          sidecarSub = {
            fileName: path.basename(subPath),
            text: decoded.text,
            encoding: decoded.encoding,
          };
          break;
        }
      } catch {
        // try next extension
      }
    }

    return {
      id,
      title,
      fileName,
      ext,
      playUrl,
      preferEmbeddedMpv: mpvPreferredExts.has(ext),
      sidecarSub,
    };
  });

  // External Players (MPV & VLC)
  ipcMain.handle(IPC_CHANNELS.PLAYERS_DETECT, async () => {
    const settings = await services.profileStore.getSettings();
    return {
      mpv: services.mpvPlayer.detect({ customPath: settings.mpvPath }),
      vlc: services.vlcPlayer.detect({ customPath: settings.vlcPath }),
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.PLAYERS_BROWSE_EXE,
    async (event, player: ExternalPlayerKind) => {
      const win = getSenderWindow(event);
      const label = player === 'mpv' ? 'MPV Executable (mpv.exe)' : 'VLC Executable (vlc.exe)';
      const result = await dialog.showOpenDialog(win ?? undefined!, {
        title: `Locate ${label}`,
        properties: ['openFile'],
        filters: [
          { name: 'Windows Executables', extensions: ['exe'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      const chosenPath = result.filePaths[0];
      await services.profileStore.updateSettings(
        player === 'mpv' ? { mpvPath: chosenPath } : { vlcPath: chosenPath }
      );
      return chosenPath;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.PLAYERS_LAUNCH_EXTERNAL,
    async (_event, req: ExternalLaunchRequest) => {
      const settings = await services.profileStore.getSettings();
      await services.embeddedMpv.stop().catch(() => undefined);
      if (req.player === 'mpv') {
        await services.vlcPlayer.disposeAll();
        return services.mpvPlayer.launch({
          ...req,
          customExePath: req.customExePath || settings.mpvPath,
        });
      }
      if (req.player === 'vlc') {
        await services.mpvPlayer.disposeAll();
        return services.vlcPlayer.launch({
          ...req,
          customExePath: req.customExePath || settings.vlcPath,
        });
      }
      throw new Error(`Unsupported external player: ${String(req.player)}`);
    }
  );

  // Embedded In-Window Native MPV
  ipcMain.handle(
    IPC_CHANNELS.EMBEDDED_MPV_LOAD,
    async (_event, req: EmbeddedMpvLoadRequest) => {
      const settings = await services.profileStore.getSettings();
      await services.mpvPlayer.disposeAll().catch(() => undefined);
      await services.vlcPlayer.disposeAll().catch(() => undefined);
      return services.embeddedMpv.load({
        ...req,
        customExePath: req.customExePath || settings.mpvPath,
      });
    }
  );
  ipcMain.handle(IPC_CHANNELS.EMBEDDED_MPV_STOP, () => services.embeddedMpv.stop());
  ipcMain.handle(
    IPC_CHANNELS.EMBEDDED_MPV_SET_BOUNDS,
    (_event, bounds: EmbeddedMpvBounds) => services.embeddedMpv.setBounds(bounds)
  );
  ipcMain.handle(
    IPC_CHANNELS.EMBEDDED_MPV_SET_VISIBLE,
    (_event, visible: boolean) => services.embeddedMpv.setVisible(visible)
  );
  ipcMain.handle(
    IPC_CHANNELS.EMBEDDED_MPV_CONTROL,
    (_event, command: EmbeddedMpvControlCommand) => services.embeddedMpv.control(command)
  );
  ipcMain.handle(IPC_CHANNELS.EMBEDDED_MPV_GET_STATE, () => services.embeddedMpv.getState());

  ipcMain.handle(
    IPC_CHANNELS.PLAYERS_CONTROL_EXTERNAL,
    async (_event, req: ExternalControlRequest) => {
      if (req.player === 'mpv') {
        return services.mpvPlayer.control(req.command, req.sessionId);
      }
      if (req.player === 'vlc') {
        return services.vlcPlayer.control(req.command, req.sessionId);
      }
      if (services.mpvPlayer.hasActiveSessions()) {
        return services.mpvPlayer.control(req.command, req.sessionId);
      }
      if (services.vlcPlayer.hasActiveSessions()) {
        return services.vlcPlayer.control(req.command, req.sessionId);
      }
      return false;
    }
  );

  // Stalker / Ministra
  ipcMain.handle(IPC_CHANNELS.STALKER_AUTHENTICATE, (_e, profile: PortalProfile) =>
    services.stalker.authenticate(profile)
  );
  ipcMain.handle(IPC_CHANNELS.STALKER_GET_GENRES, (_e, profile: PortalProfile) =>
    services.stalker.getGenres(profile)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_GET_CHANNELS,
    (_e, profile: PortalProfile, opts?: { genreId?: string; page?: number; forceAll?: boolean }) =>
      services.stalker.getChannels(profile, opts)
  );
  ipcMain.handle(IPC_CHANNELS.STALKER_GET_VOD_CATEGORIES, (_e, profile: PortalProfile) =>
    services.stalker.getVodCategories(profile)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_GET_VOD_ITEMS,
    (
      _e,
      profile: PortalProfile,
      opts?: { categoryId?: string; page?: number; sortBy?: string; search?: string }
    ) => services.stalker.getVodItems(profile, opts)
  );
  ipcMain.handle(IPC_CHANNELS.STALKER_GET_SERIES_CATEGORIES, (_e, profile: PortalProfile) =>
    services.stalker.getSeriesCategories(profile)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_GET_SERIES_ITEMS,
    (
      _e,
      profile: PortalProfile,
      opts?: { categoryId?: string; page?: number; sortBy?: string; search?: string }
    ) => services.stalker.getSeriesItems(profile, opts)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_GET_SERIES_SEASONS,
    (_e, profile: PortalProfile, seriesId: string, streamType?: 'vod' | 'series') =>
      services.stalker.getSeriesSeasons(profile, seriesId, streamType)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_CREATE_LINK,
    (_e, profile: PortalProfile, req: StalkerCreateLinkRequest) =>
      services.stalker.createLink(profile, req)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_CREATE_ARCHIVE_LINK,
    (_e, profile: PortalProfile, req: StalkerArchiveLinkRequest) =>
      services.stalker.createArchiveLink(profile, req)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_GET_SHORT_EPG,
    (_e, profile: PortalProfile, channelId: string, size?: number) =>
      services.stalker.getShortEpg(profile, channelId, size)
  );
  ipcMain.handle(
    IPC_CHANNELS.STALKER_GET_FULL_EPG,
    (_e, profile: PortalProfile, periodHours?: number) =>
      services.stalker.getFullEpg(profile, periodHours)
  );

  // Xtream Codes
  ipcMain.handle(IPC_CHANNELS.XTREAM_AUTHENTICATE, (_e, profile: PortalProfile) =>
    services.xtream.authenticate(profile)
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_GET_CATEGORIES,
    (_e, profile: PortalProfile, kind: CatalogKind) => services.xtream.getCategories(profile, kind)
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_GET_STREAMS,
    async (_e, profile: PortalProfile, kind: CatalogKind, categoryId?: string) => {
      const settings = await services.profileStore.getSettings();
      return services.xtream.getStreams(profile, kind, categoryId, settings.streamFormat);
    }
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_GET_VOD_INFO,
    (_e, profile: PortalProfile, vodId: string) => services.xtream.getVodInfo(profile, vodId)
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_GET_SERIES_INFO,
    (_e, profile: PortalProfile, seriesId: string) =>
      services.xtream.getSeriesInfo(profile, seriesId)
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_GET_SHORT_EPG,
    (_e, profile: PortalProfile, streamId: string, limit?: number) =>
      services.xtream.getShortEpg(profile, streamId, limit)
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_GET_ARCHIVE_EPG,
    (_e, profile: PortalProfile, streamId: string) =>
      services.xtream.getArchiveEpg(profile, streamId)
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_BUILD_ARCHIVE_URL,
    (
      _e,
      profile: PortalProfile,
      req: { streamId: string; startSec: number; durationSec: number }
    ) => ({
      url: buildXtreamTimeshiftUrl(profile, req.streamId, req.startSec, req.durationSec),
    })
  );
  ipcMain.handle(
    IPC_CHANNELS.XTREAM_SYNC_CATALOG,
    async (_e, profile: PortalProfile, kind: CatalogKind) => {
      const settings = await services.profileStore.getSettings();
      const [categories, items] = await Promise.all([
        services.xtream.getCategories(profile, kind),
        services.xtream.getStreams(profile, kind, undefined, settings.streamFormat),
      ]);
      const res = await services.catalogIndex.indexItems({
        profileId: profile.id,
        kind,
        items,
        categories,
      });
      return { indexed: res.indexed, categories: categories.length, partitions: res.partitions };
    }
  );

  // M3U / DRM
  ipcMain.handle(IPC_CHANNELS.M3U_OPEN_FILE_DIALOG, async (event) => {
    const win = getSenderWindow(event);
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      properties: ['openFile'],
      filters: [{ name: 'M3U Playlists', extensions: ['m3u', 'm3u8'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    const chosen = path.resolve(result.filePaths[0]);
    allowedM3uFilePaths.add(chosen);
    return chosen;
  });

  ipcMain.handle(
    IPC_CHANNELS.M3U_FETCH_AND_PARSE,
    async (
      _e,
      opts: {
        url?: string;
        filePath?: string;
        userAgent?: string;
        referer?: string;
        origin?: string;
        profileId?: string;
        indexAfterParse?: boolean;
      }
    ) => {
      let parsed;
      if (opts.filePath) {
        const resolvedPath = path.resolve(opts.filePath);
        const ext = path.extname(resolvedPath).toLowerCase();
        let authorized = allowedM3uFilePaths.has(resolvedPath);
        if (!authorized && (ext === '.m3u' || ext === '.m3u8')) {
          const { profiles } = await services.profileStore.listProfiles();
          authorized = profiles.some((p) => {
            const candidates = [p.m3uFileName, p.m3uUrl].filter(
              (v): v is string => typeof v === 'string' && v.length > 0 && !/^https?:\/\//i.test(v)
            );
            return candidates.some((c) => path.resolve(c) === resolvedPath);
          });
          if (authorized) {
            allowedM3uFilePaths.add(resolvedPath);
          }
        }
        if (!authorized) {
          throw new Error('Unauthorized local file path (select via openFileDialog first)');
        }
        parsed = await services.m3u.loadFromFile(resolvedPath);
      } else if (opts.url) {
        parsed = await services.m3u.fetchFromUrl({
          url: opts.url,
          userAgent: opts.userAgent,
          referer: opts.referer,
          origin: opts.origin,
        });
      } else {
        throw new Error('Either url or filePath is required');
      }

      if (opts.indexAfterParse && opts.profileId) {
        await Promise.all([
          services.catalogIndex.indexItems({
            profileId: opts.profileId,
            kind: 'live',
            items: parsed.live,
            categories: parsed.categories.filter((c) => c.kind === 'live'),
          }),
          services.catalogIndex.indexItems({
            profileId: opts.profileId,
            kind: 'vod',
            items: parsed.vod,
            categories: parsed.categories.filter((c) => c.kind === 'vod'),
          }),
          services.catalogIndex.indexItems({
            profileId: opts.profileId,
            kind: 'series',
            items: parsed.series,
            categories: parsed.categories.filter((c) => c.kind === 'series'),
          }),
        ]);
      }
      return parsed;
    }
  );

  ipcMain.handle(IPC_CHANNELS.M3U_PARSE_TEXT, (_e, rawText: string, baseUrl?: string) =>
    services.m3u.parseText(rawText, baseUrl)
  );

  // XMLTV / EPG & Manual Mappings
  ipcMain.handle(IPC_CHANNELS.EPG_LOAD_XMLTV, async (_e, req: XmltvLoadRequest) => {
    const catalog = await services.xmltv.loadFromUrls(req.urls, {
      profileId: req.profileId,
      userAgent: req.userAgent,
      referer: req.referer,
    });
    const programCount = Object.values(catalog.programsByChannel).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    return {
      channelCount: Object.keys(catalog.channelsById).length,
      programCount,
      sourceUrls: catalog.sourceUrls,
      fetchedAt: catalog.fetchedAt,
    };
  });

  ipcMain.handle(IPC_CHANNELS.EPG_LOAD_PORTAL, async (_e, profile: PortalProfile) => {
    const customUrls = [profile.epgUrl, ...(profile.extraEpgUrls || [])].filter(
      (u): u is string => typeof u === 'string' && u.trim().length > 0
    );

    if (profile.type === 'xtream') {
      const urls = [...customUrls];
      if (profile.xtreamUrl && profile.xtreamUser && profile.xtreamPass) {
        const portalXmltv = buildXtreamXmltvUrl(profile);
        if (portalXmltv && !urls.includes(portalXmltv)) {
          urls.unshift(portalXmltv);
        }
      }
      if (urls.length === 0) {
        return { channelCount: 0, programCount: 0, sourceUrls: [], fetchedAt: Date.now() };
      }
      const catalog = await services.xmltv.loadFromUrls(urls, {
        profileId: profile.id,
        userAgent: profile.userAgent,
        referer: profile.httpReferer,
        windowPastSec: 6 * 3600,
        windowFutureSec: 36 * 3600,
        maxProgramsPerChannel: 48,
      });
      const programCount = Object.values(catalog.programsByChannel).reduce(
        (sum, arr) => sum + arr.length,
        0
      );
      return {
        channelCount: Object.keys(catalog.channelsById).length,
        programCount,
        sourceUrls: catalog.sourceUrls,
        fetchedAt: catalog.fetchedAt,
      };
    }

    if (profile.type === 'stalker') {
      let extraCatalog = null;
      if (customUrls.length > 0) {
        extraCatalog = await services.xmltv
          .loadFromUrls(customUrls, {
            profileId: profile.id,
            userAgent: profile.userAgent,
            referer: profile.httpReferer,
            windowPastSec: 6 * 3600,
            windowFutureSec: 36 * 3600,
            maxProgramsPerChannel: 48,
          })
          .catch(() => null);
      }
      const stalkerMap = await services.stalker.getFullEpg(profile, 24).catch(() => ({}));
      const catalog = services.xmltv.ingestPortalPrograms(
        profile.id,
        stalkerMap,
        'stalker://get_epg_info',
        extraCatalog
      );
      const programCount = Object.values(catalog.programsByChannel).reduce(
        (sum, arr) => sum + arr.length,
        0
      );
      return {
        channelCount: Object.keys(catalog.channelsById).length,
        programCount,
        sourceUrls: catalog.sourceUrls,
        fetchedAt: catalog.fetchedAt,
      };
    }

    if (customUrls.length === 0) {
      return { channelCount: 0, programCount: 0, sourceUrls: [], fetchedAt: Date.now() };
    }
    const catalog = await services.xmltv.loadFromUrls(customUrls, {
      profileId: profile.id,
      userAgent: profile.userAgent,
      referer: profile.httpReferer,
      windowPastSec: 6 * 3600,
      windowFutureSec: 36 * 3600,
      maxProgramsPerChannel: 48,
    });
    const programCount = Object.values(catalog.programsByChannel).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    return {
      channelCount: Object.keys(catalog.channelsById).length,
      programCount,
      sourceUrls: catalog.sourceUrls,
      fetchedAt: catalog.fetchedAt,
    };
  });

  ipcMain.handle(IPC_CHANNELS.EPG_LOAD_CACHED, async (_e, profileId: string) => {
    if (!profileId) return null;
    const catalog = await services.xmltv.loadFromDiskCache(profileId);
    if (!catalog) return null;
    const programCount = Object.values(catalog.programsByChannel).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    return {
      channelCount: Object.keys(catalog.channelsById).length,
      programCount,
      sourceUrls: catalog.sourceUrls,
      fetchedAt: catalog.fetchedAt,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.EPG_GET_NOW_NEXT,
    (
      _e,
      req: {
        profileId?: string;
        channels: Array<{
          channelKey: string;
          epgChannelId?: string;
          tvgName?: string;
          name: string;
        }>;
        offsetHours?: number;
        fuzzy?: boolean;
      }
    ) => services.xmltv.getNowNextBatch(req)
  );

  ipcMain.handle(
    IPC_CHANNELS.EPG_GET_PROGRAMS,
    (
      _e,
      req: { epgChannelId: string; fromSec: number; toSec: number; offsetHours?: number }
    ) =>
      services.xmltv.getProgramsInRange(
        req.epgChannelId,
        req.fromSec,
        req.toSec,
        req.offsetHours ?? 0
      )
  );

  // Lightweight lookup cache of live channels per profile for resolving full-catalog EPG search hits
  const liveLookupCache = new Map<
    string,
    { byId: Map<string, CatalogItem>; byEpgId: Map<string, CatalogItem>; cachedAt: number }
  >();
  const getLiveChannelLookup = async (profileId: string) => {
    const existing = liveLookupCache.get(profileId);
    if (existing && Date.now() - existing.cachedAt < 5 * 60_000) {
      return existing;
    }
    const byId = new Map<string, CatalogItem>();
    const byEpgId = new Map<string, CatalogItem>();
    try {
      const page = await services.catalogIndex.queryPage({
        profileId,
        kind: 'live',
        offset: 0,
        limit: 70000,
      });
      for (const ch of page.items || []) {
        if (ch.id) byId.set(ch.id, ch);
        if (ch.epgChannelId) {
          byEpgId.set(ch.epgChannelId, ch);
          byEpgId.set(ch.epgChannelId.toLowerCase(), ch);
        }
      }
    } catch {
      // non-fatal
    }
    const entry = { byId, byEpgId, cachedAt: Date.now() };
    liveLookupCache.set(profileId, entry);
    return entry;
  };

  ipcMain.handle(
    IPC_CHANNELS.EPG_SEARCH_PROGRAMS,
    async (
      _e,
      req: {
        query: string;
        profileId?: string;
        channels?: Array<{
          id: string;
          channelKey: string;
          epgChannelId?: string;
          tvgName?: string;
          name: string;
        }>;
        offsetHours?: number;
        fuzzy?: boolean;
        horizonHours?: number;
        limit?: number;
      }
    ) => {
      const hits = await services.xmltv.searchPrograms(req);
      if (!req.profileId || hits.length === 0) return hits;
      const needsResolve = hits.some((h) => !h.channelId);
      if (!needsResolve) return hits;

      const lookup = await getLiveChannelLookup(req.profileId);
      return hits.map((h) => {
        const ch =
          (h.channelId ? lookup.byId.get(h.channelId) : undefined) ||
          lookup.byId.get(h.epgChannelId) ||
          lookup.byEpgId.get(h.epgChannelId) ||
          lookup.byEpgId.get(h.epgChannelId.toLowerCase());
        if (!ch) return h;
        return {
          ...h,
          channelId: ch.id,
          channelKey: ch.id,
          channelName: ch.name,
          icon: ch.logo || h.icon,
          channelItem: ch,
        };
      });
    }
  );

  ipcMain.handle(IPC_CHANNELS.EPG_GET_MAPPINGS, (_e, profileId?: string) =>
    services.epgMappings.list(profileId)
  );
  ipcMain.handle(
    IPC_CHANNELS.EPG_SET_MAPPING,
    (_e, mapping: Omit<EpgChannelMapping, 'updatedAt'>) => services.epgMappings.set(mapping)
  );
  ipcMain.handle(
    IPC_CHANNELS.EPG_DELETE_MAPPING,
    (_e, channelKey: string, profileId?: string) =>
      services.epgMappings.delete(channelKey, profileId)
  );

  // Off-thread 250k+ Catalog Index
  ipcMain.handle(
    IPC_CHANNELS.CATALOG_INDEX_ITEMS,
    (
      _e,
      req: {
        profileId: string;
        kind: CatalogKind;
        items: CatalogItem[];
        categories?: CatalogCategory[];
      }
    ) => {
      if (req?.profileId) liveLookupCache.delete(req.profileId);
      return services.catalogIndex.indexItems(req);
    }
  );
  ipcMain.handle(IPC_CHANNELS.CATALOG_QUERY_PAGE, (_e, req: CatalogPageRequest) =>
    services.catalogIndex.queryPage(req)
  );
  ipcMain.handle(IPC_CHANNELS.CATALOG_SEARCH, (_e, req: CatalogSearchRequest) =>
    services.catalogIndex.search(req)
  );
  ipcMain.handle(IPC_CHANNELS.CATALOG_GET_STATS, (_e, profileId: string) =>
    services.catalogIndex.getStats(profileId)
  );
  ipcMain.handle(IPC_CHANNELS.CATALOG_CLEAR, (_e, profileId: string, kind?: CatalogKind) =>
    services.catalogIndex.clear(profileId, kind)
  );

  // VTX1 Sync
  ipcMain.handle(
    IPC_CHANNELS.SYNC_EXPORT_VTX_CODE,
    async (_e, overrides?: Partial<VortixBackupPayload> & { compactQr?: boolean }) => {
      const payload = await services.profileStore.exportBackupPayload(overrides);
      return encodeVtxSyncCode(payload);
    }
  );
  ipcMain.handle(IPC_CHANNELS.SYNC_IMPORT_VTX_CODE, async (_e, code: string) => {
    const result = validateAndImportVtxSyncCode(code);
    if (!result.ok || !result.payload) {
      return result;
    }
    const applied = await services.profileStore.applyBackupPayload(result.payload);
    return {
      ok: true,
      payload: result.payload,
      restoredKeys: applied.restoredKeys,
      restoredProfiles: applied.restoredProfiles,
    };
  });

  // Profiles & Settings
  ipcMain.handle(IPC_CHANNELS.PROFILES_LIST, () => services.profileStore.listProfiles());
  ipcMain.handle(IPC_CHANNELS.PROFILES_SAVE, (_e, profile: PortalProfile) =>
    services.profileStore.saveProfile(profile)
  );
  ipcMain.handle(IPC_CHANNELS.PROFILES_DELETE, (_e, profileId: string) =>
    services.profileStore.deleteProfile(profileId)
  );
  ipcMain.handle(IPC_CHANNELS.PROFILES_SET_ACTIVE, (_e, profileId: string) =>
    services.profileStore.setActiveProfile(profileId)
  );
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => services.profileStore.getSettings());
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_e, patch: Partial<AppSettings>) =>
    services.profileStore.updateSettings(patch)
  );

  // Favorites, Watch History & Parental PIN
  ipcMain.handle(IPC_CHANNELS.FAVORITES_LIST, (_e, profileId?: string) =>
    services.profileStore.listFavorites(profileId)
  );
  ipcMain.handle(
    IPC_CHANNELS.FAVORITES_TOGGLE,
    (_e, entry: Omit<FavoriteEntry, 'addedAt'>) => services.profileStore.toggleFavorite(entry)
  );
  ipcMain.handle(IPC_CHANNELS.FAVORITES_CLEAR, (_e, profileId?: string) =>
    services.profileStore.clearFavorites(profileId)
  );
  ipcMain.handle(IPC_CHANNELS.HISTORY_LIST, (_e, profileId?: string) =>
    services.profileStore.listHistory(profileId)
  );
  ipcMain.handle(
    IPC_CHANNELS.HISTORY_RECORD,
    (_e, entry: Omit<WatchHistoryEntry, 'watchedAt'>) => services.profileStore.recordHistory(entry)
  );
  ipcMain.handle(IPC_CHANNELS.HISTORY_REMOVE, (_e, id: string, profileId?: string) =>
    services.profileStore.removeHistory(id, profileId)
  );
  ipcMain.handle(IPC_CHANNELS.HISTORY_CLEAR, (_e, profileId?: string) =>
    services.profileStore.clearHistory(profileId)
  );
  ipcMain.handle(
    IPC_CHANNELS.PARENTAL_SET_PIN,
    (_e, req: { newPin: string; currentPin?: string }) =>
      services.profileStore.setParentalPin(req.newPin, req.currentPin)
  );
  ipcMain.handle(IPC_CHANNELS.PARENTAL_VERIFY_PIN, (_e, pin: string) =>
    services.profileStore.verifyParentalPin(pin)
  );
  ipcMain.handle(IPC_CHANNELS.PARENTAL_DISABLE, (_e, currentPin: string) =>
    services.profileStore.disableParental(currentPin)
  );

  // Rich Media Metadata (Portal + TMDB merge) & Trakt Scrobbling
  ipcMain.handle(IPC_CHANNELS.TMDB_TEST_KEY, (_e, apiKey: string) =>
    services.tmdb.testApiKey(apiKey)
  );
  ipcMain.handle(
    IPC_CHANNELS.METADATA_ENRICH,
    async (
      _e,
      req: {
        kind: 'vod' | 'series';
        title: string;
        year?: string;
        tmdbId?: number;
        portalInfo?: Record<string, unknown>;
      }
    ): Promise<RichMediaMetadata | null> => {
      const portalMeta = extractPortalMetadata(req.portalInfo);
      const settings = await services.profileStore.getSettings();
      const apiKey = String(settings.tmdbApiKey || '').trim();
      const resolvedTmdbId = req.tmdbId || portalMeta?.tmdbId;

      if (!apiKey) {
        return portalMeta;
      }

      const tmdbMeta = await services.tmdb
        .lookup({
          apiKey,
          kind: req.kind,
          title: req.title,
          year: req.year || portalMeta?.year,
          tmdbId: resolvedTmdbId,
          language: settings.language || 'en-US',
        })
        .catch(() => null);

      if (!tmdbMeta) return portalMeta;
      if (!portalMeta) return tmdbMeta;

      return {
        ...portalMeta,
        ...tmdbMeta,
        source: 'merged',
        genres: tmdbMeta.genres.length > 0 ? tmdbMeta.genres : portalMeta.genres,
        cast: tmdbMeta.cast.length > 0 ? tmdbMeta.cast : portalMeta.cast,
        backdropUrl: tmdbMeta.backdropUrl || portalMeta.backdropUrl,
        posterUrl: tmdbMeta.posterUrl || portalMeta.posterUrl,
        overview: tmdbMeta.overview || portalMeta.overview,
        director: tmdbMeta.director || portalMeta.director,
        trailerYoutubeId: tmdbMeta.trailerYoutubeId || portalMeta.trailerYoutubeId,
        runtimeMin: tmdbMeta.runtimeMin || portalMeta.runtimeMin,
        rating: tmdbMeta.rating || portalMeta.rating,
      };
    }
  );

  ipcMain.handle(IPC_CHANNELS.TRAKT_START_DEVICE_AUTH, (_e, clientId: string) =>
    services.trakt.startDeviceAuth(clientId)
  );
  ipcMain.handle(
    IPC_CHANNELS.TRAKT_POLL_DEVICE_AUTH,
    async (
      _e,
      req: { clientId: string; clientSecret?: string; deviceCode: string }
    ) => {
      const res = await services.trakt.pollDeviceAuth(
        req.clientId,
        req.clientSecret,
        req.deviceCode
      );
      if (res.status === 'authorized' && res.accessToken) {
        const cleanSecret = String(req.clientSecret || '').trim();
        await services.profileStore.updateSettings({
          traktClientId: req.clientId.trim(),
          traktClientSecret: cleanSecret || undefined,
          traktToken: res.accessToken,
          traktRefreshToken: res.refreshToken,
          traktUser: res.username,
          traktScrobbleEnabled: true,
        });
      }
      return {
        status: res.status,
        username: res.username,
        error: res.error,
      };
    }
  );
  ipcMain.handle(IPC_CHANNELS.TRAKT_DISCONNECT, async () => {
    await services.profileStore.updateSettings({
      traktToken: undefined,
      traktRefreshToken: undefined,
      traktUser: undefined,
      traktScrobbleEnabled: false,
    });
    return true;
  });
  ipcMain.handle(
    IPC_CHANNELS.TRAKT_SCROBBLE,
    async (
      _e,
      req: {
        action: 'start' | 'pause' | 'stop';
        kind: 'vod' | 'series';
        title: string;
        year?: string;
        tmdbId?: number;
        imdbId?: string;
        seasonNum?: number;
        episodeNum?: number;
        progressPct: number;
      }
    ) => {
      const settings = await services.profileStore.getSettings();
      if (!settings.traktScrobbleEnabled || !settings.traktClientId || !settings.traktToken) {
        return { ok: false, status: 401 };
      }
      return services.trakt.scrobble(
        { clientId: settings.traktClientId, accessToken: settings.traktToken },
        req.action,
        req,
        req.progressPct
      );
    }
  );
  ipcMain.handle(
    IPC_CHANNELS.TRAKT_MARK_WATCHED,
    async (
      _e,
      req: {
        kind: 'vod' | 'series';
        title: string;
        year?: string;
        tmdbId?: number;
        imdbId?: string;
        seasonNum?: number;
        episodeNum?: number;
      }
    ) => {
      const settings = await services.profileStore.getSettings();
      if (!settings.traktClientId || !settings.traktToken) {
        return { ok: false, status: 401 };
      }
      return services.trakt.markWatched(
        { clientId: settings.traktClientId, accessToken: settings.traktToken },
        req
      );
    }
  );
  ipcMain.handle(
    IPC_CHANNELS.TRAKT_ADD_WATCHLIST,
    async (
      _e,
      req: {
        kind: 'vod' | 'series';
        title: string;
        year?: string;
        tmdbId?: number;
        imdbId?: string;
      }
    ) => {
      const settings = await services.profileStore.getSettings();
      if (!settings.traktClientId || !settings.traktToken) {
        return { ok: false, status: 401 };
      }
      return services.trakt.addToWatchlist(
        { clientId: settings.traktClientId, accessToken: settings.traktToken },
        req
      );
    }
  );

  // Live DVR Recording (.ts)
  ipcMain.handle(IPC_CHANNELS.DVR_LIST, () => services.dvrRecorder.list());
  ipcMain.handle(
    IPC_CHANNELS.DVR_START,
    async (
      _e,
      req: {
        channelId: string;
        channelName: string;
        profileId?: string;
        proxyUrl: string;
        durationLimitSec?: number;
      }
    ) => {
      const settings = await services.profileStore.getSettings();
      return services.dvrRecorder.start({
        ...req,
        outputDir: settings.recordingsDir || undefined,
      });
    }
  );
  ipcMain.handle(IPC_CHANNELS.DVR_STOP, (_e, id: string) => services.dvrRecorder.stop(id));
  ipcMain.handle(IPC_CHANNELS.DVR_DELETE, async (_e, id: string) => {
    services.localProxy.unregisterLocalFile(id);
    return services.dvrRecorder.delete(id);
  });
  ipcMain.handle(IPC_CHANNELS.DVR_GET_PLAY_URL, async (_e, id: string) => {
    const rec = await services.dvrRecorder.getById(id);
    if (!rec) return null;
    return services.localProxy.registerLocalFile(rec.id, rec.filePath);
  });
  ipcMain.handle(IPC_CHANNELS.DVR_BROWSE_DIR, async (event) => {
    const win = getSenderWindow(event);
    const settings = await services.profileStore.getSettings();
    const currentDir = settings.recordingsDir || services.dvrRecorder.getDefaultDirectory();
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Choose DVR Recordings Folder',
      defaultPath: currentDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    await services.profileStore.updateSettings({ recordingsDir: res.filePaths[0] });
    return res.filePaths[0];
  });
  ipcMain.handle(IPC_CHANNELS.DVR_OPEN_DIR, async () => {
    const settings = await services.profileStore.getSettings();
    const dir = settings.recordingsDir || services.dvrRecorder.getDefaultDirectory();
    await fs.mkdir(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return !err;
  });
  ipcMain.handle(IPC_CHANNELS.DVR_GET_DEFAULT_DIR, () =>
    services.dvrRecorder.getDefaultDirectory()
  );
  ipcMain.handle(IPC_CHANNELS.DVR_REVEAL_FILE, async (_e, id: string) => {
    const rec = await services.dvrRecorder.getById(id);
    if (!rec) return false;
    shell.showItemInFolder(rec.filePath);
    return true;
  });

  // Offline VOD Downloader
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_LIST, () => services.vodDownloader.list());
  ipcMain.handle(
    IPC_CHANNELS.DOWNLOADS_START,
    async (
      _e,
      req: {
        mediaId: string;
        title: string;
        kind: 'vod' | 'series';
        profileId?: string;
        poster?: string;
        proxyUrl: string;
        ext?: string;
        outputDir?: string;
        downloadSidecarSub?: boolean;
        subtitleQuery?: string;
        subtitleLanguage?: string;
        seasonNum?: number;
        episodeNum?: number;
        tmdbId?: number;
        imdbId?: string;
      }
    ) => {
      const settings = await services.profileStore.getSettings();
      const wantSub = req.downloadSidecarSub ?? settings.downloadSidecarSubtitles !== false;
      const prefLang =
        req.subtitleLanguage ||
        (settings.preferredSubLang && settings.preferredSubLang !== 'off'
          ? settings.preferredSubLang
          : 'en');
      return services.vodDownloader.enqueue({
        ...req,
        outputDir: req.outputDir || settings.downloadsDir || undefined,
        downloadSidecarSub: wantSub,
        subtitleLanguage: prefLang,
      });
    }
  );
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_PAUSE, (_e, id: string) =>
    services.vodDownloader.pause(id)
  );
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_RESUME, (_e, id: string, freshProxyUrl?: string) =>
    services.vodDownloader.resume(id, freshProxyUrl)
  );
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_DELETE, async (_e, id: string) => {
    services.localProxy.unregisterLocalFile(id);
    return services.vodDownloader.cancelAndDelete(id);
  });
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_GET_PLAY_URL, async (_e, id: string) => {
    const rec = await services.vodDownloader.getById(id);
    if (!rec || rec.status !== 'completed') return null;
    return services.localProxy.registerLocalFile(rec.id, rec.filePath);
  });
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_GET_SIDECAR_SUBTITLE, async (_e, id: string) => {
    const rec = await services.vodDownloader.getById(id);
    if (!rec) return null;
    const ext = path.extname(rec.filePath);
    const stem = ext ? rec.filePath.slice(0, -ext.length) : rec.filePath;
    const candidates = [
      rec.subtitleFilePath,
      `${stem}.srt`,
      `${stem}.vtt`,
      `${stem}.ass`,
    ].filter((p): p is string => Boolean(p));
    for (const subPath of candidates) {
      try {
        const buf = await fs.readFile(subPath);
        const decoded = decodeSubtitleBytes(buf);
        return {
          fileName: path.basename(subPath),
          text: decoded.text,
          encoding: decoded.encoding,
        };
      } catch {
        // try next sidecar candidate
      }
    }
    return null;
  });
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_BROWSE_DIR, async (event) => {
    const win = getSenderWindow(event);
    const settings = await services.profileStore.getSettings();
    const currentDir = settings.downloadsDir || services.vodDownloader.getDefaultDirectory();
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Choose Offline VOD Downloads Folder',
      defaultPath: currentDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    await services.profileStore.updateSettings({ downloadsDir: res.filePaths[0] });
    return res.filePaths[0];
  });
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_OPEN_DIR, async () => {
    const settings = await services.profileStore.getSettings();
    const dir = settings.downloadsDir || services.vodDownloader.getDefaultDirectory();
    await fs.mkdir(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return !err;
  });
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_GET_DEFAULT_DIR, () =>
    services.vodDownloader.getDefaultDirectory()
  );
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_REVEAL_FILE, async (_e, id: string) => {
    const rec = await services.vodDownloader.getById(id);
    if (!rec) return false;
    shell.showItemInFolder(rec.filePath);
    return true;
  });

  // External & Online Subtitles (Local SRT/VTT with multi-encoding detection + OpenSubtitles)
  ipcMain.handle(IPC_CHANNELS.SUBTITLES_OPEN_LOCAL_FILE, async (event) => {
    const win = getSenderWindow(event);
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Load External Subtitle (.srt / .vtt / .ass)',
      properties: ['openFile'],
      filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa', 'sub'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = res.filePaths[0];
    const buf = await fs.readFile(filePath);
    const decoded = decodeSubtitleBytes(buf);
    return {
      fileName: path.basename(filePath),
      text: decoded.text,
      encoding: decoded.encoding,
    };
  });
  ipcMain.handle(IPC_CHANNELS.SUBTITLES_LOAD_LOCAL_PATH, async (_e, filePath: string) => {
    const allowedSubExts = new Set(['.srt', '.vtt', '.ass', '.ssa', '.sub']);
    const resolved = path.resolve(String(filePath || '').trim());
    const ext = path.extname(resolved).toLowerCase();
    if (!resolved || !allowedSubExts.has(ext)) {
      throw new Error(`Unsupported subtitle file extension: ${ext || '(none)'}`);
    }
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) {
      throw new Error('Dropped path is not a readable subtitle file.');
    }
    if (stat.size > 10 * 1024 * 1024) {
      throw new Error('Subtitle file exceeds 10 MB limit.');
    }
    const buf = await fs.readFile(resolved);
    const decoded = decodeSubtitleBytes(buf);
    return {
      fileName: path.basename(resolved),
      text: decoded.text,
      encoding: decoded.encoding,
    };
  });

  ipcMain.handle(
    IPC_CHANNELS.SUBTITLES_SEARCH_ONLINE,
    async (
      _e,
      req: {
        query: string;
        language?: string;
        tmdbId?: number;
        imdbId?: string;
        kind?: 'vod' | 'series';
        seasonNum?: number;
        episodeNum?: number;
        provider?: 'auto' | 'free' | 'opensubtitles';
      }
    ) => {
      const settings = await services.profileStore.getSettings();
      return services.openSubtitles.search({
        apiKey: settings.openSubtitlesApiKey || '',
        ...req,
      });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.SUBTITLES_DOWNLOAD_ONLINE,
    async (
      _e,
      req:
        | number
        | {
            fileId: number;
            downloadUrl?: string;
            fileName?: string;
            source?: 'free' | 'opensubtitles';
          }
    ) => {
      const settings = await services.profileStore.getSettings();
      if (typeof req === 'number') {
        return services.openSubtitles.download({
          apiKey: settings.openSubtitlesApiKey || '',
          fileId: req,
        });
      }
      return services.openSubtitles.download({
        apiKey: settings.openSubtitlesApiKey || '',
        fileId: req.fileId,
        downloadUrl: req.downloadUrl,
        fileName: req.fileName,
        source: req.source,
      });
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.SUBTITLES_APPLY_EMBEDDED_MPV,
    async (
      _e,
      req: { text: string; fileName?: string; slot?: 'primary' | 'secondary' }
    ) => {
      if (!req?.text || !services.embeddedMpv.isActive()) return false;
      const subDir = path.join(os.tmpdir(), 'vortix-subs');
      await fs.mkdir(subDir, { recursive: true });
      const rawName = String(req.fileName || 'subtitle.srt').replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_');
      const ext = /\.(?:vtt|ass|ssa|srt)$/i.test(rawName) ? '' : '.srt';
      const outPath = path.join(subDir, `${Date.now()}_${rawName.slice(0, 80)}${ext}`);
      await fs.writeFile(outPath, `\uFEFF${req.text}`, 'utf8');
      return services.embeddedMpv.control({
        action: 'addSubtitleFile',
        filePath: outPath,
        secondary: req.slot === 'secondary',
      });
    }
  );

  // In-App GitHub Auto-Updater
  ipcMain.handle(IPC_CHANNELS.UPDATER_GET_STATUS, () => services.updater.getStatus());
  ipcMain.handle(IPC_CHANNELS.UPDATER_CHECK, () => services.updater.check());
  ipcMain.handle(IPC_CHANNELS.UPDATER_DOWNLOAD, () => services.updater.download());
  ipcMain.handle(IPC_CHANNELS.UPDATER_INSTALL, () => services.updater.install());

  // Full JSON Backup & Favorites .m3u Export
  ipcMain.handle(
    IPC_CHANNELS.BACKUP_EXPORT_JSON,
    async (event, rendererExtras?: Record<string, string>) => {
      const win = getSenderWindow(event);
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await dialog.showSaveDialog(win ?? undefined!, {
        title: 'Export Full VortixTV Backup (.json)',
        defaultPath: `vortixtv-backup-${stamp}.json`,
        filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) {
        return { ok: false, canceled: true };
      }
      try {
        const jsonText = await services.profileStore.exportFullJsonBackup(rendererExtras);
        await fs.writeFile(res.filePath, jsonText, 'utf8');
        return { ok: true, filePath: res.filePath };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  ipcMain.handle(IPC_CHANNELS.BACKUP_IMPORT_JSON, async (event) => {
    const win = getSenderWindow(event);
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Restore VortixTV Backup (.json)',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    try {
      const raw = await fs.readFile(res.filePaths[0], 'utf8');
      return await services.profileStore.importFullJsonBackup(raw);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.BACKUP_EXPORT_FAVORITES_M3U,
    async (event, profileId?: string) => {
      const win = getSenderWindow(event);
      const favs = await services.profileStore.listFavorites(profileId);
      const m3uText = buildFavoritesM3u(favs);
      const exportedCount = (m3uText.match(/^#EXTINF:/gm) || []).length;
      if (favs.length === 0) {
        return {
          ok: false,
          error: 'No favorites saved for this profile yet. Star channels or movies first.',
        };
      }
      if (exportedCount === 0) {
        return {
          ok: false,
          error:
            'None of the saved favorites have direct HTTP stream URLs for M3U export (Stalker & Series entries require portal playback).',
        };
      }
      const res = await dialog.showSaveDialog(win ?? undefined!, {
        title: 'Export Favorites Playlist (.m3u)',
        defaultPath: 'vortixtv-favorites.m3u',
        filters: [{ name: 'M3U Playlist', extensions: ['m3u', 'm3u8'] }],
      });
      if (res.canceled || !res.filePath) {
        return { ok: false, canceled: true };
      }
      try {
        await fs.writeFile(res.filePath, m3uText, 'utf8');
        return { ok: true, filePath: res.filePath, count: exportedCount };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  // Network Speed Benchmark & Dead Channel Scanner
  ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_SPEED_TEST, (_e, targetUrl?: string) =>
    runNetworkSpeedTest(targetUrl)
  );
  ipcMain.handle(
    IPC_CHANNELS.DIAGNOSTICS_PROBE_CHANNELS,
    (
      _e,
      req: {
        channels: Array<{ id: string; url: string; userAgent?: string; referer?: string }>;
        timeoutMs?: number;
      }
    ) => probeChannelsBatch(req.channels || [], { timeoutMs: req.timeoutMs })
  );
}
