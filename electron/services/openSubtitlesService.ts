import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import type { OpenSubtitleSearchResult } from '../../src/shared/types/media';

const DEFAULT_OPENSUB_BASE = 'https://api.opensubtitles.com/api/v1';
const DEFAULT_FREE_SUBS_BASE = 'https://opensubtitles-v3.strem.io';
const DEFAULT_CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const DEFAULT_IMDB_SUGGEST_BASE = 'https://v2.sg.media-imdb.com';
const DEFAULT_LEGACY_OS_BASE = 'https://rest.opensubtitles.org';

const ISO2_TO_ISO3: Record<string, string> = {
  en: 'eng',
  ar: 'ara',
  fr: 'fra',
  es: 'spa',
  de: 'deu',
  it: 'ita',
  pt: 'por',
  tr: 'tur',
  ru: 'rus',
  nl: 'nld',
  pl: 'pol',
  hi: 'hin',
  ja: 'jpn',
  ko: 'kor',
  zh: 'zho',
  el: 'ell',
  sv: 'swe',
  no: 'nor',
  da: 'dan',
  fi: 'fin',
  cs: 'ces',
  ro: 'ron',
  hu: 'hun',
  uk: 'ukr',
  he: 'heb',
  fa: 'fas',
  id: 'ind',
  vi: 'vie',
  th: 'tha',
};

const ISO3_TO_ISO2: Record<string, string> = {
  eng: 'en',
  ara: 'ar',
  arb: 'ar',
  fra: 'fr',
  fre: 'fr',
  spa: 'es',
  deu: 'de',
  ger: 'de',
  ita: 'it',
  por: 'pt',
  pob: 'pt',
  tur: 'tr',
  rus: 'ru',
  nld: 'nl',
  dut: 'nl',
  pol: 'pl',
  hin: 'hi',
  jpn: 'ja',
  kor: 'ko',
  zho: 'zh',
  chi: 'zh',
  ell: 'el',
  gre: 'el',
  swe: 'sv',
  nor: 'no',
  dan: 'da',
  fin: 'fi',
  ces: 'cs',
  cze: 'cs',
  ron: 'ro',
  rum: 'ro',
  hun: 'hu',
  ukr: 'uk',
  heb: 'he',
  fas: 'fa',
  per: 'fa',
  ind: 'id',
  vie: 'vi',
  tha: 'th',
};

function toIso2Lang(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'en';
  const base = s.split(/[-_\s]/)[0];
  return ISO3_TO_ISO2[base] || (base.length === 2 ? base : base.slice(0, 3));
}

function toIso3Lang(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'all' || s === 'off') return '';
  const base = s.split(/[-_\s]/)[0];
  return ISO2_TO_ISO3[base] || (base.length === 3 ? base : '');
}

/**
 * Strips IPTV catalog prefixes ("4K-TOP -", "4K-EN -", "UHD |", "[FR]", "(US)")
 * and extracts a clean title + optional 4-digit release year for accurate online subtitle matching.
 */
export function cleanSubtitleSearchQuery(raw: string): {
  title: string;
  year?: string;
  seasonNum?: number;
  episodeNum?: number;
} {
  let s = String(raw || '').trim();
  if (!s) return { title: '' };

  let seasonNum: number | undefined;
  let episodeNum: number | undefined;
  const seMatch = s.match(/(?:^|[\s·._-])S(\d{1,2})\s*E(\d{1,3})(?:$|[\s·._-])/i);
  if (seMatch) {
    seasonNum = Number(seMatch[1]);
    episodeNum = Number(seMatch[2]);
    s = s.slice(0, seMatch.index).trim();
  }

  // Strip leading IPTV quality/country/category prefixes
  s = s.replace(
    /^(?:(?:4K|8K|UHD|FHD|HD|SD|EN|FR|DE|ES|IT|NL|PL|TR|AR|UK|US|PT|RU|TOP|VIP|NEW|SUBS|MULTI|RAW|DOC|KIDS|3D|HEVC|HDR)(?:[-_\s|:/]+(?:4K|8K|UHD|FHD|HD|SD|EN|FR|DE|ES|IT|NL|PL|TR|AR|UK|US|PT|RU|TOP|VIP|NEW|SUBS|MULTI|RAW|DOC|KIDS|3D|HEVC|HDR))*\s*(?:[-|:]|\|)\s*)+/i,
    ''
  );
  s = s.replace(/^(?:\[[^\]]{1,24}\]\s*)+/, '');

  let year: string | undefined;
  const yearMatch = s.match(/\((\d{4})\)|\b((?:19|20)\d{2})\b/);
  if (yearMatch) {
    year = yearMatch[1] || yearMatch[2];
  }

  // Remove trailing country/quality tags like (US), (2026), [HEVC], [MULTI]
  s = s
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/\((?:US|UK|EN|FR|DE|ES|IT|AR|4K|HD|UHD|MULTI|SUB)\)/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(?:2160p|1080p|720p|4K|UHD|HEVC|x265|x264|WEB-?DL|BluRay|HDR10?\+?)\b/gi, ' ')
    .replace(/\s*[·|]\s*.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { title: s || raw.trim(), year, seasonNum, episodeNum };
}

function isAllowedFreeSubtitleHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === '127.0.0.1' ||
    h === 'localhost' ||
    h === 'strem.io' ||
    h.endsWith('.strem.io') ||
    h === 'opensubtitles.org' ||
    h.endsWith('.opensubtitles.org') ||
    h === 'opensubtitles.com' ||
    h.endsWith('.opensubtitles.com')
  );
}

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

function maybeGunzip(raw: Buffer): Buffer {
  if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
    try {
      return zlib.gunzipSync(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export interface OpenSubtitlesServiceOptions {
  baseUrl?: string;
  freeSubsBaseUrl?: string;
  cinemetaBaseUrl?: string;
  imdbSuggestBaseUrl?: string;
  legacyOsBaseUrl?: string;
  timeoutMs?: number;
}

export class OpenSubtitlesService {
  private readonly baseUrl: string;
  private readonly freeSubsBaseUrl: string;
  private readonly cinemetaBaseUrl: string;
  private readonly imdbSuggestBaseUrl: string;
  private readonly legacyOsBaseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts: OpenSubtitlesServiceOptions = {}) {
    this.baseUrl = (opts.baseUrl || DEFAULT_OPENSUB_BASE).replace(/\/+$/, '');
    this.freeSubsBaseUrl = (opts.freeSubsBaseUrl || DEFAULT_FREE_SUBS_BASE).replace(/\/+$/, '');
    this.cinemetaBaseUrl = (opts.cinemetaBaseUrl || DEFAULT_CINEMETA_BASE).replace(/\/+$/, '');
    this.imdbSuggestBaseUrl = (opts.imdbSuggestBaseUrl || DEFAULT_IMDB_SUGGEST_BASE).replace(/\/+$/, '');
    this.legacyOsBaseUrl = (opts.legacyOsBaseUrl || DEFAULT_LEGACY_OS_BASE).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 12000;
  }

  private requestRaw(
    urlStr: string,
    opts: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; redirects?: number } = {}
  ): Promise<{ status: number; body: Buffer }> {
    const parsed = new URL(urlStr);
    const client = parsed.protocol === 'https:' ? https : http;
    const redirectsLeft = opts.redirects ?? 4;

    return new Promise((resolve, reject) => {
      const req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: opts.method || 'GET',
          headers: {
            'User-Agent': 'VortixTV v1.2',
            Accept: 'application/json, text/plain, */*',
            ...(opts.headers || {}),
          },
          timeout: this.timeoutMs,
        },
        (res) => {
          if (
            redirectsLeft > 0 &&
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            res.resume();
            this.requestRaw(nextUrl, { method: 'GET', redirects: redirectsLeft - 1 }).then(resolve, reject);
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
      req.once('timeout', () => req.destroy(new Error('Subtitle request timed out')));
      req.once('error', reject);
      if (opts.body) req.write(opts.body);
      req.end();
    });
  }

  /**
   * Resolves an IMDb ID (`tt...`) from a clean title + optional year without any API key.
   */
  private async resolveImdbIdKeyless(
    title: string,
    kind: 'movie' | 'series',
    year?: string
  ): Promise<string | null> {
    const clean = title.trim();
    if (!clean) return null;

    // 1. Cinemeta public catalog (fast, exact movie/series separation, returns tt... IDs)
    try {
      const res = await this.requestRaw(
        `${this.cinemetaBaseUrl}/catalog/${kind}/top/search=${encodeURIComponent(clean)}.json`
      );
      if (res.status >= 200 && res.status < 300) {
        const json = JSON.parse(res.body.toString('utf8')) as {
          metas?: Array<{ id?: string; imdb_id?: string; name?: string; releaseInfo?: string }>;
        };
        const metas = Array.isArray(json.metas) ? json.metas : [];
        const pick =
          (year &&
            metas.find(
              (m) =>
                String(m.releaseInfo || '').includes(year) &&
                /^tt\d+$/i.test(String(m.imdb_id || m.id || ''))
            )) ||
          metas.find((m) => /^tt\d+$/i.test(String(m.imdb_id || m.id || '')));
        if (pick) {
          return String(pick.imdb_id || pick.id);
        }
      }
    } catch {
      // fall through to IMDb public suggest
    }

    // 2. IMDb public suggestion endpoint fallback
    try {
      const slug = clean
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40);
      if (slug) {
        const first = slug[0];
        const res = await this.requestRaw(`${this.imdbSuggestBaseUrl}/suggestion/${first}/${slug}.json`);
        if (res.status >= 200 && res.status < 300) {
          const json = JSON.parse(res.body.toString('utf8')) as {
            d?: Array<{ id?: string; qid?: string; y?: number }>;
          };
          const rows = (Array.isArray(json.d) ? json.d : []).filter((r) =>
            /^tt\d+$/i.test(String(r.id || ''))
          );
          const pick =
            (year && rows.find((r) => String(r.y || '') === year)) ||
            rows.find((r) =>
              kind === 'series'
                ? /tv/i.test(String(r.qid || ''))
                : /movie|feature/i.test(String(r.qid || ''))
            ) ||
            rows[0];
          if (pick?.id) return String(pick.id);
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  /**
   * Free keyless search via OpenSubtitles v3 public catalog + rest.opensubtitles.org fallback.
   */
  private async searchFreeKeyless(req: {
    query: string;
    language?: string;
    imdbId?: string;
    kind?: 'vod' | 'series';
    seasonNum?: number;
    episodeNum?: number;
  }): Promise<OpenSubtitleSearchResult[]> {
    const cleaned = cleanSubtitleSearchQuery(req.query);
    const title = cleaned.title;
    const seasonNum = req.seasonNum || cleaned.seasonNum;
    const episodeNum = req.episodeNum || cleaned.episodeNum;
    const mediaKind: 'movie' | 'series' =
      req.kind === 'series' || (seasonNum && episodeNum) ? 'series' : 'movie';
    const wantIso2 =
      req.language && req.language !== 'all' && req.language !== 'off'
        ? toIso2Lang(req.language)
        : '';
    const wantIso3 = wantIso2 ? toIso3Lang(wantIso2) : '';

    const results: OpenSubtitleSearchResult[] = [];
    const seenUrls = new Set<string>();

    // 1. OpenSubtitles v3 public catalog (by IMDb ID — direct UTF-8 .srt URLs, zero API key)
    let imdbId =
      req.imdbId && /^tt\d+$/i.test(req.imdbId.trim()) ? req.imdbId.trim() : null;
    if (!imdbId && title) {
      imdbId = await this.resolveImdbIdKeyless(title, mediaKind, cleaned.year);
    }

    if (imdbId) {
      try {
        const subId =
          mediaKind === 'series' && seasonNum && episodeNum
            ? `${imdbId}:${seasonNum}:${episodeNum}`
            : imdbId;
        const v3Url = `${this.freeSubsBaseUrl}/subtitles/${mediaKind}/${subId}.json`;
        const res = await this.requestRaw(v3Url);
        if (res.status >= 200 && res.status < 300) {
          const parsed = JSON.parse(res.body.toString('utf8')) as {
            subtitles?: Array<{
              id?: string;
              url?: string;
              lang?: string;
              SubFileName?: string;
              m?: string;
            }>;
          };
          const rows = Array.isArray(parsed.subtitles) ? parsed.subtitles : [];
          let rankCounter = 1;
          for (const row of rows) {
            if (!row?.url || seenUrls.has(row.url)) continue;
            const iso2 = toIso2Lang(row.lang);
            if (wantIso2 && iso2 !== wantIso2) continue;
            seenUrls.add(row.url);
            const numericId = Number(String(row.id || '').replace(/\D+/g, '')) || 800000 + rankCounter;
            const labelBase =
              row.SubFileName ||
              `${title || imdbId}${seasonNum && episodeNum ? ` S${seasonNum}E${episodeNum}` : ''} (${iso2.toUpperCase()} #${rankCounter})`;
            results.push({
              fileId: numericId,
              fileName: labelBase.endsWith('.srt') ? labelBase : `${labelBase}.srt`,
              language: iso2,
              release: labelBase,
              downloadCount: Math.max(1, 500 - rankCounter),
              hearingImpaired: false,
              downloadUrl: row.url,
              source: 'free',
            });
            rankCounter += 1;
            if (results.length >= 25) break;
          }
        }
      } catch {
        // fall through to legacy text search
      }
    }

    // 2. Fallback / Supplement: rest.opensubtitles.org free-text query (works even without IMDb ID!)
    if (results.length === 0 && title) {
      try {
        const segs: string[] = [];
        if (episodeNum && episodeNum > 0) segs.push(`episode-${episodeNum}`);
        if (imdbId) {
          segs.push(`imdbid-${imdbId.replace(/^tt/i, '')}`);
        } else {
          segs.push(`query-${encodeURIComponent(title.toLowerCase())}`);
        }
        if (seasonNum && seasonNum > 0) segs.push(`season-${seasonNum}`);
        if (wantIso3) segs.push(`sublanguageid-${wantIso3}`);
        segs.sort();

        const res = await this.requestRaw(`${this.legacyOsBaseUrl}/search/${segs.join('/')}`, {
          headers: { 'User-Agent': 'TemporaryUserAgent' },
        });
        if (res.status >= 200 && res.status < 300) {
          const arr = JSON.parse(res.body.toString('utf8')) as Array<Record<string, unknown>>;
          if (Array.isArray(arr)) {
            for (const row of arr.slice(0, 25)) {
              const dlUrl = String(row.SubDownloadLink || '');
              if (!dlUrl || seenUrls.has(dlUrl)) continue;
              const iso2 = toIso2Lang(String(row.ISO639 || row.SubLanguageID || 'en'));
              if (wantIso2 && iso2 !== wantIso2) continue;
              seenUrls.add(dlUrl);
              const fileId = Number(row.IDSubtitleFile || 0) || Math.floor(Math.random() * 9e6);
              const fileName = String(
                row.SubFileName || row.MovieReleaseName || `subtitle_${fileId}.srt`
              );
              results.push({
                fileId,
                fileName,
                language: iso2,
                release: String(row.MovieReleaseName || fileName),
                downloadCount: Number(row.SubDownloadsCnt || 0),
                hearingImpaired: String(row.SubHearingImpaired || '0') === '1',
                fps: Number(row.MovieFPS || 0) || undefined,
                downloadUrl: dlUrl,
                source: 'free',
              });
            }
          }
        }
      } catch {
        // return whatever was collected
      }
    }

    return results;
  }

  public async search(req: {
    apiKey?: string;
    query: string;
    language?: string;
    tmdbId?: number;
    imdbId?: string;
    kind?: 'vod' | 'series';
    seasonNum?: number;
    episodeNum?: number;
    provider?: 'auto' | 'free' | 'opensubtitles';
  }): Promise<OpenSubtitleSearchResult[]> {
    const apiKey = String(req.apiKey || '').trim();
    const provider = req.provider || 'auto';

    // Explicit free mode OR auto mode without an API key -> Free keyless search (zero API key!)
    if (provider === 'free' || (provider === 'auto' && !apiKey)) {
      return this.searchFreeKeyless(req);
    }

    if (!apiKey) {
      throw new Error('OpenSubtitles API key is required when OpenSubtitles API mode is selected.');
    }

    const cleaned = cleanSubtitleSearchQuery(req.query);
    const qs = new URLSearchParams();
    if (req.tmdbId && req.tmdbId > 0) qs.set('tmdb_id', String(req.tmdbId));
    if (cleaned.title) qs.set('query', cleaned.title);
    if (req.language && req.language !== 'all' && req.language !== 'off') {
      qs.set('languages', toIso2Lang(req.language));
    }
    const seasonNum = req.seasonNum || cleaned.seasonNum;
    const episodeNum = req.episodeNum || cleaned.episodeNum;
    if (seasonNum && seasonNum > 0) qs.set('season_number', String(seasonNum));
    if (episodeNum && episodeNum > 0) qs.set('episode_number', String(episodeNum));

    try {
      const res = await this.requestRaw(`${this.baseUrl}/subtitles?${qs.toString()}`, {
        method: 'GET',
        headers: { 'Api-Key': apiKey },
      });

      if (res.status >= 400) {
        if (provider === 'auto') {
          return this.searchFreeKeyless(req);
        }
        throw new Error(
          `OpenSubtitles HTTP ${res.status}: ${res.body.toString('utf8').slice(0, 140)}`
        );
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
          source: 'opensubtitles',
        });
      }

      if (results.length === 0 && provider === 'auto') {
        return this.searchFreeKeyless(req);
      }
      return results;
    } catch (err) {
      if (provider === 'auto') {
        return this.searchFreeKeyless(req);
      }
      throw err;
    }
  }

  public async download(req: {
    apiKey?: string;
    fileId: number;
    downloadUrl?: string;
    fileName?: string;
    source?: 'free' | 'opensubtitles';
  }): Promise<{ text: string; fileName: string; encoding: string }> {
    // Direct free keyless subtitle download (supports plain UTF-8 SRT/VTT and gzipped .srt.gz)
    if (req.downloadUrl) {
      const parsed = new URL(req.downloadUrl);
      if (
        (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
        !isAllowedFreeSubtitleHost(parsed.hostname)
      ) {
        throw new Error(`Blocked untrusted subtitle download host: ${parsed.hostname}`);
      }
      const fileRes = await this.requestRaw(req.downloadUrl, {
        method: 'GET',
        headers: { 'User-Agent': 'TemporaryUserAgent' },
      });
      if (fileRes.status >= 400) {
        throw new Error(`Subtitle file fetch HTTP ${fileRes.status}`);
      }
      const rawBytes = maybeGunzip(fileRes.body);
      const decoded = decodeSubtitleBytes(rawBytes);
      return {
        text: decoded.text,
        encoding: decoded.encoding,
        fileName: req.fileName || `subtitle_${req.fileId}.srt`,
      };
    }

    const apiKey = String(req.apiKey || '').trim();
    if (!apiKey) {
      throw new Error('OpenSubtitles API key is required for API file_id download.');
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
      throw new Error(
        `OpenSubtitles download HTTP ${res.status}: ${res.body.toString('utf8').slice(0, 140)}`
      );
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
    const decoded = decodeSubtitleBytes(maybeGunzip(fileRes.body));
    return {
      text: decoded.text,
      encoding: decoded.encoding,
      fileName: meta.file_name || req.fileName || `subtitle_${req.fileId}.srt`,
    };
  }
}
