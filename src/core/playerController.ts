import type HlsType from 'hls.js';
import type MpegtsType from 'mpegts.js';
import type ShakaType from 'shaka-player';
import { applyVideoAudioEffects } from './audioEffects';
import {
  installDolbyAudioBridge,
  isDolbyAudioBridgeActive,
  registerDolbyVideoElement,
  unregisterDolbyVideoElement,
} from './dolbyAudioBridge';
import { matchPreferredTrack } from './subtitleEngine';
import type { VortixDesktopApi } from '../shared/types/ipc';
import type { DrmMeta } from '../shared/types/media';
import type {
  ActivePlayerEngine,
  DetectedPlayersResult,
  EmbeddedMpvStateEvent,
  ExternalControlCommand,
  ExternalLaunchResult,
  ExternalPlaybackStateEvent,
  ExternalPlayerKind,
  PlaybackSourceInput,
  PlaybackTrack,
  StreamTelemetrySnapshot,
  UnsupportedCodecNotice,
  VideoPictureSettings,
  WebPlayerEngine,
} from '../shared/types/playback';

const DOLBY_AC3_EAC3_RE = /\b(?:ac-?3|ec-?3|eac-?3|dolby)\b/i;
const UNSUPPORTED_SURROUND_RE = /\b(?:dts[ce+]?|truehd|mlp)\b/i;
const HEVC_CODEC_RE = /\b(?:hev1|hvc1|hevc|h\.?265|x265)\b/i;
const UNSUPPORTED_CONTAINER_RE = /\.(?:mkv|avi|wmv|flv)(?:$|[?#])/i;

export function formatResolutionLabel(width: number, height: number): string {
  if (!width || !height) return '';
  if (height >= 4320 || width >= 7680) return '8K UHD';
  if (height >= 2160 || width >= 3840) return '4K UHD';
  if (height >= 1440 || width >= 2560) return '1440p QHD';
  if (height >= 1080 || width >= 1920) return '1080p FHD';
  if (height >= 720 || width >= 1280) return '720p HD';
  if (height >= 480 || width >= 720) return '480p SD';
  return `${height}p`;
}

export function isHevcSupportedInBrowser(
  isTypeSupported?: (mime: string) => boolean
): boolean {
  const checker =
    isTypeSupported ??
    (typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function'
      ? (m: string) => MediaSource.isTypeSupported(m)
      : undefined);
  if (!checker) return false;
  return (
    checker('video/mp4; codecs="hvc1.1.6.L93.B0"') ||
    checker('video/mp4; codecs="hev1.1.6.L93.B0"')
  );
}

export interface CodecInspectionInput {
  url?: string;
  mimeType?: string;
  videoCodec?: string;
  audioCodec?: string;
  errorMessage?: string;
  mediaErrorCode?: number;
  isTypeSupported?: (mime: string) => boolean;
  dolbySoftwareDecodeAvailable?: boolean;
}

/**
 * Inspects container/codec metadata or Chromium playback errors to detect
 * HEVC/AC3/EAC3/DTS/MKV streams that require one-click fallback to MPV or VLC.
 */
export function detectUnsupportedCodecs(input: CodecInspectionInput): {
  unsupported: boolean;
  detectedCodecs: string[];
  reason: string;
} {
  const detected = new Set<string>();
  const reasons: string[] = [];

  const vCodec = String(input.videoCodec || '');
  const aCodec = String(input.audioCodec || '');
  const errMsg = String(input.errorMessage || '');
  const combinedText = `${vCodec} ${aCodec} ${errMsg}`;

  if (HEVC_CODEC_RE.test(combinedText) && !isHevcSupportedInBrowser(input.isTypeSupported)) {
    detected.add('HEVC/H.265');
    reasons.push('HEVC/H.265 video codec is not supported by this Chromium runtime');
  }

  const dolbySupported =
    input.dolbySoftwareDecodeAvailable ??
    (input.isTypeSupported ? false : isDolbyAudioBridgeActive());

  if (UNSUPPORTED_SURROUND_RE.test(combinedText)) {
    if (/dts/i.test(combinedText)) detected.add('DTS');
    else detected.add('TrueHD');
    reasons.push('DTS/TrueHD surround audio is unsupported in built-in Chromium playback');
  }

  if (DOLBY_AC3_EAC3_RE.test(combinedText) && !dolbySupported) {
    if (/ec-?3|eac-?3/i.test(combinedText)) detected.add('EAC3');
    else if (/ac-?3/i.test(combinedText)) detected.add('AC3');
    else detected.add('Dolby Audio');
    reasons.push('Dolby surround audio is unsupported in built-in Chromium playback');
  }

  const checkUrl = String(input.url || '');
  const checkMime = String(input.mimeType || '');
  if (UNSUPPORTED_CONTAINER_RE.test(checkUrl) || /matroska|x-msvideo/i.test(checkMime)) {
    detected.add('MKV/AVI');
    reasons.push('Container format may require an external player');
  }

  if (input.mediaErrorCode === 3) {
    reasons.push('Browser media decode error (MEDIA_ERR_DECODE)');
  } else if (input.mediaErrorCode === 4) {
    reasons.push('Browser media format not supported (MEDIA_ERR_SRC_NOT_SUPPORTED)');
  } else if (
    /codec|unsupported|bufferAddCodecError|manifestIncompatibleCodecsError|CodecUnsupported|CONTENT_UNSUPPORTED/i.test(
      errMsg
    )
  ) {
    reasons.push(errMsg.slice(0, 180));
  }

  return {
    unsupported: detected.size > 0 || reasons.length > 0,
    detectedCodecs: Array.from(detected),
    reason: reasons.join('; '),
  };
}

export function selectWebEngine(
  source: PlaybackSourceInput,
  caps?: { hlsSupported?: boolean; mpegtsSupported?: boolean }
): WebPlayerEngine {
  if (source.preferredEngine && source.preferredEngine !== 'auto') {
    return source.preferredEngine;
  }

  const url = String(source.originalUrl || source.proxyUrl || '').trim();
  const drm = source.drmMeta;
  const hasDrm = Boolean(
    drm &&
      (drm.drmType ||
        drm.drmLicenseUrl ||
        drm.clearKeyPair ||
        (drm.clearKeys && Object.keys(drm.clearKeys).length > 0))
  );

  if (hasDrm || drm?.manifestType === 'mpd' || /\.mpd(?:$|[?#])/i.test(url)) {
    return 'shaka';
  }

  const isHls =
    drm?.manifestType === 'hls' ||
    /\.m3u8(?:$|[?#])/i.test(url) ||
    /[?&](?:extension|output|type)=m3u8(?:&|$)/i.test(url) ||
    /mpegurl/i.test(source.mimeType || '');

  if (isHls) {
    if (caps?.hlsSupported !== false) {
      return 'hls';
    }
    return 'html5';
  }

  const isLiveTs =
    /\.ts(?:$|[?#])/i.test(url) ||
    /\/live\//i.test(url) ||
    Boolean(source.isLive && !/\.(?:mp4|webm|ogg)(?:$|[?#])/i.test(url));

  if (isLiveTs) {
    if (caps?.mpegtsSupported !== false) {
      return 'mpegts';
    }
    return 'html5';
  }

  return 'html5';
}

export interface LoopbackProxyConfig {
  origin: string;
  token: string;
  forwardParams: Record<string, string>;
}

const FORWARDED_PROXY_KEYS = new Set([
  'ua',
  'referer',
  'origin',
  'cookie',
  'hdrs',
  'magModel',
  'profileId',
  'portal',
  'mac',
  'cmd',
  'streamType',
]);

export function extractLoopbackProxyConfig(proxyUrl: string): LoopbackProxyConfig | null {
  try {
    const parsed = new URL(proxyUrl);
    if (
      parsed.protocol !== 'http:' ||
      (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')
    ) {
      return null;
    }
    const token = parsed.searchParams.get('token') || '';
    if (!token) return null;
    const forwardParams: Record<string, string> = {};
    for (const [k, v] of parsed.searchParams.entries()) {
      if (FORWARDED_PROXY_KEYS.has(k) && v) {
        forwardParams[k] = v;
      }
    }
    return { origin: parsed.origin, token, forwardParams };
  } catch {
    return null;
  }
}

export function rewriteShakaUriToProxy(
  uri: string,
  proxyCfg: LoopbackProxyConfig,
  opts: {
    isLicense?: boolean;
    extraHeaders?: Record<string, string>;
    userAgent?: string;
  } = {}
): string {
  const clean = String(uri || '').trim();
  if (!/^https?:\/\//i.test(clean) || clean.startsWith(`${proxyCfg.origin}/`)) {
    return clean;
  }
  const params = new URLSearchParams();
  params.set('token', proxyCfg.token);
  params.set('url', clean);

  const mergedHeaders: Record<string, string> = {};
  if (!opts.isLicense) {
    for (const [k, v] of Object.entries(proxyCfg.forwardParams)) {
      if (k === 'hdrs') {
        try {
          const parsed = JSON.parse(v) as Record<string, string>;
          Object.assign(mergedHeaders, parsed);
        } catch {
          // ignore malformed hdrs JSON
        }
      } else {
        params.set(k, v);
      }
    }
  } else if (opts.userAgent || proxyCfg.forwardParams.ua) {
    params.set('ua', opts.userAgent || proxyCfg.forwardParams.ua);
  }

  if (opts.extraHeaders) {
    for (const [k, v] of Object.entries(opts.extraHeaders)) {
      if (k && v) mergedHeaders[k] = v;
    }
  }

  if (Object.keys(mergedHeaders).length > 0) {
    params.set('hdrs', JSON.stringify(mergedHeaders));
  }

  return `${proxyCfg.origin}/dash-proxy?${params.toString()}`;
}

function hexToBase64UrlBrowser(hex: string): string {
  const clean = hex.replace(/-/g, '').toLowerCase();
  if (!/^[a-f0-9]+$/.test(clean) || clean.length < 16 || clean.length % 2 !== 0) return '';
  let bin = '';
  for (let i = 0; i < clean.length; i += 2) {
    bin += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function coerceBrowserClearKeyTokenToBase64Url(raw: string): string {
  const clean = String(raw || '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return '';
  const noDash = clean.replace(/-/g, '').toLowerCase();
  if (/^[a-f0-9]+$/.test(noDash) && noDash.length >= 16 && noDash.length % 2 === 0) {
    return hexToBase64UrlBrowser(noDash);
  }
  if (/^[A-Za-z0-9+/_-]{16,44}={0,2}$/.test(clean)) {
    return clean.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return '';
}

export function normalizeBrowserClearKeyResponse(rawText: string): string | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('{')) {
    if (trimmed.includes(':') && !trimmed.includes('<') && trimmed.length <= 4096) {
      const keys: Array<{ kty: 'oct'; kid: string; k: string }> = [];
      for (const seg of trimmed.split(/[\r\n,;]+/)) {
        const col = seg.indexOf(':');
        if (col <= 0) continue;
        const kid = coerceBrowserClearKeyTokenToBase64Url(seg.slice(0, col));
        const k = coerceBrowserClearKeyTokenToBase64Url(seg.slice(col + 1));
        if (kid && k) keys.push({ kty: 'oct', kid, k });
      }
      if (keys.length > 0) return JSON.stringify({ keys, type: 'temporary' });
    }
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (Array.isArray(parsed.keys)) {
      const normalized = (parsed.keys as Array<Record<string, unknown>>)
        .map((e) => {
          const kid = coerceBrowserClearKeyTokenToBase64Url(String(e?.kid ?? ''));
          const k = coerceBrowserClearKeyTokenToBase64Url(String(e?.k ?? ''));
          return kid && k ? { kty: 'oct' as const, kid, k } : null;
        })
        .filter((e): e is { kty: 'oct'; kid: string; k: string } => Boolean(e));
      if (normalized.length > 0) {
        return JSON.stringify({
          keys: normalized,
          type: typeof parsed.type === 'string' && parsed.type ? parsed.type : 'temporary',
        });
      }
      return null;
    }
    const keys: Array<{ kty: 'oct'; kid: string; k: string }> = [];
    for (const [rawKid, rawVal] of Object.entries(parsed)) {
      const kid = coerceBrowserClearKeyTokenToBase64Url(rawKid);
      const k = coerceBrowserClearKeyTokenToBase64Url(String(rawVal ?? ''));
      if (kid && k) keys.push({ kty: 'oct', kid, k });
    }
    if (keys.length > 0) {
      return JSON.stringify({ keys, type: 'temporary' });
    }
  } catch {
    return null;
  }
  return null;
}

export interface TerminalStreamErrorInfo {
  terminal: boolean;
  httpStatus?: number;
  kind?: 'geo-blocked' | 'offline' | 'bad-request' | 'connection-limit' | 'account-expired' | 'rate-limited';
  skipFormatFallback?: boolean;
  userMessage: string;
}

/**
 * Classifies non-recoverable HTTP stream errors (403/451 geo-block, 404/410 offline, 400 expired,
 * 458 portal connection limit, 456 account inactive, 429 rate-limited) so VortixTV fails fast with
 * a clear message instead of burning 3 reconnect retries.
 * Intentionally leaves 401 (Stalker token refresh) and 5xx/timeouts retryable.
 */
export function classifyTerminalHttpError(
  httpStatus?: number,
  rawMessage?: string
): TerminalStreamErrorInfo {
  let status = typeof httpStatus === 'number' && httpStatus > 0 ? Math.round(httpStatus) : 0;
  if (!status && rawMessage) {
    const m = String(rawMessage).match(
      /\b(?:HTTP|status|code)[\s:=]*(400|403|404|410|429|451|456|458)\b/i
    );
    if (m) status = Number(m[1]);
  }

  if (status === 458) {
    return {
      terminal: true,
      httpStatus: 458,
      kind: 'connection-limit',
      skipFormatFallback: true,
      userMessage:
        'Connection limit reached or session rejected by portal (HTTP 458). Close other active streams on this account and retry.',
    };
  }
  if (status === 456) {
    return {
      terminal: true,
      httpStatus: 456,
      kind: 'account-expired',
      skipFormatFallback: true,
      userMessage: 'Portal account expired or inactive (HTTP 456).',
    };
  }
  if (status === 429) {
    return {
      terminal: true,
      httpStatus: 429,
      kind: 'rate-limited',
      skipFormatFallback: true,
      userMessage: 'Rate-limited by portal (HTTP 429) — wait a few seconds before tuning again.',
    };
  }
  if (status === 403 || status === 451) {
    return {
      terminal: true,
      httpStatus: status,
      kind: 'geo-blocked',
      userMessage: `Stream unavailable in your region or access denied (HTTP ${status}).`,
    };
  }
  if (status === 404 || status === 410) {
    return {
      terminal: true,
      httpStatus: status,
      kind: 'offline',
      userMessage: `Stream is currently offline or no longer available (HTTP ${status}).`,
    };
  }
  if (status === 400) {
    return {
      terminal: true,
      httpStatus: 400,
      kind: 'bad-request',
      userMessage: 'Stream rejected the request or link expired (HTTP 400).',
    };
  }
  return {
    terminal: false,
    httpStatus: status || undefined,
    userMessage: rawMessage || 'Stream playback error',
  };
}

export function formatShakaError(
  err: unknown,
  drm?: DrmMeta
): { message: string; code: number; httpStatus?: number; isCdmUnavailable: boolean } {
  const rec = (err && typeof err === 'object' ? err : {}) as {
    code?: number;
    message?: string;
    data?: unknown[];
  };
  const code = Number(rec.code) || 0;
  const isCdmUnavailable = code === 6001 || code === 6002 || code === 6012;
  if (isCdmUnavailable) {
    if (drm?.drmType === 'widevine') {
      return {
        code,
        isCdmUnavailable: true,
        message: `Widevine DRM (com.widevine.alpha) is not supported in stock Windows Electron (Shaka ${code})`,
      };
    }
    if (drm?.drmType === 'playready') {
      return {
        code,
        isCdmUnavailable: true,
        message: `PlayReady DRM (com.microsoft.playready) is not supported in stock Windows Electron (Shaka ${code})`,
      };
    }
    return {
      code,
      isCdmUnavailable: true,
      message: `DRM key system unavailable in this runtime (Shaka ${code})`,
    };
  }
  if (code === 1001 && Array.isArray(rec.data) && rec.data.length >= 2) {
    const httpStatus = Number(rec.data[1]) || undefined;
    const classified = classifyTerminalHttpError(httpStatus);
    return {
      code,
      httpStatus,
      isCdmUnavailable: false,
      message: classified.terminal
        ? classified.userMessage
        : `Shaka Error 1001 (HTTP ${String(rec.data[1])})`,
    };
  }
  const fallbackMsg =
    rec.message || (code ? `Shaka Error ${code}` : err instanceof Error ? err.message : String(err));
  return { code, isCdmUnavailable: false, message: fallbackMsg };
}

export interface PlayerControllerCallbacks {
  onTelemetry?: (snapshot: StreamTelemetrySnapshot) => void;
  onUnsupportedCodec?: (notice: UnsupportedCodecNotice) => void;
  onExternalState?: (event: ExternalPlaybackStateEvent) => void;
  onEnded?: (info: { eof: boolean; mediaId?: string; engine: ActivePlayerEngine }) => void;
  onError?: (err: { message: string; recoverable: boolean; engine: ActivePlayerEngine }) => void;
  onStatus?: (message: string) => void;
  onRequestNextChannelLink?: (ctx: {
    failedSource: PlaybackSourceInput;
    reason: string;
  }) => Promise<boolean>;
  onRequestLiveFormatFallback?: (ctx: {
    failedSource: PlaybackSourceInput;
    failedEngine: ActivePlayerEngine;
    reason: string;
  }) => Promise<PlaybackSourceInput | null>;
  onRequestBackupChannelFailover?: (ctx: {
    failedSource: PlaybackSourceInput;
    reason: string;
  }) => Promise<boolean>;
  onSilentAudioDetected?: (info: {
    source: PlaybackSourceInput;
    positionSec: number;
  }) => void;
}

export interface PlayerControllerOptions {
  desktopBridge?: Pick<
    VortixDesktopApi,
    'detectPlayers' | 'browsePlayerExe' | 'launchExternal' | 'controlExternal' | 'onPlaybackState'
  > & {
    playback: Pick<
      VortixDesktopApi['playback'],
      | 'setKeepAwake'
      | 'getProxyInfo'
      | 'buildProxyUrl'
      | 'abortStreams'
      | 'getProgress'
      | 'saveProgress'
      | 'listProgress'
    >;
    embeddedMpv?: VortixDesktopApi['embeddedMpv'];
  };
  callbacks?: PlayerControllerCallbacks;
  telemetryIntervalMs?: number;
}

function emptyTelemetry(): StreamTelemetrySnapshot {
  return {
    engine: 'none',
    width: 0,
    height: 0,
    resolutionLabel: '',
    fps: 0,
    bitrateKbps: 0,
    droppedFrames: 0,
    totalFrames: 0,
    videoCodec: '',
    audioCodec: '',
    bufferedSec: 0,
    positionSec: 0,
    durationSec: 0,
    paused: true,
    playbackRate: 1,
    audioTracks: [],
    subtitleTracks: [],
  };
}

export class PlayerController {
  private readonly bridge?: PlayerControllerOptions['desktopBridge'];
  private readonly callbacks: PlayerControllerCallbacks;
  private readonly telemetryIntervalMs: number;

  private videoEl: HTMLVideoElement | null = null;
  private currentSource: PlaybackSourceInput | null = null;
  private activeEngine: ActivePlayerEngine = 'none';
  private activeExternalSessionId: string | null = null;
  private activeExternalPlayer: ExternalPlayerKind | null = null;
  private readonly disposedExternalSessionIds = new Set<string>();

  private hlsInstance: HlsType | null = null;
  private mpegtsInstance: MpegtsType.Player | null = null;
  private shakaInstance: ShakaType.Player | null = null;

  private telemetry: StreamTelemetrySnapshot = emptyTelemetry();
  private telemetryTimer: ReturnType<typeof setInterval> | null = null;
  private lastQualitySample: { frames: number; ts: number } | null = null;
  private lastProgressSaveAt = 0;
  private cachedDetectedPlayers: DetectedPlayersResult | null = null;
  private unsubExternalState: (() => void) | null = null;
  private unsubEmbeddedMpvState: (() => void) | null = null;
  private videoListeners: Array<{ event: string; fn: EventListener }> = [];

  private autoReconnectEnabled = true;
  private liveBackupFailoverEnabled = true;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private liveWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private liveStallCheckTimer: ReturnType<typeof setInterval> | null = null;
  private silentAudioTimer: ReturnType<typeof setInterval> | null = null;
  private silentAudioTriggered = false;
  private lastEndedMediaId = '';
  private lastLiveTimePos = -1;
  private lastLiveProgressAt = 0;
  private wasHealthyLive = false;
  private attemptedNextChannelLink = false;
  private attemptedLiveFormatFallback = false;
  private attemptedSameUrlHlsFallback = false;
  private attemptedBackupChannelFailover = false;
  private fallbackInFlight = false;
  private preferredAudioLang = 'auto';
  private preferredSubLang = 'off';
  private appliedPreferredTracksForId = '';
  private audioNightMode = false;
  private audioDelayMs = 0;
  private subDelaySec = 0;
  private aspectMode: 'fit' | '16:9' | 'zoom' | 'stretch' = 'fit';
  private pictureSettings: VideoPictureSettings = {
    deinterlace: false,
    hdrToneMapping: 'auto',
    brightness: 0,
    contrast: 0,
    saturation: 0,
  };
  private currentVolume = 100;
  private currentMuted = false;

  constructor(opts: PlayerControllerOptions = {}) {
    installDolbyAudioBridge();
    this.bridge =
      opts.desktopBridge ??
      (typeof window !== 'undefined' ? window.vortixDesktop : undefined);
    this.callbacks = opts.callbacks ?? {};
    this.telemetryIntervalMs = opts.telemetryIntervalMs ?? 1000;

    if (this.bridge?.onPlaybackState) {
      this.unsubExternalState = this.bridge.onPlaybackState((evt) => {
        this.handleExternalStateEvent(evt);
      });
    }
    if (this.bridge?.embeddedMpv?.onStateChanged) {
      this.unsubEmbeddedMpvState = this.bridge.embeddedMpv.onStateChanged((evt) => {
        this.handleEmbeddedMpvStateEvent(evt);
      });
    }
  }

  public getTelemetry(): StreamTelemetrySnapshot {
    return {
      ...this.telemetry,
      audioTracks: this.telemetry.audioTracks.slice(),
      subtitleTracks: this.telemetry.subtitleTracks.slice(),
    };
  }

  public getActiveEngine(): ActivePlayerEngine {
    return this.activeEngine;
  }

  public attachVideoElement(video: HTMLVideoElement | null): void {
    if (this.videoEl === video) return;
    if (this.videoEl) {
      unregisterDolbyVideoElement(this.videoEl);
    }
    this.detachVideoListeners();
    this.videoEl = video;
    if (video) {
      registerDolbyVideoElement(video);
      video.volume = this.currentMuted ? 0 : Math.min(1, this.currentVolume / 100);
      applyVideoAudioEffects(video, {
        nightMode: this.audioNightMode,
        delayMs: this.audioDelayMs,
        volumeGain:
          !this.currentMuted && this.currentVolume > 100 ? this.currentVolume / 100 : 1,
      });
    }
  }

  public configureRuntimePreferences(prefs: {
    autoReconnectEnabled?: boolean;
    liveBackupFailoverEnabled?: boolean;
    preferredAudioLang?: string;
    preferredSubLang?: string;
    audioNightMode?: boolean;
    audioDelayMs?: number;
    subDelaySec?: number;
    aspectMode?: 'fit' | '16:9' | 'zoom' | 'stretch';
    picture?: VideoPictureSettings;
  }): void {
    if (typeof prefs.autoReconnectEnabled === 'boolean') {
      this.autoReconnectEnabled = prefs.autoReconnectEnabled;
    }
    if (typeof prefs.liveBackupFailoverEnabled === 'boolean') {
      this.liveBackupFailoverEnabled = prefs.liveBackupFailoverEnabled;
    }
    if (typeof prefs.preferredAudioLang === 'string') {
      this.preferredAudioLang = prefs.preferredAudioLang;
    }
    if (typeof prefs.preferredSubLang === 'string') {
      this.preferredSubLang = prefs.preferredSubLang;
    }
    if (typeof prefs.aspectMode === 'string') {
      this.aspectMode = prefs.aspectMode;
      if (this.activeEngine === 'mpv-embedded') {
        void this.bridge?.embeddedMpv?.control({ action: 'setAspectMode', mode: prefs.aspectMode });
      }
    }
    if (typeof prefs.subDelaySec === 'number') {
      this.subDelaySec = prefs.subDelaySec;
      if (this.activeEngine === 'mpv-embedded') {
        void this.bridge?.embeddedMpv?.control({ action: 'setSubDelay', delaySec: prefs.subDelaySec });
      }
    }
    if (typeof prefs.audioNightMode === 'boolean' || typeof prefs.audioDelayMs === 'number') {
      this.audioNightMode = prefs.audioNightMode ?? this.audioNightMode;
      this.audioDelayMs = prefs.audioDelayMs ?? this.audioDelayMs;
      applyVideoAudioEffects(this.videoEl, {
        nightMode: this.audioNightMode,
        delayMs: this.audioDelayMs,
        volumeGain:
          !this.currentMuted && this.currentVolume > 100 ? this.currentVolume / 100 : 1,
      });
      if (this.activeEngine === 'mpv-embedded') {
        if (typeof prefs.audioNightMode === 'boolean') {
          void this.bridge?.embeddedMpv?.control({
            action: 'setNightMode',
            enabled: prefs.audioNightMode,
          });
        }
        if (typeof prefs.audioDelayMs === 'number') {
          void this.bridge?.embeddedMpv?.control({
            action: 'setAudioDelay',
            delayMs: prefs.audioDelayMs,
          });
        }
      }
    }
    if (prefs.picture) {
      this.setPictureSettings(prefs.picture);
    }
  }

  public setPictureSettings(picture: VideoPictureSettings): void {
    this.pictureSettings = {
      deinterlace: Boolean(picture.deinterlace),
      hdrToneMapping: picture.hdrToneMapping || 'auto',
      brightness: Math.max(-50, Math.min(50, Math.round(picture.brightness || 0))),
      contrast: Math.max(-50, Math.min(50, Math.round(picture.contrast || 0))),
      saturation: Math.max(-50, Math.min(50, Math.round(picture.saturation || 0))),
    };
    if (this.activeEngine === 'mpv-embedded') {
      void this.bridge?.embeddedMpv?.control({
        action: 'setPictureSettings',
        picture: this.pictureSettings,
      });
    }
  }

  private clearLiveStallMonitor(): void {
    if (this.liveStallCheckTimer !== null) {
      clearInterval(this.liveStallCheckTimer);
      this.liveStallCheckTimer = null;
    }
    this.lastLiveTimePos = -1;
    this.lastLiveProgressAt = 0;
  }

  private startLiveStallMonitor(source: PlaybackSourceInput): void {
    this.clearLiveStallMonitor();
    if (!source.isLive) return;
    this.lastLiveProgressAt = Date.now();
    this.liveStallCheckTimer = setInterval(() => {
      if (this.currentSource !== source || this.fallbackInFlight || this.reconnectTimer !== null) {
        return;
      }
      if (!this.wasHealthyLive) return;
      if (this.telemetry.paused) {
        this.lastLiveProgressAt = Date.now();
        return;
      }
      const pos = this.telemetry.positionSec;
      const now = Date.now();
      if (this.lastLiveTimePos < 0 || Math.abs(pos - this.lastLiveTimePos) >= 0.25) {
        this.lastLiveTimePos = pos;
        this.lastLiveProgressAt = now;
        return;
      }
      // Stream has been frozen for >= 9.5 seconds while unpaused -> silent reconnect / backup failover
      if (now - this.lastLiveProgressAt >= 9500) {
        this.lastLiveProgressAt = now;
        void this.tryLiveFallbackOrReconnect(this.activeEngine, 'stream frozen');
      }
    }, 2000);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearLiveWatchdog(): void {
    if (this.liveWatchdogTimer !== null) {
      clearTimeout(this.liveWatchdogTimer);
      this.liveWatchdogTimer = null;
    }
  }

  private armLiveWatchdog(source: PlaybackSourceInput, engine: ActivePlayerEngine): void {
    this.clearLiveWatchdog();
    if (!source.isLive || !this.videoEl) return;
    if (engine !== 'mpegts' && engine !== 'hls') return;
    const timeoutMs = engine === 'mpegts' ? 6500 : 8500;
    this.liveWatchdogTimer = setTimeout(() => {
      this.liveWatchdogTimer = null;
      if (this.currentSource !== source || !this.videoEl) return;
      const healthy = this.videoEl.readyState >= 2 && this.videoEl.videoWidth > 0;
      if (healthy || this.wasHealthyLive) return;
      void this.tryLiveFallbackOrReconnect(engine, 'startup timeout');
    }, timeoutMs);
  }

  private async tryLiveFallbackOrReconnect(
    failedEngine: ActivePlayerEngine,
    reason: string,
    opts?: { skipReconnect?: boolean; skipFormatFallback?: boolean }
  ): Promise<boolean> {
    const sourceSnapshot = this.currentSource;
    const isEmbeddedMpv = failedEngine === 'mpv-embedded';
    const video = this.videoEl;
    if (!sourceSnapshot?.isLive || (!isEmbeddedMpv && !video) || this.fallbackInFlight) {
      return false;
    }
    this.clearLiveWatchdog();

    // Portal-level account/rate-limit errors (458/456/429) should stop immediately instead of
    // hammering the same portal with alternate formats or backup links.
    if (opts?.skipFormatFallback && opts?.skipReconnect) {
      return false;
    }

    // 0. If the channel has explicit multi-link backup streams (cmds[]), try the next link immediately on startup failure
    if (
      !this.wasHealthyLive &&
      !this.attemptedNextChannelLink &&
      this.callbacks.onRequestNextChannelLink
    ) {
      this.attemptedNextChannelLink = true;
      this.fallbackInFlight = true;
      try {
        const switchedLink = await this.callbacks.onRequestNextChannelLink({
          failedSource: sourceSnapshot,
          reason,
        });
        if (switchedLink) {
          return true;
        }
      } catch {
        // continue to format fallback / reconnect
      } finally {
        this.fallbackInFlight = false;
      }
    }

    // 1. Try alternate transport format (.ts -> .m3u8 HLS, or .m3u8 -> .ts MPEG-TS)
    if (
      failedEngine !== 'shaka' &&
      !this.attemptedLiveFormatFallback &&
      this.callbacks.onRequestLiveFormatFallback
    ) {
      this.attemptedLiveFormatFallback = true;
      this.fallbackInFlight = true;
      try {
        const altSource = await this.callbacks.onRequestLiveFormatFallback({
          failedSource: sourceSnapshot,
          failedEngine,
          reason,
        });
        if (altSource && this.currentSource === sourceSnapshot) {
          const isTargetHls =
            altSource.preferredEngine === 'hls' ||
            /\.m3u8(?:$|[?#])|[?&](?:output|type|extension|format)=m3u8/i.test(
              altSource.originalUrl || altSource.proxyUrl
            );
          this.callbacks.onStatus?.(
            isTargetHls
              ? 'Falling back to HLS (.m3u8) stream…'
              : 'Falling back to MPEG-TS (.ts) stream…'
          );
          this.fallbackInFlight = false;
          if (isEmbeddedMpv) {
            await this.loadEmbeddedMpv(altSource, true);
          } else if (this.videoEl) {
            await this.load(altSource, this.videoEl, true);
          }
          return true;
        }
      } catch {
        // continue to same-URL HLS or reconnect
      } finally {
        this.fallbackInFlight = false;
      }
    }

    // 2. If mpegts.js failed on an extensionless/disguised HLS URL, retry the same proxy URL directly with hls.js
    if (failedEngine === 'mpegts' && !this.attemptedSameUrlHlsFallback && video) {
      this.attemptedSameUrlHlsFallback = true;
      this.fallbackInFlight = true;
      try {
        this.callbacks.onStatus?.('Switching to HLS engine…');
        const hlsSource: PlaybackSourceInput = {
          ...sourceSnapshot,
          preferredEngine: 'hls',
        };
        this.fallbackInFlight = false;
        await this.load(hlsSource, video, true);
        return true;
      } catch {
        this.fallbackInFlight = false;
      }
    }

    // 3. Standard live auto-reconnect backoff (up to 3 attempts — skipped for terminal 403/404/400/410/451 errors)
    if (!opts?.skipReconnect && this.scheduleAutoReconnect(reason)) {
      return true;
    }

    // 4. Smart Backup Channel Failover (auto-switch to matching mirror feed e.g. RAW -> FHD -> HD)
    if (
      this.liveBackupFailoverEnabled &&
      !this.attemptedBackupChannelFailover &&
      this.callbacks.onRequestBackupChannelFailover
    ) {
      this.attemptedBackupChannelFailover = true;
      this.fallbackInFlight = true;
      try {
        const switched = await this.callbacks.onRequestBackupChannelFailover({
          failedSource: sourceSnapshot,
          reason,
        });
        return Boolean(switched);
      } catch {
        return false;
      } finally {
        this.fallbackInFlight = false;
      }
    }

    return false;
  }

  private scheduleAutoReconnect(reason: string): boolean {
    const isEmbeddedMpv = this.activeEngine === 'mpv-embedded';
    if (
      !this.autoReconnectEnabled ||
      !this.currentSource?.isLive ||
      (!isEmbeddedMpv && !this.videoEl) ||
      this.reconnectAttempts >= 3
    ) {
      return false;
    }
    this.clearReconnectTimer();
    this.reconnectAttempts += 1;
    const attempt = this.reconnectAttempts;
    const delayMs = attempt === 1 ? 1200 : attempt === 2 ? 2500 : 4500;
    const sourceSnapshot = this.currentSource;
    this.callbacks.onStatus?.(
      `Stream interrupted (${reason}) — reconnecting (${attempt}/3)…`
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.currentSource !== sourceSnapshot) return;
      if (isEmbeddedMpv) {
        void this.loadEmbeddedMpv(sourceSnapshot, true);
      } else if (this.videoEl) {
        void this.load(sourceSnapshot, this.videoEl, true);
      }
    }, delayMs);
    return true;
  }

  private maybeApplyPreferredTracks(): void {
    const mediaKey = this.currentSource?.mediaId || this.currentSource?.proxyUrl || '';
    if (!mediaKey || this.appliedPreferredTracksForId === mediaKey) return;
    if (this.telemetry.audioTracks.length === 0 && this.telemetry.subtitleTracks.length === 0) {
      return;
    }
    this.appliedPreferredTracksForId = mediaKey;

    const prefAudio = matchPreferredTrack(this.telemetry.audioTracks, this.preferredAudioLang);
    if (prefAudio && !prefAudio.selected) {
      void this.setAudioTrack(prefAudio.id);
    }

    if (this.preferredSubLang && this.preferredSubLang !== 'off') {
      const prefSub = matchPreferredTrack(this.telemetry.subtitleTracks, this.preferredSubLang);
      if (prefSub && !prefSub.selected) {
        void this.setSubtitleTrack(prefSub.id);
      }
    }
  }

  public async detectExternalPlayers(forceRefresh = false): Promise<DetectedPlayersResult> {
    if (!forceRefresh && this.cachedDetectedPlayers) {
      return this.cachedDetectedPlayers;
    }
    if (!this.bridge) {
      return {
        mpv: { player: 'mpv', found: false, exePath: null, source: 'none' },
        vlc: { player: 'vlc', found: false, exePath: null, source: 'none' },
      };
    }
    this.cachedDetectedPlayers = await this.bridge.detectPlayers();
    return this.cachedDetectedPlayers;
  }

  public async load(
    source: PlaybackSourceInput,
    videoEl?: HTMLVideoElement,
    isReconnect = false
  ): Promise<ActivePlayerEngine> {
    if (videoEl) {
      this.attachVideoElement(videoEl);
    }
    this.clearReconnectTimer();
    this.clearLiveWatchdog();
    this.clearLiveStallMonitor();
    this.clearSilentAudioCheck();
    if (!isReconnect) {
      this.reconnectAttempts = 0;
      this.appliedPreferredTracksForId = '';
      this.wasHealthyLive = false;
      this.attemptedNextChannelLink = false;
      this.attemptedLiveFormatFallback = false;
      this.attemptedSameUrlHlsFallback = false;
      this.attemptedBackupChannelFailover = false;
      this.fallbackInFlight = false;
      this.silentAudioTriggered = false;
      this.lastEndedMediaId = '';
    }
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.stop().catch(() => undefined);
    }
    if (this.activeExternalPlayer) {
      if (this.activeExternalSessionId) {
        this.disposedExternalSessionIds.add(this.activeExternalSessionId);
      }
      await this.controlExternal({ action: 'stop' }).catch(() => undefined);
      this.activeExternalPlayer = null;
      this.activeExternalSessionId = null;
    }
    await this.stopWebPlayback();

    this.currentSource = source;
    this.telemetry = { ...emptyTelemetry(), mediaId: source.mediaId };
    this.lastQualitySample = null;

    // Do not pre-warn for MKV containers since modern Electron/Chromium decodes H.264/HEVC/AAC MKV cleanly;
    // unsupported codec notices still fire immediately if Chromium reports a real codec/decode failure.
    if (!this.videoEl) {
      throw new Error('HTMLVideoElement must be attached before starting built-in web playback');
    }

    const engine = selectWebEngine(source);
    this.activeEngine = engine;
    this.telemetry.engine = engine;
    this.videoEl.volume = this.currentMuted ? 0 : Math.min(1, this.currentVolume / 100);
    applyVideoAudioEffects(this.videoEl, {
      nightMode: this.audioNightMode,
      delayMs: this.audioDelayMs,
      volumeGain:
        !this.currentMuted && this.currentVolume > 100 ? this.currentVolume / 100 : 1,
    });
    if (source.isLive) {
      this.videoEl.playbackRate = 1;
      this.telemetry.playbackRate = 1;
    } else {
      this.telemetry.playbackRate = this.videoEl.playbackRate || 1;
    }
    this.bindVideoElementEvents(this.videoEl, source);
    this.startTelemetryLoop();

    try {
      if (engine === 'shaka') {
        await this.startShakaEngine(this.videoEl, source);
      } else if (engine === 'hls') {
        await this.startHlsEngine(this.videoEl, source);
      } else if (engine === 'mpegts') {
        await this.startMpegtsEngine(this.videoEl, source);
      } else {
        await this.startHtml5Engine(this.videoEl, source);
      }
      this.armLiveWatchdog(source, this.activeEngine);
      this.startLiveStallMonitor(source);
      if (this.activeEngine === 'html5' && !source.isLive) {
        this.armHtml5SilentAudioCheck(this.videoEl, source);
      }
    } catch (err) {
      // Shaka handles DASH (.mpd) and EME DRM which raw HTML5 <video> cannot decode directly.
      // Preserve the real Shaka/DRM error and run multi-link failover for non-CDM live failures.
      if (engine === 'shaka') {
        await this.teardownMseInstances();
        const formatted = formatShakaError(err, source.drmMeta);
        const terminalInfo = classifyTerminalHttpError(formatted.httpStatus, formatted.message);
        if (source.isLive && !formatted.isCdmUnavailable) {
          const handled = await this.tryLiveFallbackOrReconnect(
            'shaka',
            terminalInfo.terminal ? terminalInfo.userMessage : formatted.message,
            { skipReconnect: terminalInfo.terminal }
          );
          if (handled) {
            return this.activeEngine;
          }
        }
        this.callbacks.onError?.({
          message: terminalInfo.terminal ? terminalInfo.userMessage : formatted.message,
          recoverable: false,
          engine: 'shaka',
        });
        return this.activeEngine;
      }
      // Fallback to native HTML5 <video> if HLS/MPEG-TS MSE engine fails to initialize
      if (engine !== 'html5' && this.videoEl) {
        await this.teardownMseInstances();
        this.activeEngine = 'html5';
        this.telemetry.engine = 'html5';
        await this.startHtml5Engine(this.videoEl, source);
        if (!source.isLive) {
          this.armHtml5SilentAudioCheck(this.videoEl, source);
        }
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.callbacks.onError?.({ message: msg, recoverable: false, engine: this.activeEngine });
        throw err;
      }
    }

    return this.activeEngine;
  }

  /**
   * Loads a stream inside the embedded in-window native MPV engine (hardware D3D11/HEVC/HDR/DTS/ASS).
   */
  public async loadEmbeddedMpv(
    source: PlaybackSourceInput,
    isReconnect = false
  ): Promise<ActivePlayerEngine> {
    if (!this.bridge?.embeddedMpv) {
      throw new Error('Embedded MPV bridge is unavailable');
    }
    this.clearReconnectTimer();
    this.clearLiveWatchdog();
    this.clearLiveStallMonitor();
    this.clearSilentAudioCheck();
    if (!isReconnect) {
      this.reconnectAttempts = 0;
      this.appliedPreferredTracksForId = '';
      this.wasHealthyLive = false;
      this.attemptedNextChannelLink = false;
      this.attemptedLiveFormatFallback = false;
      this.attemptedSameUrlHlsFallback = false;
      this.attemptedBackupChannelFailover = false;
      this.fallbackInFlight = false;
      this.silentAudioTriggered = false;
      this.lastEndedMediaId = '';
    }
    if (this.activeExternalPlayer) {
      if (this.activeExternalSessionId) {
        this.disposedExternalSessionIds.add(this.activeExternalSessionId);
      }
      await this.controlExternal({ action: 'stop' }).catch(() => undefined);
      this.activeExternalPlayer = null;
      this.activeExternalSessionId = null;
    }
    await this.stopWebPlayback();

    this.currentSource = source;
    this.activeEngine = 'mpv-embedded';
    this.telemetry = {
      ...emptyTelemetry(),
      engine: 'mpv-embedded',
      mediaId: source.mediaId,
      paused: false,
      positionSec: Math.max(0, source.resumeSec || 0),
    };
    this.emitTelemetry();

    const res = await this.bridge.embeddedMpv.load({
      proxyUrl: source.proxyUrl,
      mediaId: source.mediaId,
      title: source.title,
      isLive: source.isLive,
      resumeSec: source.isLive ? 0 : source.resumeSec,
      volume: this.currentMuted ? 0 : this.currentVolume,
      aspectMode: this.aspectMode,
      nightMode: this.audioNightMode,
      audioDelayMs: this.audioDelayMs,
      subDelaySec: this.subDelaySec,
      playbackRate: source.isLive ? 1 : this.telemetry.playbackRate || 1,
      picture: this.pictureSettings,
    });
    if (!res.ok) {
      const errMsg = res.error || 'Failed to start embedded MPV';
      this.callbacks.onError?.({ message: errMsg, recoverable: false, engine: 'mpv-embedded' });
      throw new Error(errMsg);
    }

    if (source.isLive) {
      this.startLiveStallMonitor(source);
    }
    return 'mpv-embedded';
  }

  /**
   * One-click fallback to embedded MPV, external MPV, or VLC preserving the current playback timestamp.
   */
  public async fallbackToExternal(
    preferredPlayer?: ExternalPlayerKind,
    opts?: { forceExternalWindow?: boolean }
  ): Promise<ExternalLaunchResult | { embedded: true }> {
    if (!this.bridge) {
      throw new Error('window.vortixDesktop bridge is unavailable');
    }
    if (!this.currentSource) {
      throw new Error('No active stream to hand off to MPV or VLC');
    }

    const resumeSec =
      this.telemetry.positionSec > 1
        ? this.telemetry.positionSec
        : this.currentSource.resumeSec || 0;

    const detected = await this.detectExternalPlayers();
    let chosen: ExternalPlayerKind;
    if (preferredPlayer) {
      chosen = preferredPlayer;
    } else if (detected.mpv.found) {
      chosen = 'mpv';
    } else if (detected.vlc.found) {
      chosen = 'vlc';
    } else {
      throw new Error('Neither MPV nor VLC was detected. Locate mpv.exe or vlc.exe in Settings.');
    }

    const source = this.currentSource;

    // Prefer in-window embedded MPV unless caller explicitly requests a pop-out external window
    if (
      chosen === 'mpv' &&
      !opts?.forceExternalWindow &&
      this.activeEngine !== 'mpv-embedded' &&
      this.bridge.embeddedMpv
    ) {
      await this.loadEmbeddedMpv({
        ...source,
        resumeSec: source.isLive ? 0 : resumeSec,
      });
      return { embedded: true };
    }

    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge.embeddedMpv?.stop().catch(() => undefined);
    }
    await this.stopWebPlayback();
    return this.launchExternal({
      player: chosen,
      proxyUrl: source.proxyUrl,
      mediaId: source.mediaId,
      title: source.title,
      resumeSec: source.isLive ? 0 : resumeSec,
    });
  }

  public async launchExternal(req: {
    player: ExternalPlayerKind;
    proxyUrl: string;
    mediaId?: string;
    title?: string;
    resumeSec?: number;
    customExePath?: string;
  }): Promise<ExternalLaunchResult> {
    if (!this.bridge) {
      throw new Error('window.vortixDesktop bridge is unavailable');
    }
    if (this.activeExternalSessionId) {
      this.disposedExternalSessionIds.add(this.activeExternalSessionId);
    }
    await this.stopWebPlayback();
    this.currentSource = {
      proxyUrl: req.proxyUrl,
      mediaId: req.mediaId,
      title: req.title,
      resumeSec: req.resumeSec,
    };
    const result = await this.bridge.launchExternal(req);
    this.disposedExternalSessionIds.delete(result.sessionId);
    this.activeExternalSessionId = result.sessionId;
    this.activeExternalPlayer = result.player;
    this.activeEngine = result.player;
    this.telemetry = { ...emptyTelemetry(), engine: result.player, paused: false };
    this.emitTelemetry();
    return result;
  }

  public async controlExternal(command: ExternalControlCommand): Promise<boolean> {
    if (!this.bridge) return false;
    return this.bridge.controlExternal({
      sessionId: this.activeExternalSessionId || undefined,
      player: this.activeExternalPlayer || undefined,
      command,
    });
  }

  public async play(): Promise<void> {
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.control({ action: 'play' });
      return;
    }
    if (this.activeExternalPlayer) {
      await this.controlExternal({ action: 'resume' });
      return;
    }
    if (this.videoEl) {
      await this.videoEl.play();
    }
  }

  public async pause(): Promise<void> {
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.control({ action: 'pause' });
      return;
    }
    if (this.activeExternalPlayer) {
      await this.controlExternal({ action: 'pause' });
      return;
    }
    if (this.videoEl) {
      this.videoEl.pause();
    }
  }

  public async seek(positionSec: number): Promise<void> {
    const safeSec = Math.max(0, positionSec);
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.control({ action: 'seek', positionSec: safeSec });
      this.telemetry.positionSec = safeSec;
      this.emitTelemetry();
      return;
    }
    if (this.activeExternalPlayer) {
      await this.controlExternal({ action: 'seek', positionSec: safeSec });
      this.telemetry.positionSec = safeSec;
      this.emitTelemetry();
      return;
    }
    if (this.videoEl) {
      this.videoEl.currentTime = safeSec;
      this.telemetry.positionSec = safeSec;
      this.emitTelemetry();
    }
  }

  /**
   * Relative seek (+/- seconds) reading live media clock directly so rapid ArrowLeft/ArrowRight
   * taps stack accurately without waiting for telemetry polling.
   */
  public async seekRelative(deltaSec: number): Promise<number> {
    if (this.activeEngine === 'mpv-embedded') {
      const dur = this.telemetry.durationSec > 0 ? this.telemetry.durationSec : 0;
      const base = Number.isFinite(this.telemetry.positionSec) ? this.telemetry.positionSec : 0;
      const nextPos =
        dur > 0
          ? Math.max(0, Math.min(Math.max(0, dur - 0.5), base + deltaSec))
          : Math.max(0, base + deltaSec);
      await this.bridge?.embeddedMpv?.control({ action: 'seekBy', deltaSec });
      this.telemetry.positionSec = nextPos;
      this.emitTelemetry();
      return nextPos;
    }
    if (this.activeExternalPlayer) {
      const dur = this.telemetry.durationSec > 0 ? this.telemetry.durationSec : 0;
      const base = Number.isFinite(this.telemetry.positionSec) ? this.telemetry.positionSec : 0;
      const nextPos =
        dur > 0
          ? Math.max(0, Math.min(Math.max(0, dur - 0.5), base + deltaSec))
          : Math.max(0, base + deltaSec);
      await this.seek(nextPos);
      return nextPos;
    }
    if (this.videoEl) {
      const liveCur = Number.isFinite(this.videoEl.currentTime)
        ? this.videoEl.currentTime
        : this.telemetry.positionSec;
      const dur =
        Number.isFinite(this.videoEl.duration) && this.videoEl.duration > 0
          ? this.videoEl.duration
          : this.telemetry.durationSec;
      const nextPos =
        dur > 0
          ? Math.max(0, Math.min(Math.max(0, dur - 0.25), liveCur + deltaSec))
          : Math.max(0, liveCur + deltaSec);
      this.videoEl.currentTime = nextPos;
      this.telemetry.positionSec = nextPos;
      this.emitTelemetry();
      return nextPos;
    }
    return this.telemetry.positionSec;
  }

  public async setVolume(volume0To200: number, opts?: { showOsd?: boolean }): Promise<void> {
    const clamped = Math.max(0, Math.min(200, Math.round(volume0To200)));
    this.currentVolume = clamped;
    this.currentMuted = clamped === 0;
    const gain = clamped > 100 ? clamped / 100 : 1;
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.control({
        action: 'setVolume',
        volume: clamped,
        showOsd: opts?.showOsd,
      });
      return;
    }
    if (this.activeExternalPlayer) {
      await this.controlExternal({ action: 'setVolume', volume: clamped });
      return;
    }
    if (this.videoEl) {
      this.videoEl.volume = Math.min(1, clamped / 100);
      applyVideoAudioEffects(this.videoEl, {
        nightMode: this.audioNightMode,
        delayMs: this.audioDelayMs,
        volumeGain: gain,
      });
    }
  }

  public setPlaybackRate(rate: number): number {
    const clamped = Math.max(0.5, Math.min(2.0, Math.round(rate * 100) / 100));
    if (this.activeEngine === 'mpv-embedded') {
      void this.bridge?.embeddedMpv?.control({ action: 'setSpeed', speed: clamped });
    } else if (this.videoEl) {
      this.videoEl.playbackRate = clamped;
    }
    this.telemetry.playbackRate = clamped;
    this.emitTelemetry();
    return clamped;
  }

  public async setAudioTrack(trackId: string | number): Promise<void> {
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.control({ action: 'setAudioTrack', trackId });
      return;
    }
    if (this.activeExternalPlayer) {
      await this.controlExternal({ action: 'setAudioTrack', trackId });
      return;
    }
    if (this.hlsInstance && typeof trackId === 'number') {
      this.hlsInstance.audioTrack = trackId;
    } else if (this.shakaInstance) {
      const audioTracks = this.shakaInstance.getAudioTracks();
      const target = audioTracks.find((t) => t.id === trackId || t.language === String(trackId));
      if (target) {
        this.shakaInstance.selectAudioTrack(target);
      }
    }
  }

  public async setSubtitleTrack(trackId: string | number | 'no'): Promise<void> {
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.control({ action: 'setSubtitleTrack', trackId });
      return;
    }
    if (this.activeExternalPlayer) {
      await this.controlExternal({ action: 'setSubtitleTrack', trackId });
      return;
    }
    if (this.hlsInstance) {
      this.hlsInstance.subtitleTrack = trackId === 'no' ? -1 : Number(trackId);
    } else if (this.shakaInstance) {
      if (trackId === 'no') {
        this.shakaInstance.selectTextTrack(null);
      } else {
        const tracks = this.shakaInstance.getTextTracks();
        const found = tracks.find((t) => t.id === trackId || t.language === String(t.id));
        if (found) {
          this.shakaInstance.selectTextTrack(found);
        }
      }
    }
  }

  public async stop(): Promise<void> {
    this.clearReconnectTimer();
    this.clearLiveWatchdog();
    this.clearLiveStallMonitor();
    this.clearSilentAudioCheck();
    this.reconnectAttempts = 0;
    this.wasHealthyLive = false;
    this.attemptedNextChannelLink = false;
    this.attemptedLiveFormatFallback = false;
    this.attemptedSameUrlHlsFallback = false;
    this.attemptedBackupChannelFailover = false;
    this.fallbackInFlight = false;
    if (this.activeEngine === 'mpv-embedded') {
      await this.bridge?.embeddedMpv?.stop().catch(() => undefined);
    }
    if (this.activeExternalPlayer) {
      if (this.activeExternalSessionId) {
        this.disposedExternalSessionIds.add(this.activeExternalSessionId);
      }
      await this.controlExternal({ action: 'stop' });
      this.activeExternalPlayer = null;
      this.activeExternalSessionId = null;
    }
    await this.stopWebPlayback();
    this.activeEngine = 'none';
    this.telemetry = emptyTelemetry();
    this.emitTelemetry();
  }

  public async destroy(): Promise<void> {
    await this.stop();
    if (this.unsubExternalState) {
      this.unsubExternalState();
      this.unsubExternalState = null;
    }
    if (this.unsubEmbeddedMpvState) {
      this.unsubEmbeddedMpvState();
      this.unsubEmbeddedMpvState = null;
    }
    this.detachVideoListeners();
    this.videoEl = null;
  }

  private async startHlsEngine(
    video: HTMLVideoElement,
    source: PlaybackSourceInput
  ): Promise<void> {
    const HlsModule = await import('hls.js');
    const Hls = HlsModule.default;
    if (!Hls.isSupported()) {
      throw new Error('hls.js is not supported in this runtime');
    }

    const hls = new Hls({
      enableWorker: true,
      // Standard IPTV HLS panels use 4-10s segments, not LL-HLS; lowLatencyMode causes aggressive chasing/stutter
      lowLatencyMode: false,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 10,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      backBufferLength: 20,
      startPosition: source.resumeSec && source.resumeSec > 0 ? source.resumeSec : -1,
    });
    this.hlsInstance = hls;

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      this.syncHlsTracks(hls);
      void video.play().catch(() => undefined);
    });

    hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
      const level = hls.levels?.[data.level];
      if (level) {
        this.telemetry.bitrateKbps = Math.round((level.bitrate || 0) / 1000);
        this.telemetry.videoCodec = level.videoCodec || this.telemetry.videoCodec;
        this.telemetry.audioCodec = level.audioCodec || this.telemetry.audioCodec;
        const check = detectUnsupportedCodecs({
          videoCodec: level.videoCodec,
          audioCodec: level.audioCodec,
        });
        if (check.unsupported) {
          void this.emitUnsupportedCodecNotice(check.detectedCodecs, check.reason);
        }
        this.emitTelemetry();
      }
    });

    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => this.syncHlsTracks(hls));
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => this.syncHlsTracks(hls));

    hls.on(Hls.Events.ERROR, (_e, data) => {
      const codecCheck = detectUnsupportedCodecs({
        errorMessage: `${data.type} ${data.details}`,
        videoCodec: this.telemetry.videoCodec,
        audioCodec: this.telemetry.audioCodec,
      });
      if (codecCheck.unsupported) {
        void this.emitUnsupportedCodecNotice(codecCheck.detectedCodecs, codecCheck.reason);
      }
      if (data.fatal) {
        const respCode = (data as { response?: { code?: number } }).response?.code;
        const terminalInfo = classifyTerminalHttpError(respCode, data.details);
        if (terminalInfo.terminal) {
          hls.stopLoad();
          if (source.isLive) {
            void this.tryLiveFallbackOrReconnect('hls', terminalInfo.userMessage, {
              skipReconnect: true,
              skipFormatFallback: terminalInfo.skipFormatFallback,
            }).then((handled) => {
              if (!handled) {
                this.callbacks.onError?.({
                  message: terminalInfo.userMessage,
                  recoverable: false,
                  engine: 'hls',
                });
              }
            });
          } else {
            this.callbacks.onError?.({
              message: terminalInfo.userMessage,
              recoverable: false,
              engine: 'hls',
            });
          }
          return;
        }
        if (source.isLive && !this.wasHealthyLive && !this.attemptedLiveFormatFallback) {
          void this.tryLiveFallbackOrReconnect('hls', data.details || data.type).then((handled) => {
            if (!handled) {
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                hls.startLoad();
              } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
              } else {
                this.callbacks.onError?.({
                  message: `HLS fatal error: ${data.details}`,
                  recoverable: false,
                  engine: 'hls',
                });
              }
            }
          });
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          void this.tryLiveFallbackOrReconnect('hls', data.details || 'network').then((handled) => {
            if (!handled) {
              hls.startLoad();
            }
          });
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          this.callbacks.onError?.({
            message: `HLS fatal error: ${data.details}`,
            recoverable: false,
            engine: 'hls',
          });
        }
      }
    });

    hls.loadSource(source.proxyUrl);
    hls.attachMedia(video);
  }

  private syncHlsTracks(hls: HlsType): void {
    this.telemetry.audioTracks = (hls.audioTracks || []).map((t, idx) => ({
      id: idx,
      type: 'audio',
      title: t.name,
      lang: t.lang,
      codec: t.audioCodec,
      selected: idx === hls.audioTrack,
    }));
    this.telemetry.subtitleTracks = (hls.subtitleTracks || []).map((t, idx) => ({
      id: idx,
      type: 'sub',
      title: t.name,
      lang: t.lang,
      selected: idx === hls.subtitleTrack,
    }));
    this.emitTelemetry();
    this.maybeApplyPreferredTracks();
  }

  private async startMpegtsEngine(
    video: HTMLVideoElement,
    source: PlaybackSourceInput
  ): Promise<void> {
    const mpegtsModule = await import('mpegts.js');
    const mpegts = mpegtsModule.default;
    if (!mpegts.isSupported()) {
      throw new Error('mpegts.js is not supported in this runtime');
    }

    const player = mpegts.createPlayer(
      {
        type: 'mpegts',
        isLive: Boolean(source.isLive),
        url: source.proxyUrl,
      },
      {
        enableWorker: true,
        enableStashBuffer: true,
        // 1 MB initial stash handles 4K 50fps HEVC streams smoothly without starving the demuxer
        stashInitialSize: 1024 * 1024,
        lazyLoad: false,
        // CRITICAL: Never use hard-seek liveBufferLatencyChasing (1.5s default violently seeks 4K IPTV bursts every second)
        liveBufferLatencyChasing: false,
        // Use gentle playbackRate sync only if live drift exceeds 12s
        liveSync: Boolean(source.isLive),
        liveSyncMaxLatency: 12,
        liveSyncTargetLatency: 5,
        liveSyncPlaybackRate: 1.05,
        // Keep Chromium MSE SourceBuffer bounded on long 4K live sessions
        autoCleanupSourceBuffer: true,
        autoCleanupMaxBackwardDuration: 30,
        autoCleanupMinBackwardDuration: 15,
        // Avoid injecting silent audio padding frames on IPTV broadcast TS PTS jitter
        fixAudioTimestampGap: false,
      }
    );
    this.mpegtsInstance = player;

    let mpegtsStatSamples = 0;
    let smoothedMpegtsKbps = 0;

    player.on(mpegts.Events.MEDIA_INFO, (info: Record<string, unknown>) => {
      const videoCodec = String(info.videoCodec || '');
      const audioCodec = String(info.audioCodec || '');
      this.telemetry.videoCodec = videoCodec || this.telemetry.videoCodec;
      this.telemetry.audioCodec = audioCodec || this.telemetry.audioCodec;
      if (typeof info.width === 'number') this.telemetry.width = info.width;
      if (typeof info.height === 'number') this.telemetry.height = info.height;
      if (typeof info.fps === 'number' && info.fps > 0) this.telemetry.fps = Math.round(info.fps * 10) / 10;
      this.telemetry.resolutionLabel = formatResolutionLabel(
        this.telemetry.width,
        this.telemetry.height
      );

      const check = detectUnsupportedCodecs({ videoCodec, audioCodec });
      if (check.unsupported) {
        void this.emitUnsupportedCodecNotice(check.detectedCodecs, check.reason);
      }
      this.emitTelemetry();
    });

    player.on(mpegts.Events.STATISTICS_INFO, (stats: Record<string, unknown>) => {
      if (typeof stats.speed === 'number' && Number.isFinite(stats.speed) && stats.speed > 0) {
        // mpegts.js speed is KB/s -> multiply by 8 for kbps; smooth out initial TCP pre-buffer bursts
        const instantKbps = Math.round(stats.speed * 8);
        mpegtsStatSamples += 1;
        if (mpegtsStatSamples <= 2 && instantKbps > 60_000) {
          // Ignore transient initial IPTV pre-buffer burst spike on first 1-2 samples
          smoothedMpegtsKbps = smoothedMpegtsKbps || Math.min(instantKbps, 25_000);
        } else if (smoothedMpegtsKbps === 0) {
          smoothedMpegtsKbps = instantKbps;
        } else {
          smoothedMpegtsKbps = Math.round(smoothedMpegtsKbps * 0.75 + instantKbps * 0.25);
        }
        this.telemetry.bitrateKbps = smoothedMpegtsKbps;
      }
      if (typeof stats.droppedFrames === 'number') {
        this.telemetry.droppedFrames = stats.droppedFrames;
      }
    });

    player.on(
      mpegts.Events.ERROR,
      (errType: string, errDetail: string, errInfo?: { code?: number; msg?: string }) => {
        const combinedErr = `${errType} ${errDetail} ${errInfo?.msg || ''}`.trim();
        const check = detectUnsupportedCodecs({
          errorMessage: combinedErr,
          videoCodec: this.telemetry.videoCodec,
          audioCodec: this.telemetry.audioCodec,
        });
        if (check.unsupported) {
          void this.emitUnsupportedCodecNotice(check.detectedCodecs, check.reason);
        } else {
          const terminalInfo = classifyTerminalHttpError(errInfo?.code, combinedErr);
          if (terminalInfo.terminal) {
            if (source.isLive) {
              void this.tryLiveFallbackOrReconnect('mpegts', terminalInfo.userMessage, {
                skipReconnect: true,
                skipFormatFallback: terminalInfo.skipFormatFallback,
              }).then((handled) => {
                if (!handled) {
                  this.callbacks.onError?.({
                    message: terminalInfo.userMessage,
                    recoverable: false,
                    engine: 'mpegts',
                  });
                }
              });
            } else {
              this.callbacks.onError?.({
                message: terminalInfo.userMessage,
                recoverable: false,
                engine: 'mpegts',
              });
            }
            return;
          }
          if (source.isLive) {
            void this.tryLiveFallbackOrReconnect('mpegts', errDetail || errType).then((handled) => {
              if (!handled) {
                this.callbacks.onError?.({
                  message: `MPEG-TS error: ${errType} (${errDetail})`,
                  recoverable: false,
                  engine: 'mpegts',
                });
              }
            });
            return;
          }
        }
        this.callbacks.onError?.({
          message: `MPEG-TS error: ${errType} (${errDetail})`,
          recoverable: false,
          engine: 'mpegts',
        });
      }
    );

    player.attachMediaElement(video);
    player.load();
    void video.play().catch(() => undefined);
  }

  private async startShakaEngine(
    video: HTMLVideoElement,
    source: PlaybackSourceInput
  ): Promise<void> {
    const shakaModule = await import('shaka-player');
    const shaka = shakaModule.default;
    shaka.polyfill.installAll();
    if (!shaka.Player.isBrowserSupported()) {
      throw new Error('Shaka Player is not supported in this runtime');
    }

    const player = new shaka.Player();
    await player.attach(video);
    this.shakaInstance = player;

    const drm = source.drmMeta;
    const drmConfig: Record<string, unknown> = {};
    if (drm?.clearKeys && Object.keys(drm.clearKeys).length > 0) {
      drmConfig.clearKeys = drm.clearKeys;
    }
    if (drm?.drmLicenseUrl) {
      const servers: Record<string, string> = {};
      if (drm.drmType === 'playready') {
        servers['com.microsoft.playready'] = drm.drmLicenseUrl;
      } else if (drm.drmType === 'clearkey') {
        servers['org.w3.clearkey'] = drm.drmLicenseUrl;
      } else {
        servers['com.widevine.alpha'] = drm.drmLicenseUrl;
      }
      drmConfig.servers = servers;
    }
    if (drm?.drmServerCert) {
      const rawBytes = Uint8Array.from(atob(drm.drmServerCert), (c) => c.charCodeAt(0));
      drmConfig.advanced = {
        'com.widevine.alpha': { serverCertificate: rawBytes },
      };
    }

    player.configure({
      drm: drmConfig,
      streaming: {
        bufferingGoal: 18,
        rebufferingGoal: 2,
        bufferBehind: 15,
      },
    });

    const netEngine = player.getNetworkingEngine();
    const proxyCfg = extractLoopbackProxyConfig(source.proxyUrl);
    const useOriginalViaProxy = Boolean(
      proxyCfg && source.originalUrl && /^https?:\/\//i.test(source.originalUrl)
    );

    if (netEngine && useOriginalViaProxy && proxyCfg) {
      const SAFE_DIRECT_HEADERS = new Set(['range', 'if-range', 'content-type', 'accept']);
      netEngine.registerRequestFilter((type, request) => {
        const isLicense = type === shaka.net.NetworkingEngine.RequestType.LICENSE;
        const extraHeaders: Record<string, string> = {};
        if (isLicense && drm?.drmHeaders) {
          Object.assign(extraHeaders, drm.drmHeaders);
        }
        if (request.headers) {
          for (const [hk, hv] of Object.entries(request.headers)) {
            if (!SAFE_DIRECT_HEADERS.has(hk.toLowerCase()) && hv) {
              extraHeaders[hk] = hv;
              delete request.headers[hk];
            }
          }
        }
        request.uris = request.uris.map((u) =>
          rewriteShakaUriToProxy(u, proxyCfg, {
            isLicense,
            extraHeaders,
            userAgent: drm?.userAgent,
          })
        );
      });

      netEngine.registerResponseFilter((type, response) => {
        // Restore upstream manifest/segment URI so relative <BaseURL> and <SegmentTemplate> paths resolve accurately
        let finalUpstream = '';
        if (response.headers) {
          for (const [hk, hv] of Object.entries(response.headers)) {
            if (hk.toLowerCase() === 'x-final-url' && hv) {
              finalUpstream = hv;
              break;
            }
          }
        }
        if (!finalUpstream && response.uri.startsWith(`${proxyCfg.origin}/`)) {
          try {
            const parsedResUrl = new URL(response.uri);
            finalUpstream = parsedResUrl.searchParams.get('url') || '';
          } catch {
            // ignore
          }
        }
        if (finalUpstream) {
          response.uri = finalUpstream;
        }

        // Normalize non-W3C ClearKey remote license payloads into W3C JWK JSON
        if (
          type === shaka.net.NetworkingEngine.RequestType.LICENSE &&
          drm?.drmType === 'clearkey' &&
          response.data
        ) {
          try {
            const bytes = ArrayBuffer.isView(response.data)
              ? new Uint8Array(
                  response.data.buffer,
                  response.data.byteOffset,
                  response.data.byteLength
                )
              : new Uint8Array(response.data);
            const rawText = new TextDecoder('utf-8').decode(bytes);
            const normalized = normalizeBrowserClearKeyResponse(rawText);
            if (normalized) {
              response.data = new TextEncoder().encode(normalized).buffer;
            }
          } catch {
            // keep original binary response
          }
        }
      });
    } else if (netEngine && drm?.drmHeaders && Object.keys(drm.drmHeaders).length > 0) {
      netEngine.registerRequestFilter((type, request) => {
        if (type === shaka.net.NetworkingEngine.RequestType.LICENSE) {
          Object.assign(request.headers, drm.drmHeaders);
        }
      });
    }

    player.addEventListener('error', (evt: Event) => {
      const detail = (
        evt as CustomEvent<{ code?: number; message?: string; severity?: number; data?: unknown[] }>
      ).detail;
      const formatted = formatShakaError(detail, drm);
      const check = detectUnsupportedCodecs({
        errorMessage: formatted.message,
        videoCodec: this.telemetry.videoCodec,
        audioCodec: this.telemetry.audioCodec,
      });
      if (check.unsupported || [3015, 3016, 4012, 4032].includes(formatted.code)) {
        void this.emitUnsupportedCodecNotice(
          check.detectedCodecs,
          check.reason || `Shaka codec/EME error (${formatted.code})`
        );
      }
      if (source.isLive && !formatted.isCdmUnavailable && detail?.severity === 2) {
        const terminalInfo = classifyTerminalHttpError(formatted.httpStatus, formatted.message);
        void this.tryLiveFallbackOrReconnect(
          'shaka',
          terminalInfo.terminal ? terminalInfo.userMessage : formatted.message,
          { skipReconnect: terminalInfo.terminal }
        ).then((handled) => {
          if (!handled) {
            this.callbacks.onError?.({
              message: terminalInfo.terminal ? terminalInfo.userMessage : formatted.message,
              recoverable: false,
              engine: 'shaka',
            });
          }
        });
        return;
      }
      const terminalInfo = classifyTerminalHttpError(formatted.httpStatus, formatted.message);
      this.callbacks.onError?.({
        message: terminalInfo.terminal ? terminalInfo.userMessage : formatted.message,
        recoverable: false,
        engine: 'shaka',
      });
    });

    const startTime = source.resumeSec && source.resumeSec > 0 ? source.resumeSec : null;
    const loadUrl = useOriginalViaProxy && source.originalUrl ? source.originalUrl : source.proxyUrl;
    await player.load(loadUrl, startTime);
    this.syncShakaTracks(player);
    void video.play().catch(() => undefined);
  }

  private syncShakaTracks(player: ShakaType.Player): void {
    const variants = player.getVariantTracks();
    const activeVariant = variants.find((v) => v.active);
    if (activeVariant) {
      this.telemetry.videoCodec = activeVariant.videoCodec || '';
      this.telemetry.audioCodec = activeVariant.audioCodec || '';
      if (activeVariant.width) this.telemetry.width = activeVariant.width;
      if (activeVariant.height) this.telemetry.height = activeVariant.height;
      if (activeVariant.frameRate) this.telemetry.fps = Math.round(activeVariant.frameRate * 10) / 10;
      this.telemetry.resolutionLabel = formatResolutionLabel(
        this.telemetry.width,
        this.telemetry.height
      );
    }

    const audioTracks = player.getAudioTracks();
    this.telemetry.audioTracks = audioTracks.map((a, idx) => ({
      id: a.id ?? idx,
      type: 'audio',
      lang: a.language,
      title: a.label || a.language,
      codec: a.codecs || undefined,
      selected: a.active,
    }));

    this.telemetry.subtitleTracks = player.getTextTracks().map((t) => ({
      id: t.id,
      type: 'sub',
      lang: t.language,
      title: t.label || t.language,
      selected: t.active,
    }));
    this.emitTelemetry();
    this.maybeApplyPreferredTracks();
  }

  private async startHtml5Engine(
    video: HTMLVideoElement,
    source: PlaybackSourceInput
  ): Promise<void> {
    video.src = source.proxyUrl;
    if (source.resumeSec && source.resumeSec > 0) {
      const onMeta = () => {
        video.removeEventListener('loadedmetadata', onMeta);
        if (Number.isFinite(video.duration) && video.duration > source.resumeSec!) {
          video.currentTime = source.resumeSec!;
          void video.play().catch(() => undefined);
        }
      };
      video.addEventListener('loadedmetadata', onMeta);
    }
    video.load();
    await video.play().catch(() => undefined);
  }

  private bindVideoElementEvents(video: HTMLVideoElement, source: PlaybackSourceInput): void {
    this.detachVideoListeners();
    const bind = (event: string, fn: EventListener) => {
      video.addEventListener(event, fn);
      this.videoListeners.push({ event, fn });
    };

    bind('loadeddata', () => {
      if (source.isLive && video.videoWidth > 0) {
        this.wasHealthyLive = true;
        this.clearLiveWatchdog();
      }
    });

    bind('playing', () => {
      this.telemetry.paused = false;
      this.reconnectAttempts = 0;
      if (source.isLive) {
        this.wasHealthyLive = true;
        this.clearLiveWatchdog();
      }
      void this.bridge?.playback.setKeepAwake(true);
      this.sampleVideoTelemetry();
    });

    bind('pause', () => {
      this.telemetry.paused = true;
      void this.bridge?.playback.setKeepAwake(false);
      void this.persistWebProgress(false, true);
      this.sampleVideoTelemetry();
    });

    bind('ended', () => {
      this.telemetry.paused = true;
      void this.bridge?.playback.setKeepAwake(false);
      void this.persistWebProgress(true, true);
      this.callbacks.onEnded?.({
        eof: true,
        mediaId: source.mediaId,
        engine: this.activeEngine,
      });
    });

    bind('error', () => {
      const code = video.error?.code;
      const errMsg = video.error?.message || `HTML5 MediaError code ${code ?? 'unknown'}`;
      const check = detectUnsupportedCodecs({
        url: source.originalUrl || source.proxyUrl,
        mimeType: source.mimeType,
        videoCodec: this.telemetry.videoCodec,
        audioCodec: this.telemetry.audioCodec,
        mediaErrorCode: code,
        errorMessage: errMsg,
      });
      if (check.unsupported) {
        void this.emitUnsupportedCodecNotice(check.detectedCodecs, check.reason);
      }
      this.callbacks.onError?.({
        message: errMsg,
        recoverable: false,
        engine: this.activeEngine,
      });
    });
  }

  private detachVideoListeners(): void {
    if (!this.videoEl) {
      this.videoListeners = [];
      return;
    }
    for (const { event, fn } of this.videoListeners) {
      this.videoEl.removeEventListener(event, fn);
    }
    this.videoListeners = [];
  }

  private startTelemetryLoop(): void {
    this.stopTelemetryLoop();
    this.telemetryTimer = setInterval(() => {
      this.sampleVideoTelemetry();
      void this.persistWebProgress(false, false);
    }, this.telemetryIntervalMs);
  }

  private stopTelemetryLoop(): void {
    if (this.telemetryTimer) {
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
  }

  private sampleVideoTelemetry(): void {
    const video = this.videoEl;
    if (!video || this.activeExternalPlayer) return;

    if (video.videoWidth > 0) this.telemetry.width = video.videoWidth;
    if (video.videoHeight > 0) this.telemetry.height = video.videoHeight;
    this.telemetry.resolutionLabel = formatResolutionLabel(
      this.telemetry.width,
      this.telemetry.height
    );
    this.telemetry.positionSec = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    this.telemetry.durationSec = Number.isFinite(video.duration) ? video.duration : 0;
    this.telemetry.paused = video.paused;

    if (video.buffered && video.buffered.length > 0) {
      const end = video.buffered.end(video.buffered.length - 1);
      this.telemetry.bufferedSec = Math.max(0, Math.round((end - this.telemetry.positionSec) * 10) / 10);
    }

    if (typeof video.getVideoPlaybackQuality === 'function') {
      const q = video.getVideoPlaybackQuality();
      this.telemetry.droppedFrames = q.droppedVideoFrames || 0;
      this.telemetry.totalFrames = q.totalVideoFrames || 0;
      const now = Date.now();
      if (this.lastQualitySample && now > this.lastQualitySample.ts) {
        const dtSec = (now - this.lastQualitySample.ts) / 1000;
        const dFrames = this.telemetry.totalFrames - this.lastQualitySample.frames;
        if (dtSec >= 0.4 && dFrames >= 0) {
          this.telemetry.fps = Math.round((dFrames / dtSec) * 10) / 10;
        }
      }
      this.lastQualitySample = { frames: this.telemetry.totalFrames, ts: now };
    }

    if (this.shakaInstance) {
      const stats = this.shakaInstance.getStats();
      if (stats.streamBandwidth > 0) {
        this.telemetry.bitrateKbps = Math.round(stats.streamBandwidth / 1000);
      }
    }

    this.emitTelemetry();
  }

  private async persistWebProgress(completed: boolean, force: boolean): Promise<void> {
    if (!this.bridge?.playback || !this.currentSource?.mediaId || this.currentSource.isLive) {
      return;
    }
    const now = Date.now();
    if (!force && now - this.lastProgressSaveAt < 5000) return;
    this.lastProgressSaveAt = now;
    try {
      await this.bridge.playback.saveProgress({
        mediaId: this.currentSource.mediaId,
        positionSec: completed ? 0 : this.telemetry.positionSec,
        durationSec: this.telemetry.durationSec,
        completed,
        player: this.activeEngine,
      });
    } catch {
      // ignore
    }
  }

  private handleEmbeddedMpvStateEvent(evt: EmbeddedMpvStateEvent): void {
    if (this.activeEngine !== 'mpv-embedded') return;
    // Drop stale IPC events belonging to a previously loaded episode or channel
    if (evt.mediaId && this.currentSource?.mediaId && evt.mediaId !== this.currentSource.mediaId) {
      return;
    }
    this.telemetry.engine = 'mpv-embedded';
    this.telemetry.mediaId = evt.mediaId || this.currentSource?.mediaId;
    this.telemetry.width = evt.width || this.telemetry.width;
    this.telemetry.height = evt.height || this.telemetry.height;
    this.telemetry.resolutionLabel = formatResolutionLabel(
      this.telemetry.width,
      this.telemetry.height
    );
    this.telemetry.fps = evt.fps || this.telemetry.fps;
    this.telemetry.bitrateKbps = evt.bitrateKbps || this.telemetry.bitrateKbps;
    if (typeof evt.bufferedSec === 'number' && Number.isFinite(evt.bufferedSec)) {
      this.telemetry.bufferedSec = Math.max(0, Math.round(evt.bufferedSec * 10) / 10);
    }
    this.telemetry.droppedFrames = evt.droppedFrames || 0;
    this.telemetry.videoCodec = evt.videoCodec || this.telemetry.videoCodec;
    this.telemetry.audioCodec = evt.audioCodec || this.telemetry.audioCodec;
    this.telemetry.positionSec = evt.positionSec;
    this.telemetry.durationSec = evt.durationSec;
    this.telemetry.paused = evt.paused;
    this.telemetry.playbackRate = evt.playbackRate || 1;
    this.telemetry.audioTracks = evt.tracks.filter((t) => t.type === 'audio');
    this.telemetry.subtitleTracks = evt.tracks.filter((t) => t.type === 'sub');
    if (evt.state === 'playing' && this.currentSource?.isLive) {
      this.wasHealthyLive = true;
      this.reconnectAttempts = 0;
    }
    this.emitTelemetry();
    this.maybeApplyPreferredTracks();

    if (evt.state === 'ended' && evt.eof) {
      const endedId = evt.mediaId || this.currentSource?.mediaId || '__mpv_eof__';
      if (this.lastEndedMediaId !== endedId) {
        this.lastEndedMediaId = endedId;
        this.callbacks.onEnded?.({
          eof: true,
          mediaId: evt.mediaId || this.currentSource?.mediaId,
          engine: 'mpv-embedded',
        });
      }
    } else if (evt.state === 'error' && evt.error) {
      if (this.currentSource?.isLive) {
        void this.tryLiveFallbackOrReconnect('mpv-embedded', evt.error).then((handled) => {
          if (!handled) {
            this.callbacks.onError?.({
              message: evt.error || 'Embedded MPV error',
              recoverable: false,
              engine: 'mpv-embedded',
            });
          }
        });
      } else {
        this.callbacks.onError?.({
          message: evt.error,
          recoverable: false,
          engine: 'mpv-embedded',
        });
      }
    }
  }

  private handleExternalStateEvent(evt: ExternalPlaybackStateEvent): void {
    if (this.disposedExternalSessionIds.has(evt.sessionId)) {
      if (evt.state === 'ended' || evt.state === 'closed') {
        this.disposedExternalSessionIds.delete(evt.sessionId);
      }
      return;
    }
    if (this.activeExternalSessionId && evt.sessionId !== this.activeExternalSessionId) {
      return;
    }
    this.activeExternalSessionId = evt.sessionId;
    this.activeExternalPlayer = evt.player;
    this.activeEngine = evt.player;
    this.telemetry.engine = evt.player;
    this.telemetry.positionSec = evt.positionSec;
    this.telemetry.durationSec = evt.durationSec;
    this.telemetry.paused = evt.paused;
    this.telemetry.audioTracks = evt.tracks.filter((t) => t.type === 'audio');
    this.telemetry.subtitleTracks = evt.tracks.filter((t) => t.type === 'sub');
    this.emitTelemetry();
    this.callbacks.onExternalState?.(evt);

    if (evt.state === 'ended' || evt.state === 'closed') {
      this.activeExternalSessionId = null;
      this.activeExternalPlayer = null;
      this.callbacks.onEnded?.({
        eof: evt.eof,
        mediaId: evt.mediaId,
        engine: evt.player,
      });
    } else if (evt.state === 'error' && evt.error) {
      this.callbacks.onError?.({
        message: evt.error,
        recoverable: false,
        engine: evt.player,
      });
    }
  }

  private async emitUnsupportedCodecNotice(
    detectedCodecs: string[],
    reason: string
  ): Promise<void> {
    const detected = await this.detectExternalPlayers().catch(() => null);
    const suggested: ExternalPlayerKind[] = [];
    if (detected?.mpv.found) suggested.push('mpv');
    if (detected?.vlc.found) suggested.push('vlc');
    if (suggested.length === 0) {
      suggested.push('mpv', 'vlc');
    }
    const codecLabel = detectedCodecs.length > 0 ? detectedCodecs.join(' / ') : 'Codec';
    this.callbacks.onUnsupportedCodec?.({
      detectedCodecs,
      reason,
      message: `${codecLabel} is not fully supported in the built-in player. Switch to MPV or VLC in one click.`,
      suggestedPlayers: suggested,
    });
  }

  private async teardownMseInstances(): Promise<void> {
    if (this.hlsInstance) {
      try {
        this.hlsInstance.destroy();
      } catch {
        // ignore
      }
      this.hlsInstance = null;
    }
    if (this.mpegtsInstance) {
      try {
        this.mpegtsInstance.pause();
        this.mpegtsInstance.unload();
        this.mpegtsInstance.detachMediaElement();
        this.mpegtsInstance.destroy();
      } catch {
        // ignore
      }
      this.mpegtsInstance = null;
    }
    if (this.shakaInstance) {
      try {
        await this.shakaInstance.destroy();
      } catch {
        // ignore
      }
      this.shakaInstance = null;
    }
  }

  private clearSilentAudioCheck(): void {
    if (this.silentAudioTimer) {
      clearInterval(this.silentAudioTimer);
      this.silentAudioTimer = null;
    }
  }

  /**
   * Detects VOD files (.mkv/.mp4) whose audio track is Dolby AC-3/E-AC-3/DTS/TrueHD
   * which stock Chromium HTML5 <video> plays silently (webkitAudioDecodedByteCount stays 0).
   */
  private armHtml5SilentAudioCheck(video: HTMLVideoElement, source: PlaybackSourceInput): void {
    this.clearSilentAudioCheck();
    if (source.isLive) return;
    let startPos = -1;
    let silentTicks = 0;
    let totalTicks = 0;

    this.silentAudioTimer = setInterval(() => {
      totalTicks += 1;
      if (
        totalTicks > 40 ||
        this.activeEngine !== 'html5' ||
        this.currentSource !== source ||
        this.silentAudioTriggered
      ) {
        this.clearSilentAudioCheck();
        return;
      }
      if (video.paused || video.readyState < 2 || video.videoWidth === 0) {
        return;
      }
      const vAny = video as HTMLVideoElement & {
        webkitAudioDecodedByteCount?: number;
        webkitVideoDecodedByteCount?: number;
      };
      if (typeof vAny.webkitAudioDecodedByteCount !== 'number') {
        this.clearSilentAudioCheck();
        return;
      }
      if (vAny.webkitAudioDecodedByteCount > 0) {
        this.clearSilentAudioCheck();
        return;
      }
      const curTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      if (startPos < 0 || curTime < startPos) {
        startPos = curTime;
      }
      const advancedSec = curTime - startPos;
      if (advancedSec >= 0.4 || (vAny.webkitVideoDecodedByteCount ?? 0) > 32768) {
        silentTicks += 1;
      }
      if (silentTicks >= 4 && advancedSec >= 1.5) {
        this.silentAudioTriggered = true;
        this.clearSilentAudioCheck();
        this.sampleVideoTelemetry();
        void this.emitUnsupportedCodecNotice(
          ['AC3/EAC3/DTS'],
          'No audio decoded by built-in HTML5 player — Dolby/DTS surround track requires native MPV or VLC'
        );
        this.callbacks.onSilentAudioDetected?.({
          source,
          positionSec: curTime,
        });
      }
    }, 500);
  }

  private async stopWebPlayback(): Promise<void> {
    this.clearSilentAudioCheck();
    if (this.videoEl && this.currentSource?.mediaId && !this.currentSource.isLive) {
      this.sampleVideoTelemetry();
      if (this.telemetry.positionSec > 1) {
        await this.persistWebProgress(false, true);
      }
    }
    this.stopTelemetryLoop();
    this.detachVideoListeners();
    await this.teardownMseInstances();
    if (this.videoEl) {
      try {
        this.videoEl.pause();
        this.videoEl.removeAttribute('src');
        this.videoEl.load();
      } catch {
        // ignore
      }
    }
    void this.bridge?.playback.setKeepAwake(false);
    await this.bridge?.playback.abortStreams().catch(() => undefined);
  }

  private emitTelemetry(): void {
    this.callbacks.onTelemetry?.(this.getTelemetry());
  }
}
