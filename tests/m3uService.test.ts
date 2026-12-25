import { describe, expect, it } from 'vitest';
import {
  extractClearKeyMapFromLicenseText,
  normalizeClearKeyLicenseJson,
  parseM3uPlaylist,
  selectPrioritizedEpgUrls,
  splitM3uPipeHeaders,
} from '../electron/services/m3uService';

describe('M3U / #KODIPROP / pipe-header / ClearKey & Multi-DRM parser', () => {
  it('parses ClearKey hex KID:KEY, JWK, Widevine license URL, #EXTVLCOPT, #EXTHTTP, and pipe headers', () => {
    const kidHex = '00112233445566778899aabbccddeeff';
    const keyHex = 'ffeeddccbbaa99887766554433221100';

    const m3u = [
      '#EXTM3U url-tvg="https://epg.example.com/guide.xml.gz"',
      '#EXTINF:-1 tvg-id="espn.us" tvg-name="ESPN HD" tvg-logo="https://img.test/espn.png" group-title="Sports" catchup="default" catchup-days="7",ESPN FHD',
      '#KODIPROP:inputstream.adaptive.manifest_type=mpd',
      '#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey',
      `#KODIPROP:inputstream.adaptive.license_key=${kidHex}:${keyHex}`,
      '#EXTVLCOPT:http-user-agent=CustomVLC/1.0',
      'https://cdn.example.com/espn/manifest.mpd|Referer=https://site.example.com/&Cookie=__hdnea__=st=100~exp=200&edge-region=us',
      '',
      '#EXTINF:-1 tvg-id="hbo.us" group-title="Movies",Inception (2010)',
      '#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha',
      '#KODIPROP:inputstream.adaptive.license_key=https://lic.example.com/wv|X-Api-Key=secret123&Origin=https://app.test|custom-token-data|R{SSM}',
      '#KODIPROP:inputstream.adaptive.server_certificate=AQIDBA==',
      'https://cdn.example.com/movie/inception.mpd',
      '',
      '#EXTINF:-1 group-title="Drama Series",Dark S01E02',
      'https://cdn.example.com/series/dark_s01e02.mp4',
      '',
      '#EXTINF:-1 tvg-id="espn.us" group-title="Sports",ESPN FHD',
      'https://backup.example.com/espn/live.m3u8%7CUser-Agent=BackupUA/2.0',
    ].join('\n');

    const parsed = parseM3uPlaylist(m3u);
    expect(parsed.epgUrls).toEqual(['https://epg.example.com/guide.xml.gz']);
    expect(parsed.live).toHaveLength(1);
    expect(parsed.vod).toHaveLength(1);
    expect(parsed.series).toHaveLength(1);

    // ClearKey + pipe headers + edge-* restoration + authQuery + backup link dedup
    const espn = parsed.live[0];
    expect(espn.epgChannelId).toBe('espn.us');
    expect(espn.cmd).toBe('https://cdn.example.com/espn/manifest.mpd?edge-region=us');
    expect(espn.drmMeta?.drmType).toBe('clearkey');
    expect(espn.drmMeta?.manifestType).toBe('mpd');
    expect(espn.drmMeta?.clearKeys).toEqual({ [kidHex]: keyHex });
    expect(espn.drmMeta?.streamHeaders?.Referer).toBe('https://site.example.com/');
    expect(espn.drmMeta?.streamHeaders?.['User-Agent']).toBe('CustomVLC/1.0');
    expect(espn.drmMeta?.authQuery).toBe('__hdnea__=st=100~exp=200');
    expect(espn.cmds).toHaveLength(2);
    expect(espn.cmds?.[1].cmd).toBe('https://backup.example.com/espn/live.m3u8');
    expect(espn.cmds?.[1].drmMeta?.userAgent).toBe('BackupUA/2.0');

    // Widevine VOD entry
    const movie = parsed.vod[0];
    expect(movie.drmMeta?.drmType).toBe('widevine');
    expect(movie.drmMeta?.drmLicenseUrl).toBe('https://lic.example.com/wv');
    expect(movie.drmMeta?.drmHeaders?.['X-Api-Key']).toBe('secret123');
    expect(movie.drmMeta?.drmCustomData).toBe('custom-token-data');
    expect(movie.drmMeta?.drmServerCert).toBe('AQIDBA==');

    // Series grouping
    expect(parsed.series[0].name).toBe('Dark');
    expect(parsed.series[0].seasons?.[0].seasonNum).toBe(1);
    expect(parsed.series[0].seasons?.[0].episodes[0].episodeNum).toBe(2);
  });

  it('normalizes ClearKey JSON wrappers and flags dummy ClearKey payloads', () => {
    const wrapped = JSON.stringify({
      base64: {
        keys: [
          {
            kty: 'oct',
            kid: '00112233445566778899aabbccddeeff',
            k: 'ffeeddccbbaa99887766554433221100',
          },
        ],
      },
    });
    const norm = normalizeClearKeyLicenseJson(wrapped);
    expect(norm).toBeTruthy();
    const extracted = extractClearKeyMapFromLicenseText(wrapped);
    expect(extracted.isDummy).toBe(false);
    expect(extracted.keys).toEqual({
      '00112233445566778899aabbccddeeff': 'ffeeddccbbaa99887766554433221100',
    });

    const dummy = JSON.stringify({ keys: [{ kty: 'oct', kid: 'AAA', k: 'AAA' }] });
    const dummyCheck = extractClearKeyMapFromLicenseText(dummy);
    expect(dummyCheck.keys).toBeNull();
    expect(dummyCheck.isDummy).toBe(true);

    // Pipe headers preserve '&' inside Cookie values
    const pipe = splitM3uPipeHeaders(
      'https://s.test/a.m3u8|Cookie=a=1&b=2&Referer=https://ref.test/p'
    );
    expect(pipe.headers.Cookie).toBe('a=1&b=2');
    expect(pipe.headers.Referer).toBe('https://ref.test/p');
  });

  it('prioritizes matching country & ALL_SOURCES EPG URLs instead of truncating blindly at 6', () => {
    const manyUrls = [
      'https://epg.test/epg_ripper_AL1.xml.gz',
      'https://epg.test/epg_ripper_AR1.xml.gz',
      'https://epg.test/epg_ripper_AT1.xml.gz',
      'https://epg.test/epg_ripper_AU1.xml.gz',
      'https://epg.test/epg_ripper_BA1.xml.gz',
      'https://epg.test/epg_ripper_BE1.xml.gz',
      'https://epg.test/epg_ripper_BG1.xml.gz',
      'https://epg.test/epg_ripper_DUMMY_CHANNELS.xml.gz',
      'https://epg.test/epg_ripper_ALL_SOURCES1.xml.gz',
      'https://epg.test/epg_ripper_DE1.xml.gz',
      'https://epg.test/epg_ripper_FR1.xml.gz',
      'https://epg.test/epg_ripper_JP1.xml.gz',
      'https://epg.test/epg_ripper_UK1.xml.gz',
      'https://epg.test/epg_ripper_US1.xml.gz',
    ];
    const channels = [
      { epgChannelId: 'CNN.us', country: 'US' },
      { epgChannelId: 'ESPN.us', country: 'US' },
      { epgChannelId: 'ABC.us', country: 'US' },
      { epgChannelId: 'BBC1.uk', country: 'GB' },
      { epgChannelId: 'ITV.uk', country: 'GB' },
      { epgChannelId: 'NHK.jp', country: 'JP' },
    ];
    const picked = selectPrioritizedEpgUrls(manyUrls, channels, 5);
    expect(picked).toHaveLength(5);
    expect(picked[0]).toContain('ALL_SOURCES1');
    expect(picked).toContain('https://epg.test/epg_ripper_US1.xml.gz');
    expect(picked).toContain('https://epg.test/epg_ripper_UK1.xml.gz');
    expect(picked).toContain('https://epg.test/epg_ripper_JP1.xml.gz');
    expect(picked).not.toContain('https://epg.test/epg_ripper_DUMMY_CHANNELS.xml.gz');

    // Full parser collects >6 EPG URLs and prioritizes matching countries end-to-end
    const playlist = [
      `#EXTM3U x-tvg-url="${manyUrls.join(', ')}"`,
      '#EXTINF:-1 tvg-id="CNN.us" tvg-country="US" group-title="USA",CNN',
      'https://cdn.test/cnn.m3u8',
      '#EXTINF:-1 tvg-id="NHK.jp" tvg-country="JP" group-title="Japan",NHK',
      'https://cdn.test/nhk.m3u8',
    ].join('\n');
    const parsed = parseM3uPlaylist(playlist);
    expect(parsed.epgUrls).toHaveLength(manyUrls.length);
    expect(parsed.epgUrls[0]).toContain('ALL_SOURCES1');
  });
});
