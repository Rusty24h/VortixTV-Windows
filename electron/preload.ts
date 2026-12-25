import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { VortixDesktopApi, WindowMediaControlAction } from '../src/shared/types/ipc';
import type { DvrRecordingRecord, VodDownloadRecord } from '../src/shared/types/media';
import type {
  EmbeddedMpvInputEvent,
  EmbeddedMpvStateEvent,
  ExternalPlaybackStateEvent,
} from '../src/shared/types/playback';
import type { AutoUpdateStatus, WindowStateSnapshot } from '../src/shared/types/profile';
import type { IPC_CHANNELS as MainIpcChannels } from './ipc/channels';

// Sandboxed Electron preloads (sandbox: true) cannot call relative require().
// Typed against `typeof MainIpcChannels` so TypeScript guarantees exact literal parity with channels.ts.
const CHANNELS: typeof MainIpcChannels = {
  APP_GET_VERSION: 'app:get-version',
  APP_GET_USER_DATA_PATH: 'app:get-user-data-path',
  APP_OPEN_PLAYLIST_FILE: 'app:open-playlist-file',
  APP_OPEN_EXTERNAL: 'app:open-external',
  APP_NOTIFY: 'app:notify',

  WINDOW_MINIMIZE: 'window:minimize',
  WINDOW_TOGGLE_MAXIMIZE: 'window:toggle-maximize',
  WINDOW_TOGGLE_FULLSCREEN: 'window:toggle-fullscreen',
  WINDOW_CLOSE: 'window:close',
  WINDOW_GET_STATE: 'window:get-state',
  WINDOW_STATE_CHANGED: 'window:state-changed',
  WINDOW_SET_ZOOM_FACTOR: 'window:set-zoom-factor',
  WINDOW_SET_ALWAYS_ON_TOP: 'window:set-always-on-top',
  WINDOW_SET_MEDIA_CONTROLS: 'window:set-media-controls',
  WINDOW_MEDIA_CONTROL_ACTION: 'window:media-control-action',

  PLAYBACK_SET_KEEP_AWAKE: 'playback:set-keep-awake',
  PLAYBACK_GET_PROXY_INFO: 'playback:get-proxy-info',
  PLAYBACK_BUILD_PROXY_URL: 'playback:build-proxy-url',
  PLAYBACK_ABORT_STREAMS: 'playback:abort-streams',
  PLAYBACK_GET_PROGRESS: 'playback:get-progress',
  PLAYBACK_SAVE_PROGRESS: 'playback:save-progress',
  PLAYBACK_LIST_PROGRESS: 'playback:list-progress',
  PLAYBACK_OPEN_LOCAL_VIDEO: 'playback:open-local-video',

  PLAYERS_DETECT: 'players:detect',
  PLAYERS_BROWSE_EXE: 'players:browse-exe',
  PLAYERS_LAUNCH_EXTERNAL: 'players:launch-external',
  PLAYERS_CONTROL_EXTERNAL: 'players:control-external',
  PLAYERS_PLAYBACK_STATE: 'players:playback-state',

  EMBEDDED_MPV_LOAD: 'embedded-mpv:load',
  EMBEDDED_MPV_STOP: 'embedded-mpv:stop',
  EMBEDDED_MPV_SET_BOUNDS: 'embedded-mpv:set-bounds',
  EMBEDDED_MPV_SET_VISIBLE: 'embedded-mpv:set-visible',
  EMBEDDED_MPV_CONTROL: 'embedded-mpv:control',
  EMBEDDED_MPV_GET_STATE: 'embedded-mpv:get-state',
  EMBEDDED_MPV_STATE_CHANGED: 'embedded-mpv:state-changed',
  EMBEDDED_MPV_INPUT: 'embedded-mpv:input',

  STALKER_AUTHENTICATE: 'stalker:authenticate',
  STALKER_GET_GENRES: 'stalker:get-genres',
  STALKER_GET_CHANNELS: 'stalker:get-channels',
  STALKER_GET_VOD_CATEGORIES: 'stalker:get-vod-categories',
  STALKER_GET_VOD_ITEMS: 'stalker:get-vod-items',
  STALKER_GET_SERIES_CATEGORIES: 'stalker:get-series-categories',
  STALKER_GET_SERIES_ITEMS: 'stalker:get-series-items',
  STALKER_GET_SERIES_SEASONS: 'stalker:get-series-seasons',
  STALKER_CREATE_LINK: 'stalker:create-link',
  STALKER_CREATE_ARCHIVE_LINK: 'stalker:create-archive-link',
  STALKER_GET_SHORT_EPG: 'stalker:get-short-epg',
  STALKER_GET_FULL_EPG: 'stalker:get-full-epg',

  XTREAM_AUTHENTICATE: 'xtream:authenticate',
  XTREAM_GET_CATEGORIES: 'xtream:get-categories',
  XTREAM_GET_STREAMS: 'xtream:get-streams',
  XTREAM_GET_VOD_INFO: 'xtream:get-vod-info',
  XTREAM_GET_SERIES_INFO: 'xtream:get-series-info',
  XTREAM_GET_SHORT_EPG: 'xtream:get-short-epg',
  XTREAM_GET_ARCHIVE_EPG: 'xtream:get-archive-epg',
  XTREAM_BUILD_ARCHIVE_URL: 'xtream:build-archive-url',
  XTREAM_SYNC_CATALOG: 'xtream:sync-catalog',

  M3U_FETCH_AND_PARSE: 'm3u:fetch-and-parse',
  M3U_PARSE_TEXT: 'm3u:parse-text',
  M3U_OPEN_FILE_DIALOG: 'm3u:open-file-dialog',

  EPG_LOAD_XMLTV: 'epg:load-xmltv',
  EPG_LOAD_PORTAL: 'epg:load-portal',
  EPG_LOAD_CACHED: 'epg:load-cached',
  EPG_GET_NOW_NEXT: 'epg:get-now-next',
  EPG_GET_PROGRAMS: 'epg:get-programs',
  EPG_SEARCH_PROGRAMS: 'epg:search-programs',
  EPG_GET_MAPPINGS: 'epg:get-mappings',
  EPG_SET_MAPPING: 'epg:set-mapping',
  EPG_DELETE_MAPPING: 'epg:delete-mapping',

  CATALOG_INDEX_ITEMS: 'catalog:index-items',
  CATALOG_QUERY_PAGE: 'catalog:query-page',
  CATALOG_SEARCH: 'catalog:search',
  CATALOG_GET_STATS: 'catalog:get-stats',
  CATALOG_CLEAR: 'catalog:clear',

  SYNC_EXPORT_VTX_CODE: 'sync:export-vtx-code',
  SYNC_IMPORT_VTX_CODE: 'sync:import-vtx-code',

  PROFILES_LIST: 'profiles:list',
  PROFILES_SAVE: 'profiles:save',
  PROFILES_DELETE: 'profiles:delete',
  PROFILES_SET_ACTIVE: 'profiles:set-active',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  FAVORITES_LIST: 'favorites:list',
  FAVORITES_TOGGLE: 'favorites:toggle',
  FAVORITES_CLEAR: 'favorites:clear',
  HISTORY_LIST: 'history:list',
  HISTORY_RECORD: 'history:record',
  HISTORY_REMOVE: 'history:remove',
  HISTORY_CLEAR: 'history:clear',
  PARENTAL_SET_PIN: 'parental:set-pin',
  PARENTAL_VERIFY_PIN: 'parental:verify-pin',
  PARENTAL_DISABLE: 'parental:disable',

  METADATA_ENRICH: 'metadata:enrich',
  TMDB_TEST_KEY: 'tmdb:test-key',
  TRAKT_START_DEVICE_AUTH: 'trakt:start-device-auth',
  TRAKT_POLL_DEVICE_AUTH: 'trakt:poll-device-auth',
  TRAKT_DISCONNECT: 'trakt:disconnect',
  TRAKT_SCROBBLE: 'trakt:scrobble',
  TRAKT_MARK_WATCHED: 'trakt:mark-watched',
  TRAKT_ADD_WATCHLIST: 'trakt:add-watchlist',

  DVR_LIST: 'dvr:list',
  DVR_START: 'dvr:start',
  DVR_STOP: 'dvr:stop',
  DVR_DELETE: 'dvr:delete',
  DVR_GET_PLAY_URL: 'dvr:get-play-url',
  DVR_BROWSE_DIR: 'dvr:browse-dir',
  DVR_OPEN_DIR: 'dvr:open-dir',
  DVR_GET_DEFAULT_DIR: 'dvr:get-default-dir',
  DVR_REVEAL_FILE: 'dvr:reveal-file',
  DVR_STATE_CHANGED: 'dvr:state-changed',

  DOWNLOADS_LIST: 'downloads:list',
  DOWNLOADS_START: 'downloads:start',
  DOWNLOADS_PAUSE: 'downloads:pause',
  DOWNLOADS_RESUME: 'downloads:resume',
  DOWNLOADS_DELETE: 'downloads:delete',
  DOWNLOADS_GET_PLAY_URL: 'downloads:get-play-url',
  DOWNLOADS_GET_SIDECAR_SUBTITLE: 'downloads:get-sidecar-subtitle',
  DOWNLOADS_BROWSE_DIR: 'downloads:browse-dir',
  DOWNLOADS_OPEN_DIR: 'downloads:open-dir',
  DOWNLOADS_GET_DEFAULT_DIR: 'downloads:get-default-dir',
  DOWNLOADS_REVEAL_FILE: 'downloads:reveal-file',
  DOWNLOADS_STATE_CHANGED: 'downloads:state-changed',

  SUBTITLES_OPEN_LOCAL_FILE: 'subtitles:open-local-file',
  SUBTITLES_LOAD_LOCAL_PATH: 'subtitles:load-local-path',
  SUBTITLES_SEARCH_ONLINE: 'subtitles:search-online',
  SUBTITLES_DOWNLOAD_ONLINE: 'subtitles:download-online',
  SUBTITLES_APPLY_EMBEDDED_MPV: 'subtitles:apply-embedded-mpv',

  UPDATER_GET_STATUS: 'updater:get-status',
  UPDATER_CHECK: 'updater:check',
  UPDATER_DOWNLOAD: 'updater:download',
  UPDATER_INSTALL: 'updater:install',
  UPDATER_STATUS_CHANGED: 'updater:status-changed',

  BACKUP_EXPORT_JSON: 'backup:export-json',
  BACKUP_IMPORT_JSON: 'backup:import-json',
  BACKUP_EXPORT_FAVORITES_M3U: 'backup:export-favorites-m3u',

  DIAGNOSTICS_SPEED_TEST: 'diagnostics:speed-test',
  DIAGNOSTICS_PROBE_CHANNELS: 'diagnostics:probe-channels',
};

function createPushSubscriber<T>(channel: string) {
  return (callback: (payload: T) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: T) => {
      callback(payload);
    };
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.off(channel, listener);
    };
  };
}

const vortixDesktopApi: VortixDesktopApi = {
  app: {
    getVersion: () => ipcRenderer.invoke(CHANNELS.APP_GET_VERSION),
    getUserDataPath: () => ipcRenderer.invoke(CHANNELS.APP_GET_USER_DATA_PATH),
    onOpenPlaylistFile: createPushSubscriber<string>(CHANNELS.APP_OPEN_PLAYLIST_FILE),
    getPathForFile: (file) => webUtils.getPathForFile(file),
    openExternal: (url) => ipcRenderer.invoke(CHANNELS.APP_OPEN_EXTERNAL, url),
    notify: (req) => ipcRenderer.invoke(CHANNELS.APP_NOTIFY, req),
  },
  window: {
    minimize: () => ipcRenderer.invoke(CHANNELS.WINDOW_MINIMIZE),
    toggleMaximize: () => ipcRenderer.invoke(CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
    toggleFullscreen: () => ipcRenderer.invoke(CHANNELS.WINDOW_TOGGLE_FULLSCREEN),
    close: () => ipcRenderer.invoke(CHANNELS.WINDOW_CLOSE),
    getState: () => ipcRenderer.invoke(CHANNELS.WINDOW_GET_STATE),
    onStateChanged: createPushSubscriber<WindowStateSnapshot>(CHANNELS.WINDOW_STATE_CHANGED),
    setZoomFactor: (factor) => ipcRenderer.invoke(CHANNELS.WINDOW_SET_ZOOM_FACTOR, factor),
    setAlwaysOnTop: (active) => ipcRenderer.invoke(CHANNELS.WINDOW_SET_ALWAYS_ON_TOP, active),
    setMediaControls: (state) => ipcRenderer.invoke(CHANNELS.WINDOW_SET_MEDIA_CONTROLS, state),
    onMediaControlAction: createPushSubscriber<WindowMediaControlAction>(
      CHANNELS.WINDOW_MEDIA_CONTROL_ACTION
    ),
  },
  playback: {
    setKeepAwake: (active) => ipcRenderer.invoke(CHANNELS.PLAYBACK_SET_KEEP_AWAKE, active),
    getProxyInfo: () => ipcRenderer.invoke(CHANNELS.PLAYBACK_GET_PROXY_INFO),
    buildProxyUrl: (req) => ipcRenderer.invoke(CHANNELS.PLAYBACK_BUILD_PROXY_URL, req),
    abortStreams: () => ipcRenderer.invoke(CHANNELS.PLAYBACK_ABORT_STREAMS),
    getProgress: (mediaId) => ipcRenderer.invoke(CHANNELS.PLAYBACK_GET_PROGRESS, mediaId),
    saveProgress: (record) => ipcRenderer.invoke(CHANNELS.PLAYBACK_SAVE_PROGRESS, record),
    listProgress: () => ipcRenderer.invoke(CHANNELS.PLAYBACK_LIST_PROGRESS),
    openLocalVideo: (filePath) => ipcRenderer.invoke(CHANNELS.PLAYBACK_OPEN_LOCAL_VIDEO, filePath),
  },
  detectPlayers: () => ipcRenderer.invoke(CHANNELS.PLAYERS_DETECT),
  browsePlayerExe: (player) => ipcRenderer.invoke(CHANNELS.PLAYERS_BROWSE_EXE, player),
  launchExternal: (req) => ipcRenderer.invoke(CHANNELS.PLAYERS_LAUNCH_EXTERNAL, req),
  controlExternal: (req) => ipcRenderer.invoke(CHANNELS.PLAYERS_CONTROL_EXTERNAL, req),
  onPlaybackState: createPushSubscriber<ExternalPlaybackStateEvent>(CHANNELS.PLAYERS_PLAYBACK_STATE),
  embeddedMpv: {
    load: (req) => ipcRenderer.invoke(CHANNELS.EMBEDDED_MPV_LOAD, req),
    stop: () => ipcRenderer.invoke(CHANNELS.EMBEDDED_MPV_STOP),
    setBounds: (bounds) => ipcRenderer.invoke(CHANNELS.EMBEDDED_MPV_SET_BOUNDS, bounds),
    setVisible: (visible) => ipcRenderer.invoke(CHANNELS.EMBEDDED_MPV_SET_VISIBLE, visible),
    control: (command) => ipcRenderer.invoke(CHANNELS.EMBEDDED_MPV_CONTROL, command),
    getState: () => ipcRenderer.invoke(CHANNELS.EMBEDDED_MPV_GET_STATE),
    onStateChanged: createPushSubscriber<EmbeddedMpvStateEvent>(CHANNELS.EMBEDDED_MPV_STATE_CHANGED),
    onInput: createPushSubscriber<EmbeddedMpvInputEvent>(CHANNELS.EMBEDDED_MPV_INPUT),
  },
  stalker: {
    authenticate: (profile) => ipcRenderer.invoke(CHANNELS.STALKER_AUTHENTICATE, profile),
    getGenres: (profile) => ipcRenderer.invoke(CHANNELS.STALKER_GET_GENRES, profile),
    getChannels: (profile, opts) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_CHANNELS, profile, opts),
    getVodCategories: (profile) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_VOD_CATEGORIES, profile),
    getVodItems: (profile, opts) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_VOD_ITEMS, profile, opts),
    getSeriesCategories: (profile) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_SERIES_CATEGORIES, profile),
    getSeriesItems: (profile, opts) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_SERIES_ITEMS, profile, opts),
    getSeriesSeasons: (profile, seriesId, streamType) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_SERIES_SEASONS, profile, seriesId, streamType),
    createLink: (profile, req) => ipcRenderer.invoke(CHANNELS.STALKER_CREATE_LINK, profile, req),
    createArchiveLink: (profile, req) =>
      ipcRenderer.invoke(CHANNELS.STALKER_CREATE_ARCHIVE_LINK, profile, req),
    getShortEpg: (profile, channelId, size) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_SHORT_EPG, profile, channelId, size),
    getFullEpg: (profile, periodHours) =>
      ipcRenderer.invoke(CHANNELS.STALKER_GET_FULL_EPG, profile, periodHours),
  },
  xtream: {
    authenticate: (profile) => ipcRenderer.invoke(CHANNELS.XTREAM_AUTHENTICATE, profile),
    getCategories: (profile, kind) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_GET_CATEGORIES, profile, kind),
    getStreams: (profile, kind, categoryId) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_GET_STREAMS, profile, kind, categoryId),
    getVodInfo: (profile, vodId) => ipcRenderer.invoke(CHANNELS.XTREAM_GET_VOD_INFO, profile, vodId),
    getSeriesInfo: (profile, seriesId) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_GET_SERIES_INFO, profile, seriesId),
    getShortEpg: (profile, streamId, limit) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_GET_SHORT_EPG, profile, streamId, limit),
    getArchiveEpg: (profile, streamId) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_GET_ARCHIVE_EPG, profile, streamId),
    buildArchiveUrl: (profile, req) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_BUILD_ARCHIVE_URL, profile, req),
    syncCatalogToIndex: (profile, kind) =>
      ipcRenderer.invoke(CHANNELS.XTREAM_SYNC_CATALOG, profile, kind),
  },
  m3u: {
    fetchAndParse: (opts) => ipcRenderer.invoke(CHANNELS.M3U_FETCH_AND_PARSE, opts),
    parseText: (rawText, baseUrl) => ipcRenderer.invoke(CHANNELS.M3U_PARSE_TEXT, rawText, baseUrl),
    openFileDialog: () => ipcRenderer.invoke(CHANNELS.M3U_OPEN_FILE_DIALOG),
  },
  epg: {
    loadXmltv: (req) => ipcRenderer.invoke(CHANNELS.EPG_LOAD_XMLTV, req),
    loadPortalEpg: (profile) => ipcRenderer.invoke(CHANNELS.EPG_LOAD_PORTAL, profile),
    loadCached: (profileId) => ipcRenderer.invoke(CHANNELS.EPG_LOAD_CACHED, profileId),
    getNowNext: (req) => ipcRenderer.invoke(CHANNELS.EPG_GET_NOW_NEXT, req),
    getPrograms: (req) => ipcRenderer.invoke(CHANNELS.EPG_GET_PROGRAMS, req),
    searchPrograms: (req) => ipcRenderer.invoke(CHANNELS.EPG_SEARCH_PROGRAMS, req),
    getMappings: (profileId) => ipcRenderer.invoke(CHANNELS.EPG_GET_MAPPINGS, profileId),
    setMapping: (mapping) => ipcRenderer.invoke(CHANNELS.EPG_SET_MAPPING, mapping),
    deleteMapping: (channelKey, profileId) =>
      ipcRenderer.invoke(CHANNELS.EPG_DELETE_MAPPING, channelKey, profileId),
  },
  catalog: {
    indexItems: (req) => ipcRenderer.invoke(CHANNELS.CATALOG_INDEX_ITEMS, req),
    queryPage: (req) => ipcRenderer.invoke(CHANNELS.CATALOG_QUERY_PAGE, req),
    search: (req) => ipcRenderer.invoke(CHANNELS.CATALOG_SEARCH, req),
    getStats: (profileId) => ipcRenderer.invoke(CHANNELS.CATALOG_GET_STATS, profileId),
    clear: (profileId, kind) => ipcRenderer.invoke(CHANNELS.CATALOG_CLEAR, profileId, kind),
  },
  sync: {
    exportVtxCode: (payload) => ipcRenderer.invoke(CHANNELS.SYNC_EXPORT_VTX_CODE, payload),
    importVtxCode: (code) => ipcRenderer.invoke(CHANNELS.SYNC_IMPORT_VTX_CODE, code),
  },
  profiles: {
    list: () => ipcRenderer.invoke(CHANNELS.PROFILES_LIST),
    save: (profile) => ipcRenderer.invoke(CHANNELS.PROFILES_SAVE, profile),
    delete: (profileId) => ipcRenderer.invoke(CHANNELS.PROFILES_DELETE, profileId),
    setActive: (profileId) => ipcRenderer.invoke(CHANNELS.PROFILES_SET_ACTIVE, profileId),
    getSettings: () => ipcRenderer.invoke(CHANNELS.SETTINGS_GET),
    updateSettings: (patch) => ipcRenderer.invoke(CHANNELS.SETTINGS_UPDATE, patch),
  },
  favorites: {
    list: (profileId) => ipcRenderer.invoke(CHANNELS.FAVORITES_LIST, profileId),
    toggle: (entry) => ipcRenderer.invoke(CHANNELS.FAVORITES_TOGGLE, entry),
    clear: (profileId) => ipcRenderer.invoke(CHANNELS.FAVORITES_CLEAR, profileId),
  },
  history: {
    list: (profileId) => ipcRenderer.invoke(CHANNELS.HISTORY_LIST, profileId),
    record: (entry) => ipcRenderer.invoke(CHANNELS.HISTORY_RECORD, entry),
    remove: (id, profileId) => ipcRenderer.invoke(CHANNELS.HISTORY_REMOVE, id, profileId),
    clear: (profileId) => ipcRenderer.invoke(CHANNELS.HISTORY_CLEAR, profileId),
  },
  parental: {
    setPin: (req) => ipcRenderer.invoke(CHANNELS.PARENTAL_SET_PIN, req),
    verifyPin: (pin) => ipcRenderer.invoke(CHANNELS.PARENTAL_VERIFY_PIN, pin),
    disable: (currentPin) => ipcRenderer.invoke(CHANNELS.PARENTAL_DISABLE, currentPin),
  },
  metadata: {
    enrich: (req) => ipcRenderer.invoke(CHANNELS.METADATA_ENRICH, req),
    testTmdbKey: (apiKey) => ipcRenderer.invoke(CHANNELS.TMDB_TEST_KEY, apiKey),
  },
  trakt: {
    startDeviceAuth: (clientId) => ipcRenderer.invoke(CHANNELS.TRAKT_START_DEVICE_AUTH, clientId),
    pollDeviceAuth: (req) => ipcRenderer.invoke(CHANNELS.TRAKT_POLL_DEVICE_AUTH, req),
    disconnect: () => ipcRenderer.invoke(CHANNELS.TRAKT_DISCONNECT),
    scrobble: (req) => ipcRenderer.invoke(CHANNELS.TRAKT_SCROBBLE, req),
    markWatched: (req) => ipcRenderer.invoke(CHANNELS.TRAKT_MARK_WATCHED, req),
    addToWatchlist: (req) => ipcRenderer.invoke(CHANNELS.TRAKT_ADD_WATCHLIST, req),
  },
  dvr: {
    list: () => ipcRenderer.invoke(CHANNELS.DVR_LIST),
    start: (req) => ipcRenderer.invoke(CHANNELS.DVR_START, req),
    stop: (id) => ipcRenderer.invoke(CHANNELS.DVR_STOP, id),
    delete: (id) => ipcRenderer.invoke(CHANNELS.DVR_DELETE, id),
    getPlayUrl: (id) => ipcRenderer.invoke(CHANNELS.DVR_GET_PLAY_URL, id),
    browseDir: () => ipcRenderer.invoke(CHANNELS.DVR_BROWSE_DIR),
    openDir: () => ipcRenderer.invoke(CHANNELS.DVR_OPEN_DIR),
    getDefaultDir: () => ipcRenderer.invoke(CHANNELS.DVR_GET_DEFAULT_DIR),
    revealFile: (id) => ipcRenderer.invoke(CHANNELS.DVR_REVEAL_FILE, id),
    onStateChanged: createPushSubscriber<DvrRecordingRecord[]>(CHANNELS.DVR_STATE_CHANGED),
  },
  downloads: {
    list: () => ipcRenderer.invoke(CHANNELS.DOWNLOADS_LIST),
    start: (req) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_START, req),
    pause: (id) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_PAUSE, id),
    resume: (id, freshProxyUrl) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_RESUME, id, freshProxyUrl),
    delete: (id) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_DELETE, id),
    getPlayUrl: (id) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_GET_PLAY_URL, id),
    getSidecarSubtitle: (id) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_GET_SIDECAR_SUBTITLE, id),
    browseDir: () => ipcRenderer.invoke(CHANNELS.DOWNLOADS_BROWSE_DIR),
    openDir: () => ipcRenderer.invoke(CHANNELS.DOWNLOADS_OPEN_DIR),
    getDefaultDir: () => ipcRenderer.invoke(CHANNELS.DOWNLOADS_GET_DEFAULT_DIR),
    revealFile: (id) => ipcRenderer.invoke(CHANNELS.DOWNLOADS_REVEAL_FILE, id),
    onStateChanged: createPushSubscriber<VodDownloadRecord[]>(CHANNELS.DOWNLOADS_STATE_CHANGED),
  },
  subtitles: {
    openLocalFile: () => ipcRenderer.invoke(CHANNELS.SUBTITLES_OPEN_LOCAL_FILE),
    loadLocalPath: (filePath) => ipcRenderer.invoke(CHANNELS.SUBTITLES_LOAD_LOCAL_PATH, filePath),
    searchOnline: (req) => ipcRenderer.invoke(CHANNELS.SUBTITLES_SEARCH_ONLINE, req),
    downloadOnline: (req) => ipcRenderer.invoke(CHANNELS.SUBTITLES_DOWNLOAD_ONLINE, req),
    applyToEmbeddedMpv: (req) => ipcRenderer.invoke(CHANNELS.SUBTITLES_APPLY_EMBEDDED_MPV, req),
  },
  updater: {
    getStatus: () => ipcRenderer.invoke(CHANNELS.UPDATER_GET_STATUS),
    check: () => ipcRenderer.invoke(CHANNELS.UPDATER_CHECK),
    download: () => ipcRenderer.invoke(CHANNELS.UPDATER_DOWNLOAD),
    install: () => ipcRenderer.invoke(CHANNELS.UPDATER_INSTALL),
    onStatusChanged: createPushSubscriber<AutoUpdateStatus>(CHANNELS.UPDATER_STATUS_CHANGED),
  },
  backup: {
    exportJson: (rendererExtras) => ipcRenderer.invoke(CHANNELS.BACKUP_EXPORT_JSON, rendererExtras),
    importJson: () => ipcRenderer.invoke(CHANNELS.BACKUP_IMPORT_JSON),
    exportFavoritesM3u: (profileId) =>
      ipcRenderer.invoke(CHANNELS.BACKUP_EXPORT_FAVORITES_M3U, profileId),
  },
  diagnostics: {
    runSpeedTest: (targetUrl) => ipcRenderer.invoke(CHANNELS.DIAGNOSTICS_SPEED_TEST, targetUrl),
    probeChannels: (req) => ipcRenderer.invoke(CHANNELS.DIAGNOSTICS_PROBE_CHANNELS, req),
  },
};

contextBridge.exposeInMainWorld('vortixDesktop', vortixDesktopApi);
