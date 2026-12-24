import http from 'node:http';
import https from 'node:https';
import type { CastMember, RichMediaMetadata } from '../../src/shared/types/media';

const DEFAULT_TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Extracts a clean YouTube 11-char video ID from either a bare ID or a YouTube URL.
 */
export function extractYoutubeVideoId(raw?: string): string | undefined {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  if (YOUTUBE_ID_RE.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      return YOUTUBE_ID_RE.test(id) ? id : undefined;
    }
    const v = u.searchParams.get('v');
    if (v && YOUTUBE_ID_RE.test(v)) return v;
    const embedMatch = u.pathname.match(/\/embed\/([A-Za-z0-9_-]{11})/);
    if (embedMatch) return embedMatch[1];
  } catch {
    const match = s.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/);
    if (match) return match[1];
  }
  return undefined;
}

/**
 * Strips common IPTV catalog prefixes ("4K-AR - ", "EN - ", "NF - ", "16. "),
 * quality/region tags, and extracts release year for accurate TMDB searches.
 */
export function cleanMediaTitleForTmdb(rawName: string): { title: string; year?: string } {
  let s = String(rawName || '').trim();
  if (!s) return { title: '' };

  // Strip superscript quality/tag glyphs often added by IPTV panels
  s = s.replace(/[ᵁᴴᴰᴿᴬᵂ³⁸⁴⁰ᴾ⁶⁰ᶠᵖˢ⁸ᴷ]+/g, ' ').trim();

  // Strip up to 2 leading provider/region/quality prefixes like "4K-NF - ", "EN - ", "UK| "
  for (let i = 0; i < 2; i += 1) {
    const stripped = s.replace(
      /^(?:4K|8K|UHD|FHD|HD|SD|EN|FR|DE|ES|IT|NL|PL|TR|AR|UK|US|PT|RU|GR|AL|IR|SC|SE|NO|DK|FI|BE|CA|AU|IN|NF|NETFLIX|AMZ|PRIME|DSNP|DISNEY|HBO|MAX|ATVP|APPLE|HULU|TOP|VIP|NEW|SUBS|MULTI|RAW|DOC|KIDS|3D)(?:[-_\s|:/]+(?:4K|8K|UHD|FHD|HD|SD|EN|FR|DE|ES|IT|NL|PL|TR|AR|UK|US|NF|AMZ|TOP|VIP|SUBS|MULTI|RAW|1080P|2160P))*\s*(?:[-|:]|\|)\s+/i,
      ''
    );
    if (stripped === s) break;
    s = stripped.trim();
  }

  // Strip leading ranking numbers like "16. The Matrix"
  s = s.replace(/^\d{1,3}\.\s+/, '').trim();

  // Extract 4-digit year in parens/brackets or trailing token
  let year: string | undefined;
  const yearParenMatch = s.match(/[([]((?:19|20)\d{2})[)\]]/);
  if (yearParenMatch) {
    year = yearParenMatch[1];
    s = s.replace(yearParenMatch[0], ' ');
  } else {
    const trailingYear = s.match(/\s+((?:19|20)\d{2})$/);
    if (trailingYear) {
      year = trailingYear[1];
      s = s.slice(0, trailingYear.index);
    }
  }

  // Strip remaining bracketed tags & trailing region/quality codes
  s = s
    .replace(/\[[^\]]*]/g, ' ')
    .replace(/\((?:US|UK|EN|FR|DE|AR|ES|IT|MULTI|SUB|SUBS|DUB|4K|UHD|HD|CAM|TS|WEB-DL|BLURAY)\)/gi, ' ')
    .replace(/\b(?:4K|8K|UHD|FHD|1080p|2160p|720p|BluRay|WEB-DL|WEBRip|HDR10|HEVC|x265|x264|MULTI-SUB)\b/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[-–|:.\s]+|[-–|:.\s]+$/g, '')
    .trim();

  return { title: s || rawName.trim(), year };
}

export interface TmdbServiceOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export interface TmdbLookupRequest {
  apiKey: string;
  kind: 'vod' | 'series';
  title: string;
  year?: string;
  tmdbId?: number;
  language?: string;
}

export class TmdbService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, RichMediaMetadata | null>();

  constructor(opts: TmdbServiceOptions = {}) {
    this.baseUrl = (opts.baseUrl || DEFAULT_TMDB_BASE).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 10000;
  }

  private isBearerToken(key: string): boolean {
    const trimmed = key.trim();
    return trimmed.startsWith('eyJ') || trimmed.length > 48;
  }

  private async requestJson(
    endpointPath: string,
    apiKey: string,
    queryParams?: Record<string, string | undefined>
  ): Promise<Record<string, unknown>> {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) {
      throw new Error('TMDB API key is required');
    }

    const qs = new URLSearchParams();
    const useBearer = this.isBearerToken(cleanKey);
    if (!useBearer) {
      qs.set('api_key', cleanKey);
    }
    if (queryParams) {
      for (const [k, v] of Object.entries(queryParams)) {
        if (v !== undefined && v !== '') qs.set(k, v);
      }
    }

    const fullUrl = `${this.baseUrl}${endpointPath}${qs.toString() ? `?${qs.toString()}` : ''}`;
    const parsed = new URL(fullUrl);
    const client = parsed.protocol === 'https:' ? https : http;

    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'VortixTV/1.0 (Windows x64)',
      };
      if (useBearer) {
        headers.Authorization = `Bearer ${cleanKey}`;
      }

      const req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
          headers,
          timeout: this.timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer | string) =>
            chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
          );
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            const status = res.statusCode || 502;
            if (status >= 400) {
              reject(new Error(`TMDB HTTP ${status}: ${text.slice(0, 140)}`));
              return;
            }
            try {
              resolve(JSON.parse(text) as Record<string, unknown>);
            } catch {
              reject(new Error('TMDB returned invalid JSON'));
            }
          });
          res.on('error', reject);
        }
      );
      req.once('timeout', () => req.destroy(new Error('TMDB request timed out')));
      req.once('error', reject);
      req.end();
    });
  }

  public async testApiKey(apiKey: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.requestJson('/configuration', apiKey);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async lookup(req: TmdbLookupRequest): Promise<RichMediaMetadata | null> {
    const cleanKey = String(req.apiKey || '').trim();
    if (!cleanKey) return null;

    const cleaned = cleanMediaTitleForTmdb(req.title);
    const searchTitle = cleaned.title;
    const searchYear = req.year || cleaned.year;
    const lang = req.language || 'en-US';
    const mediaType = req.kind === 'series' ? 'tv' : 'movie';

    const cacheKey = `${mediaType}:${req.tmdbId || ''}:${searchTitle.toLowerCase()}:${searchYear || ''}:${lang}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey) || null;
    }

    let resolvedId = req.tmdbId && req.tmdbId > 0 ? req.tmdbId : 0;

    if (!resolvedId && searchTitle) {
      const params: Record<string, string | undefined> = {
        query: searchTitle,
        language: lang,
        include_adult: 'false',
      };
      if (searchYear) {
        if (mediaType === 'movie') params.year = searchYear;
        else params.first_air_date_year = searchYear;
      }

      let searchRes = (await this.requestJson(`/search/${mediaType}`, cleanKey, params).catch(
        () => null
      )) as { results?: Array<Record<string, unknown>> } | null;

      // Retry without year filter if year-scoped search returned 0 results
      if ((!searchRes?.results || searchRes.results.length === 0) && searchYear) {
        searchRes = (await this.requestJson(`/search/${mediaType}`, cleanKey, {
          query: searchTitle,
          language: lang,
          include_adult: 'false',
        }).catch(() => null)) as { results?: Array<Record<string, unknown>> } | null;
      }

      const top = searchRes?.results?.[0];
      if (top && typeof top.id === 'number') {
        resolvedId = top.id;
      }
    }

    if (!resolvedId) {
      this.remember(cacheKey, null);
      return null;
    }

    const detail = (await this.requestJson(`/${mediaType}/${resolvedId}`, cleanKey, {
      language: lang,
      append_to_response: 'credits,videos,external_ids,recommendations',
    }).catch(() => null)) as Record<string, unknown> | null;

    if (!detail) {
      this.remember(cacheKey, null);
      return null;
    }

    const metadata = this.mapDetailToMetadata(detail, mediaType);
    this.remember(cacheKey, metadata);
    return metadata;
  }

  private mapDetailToMetadata(
    detail: Record<string, unknown>,
    mediaType: 'movie' | 'tv'
  ): RichMediaMetadata {
    const tmdbId = typeof detail.id === 'number' ? detail.id : undefined;
    const extIds = (detail.external_ids || {}) as Record<string, unknown>;
    const imdbId =
      typeof detail.imdb_id === 'string' && detail.imdb_id
        ? detail.imdb_id
        : typeof extIds.imdb_id === 'string' && extIds.imdb_id
          ? extIds.imdb_id
          : undefined;

    const genresRaw = Array.isArray(detail.genres) ? detail.genres : [];
    const genres = genresRaw
      .map((g) => (g && typeof (g as Record<string, unknown>).name === 'string' ? String((g as Record<string, unknown>).name) : ''))
      .filter(Boolean);

    const credits = (detail.credits || {}) as {
      cast?: Array<Record<string, unknown>>;
      crew?: Array<Record<string, unknown>>;
    };
    const cast: CastMember[] = (Array.isArray(credits.cast) ? credits.cast : [])
      .slice(0, 8)
      .map((c) => ({
        name: String(c.name || ''),
        character: typeof c.character === 'string' && c.character ? c.character : undefined,
        profileUrl:
          typeof c.profile_path === 'string' && c.profile_path
            ? `${TMDB_IMAGE_BASE}/w185${c.profile_path}`
            : undefined,
      }))
      .filter((c) => Boolean(c.name));

    let director: string | undefined;
    if (Array.isArray(credits.crew)) {
      const dir = credits.crew.find((m) => m.job === 'Director');
      if (dir && typeof dir.name === 'string') director = dir.name;
    }
    if (!director && Array.isArray(detail.created_by) && detail.created_by.length > 0) {
      const creators = (detail.created_by as Array<Record<string, unknown>>)
        .map((c) => String(c.name || ''))
        .filter(Boolean);
      if (creators.length > 0) director = creators.slice(0, 2).join(', ');
    }

    const videosObj = (detail.videos || {}) as { results?: Array<Record<string, unknown>> };
    const ytVideos = (Array.isArray(videosObj.results) ? videosObj.results : []).filter(
      (v) => String(v.site || '').toLowerCase() === 'youtube' && typeof v.key === 'string'
    );
    const bestVideo =
      ytVideos.find((v) => v.type === 'Trailer' && v.official) ||
      ytVideos.find((v) => v.type === 'Trailer') ||
      ytVideos.find((v) => v.type === 'Teaser') ||
      ytVideos[0];

    const trailerYoutubeId = bestVideo ? extractYoutubeVideoId(String(bestVideo.key)) : undefined;
    const releaseDate = String(detail.release_date || detail.first_air_date || '');
    const runtimeRaw =
      typeof detail.runtime === 'number'
        ? detail.runtime
        : Array.isArray(detail.episode_run_time) && typeof detail.episode_run_time[0] === 'number'
          ? (detail.episode_run_time[0] as number)
          : undefined;

    const recsObj = (detail.recommendations || {}) as {
      results?: Array<Record<string, unknown>>;
    };
    const similarTitles = (Array.isArray(recsObj.results) ? recsObj.results : [])
      .slice(0, 18)
      .map((r) => String(r.title || r.name || '').trim())
      .filter(Boolean);

    return {
      source: 'tmdb',
      tmdbId,
      imdbId,
      title: String(detail.title || detail.name || ''),
      tagline: typeof detail.tagline === 'string' && detail.tagline ? detail.tagline : undefined,
      overview: typeof detail.overview === 'string' && detail.overview ? detail.overview : undefined,
      releaseDate: releaseDate || undefined,
      year: releaseDate ? releaseDate.slice(0, 4) : undefined,
      runtimeMin: runtimeRaw && runtimeRaw > 0 ? runtimeRaw : undefined,
      rating:
        typeof detail.vote_average === 'number' && detail.vote_average > 0
          ? Math.round(detail.vote_average * 10) / 10
          : undefined,
      voteCount: typeof detail.vote_count === 'number' ? detail.vote_count : undefined,
      genres,
      director,
      cast,
      posterUrl:
        typeof detail.poster_path === 'string' && detail.poster_path
          ? `${TMDB_IMAGE_BASE}/w500${detail.poster_path}`
          : undefined,
      backdropUrl:
        typeof detail.backdrop_path === 'string' && detail.backdrop_path
          ? `${TMDB_IMAGE_BASE}/w1280${detail.backdrop_path}`
          : undefined,
      trailerYoutubeId,
      trailerName:
        bestVideo && typeof bestVideo.name === 'string' ? bestVideo.name : undefined,
      seasonsCount:
        typeof detail.number_of_seasons === 'number' ? detail.number_of_seasons : undefined,
      episodesCount:
        typeof detail.number_of_episodes === 'number' ? detail.number_of_episodes : undefined,
      status: typeof detail.status === 'string' ? detail.status : undefined,
      tmdbUrl: tmdbId ? `https://www.themoviedb.org/${mediaType}/${tmdbId}` : undefined,
      similarTitles: similarTitles.length > 0 ? similarTitles : undefined,
    };
  }

  private remember(key: string, val: RichMediaMetadata | null): void {
    if (this.cache.size >= 200) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, val);
  }
}
