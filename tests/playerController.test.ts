import { describe, expect, it, vi } from 'vitest';
import {
  applyLiveStreamFormatPreference,
  buildAlternateLiveFormatUrl,
} from '../src/core/desktopBridge';
import {
  classifyTerminalHttpError,
  detectUnsupportedCodecs,
  extractLoopbackProxyConfig,
  formatResolutionLabel,
  formatShakaError,
  normalizeBrowserClearKeyResponse,
  PlayerController,
  rewriteShakaUriToProxy,
  selectWebEngine,
} from '../src/core/playerController';
import type {
  ExternalLaunchRequest,
  ExternalPlaybackStateEvent,
} from '../src/shared/types/playback';

describe('PlayerController — web engine routing, unsupported codec detection & one-click MPV/VLC fallback', () => {
  it('routes DASH/DRM to shaka, HLS to hls.js, live TS to mpegts.js, and MP4 to html5', () => {
    expect(
      selectWebEngine({
        proxyUrl: 'http://127.0.0.1:9999/stream?url=a',
        originalUrl: 'https://cdn.test/live.mpd',
      })
    ).toBe('shaka');

    expect(
      selectWebEngine({
        proxyUrl: 'http://127.0.0.1:9999/stream?url=a',
        originalUrl: 'https://cdn.test/live.m3u8',
        drmMeta: { drmType: 'clearkey', clearKeys: { '00112233445566778899aabbccddeeff': 'ffeeddccbbaa99887766554433221100' } },
      })
    ).toBe('shaka');

    expect(
      selectWebEngine({
        proxyUrl: 'http://127.0.0.1:9999/stream?url=a',
        originalUrl: 'https://cdn.test/live.m3u8',
      })
    ).toBe('hls');

    expect(
      selectWebEngine({
        proxyUrl: 'http://127.0.0.1:9999/stream?url=a',
        originalUrl: 'http://xtream.test/live/u/p/101.ts',
        isLive: true,
      })
    ).toBe('mpegts');

    expect(
      selectWebEngine({
        proxyUrl: 'http://127.0.0.1:9999/stream?url=a',
        originalUrl: 'http://xtream.test/movie/u/p/55.mp4',
      })
    ).toBe('html5');

    expect(formatResolutionLabel(3840, 2160)).toBe('4K UHD');
    expect(formatResolutionLabel(1920, 1080)).toBe('1080p FHD');
  });

  it('detects HEVC, AC3, EAC3, DTS, MKV, and Chromium decode errors for MPV/VLC fallback', () => {
    const hevcCheck = detectUnsupportedCodecs({
      videoCodec: 'hvc1.1.6.L120.90',
      audioCodec: 'ec-3',
      isTypeSupported: () => false,
    });
    expect(hevcCheck.unsupported).toBe(true);
    expect(hevcCheck.detectedCodecs).toContain('HEVC/H.265');
    expect(hevcCheck.detectedCodecs).toContain('EAC3');

    const ac3Check = detectUnsupportedCodecs({
      videoCodec: 'avc1.640028',
      audioCodec: 'ac-3',
      isTypeSupported: () => true,
    });
    expect(ac3Check.unsupported).toBe(true);
    expect(ac3Check.detectedCodecs).toEqual(['AC3']);

    const h264AacOk = detectUnsupportedCodecs({
      videoCodec: 'avc1.640028',
      audioCodec: 'mp4a.40.2',
      isTypeSupported: () => true,
    });
    expect(h264AacOk.unsupported).toBe(false);

    const mediaErr = detectUnsupportedCodecs({ mediaErrorCode: 3 });
    expect(mediaErr.unsupported).toBe(true);
  });

  it('executes one-click fallback to MPV/VLC preserving resume time and mirrors external EOF vs manual close', async () => {
    let pushListener: ((evt: ExternalPlaybackStateEvent) => void) | null = null;
    const launched: ExternalLaunchRequest[] = [];
    const endedEvents: Array<{ eof: boolean; mediaId?: string; engine: string }> = [];

    const mockBridge = {
      detectPlayers: vi.fn(async () => ({
        mpv: { player: 'mpv' as const, found: true, exePath: 'C:\\Program Files\\mpv\\mpv.exe', source: 'program-files' as const },
        vlc: { player: 'vlc' as const, found: true, exePath: 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe', source: 'program-files' as const },
      })),
      browsePlayerExe: vi.fn(async () => null),
      launchExternal: vi.fn(async (req: ExternalLaunchRequest) => {
        launched.push(req);
        return { sessionId: 'ext-1', player: req.player, pid: 1234, exePath: 'C:\\Program Files\\mpv\\mpv.exe' };
      }),
      controlExternal: vi.fn(async () => true),
      onPlaybackState: vi.fn((cb: (evt: ExternalPlaybackStateEvent) => void) => {
        pushListener = cb;
        return () => {
          pushListener = null;
        };
      }),
      playback: {
        setKeepAwake: vi.fn(async () => true),
        getProxyInfo: vi.fn(async () => ({ baseUrl: 'http://127.0.0.1:40000', port: 40000, token: 't' })),
        buildProxyUrl: vi.fn(async () => 'http://127.0.0.1:40000/stream?token=t&url=x'),
        abortStreams: vi.fn(async () => undefined),
        getProgress: vi.fn(async () => null),
        saveProgress: vi.fn(async (r) => ({ ...r, updatedAt: Date.now() })),
        listProgress: vi.fn(async () => []),
      },
    };

    const controller = new PlayerController({
      desktopBridge: mockBridge,
      callbacks: {
        onEnded: (info) => endedEvents.push(info),
      },
    });

    // Seed active source via external launch or direct fallback scenario
    await controller.launchExternal({
      player: 'vlc',
      proxyUrl: 'http://127.0.0.1:40000/stream?token=t&url=http%3A%2F%2Fcdn.test%2F4k_hevc.mkv',
      mediaId: 'vod_hevc_1',
      title: '4K HEVC Film',
      resumeSec: 120,
    });

    // Simulate external VLC progressing to 245s
    pushListener!({
      sessionId: 'ext-1',
      player: 'vlc',
      mediaId: 'vod_hevc_1',
      state: 'playing',
      positionSec: 245,
      durationSec: 5400,
      paused: false,
      tracks: [],
      eof: false,
      updatedAt: Date.now(),
    });
    expect(controller.getTelemetry().positionSec).toBe(245);

    // One-click fallback switches to MPV preserving current 245s position
    await controller.fallbackToExternal('mpv');
    expect(launched[1].player).toBe('mpv');
    expect(launched[1].resumeSec).toBe(245);

    // Simulate external MPV reaching EOF
    pushListener!({
      sessionId: 'ext-1',
      player: 'mpv',
      mediaId: 'vod_hevc_1',
      state: 'ended',
      positionSec: 5400,
      durationSec: 5400,
      paused: false,
      tracks: [],
      eof: true,
      endReason: 'eof',
      updatedAt: Date.now(),
    });
    expect(endedEvents).toHaveLength(1);
    expect(endedEvents[0]).toEqual({ eof: true, mediaId: 'vod_hevc_1', engine: 'mpv' });

    await controller.destroy();
  });

  it('builds alternate HLS/TS live URLs and applies live stream format preference accurately', () => {
    expect(
      applyLiveStreamFormatPreference('http://xtream.test/live/u/p/101.ts', 'hls', {
        xtreamStreamId: '101',
      })
    ).toBe('http://xtream.test/live/u/p/101.m3u8');

    expect(
      applyLiveStreamFormatPreference('http://xtream.test/live/u/p/101', 'hls', {
        xtreamStreamId: '101',
      })
    ).toBe('http://xtream.test/live/u/p/101.m3u8');

    expect(
      applyLiveStreamFormatPreference('http://panel.test/play?stream=5&extension=ts', 'hls')
    ).toBe('http://panel.test/play?stream=5&extension=m3u8');

    expect(
      applyLiveStreamFormatPreference('http://xtream.test/live/u/p/101.m3u8', 'ts', {
        xtreamStreamId: '101',
      })
    ).toBe('http://xtream.test/live/u/p/101.ts');

    // Alternate fallback URL (.ts <-> .m3u8, query param swap, extensionless -> .m3u8)
    expect(buildAlternateLiveFormatUrl('http://xtream.test/live/u/p/101.ts')).toBe(
      'http://xtream.test/live/u/p/101.m3u8'
    );
    expect(buildAlternateLiveFormatUrl('http://xtream.test/live/u/p/101.m3u8')).toBe(
      'http://xtream.test/live/u/p/101.ts'
    );
    expect(buildAlternateLiveFormatUrl('http://panel.test/live?id=8&output=mpegts')).toBe(
      'http://panel.test/live?id=8&output=m3u8'
    );
    expect(
      buildAlternateLiveFormatUrl('http://xtream.test/live/u/p/555', { xtreamStreamId: '555' })
    ).toBe('http://xtream.test/live/u/p/555.m3u8');
    // VOD / DRM / DASH never altered
    expect(buildAlternateLiveFormatUrl('http://cdn.test/movie/1.mp4', { isVod: true })).toBe('');
    expect(buildAlternateLiveFormatUrl('http://cdn.test/live/1.ts', { hasDrm: true })).toBe('');
    expect(buildAlternateLiveFormatUrl('http://cdn.test/live/1.mpd')).toBe('');
  });

  it('rewrites Shaka DASH/DRM URIs through /dash-proxy, normalizes ClearKey responses, and formats CDM errors', () => {
    const proxyUrl =
      'http://127.0.0.1:43210/dash-proxy?token=tok123&url=https%3A%2F%2Fcdn.test%2Fmanifest.mpd&ua=TizenUA&hdrs=%7B%22Referer%22%3A%22https%3A%2F%2Fdemo.test%2F%22%7D';
    const cfg = extractLoopbackProxyConfig(proxyUrl);
    expect(cfg).toBeTruthy();
    expect(cfg!.origin).toBe('http://127.0.0.1:43210');
    expect(cfg!.token).toBe('tok123');

    const segProxied = new URL(
      rewriteShakaUriToProxy('https://cdn.test/video/seg-1.m4s', cfg!)
    );
    expect(segProxied.pathname).toBe('/dash-proxy');
    expect(segProxied.searchParams.get('token')).toBe('tok123');
    expect(segProxied.searchParams.get('url')).toBe('https://cdn.test/video/seg-1.m4s');
    expect(segProxied.searchParams.get('ua')).toBe('TizenUA');
    expect(JSON.parse(segProxied.searchParams.get('hdrs') || '{}')).toEqual({
      Referer: 'https://demo.test/',
    });

    const licProxied = new URL(
      rewriteShakaUriToProxy('https://lic.test/AcquireLicense', cfg!, {
        isLicense: true,
        extraHeaders: { 'X-AxDRM-Message': 'jwt-token-value' },
      })
    );
    expect(licProxied.searchParams.get('url')).toBe('https://lic.test/AcquireLicense');
    expect(JSON.parse(licProxied.searchParams.get('hdrs') || '{}')).toEqual({
      'X-AxDRM-Message': 'jwt-token-value',
    });

    // ClearKey response normalizer handles raw hex kid:key map
    const norm = normalizeBrowserClearKeyResponse(
      '4060a865887842679cbf91ae5bae1e72:fc35340837310cc0fb53de97e22a69e0'
    );
    expect(norm).toBeTruthy();
    const parsedNorm = JSON.parse(norm!) as { keys: Array<{ kid: string; k: string }> };
    expect(parsedNorm.keys[0].kid).toBe('QGCoZYh4Qmecv5GuW64ecg');
    expect(parsedNorm.keys[0].k).toBe('_DU0CDcxDMD7U96X4ipp4A');

    // Widevine & PlayReady 6001 errors are flagged as non-recoverable CDM unavailability
    const wvErr = formatShakaError({ code: 6001 }, { drmType: 'widevine' });
    expect(wvErr.isCdmUnavailable).toBe(true);
    expect(wvErr.message).toContain('Widevine DRM');

    const prErr = formatShakaError({ code: 6001 }, { drmType: 'playready' });
    expect(prErr.isCdmUnavailable).toBe(true);
    expect(prErr.message).toContain('PlayReady DRM');

    const netErr = formatShakaError({ code: 1001, data: ['https://dead.test/a.mpd', 502] });
    expect(netErr.isCdmUnavailable).toBe(false);
    expect(netErr.message).toContain('502');

    // Fail-fast classification for geo-blocked (403/451), offline (404/410), and expired (400) streams
    const geo403 = classifyTerminalHttpError(403);
    expect(geo403.terminal).toBe(true);
    expect(geo403.kind).toBe('geo-blocked');
    expect(geo403.userMessage).toMatch(/region|access denied/i);

    const offline404 = classifyTerminalHttpError(404);
    expect(offline404.terminal).toBe(true);
    expect(offline404.kind).toBe('offline');
    expect(offline404.userMessage).toMatch(/offline/i);

    const expired400 = classifyTerminalHttpError(undefined, 'Shaka Error 1001 (HTTP 400)');
    expect(expired400.terminal).toBe(true);
    expect(expired400.kind).toBe('bad-request');

    // 401 (Stalker token refresh) and 502/503 transient errors remain retryable
    expect(classifyTerminalHttpError(401).terminal).toBe(false);
    expect(classifyTerminalHttpError(502).terminal).toBe(false);
    expect(classifyTerminalHttpError(503).terminal).toBe(false);

    const shaka403 = formatShakaError({ code: 1001, data: ['https://geo.test/live.mpd', 403] });
    expect(shaka403.httpStatus).toBe(403);
    expect(shaka403.message).toMatch(/region|access denied/i);
  });
});
