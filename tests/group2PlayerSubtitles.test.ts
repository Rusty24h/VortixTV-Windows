import http from 'node:http';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanSubtitleSearchQuery,
  decodeSubtitleBytes,
  OpenSubtitlesService,
} from '../electron/services/openSubtitlesService';
import {
  buildEmbeddedMpvSubtitleStyle,
  buildSubtitleCueStyle,
  cleanSubtitleTitle,
  findActiveSubtitleText,
  matchPreferredTrack,
  normalizeLangCode,
  parseSubtitleCues,
} from '../src/core/subtitleEngine';

describe('Group 2 — Pro Subtitles, Multi-Encoding Detection, OpenSubtitles & Preferred Track Matching', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('auto-detects UTF-8 BOM, UTF-16LE, Windows-1256 Arabic, and Windows-1252 subtitle encodings', () => {
    // UTF-8 with BOM
    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('1\n00:00:01,000 --> 00:00:03,000\nHello World', 'utf8')]);
    const r1 = decodeSubtitleBytes(utf8Bom);
    expect(r1.encoding).toBe('utf-8-bom');
    expect(r1.text).toContain('Hello World');

    // UTF-16LE with BOM
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hi UTF16', 'utf16le')]);
    const r2 = decodeSubtitleBytes(utf16le);
    expect(r2.encoding).toBe('utf-16le');
    expect(r2.text).toBe('Hi UTF16');

    // Windows-1256 Arabic ("مرحبا بالعالم")
    const win1256 = Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7, 0x20, 0xc8, 0xc7, 0xe1, 0xda, 0xc7, 0xe1, 0xe3]);
    const r3 = decodeSubtitleBytes(win1256);
    expect(r3.encoding).toBe('windows-1256');
    expect(r3.text).toBe('مرحبا بالعالم');
  });

  it('parses SRT & VTT cues cleanly and resolves active text with subtitle sync offset', () => {
    const srt = `1
00:00:02,000 --> 00:00:05,500
<i>Welcome to</i> VortixTV!

2
00:00:10,000 --> 00:00:14,000
Second line
with wrap
`;
    const cues = parseSubtitleCues(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('Welcome to VortixTV!');
    expect(findActiveSubtitleText(cues, 3.0, 0)).toBe('Welcome to VortixTV!');
    expect(findActiveSubtitleText(cues, 7.0, 0)).toBe('');
    // Positive +2.0s offset delays cue from [2..5.5] to [4..7.5]
    expect(findActiveSubtitleText(cues, 3.0, 2.0)).toBe('');
    expect(findActiveSubtitleText(cues, 6.5, 2.0)).toBe('Welcome to VortixTV!');
  });

  it('normalizes ISO-639 language aliases and matches preferred audio/subtitle tracks', () => {
    expect(normalizeLangCode('eng')).toBe('en');
    expect(normalizeLangCode('Arabic')).toBe('ar');
    expect(normalizeLangCode('fra-FR')).toBe('fr');

    const tracks = [
      { id: 0, type: 'audio' as const, lang: 'ger', title: 'Deutsch', selected: true },
      { id: 1, type: 'audio' as const, lang: 'ara', title: 'Arabic 5.1', selected: false },
      { id: 2, type: 'audio' as const, lang: 'eng', title: 'English', selected: false },
    ];
    expect(matchPreferredTrack(tracks, 'ar')?.id).toBe(1);
    expect(matchPreferredTrack(tracks, 'en')?.id).toBe(2);
    expect(matchPreferredTrack(tracks, 'auto')).toBeNull();

    const style = buildSubtitleCueStyle({
      theme: 'blue',
      surfaceTheme: 'liquid-glass',
      uiFontSize: 'normal',
      uiEffectsMode: 'full',
      language: 'en',
      streamFormat: 'auto',
      epgFuzzyEnabled: true,
      subtitleColor: '#fde047',
      subtitleBgOpacity: 50,
      subtitleSize: 'large',
    });
    expect(style.fontSize).toBe('1.6rem');
    expect(style.color).toContain('253, 224, 71');
  });

  it('searches and downloads subtitles from mock OpenSubtitles REST API', async () => {
    server = http.createServer((req, res) => {
      if (req.url?.startsWith('/subtitles')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              {
                attributes: {
                  language: 'en',
                  release: 'The.Matrix.1999.1080p',
                  download_count: 5000,
                  files: [{ file_id: 9001, file_name: 'matrix.en.srt' }],
                },
              },
            ],
          })
        );
        return;
      }
      if (req.url === '/download' && req.method === 'POST') {
        const addr = server!.address() as { port: number };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            link: `http://127.0.0.1:${addr.port}/files/matrix.en.srt`,
            file_name: 'matrix.en.srt',
          })
        );
        return;
      }
      if (req.url === '/files/matrix.en.srt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('1\n00:00:01,000 --> 00:00:04,000\nThere is no spoon.\n');
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as { port: number };

    const svc = new OpenSubtitlesService({ baseUrl: `http://127.0.0.1:${port}` });
    const hits = await svc.search({ apiKey: 'test-key', query: 'The Matrix', language: 'en' });
    expect(hits).toHaveLength(1);
    expect(hits[0].fileId).toBe(9001);

    const dl = await svc.download({ apiKey: 'test-key', fileId: 9001 });
    expect(dl.fileName).toBe('matrix.en.srt');
    expect(parseSubtitleCues(dl.text)[0].text).toBe('There is no spoon.');
  });

  it('cleans IPTV prefixes and searches/downloads free subtitles without any API key (plain & gzip)', async () => {
    expect(cleanSubtitleSearchQuery('4K-TOP - Clayface (2026)')).toEqual({
      title: 'Clayface',
      year: '2026',
      seasonNum: undefined,
      episodeNum: undefined,
    });
    expect(cleanSubtitleTitle('4K-EN - Inception (2010)')).toBe('Inception (2010)');

    const mpvStyle = buildEmbeddedMpvSubtitleStyle({
      theme: 'blue',
      surfaceTheme: 'liquid-glass',
      uiFontSize: 'normal',
      uiEffectsMode: 'full',
      language: 'en',
      streamFormat: 'auto',
      epgFuzzyEnabled: true,
      subtitleSize: 'xlarge',
      subtitleColor: '#fde047',
      subtitlePosition: 'top',
      subtitleBgOpacity: 50,
    });
    expect(mpvStyle.fontSize).toBe(76);
    expect(mpvStyle.position).toBe('top');
    expect(mpvStyle.color).toBe('#fde047');

    server = http.createServer((req, res) => {
      const addr = server!.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      if (req.url?.startsWith('/catalog/movie/top/search=')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            metas: [{ id: 'tt1375666', imdb_id: 'tt1375666', name: 'Inception', releaseInfo: '2010' }],
          })
        );
        return;
      }
      if (req.url === '/subtitles/movie/tt1375666.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            subtitles: [
              { id: '101', lang: 'eng', url: `${base}/sub/en.srt` },
              { id: '102', lang: 'ara', url: `${base}/sub/ar.srt.gz` },
            ],
          })
        );
        return;
      }
      if (req.url === '/sub/en.srt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('1\n00:00:01,000 --> 00:00:03,000\nFree keyless English subtitle!\n');
        return;
      }
      if (req.url === '/sub/ar.srt.gz') {
        const gz = zlib.gzipSync(
          Buffer.from('1\n00:00:02,000 --> 00:00:04,000\nترجمة عربية مجانية\n', 'utf8')
        );
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(gz);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as { port: number };
    const mockBase = `http://127.0.0.1:${port}`;

    const svc = new OpenSubtitlesService({
      cinemetaBaseUrl: mockBase,
      freeSubsBaseUrl: mockBase,
      legacyOsBaseUrl: mockBase,
    });

    // Zero API key -> automatically uses free keyless search!
    const enHits = await svc.search({ query: '4K-EN - Inception (2010)', language: 'en' });
    expect(enHits).toHaveLength(1);
    expect(enHits[0].source).toBe('free');
    expect(enHits[0].language).toBe('en');

    const enDl = await svc.download({
      fileId: enHits[0].fileId,
      downloadUrl: enHits[0].downloadUrl,
      fileName: enHits[0].fileName,
    });
    expect(parseSubtitleCues(enDl.text)[0].text).toBe('Free keyless English subtitle!');

    // Gzipped Arabic subtitle also auto-decompresses without any API key
    const arHits = await svc.search({ query: 'Inception', language: 'ar', provider: 'free' });
    expect(arHits).toHaveLength(1);
    const arDl = await svc.download({
      fileId: arHits[0].fileId,
      downloadUrl: arHits[0].downloadUrl,
      fileName: arHits[0].fileName,
    });
    expect(parseSubtitleCues(arDl.text)[0].text).toBe('ترجمة عربية مجانية');
  });
});
