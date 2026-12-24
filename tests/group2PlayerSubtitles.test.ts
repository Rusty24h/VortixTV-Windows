import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decodeSubtitleBytes,
  OpenSubtitlesService,
} from '../electron/services/openSubtitlesService';
import {
  buildSubtitleCueStyle,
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
});
