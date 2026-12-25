export const IPC_CHANNELS = {
  // App
  APP_GET_VERSION: 'app:get-version',
  APP_GET_USER_DATA_PATH: 'app:get-user-data-path',
  APP_OPEN_PLAYLIST_FILE: 'app:open-playlist-file',
  APP_OPEN_EXTERNAL: 'app:open-external',
  APP_NOTIFY: 'app:notify',

  // Window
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

  // Playback & Loopback Proxy
  PLAYBACK_SET_KEEP_AWAKE: 'playback:set-keep-awake',
  PLAYBACK_GET_PROXY_INFO: 'playback:get-proxy-info',
  PLAYBACK_BUILD_PROXY_URL: 'playback:build-proxy-url',
  PLAYBACK_ABORT_STREAMS: 'playback:abort-streams',
  PLAYBACK_GET_PROGRESS: 'playback:get-progress',
  PLAYBACK_SAVE_PROGRESS: 'playback:save-progress',
  PLAYBACK_LIST_PROGRESS: 'playback:list-progress',
  PLAYBACK_OPEN_LOCAL_VIDEO: 'playback:open-local-video',

  // External Players (MPV & VLC) & Embedded In-Window Native MPV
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

  // Stalker / Ministra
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

  // Xtream Codes
  XTREAM_AUTHENTICATE: 'xtream:authenticate',
  XTREAM_GET_CATEGORIES: 'xtream:get-categories',
  XTREAM_GET_STREAMS: 'xtream:get-streams',
  XTREAM_GET_VOD_INFO: 'xtream:get-vod-info',
  XTREAM_GET_SERIES_INFO: 'xtream:get-series-info',
  XTREAM_GET_SHORT_EPG: 'xtream:get-short-epg',
  XTREAM_GET_ARCHIVE_EPG: 'xtream:get-archive-epg',
  XTREAM_BUILD_ARCHIVE_URL: 'xtream:build-archive-url',
  XTREAM_SYNC_CATALOG: 'xtream:sync-catalog',

  // M3U / DRM
  M3U_FETCH_AND_PARSE: 'm3u:fetch-and-parse',
  M3U_PARSE_TEXT: 'm3u:parse-text',
  M3U_OPEN_FILE_DIALOG: 'm3u:open-file-dialog',

  // XMLTV / EPG & Mappings
  EPG_LOAD_XMLTV: 'epg:load-xmltv',
  EPG_LOAD_PORTAL: 'epg:load-portal',
  EPG_LOAD_CACHED: 'epg:load-cached',
  EPG_GET_NOW_NEXT: 'epg:get-now-next',
  EPG_GET_PROGRAMS: 'epg:get-programs',
  EPG_SEARCH_PROGRAMS: 'epg:search-programs',
  EPG_GET_MAPPINGS: 'epg:get-mappings',
  EPG_SET_MAPPING: 'epg:set-mapping',
  EPG_DELETE_MAPPING: 'epg:delete-mapping',

  // Off-Thread Catalog Index Worker
  CATALOG_INDEX_ITEMS: 'catalog:index-items',
  CATALOG_QUERY_PAGE: 'catalog:query-page',
  CATALOG_SEARCH: 'catalog:search',
  CATALOG_GET_STATS: 'catalog:get-stats',
  CATALOG_CLEAR: 'catalog:clear',

  // VTX1 Sync
  SYNC_EXPORT_VTX_CODE: 'sync:export-vtx-code',
  SYNC_IMPORT_VTX_CODE: 'sync:import-vtx-code',

  // Profiles & Settings
  PROFILES_LIST: 'profiles:list',
  PROFILES_SAVE: 'profiles:save',
  PROFILES_DELETE: 'profiles:delete',
  PROFILES_SET_ACTIVE: 'profiles:set-active',
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  // Favorites, Watch History & Parental PIN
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

  // Rich Media Metadata (TMDB + Portal) & Trakt Scrobbling
  METADATA_ENRICH: 'metadata:enrich',
  TMDB_TEST_KEY: 'tmdb:test-key',
  TRAKT_START_DEVICE_AUTH: 'trakt:start-device-auth',
  TRAKT_POLL_DEVICE_AUTH: 'trakt:poll-device-auth',
  TRAKT_DISCONNECT: 'trakt:disconnect',
  TRAKT_SCROBBLE: 'trakt:scrobble',
  TRAKT_MARK_WATCHED: 'trakt:mark-watched',
  TRAKT_ADD_WATCHLIST: 'trakt:add-watchlist',

  // Live DVR Recording (.ts) & Offline VOD Downloader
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

  // External & Online Subtitles (Local SRT/VTT + OpenSubtitles)
  SUBTITLES_OPEN_LOCAL_FILE: 'subtitles:open-local-file',
  SUBTITLES_LOAD_LOCAL_PATH: 'subtitles:load-local-path',
  SUBTITLES_SEARCH_ONLINE: 'subtitles:search-online',
  SUBTITLES_DOWNLOAD_ONLINE: 'subtitles:download-online',
  SUBTITLES_APPLY_EMBEDDED_MPV: 'subtitles:apply-embedded-mpv',

  // Auto-Updater, Full JSON / M3U Backups & Network/Channel Diagnostics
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
} as const;

export type IpcChannelName = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];
