import http from 'node:http';
import https from 'node:https';
import type { OpenSubtitleSearchResult } from '../../src/shared/types/media';

const DEFAULT_OPENSUB_BASE = 'https://api.opensubtitles.com/api/v1';

// Windows-1256 (Arabic) byte mapping for 0x80..0xFF so Arabic .SRT files decode cleanly with zero native deps
const WIN1256_HIGH: number[] = [
  0x20ac, 0x067e, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0679, 0x2039, 0x0152, 0x0686, 0x0698, 0x0688,
  0x06af, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x06a9, 0x2122, 0x0691, 0x203a, 0x0153, 0x200c, 0x200d, 0x06ba,
  0x00a0, 0x060c, 0x00a2, 0x00a3, 0x00a4, 0x00a5, 0x00a6, 0x00a7, 0x00a8, 0x00a9, 0x06be, 0x00ab, 0x00ac, 0x00ad, 0x00ae, 0x00af,
  0x00b0, 0x00b1, 0x00b2, 0x00b3, 0x00b4, 0x00b5, 0x00b6, 0x00b7, 0x00b8, 0x00b9, 0x061b, 0x00bb, 0x00bc, 0x00bd, 0x00be, 0x061f,
  0x06c1, 0x0621, 0x0622, 0x0623, 0x0624, 0x0625, 0x0626, 0x0627, 0x0628, 0x0629, 0x062a, 0x062b, 0x062c, 0x062d, 0x062e, 0x062f,
  0x0630, 0x0631, 0x0632, 0x0633, 0x0634, 0x0635, 0x0636, 0x00d7, 0x0637, 0x0638, 0x0639, 0x063a, 0x0640, 0x0641, 0x0642, 0x0643,
  0x00e0, 0x0644, 0x00e2, 0x0645, 0x0646, 0x0647, 0x0648, 0x00e7, 0x00e8, 0x00e9, 0x00ea, 0x00eb, 0x0649, 0x064a, 0x00ee, 0x00ef,
  0x064b, 0x064c, 0x064d, 0x064e, 0x00f4, 0x064f, 0x0650, 0x00f7, 0x0651, 0x00f9, 0x0652, 0x00fb, 0x00fc, 0x200e, 0x200f, 0x06d2,
];

function decodeWindows1256(buf: Uint8Array): string {
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    out += b < 0x80 ? String.fromCharCode(b) : String.fromCharCode(WIN1256_HIGH[b - 0x80]);
  }
  return out;
}

/**
 * Decodes raw `.srt` / `.vtt` subtitle bytes with automatic encoding detection:
 * UTF-8 BOM -> UTF-16LE -> UTF-16BE -> valid UTF-8 -> Windows-1256 (Arabic heuristic) -> Latin-1.
 */
export function decodeSubtitleBytes(raw: Buffer | Uint8Array): { text: string; encoding: string } {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'utf-8-bom',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes.subarray(2)),
      encoding: 'utf-16le',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length - 2);
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      swapped[i - 2] = bytes[i + 1];
      swapped[i - 1] = bytes[i];
    }
    return {
      text: new TextDecoder('utf-16le').decode(swapped),
      encoding: 'utf-16be',
    };
  }

  // Try strict UTF-8 first
  try {
    const strict = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: strict, encoding: 'utf-8' };
  } catch {
    // Non-UTF-8 legacy subtitle (often Windows-1256 Arabic or Windows-1252 Latin-1)
  }

  // Arabic Windows-1256 heuristic: high density of bytes in 0xC1..0xED (Arabic letters alef..yeh)
  let highBytes = 0;
  let arabicRangeBytes = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x80) {
      highBytes += 1;
      if ((b >= 0xc1 && b <= 0xd6) || (b >= 0xd8 && b <= 0xdf) || (b >= 0xe1 && b <= 0xed)) {
        arabicRangeBytes += 1;
      }
    }
  }

  if (highBytes >= 6 && arabicRangeBytes / highBytes >= 0.55) {
    return { text: decodeWindows1256(bytes), encoding: 'windows-1256' };
  }

  return {
    text: new TextDecoder('windows-1252').decode(bytes),
    encoding: 'windows-1252',
  };
}

export interface OpenSubtitlesServiceOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export class OpenSubtitlesService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts: OpenSubtitlesServiceOptions = {}) {
    this.baseUrl = (opts.baseUrl || DEFAULT_OPENSUB_BASE).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 12000;
  }

  private requestRaw(
    urlStr: string,
    opts: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string } = {}
  ): Promise<{ status: number; body: Buffer }> {
    const parsed = new URL(urlStr);
    const client = parsed.protocol === 'https:' ? https : http;

    return new Promise((resolve, reject) => {
      const req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: opts.method || 'GET',
          headers: {
            'User-Agent': 'VortixTV v1.1',
            Accept: 'application/json',
            ...(opts.headers || {}),
          },
          timeout: this.timeoutMs,
        },
        (res) => {
          // Follow single redirect for subtitle file downloads
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            res.resume();
            this.requestRaw(nextUrl, { method: 'GET' }).then(resolve, reject);
            return;
          }
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer | string) =>
            chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
          );
          res.on('end', () => {
            resolve({ status: res.statusCode || 502, body: Buffer.concat(chunks) });
          });
          res.on('error', reject);
        }
      );
      req.once('timeout', () => req.destroy(new Error('OpenSubtitles request timed out')));
      req.once('error', reject);
      if (opts.body) req.write(opts.body);
      req.end();
    });
  }

  public async search(req: {
    apiKey: string;
    query: string;
    language?: string;
    tmdbId?: number;
    seasonNum?: number;
    episodeNum?: number;
  }): Promise<OpenSubtitleSearchResult[]> {
    const apiKey = String(req.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('OpenSubtitles API key is required in Settings → Subtitles.');
    }

    const qs = new URLSearchParams();
    if (req.tmdbId && req.tmdbId > 0) qs.set('tmdb_id', String(req.tmdbId));
    if (req.query.trim()) qs.set('query', req.query.trim());
    if (req.language && req.language !== 'all') qs.set('languages', req.language.toLowerCase());
    if (req.seasonNum && req.seasonNum > 0) qs.set('season_number', String(req.seasonNum));
    if (req.episodeNum && req.episodeNum > 0) qs.set('episode_number', String(req.episodeNum));

    const res = await this.requestRaw(`${this.baseUrl}/subtitles?${qs.toString()}`, {
      method: 'GET',
      headers: { 'Api-Key': apiKey },
    });

    if (res.status >= 400) {
      throw new Error(`OpenSubtitles HTTP ${res.status}: ${res.body.toString('utf8').slice(0, 140)}`);
    }

    const parsed = JSON.parse(res.body.toString('utf8')) as {
      data?: Array<{ attributes?: Record<string, unknown> }>;
    };
    const rows = Array.isArray(parsed.data) ? parsed.data : [];
    const results: OpenSubtitleSearchResult[] = [];

    for (const row of rows.slice(0, 20)) {
      const attrs = row.attributes || {};
      const files = Array.isArray(attrs.files)
        ? (attrs.files as Array<Record<string, unknown>>)
        : [];
      const firstFile = files[0];
      const fileId = Number(firstFile?.file_id || 0);
      if (!fileId) continue;
      results.push({
        fileId,
        fileName: String(firstFile?.file_name || attrs.release || `subtitle_${fileId}.srt`),
        language: String(attrs.language || 'en'),
        release: String(attrs.release || firstFile?.file_name || ''),
        downloadCount: Number(attrs.download_count || 0),
        hearingImpaired: Boolean(attrs.hearing_impaired),
        fps: typeof attrs.fps === 'number' ? attrs.fps : undefined,
      });
    }
    return results;
  }

  public async download(req: {
    apiKey: string;
    fileId: number;
  }): Promise<{ text: string; fileName: string; encoding: string }> {
    const apiKey = String(req.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('OpenSubtitles API key is required.');
    }

    const res = await this.requestRaw(`${this.baseUrl}/download`, {
      method: 'POST',
      headers: {
        'Api-Key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file_id: req.fileId }),
    });

    if (res.status >= 400) {
      throw new Error(`OpenSubtitles download HTTP ${res.status}: ${res.body.toString('utf8').slice(0, 140)}`);
    }

    const meta = JSON.parse(res.body.toString('utf8')) as {
      link?: string;
      file_name?: string;
    };
    if (!meta.link) {
      throw new Error('OpenSubtitles did not return a download link.');
    }

    const fileRes = await this.requestRaw(meta.link, { method: 'GET' });
    if (fileRes.status >= 400) {
      throw new Error(`Subtitle file fetch HTTP ${fileRes.status}`);
    }
    const decoded = decodeSubtitleBytes(fileRes.body);
    return {
      text: decoded.text,
      encoding: decoded.encoding,
      fileName: meta.file_name || `subtitle_${req.fileId}.srt`,
    };
  }
}
