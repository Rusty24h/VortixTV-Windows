import http from 'node:http';
import https from 'node:https';
import type {
  TraktDeviceAuthPollResult,
  TraktDeviceAuthStart,
} from '../../src/shared/types/media';
import { cleanMediaTitleForTmdb } from './tmdbService';

const DEFAULT_TRAKT_BASE = 'https://api.trakt.tv';

export interface TraktServiceOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export interface TraktCredentials {
  clientId: string;
  clientSecret?: string;
  accessToken?: string;
}

export interface TraktMediaRef {
  kind: 'vod' | 'series';
  title: string;
  year?: string;
  tmdbId?: number;
  imdbId?: string;
  seasonNum?: number;
  episodeNum?: number;
}

export class TraktService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts: TraktServiceOptions = {}) {
    this.baseUrl = (opts.baseUrl || DEFAULT_TRAKT_BASE).replace(/\/+$/, '');
    this.timeoutMs = opts.timeoutMs ?? 12000;
  }

  private async request(
    method: 'GET' | 'POST',
    endpointPath: string,
    creds: TraktCredentials,
    body?: Record<string, unknown>
  ): Promise<{ status: number; data: Record<string, unknown> | null }> {
    const cleanClientId = String(creds.clientId || '').trim();
    if (!cleanClientId) {
      throw new Error('Trakt Client ID is required');
    }

    const fullUrl = `${this.baseUrl}${endpointPath}`;
    const parsed = new URL(fullUrl);
    const client = parsed.protocol === 'https:' ? https : http;
    const payload = body ? JSON.stringify(body) : undefined;

    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'trakt-api-version': '2',
        'trakt-api-key': cleanClientId,
        'User-Agent': 'VortixTV/1.0 (Windows x64)',
      };
      if (creds.accessToken) {
        headers.Authorization = `Bearer ${creds.accessToken}`;
      }
      if (payload) {
        headers['Content-Length'] = String(Buffer.byteLength(payload));
      }

      const req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers,
          timeout: this.timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer | string) =>
            chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
          );
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8').trim();
            let data: Record<string, unknown> | null = null;
            if (text) {
              try {
                data = JSON.parse(text) as Record<string, unknown>;
              } catch {
                data = null;
              }
            }
            resolve({ status: res.statusCode || 502, data });
          });
          res.on('error', reject);
        }
      );
      req.once('timeout', () => req.destroy(new Error('Trakt request timed out')));
      req.once('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  public async startDeviceAuth(clientId: string): Promise<TraktDeviceAuthStart> {
    const { status, data } = await this.request('POST', '/oauth/device/code', { clientId }, {
      client_id: clientId.trim(),
    });
    if (status >= 400 || !data || !data.device_code || !data.user_code) {
      throw new Error(`Trakt device auth failed (HTTP ${status})`);
    }
    return {
      deviceCode: String(data.device_code),
      userCode: String(data.user_code),
      verificationUrl: String(data.verification_url || 'https://trakt.tv/activate'),
      expiresIn: Number(data.expires_in) || 600,
      interval: Number(data.interval) || 5,
    };
  }

  public async pollDeviceAuth(
    clientId: string,
    clientSecret: string | undefined,
    deviceCode: string
  ): Promise<
    TraktDeviceAuthPollResult & {
      accessToken?: string;
      refreshToken?: string;
    }
  > {
    const cleanSecret = String(clientSecret || '').trim();
    const tokenBody: Record<string, unknown> = {
      code: deviceCode,
      client_id: clientId.trim(),
    };
    // New Trakt developer apps use PKCE and are not issued a client_secret;
    // omitting client_secret completely is required for those apps.
    if (cleanSecret) {
      tokenBody.client_secret = cleanSecret;
    }
    const { status, data } = await this.request(
      'POST',
      '/oauth/device/token',
      { clientId },
      tokenBody
    );

    if (status === 400) return { status: 'pending' };
    if (status === 429) return { status: 'slow_down' };
    if (status === 410 || status === 404) return { status: 'expired', error: 'Code expired.' };
    if (status === 418) return { status: 'denied', error: 'Authorization denied.' };
    if (status !== 200 || !data?.access_token) {
      return { status: 'error', error: `Trakt auth HTTP ${status}` };
    }

    const accessToken = String(data.access_token);
    const refreshToken = data.refresh_token ? String(data.refresh_token) : undefined;
    let username = 'Trakt User';
    try {
      const profileRes = await this.request('GET', '/users/settings', { clientId, accessToken });
      const userObj = (profileRes.data?.user || {}) as Record<string, unknown>;
      if (typeof userObj.username === 'string' && userObj.username) {
        username = userObj.username;
      }
    } catch {
      // keep default label
    }

    return {
      status: 'authorized',
      username,
      accessToken,
      refreshToken,
    };
  }

  private buildTraktMediaPayload(media: TraktMediaRef): Record<string, unknown> {
    const cleaned = cleanMediaTitleForTmdb(media.title);
    const yearNum = Number(media.year || cleaned.year) || undefined;
    const ids: Record<string, string | number> = {};
    if (media.tmdbId && media.tmdbId > 0) ids.tmdb = media.tmdbId;
    if (media.imdbId) ids.imdb = media.imdbId;

    if (media.kind === 'series' && media.seasonNum && media.episodeNum) {
      return {
        show: {
          title: cleaned.title,
          ...(yearNum ? { year: yearNum } : {}),
          ...(Object.keys(ids).length > 0 ? { ids } : {}),
        },
        episode: {
          season: media.seasonNum,
          number: media.episodeNum,
        },
      };
    }

    return {
      movie: {
        title: cleaned.title,
        ...(yearNum ? { year: yearNum } : {}),
        ...(Object.keys(ids).length > 0 ? { ids } : {}),
      },
    };
  }

  public async scrobble(
    creds: TraktCredentials,
    action: 'start' | 'pause' | 'stop',
    media: TraktMediaRef,
    progressPct: number
  ): Promise<{ ok: boolean; status: number }> {
    if (!creds.clientId || !creds.accessToken) {
      return { ok: false, status: 401 };
    }
    const clamped = Math.max(0, Math.min(100, Math.round(progressPct * 10) / 10));
    const body = {
      ...this.buildTraktMediaPayload(media),
      progress: clamped,
      app_version: '1.1.1',
    };
    const { status } = await this.request('POST', `/scrobble/${action}`, creds, body);
    return { ok: status >= 200 && status < 300, status };
  }

  public async markWatched(
    creds: TraktCredentials,
    media: TraktMediaRef
  ): Promise<{ ok: boolean; status: number }> {
    if (!creds.clientId || !creds.accessToken) {
      return { ok: false, status: 401 };
    }
    const payload = this.buildTraktMediaPayload(media);
    const body: Record<string, unknown> =
      'movie' in payload
        ? { movies: [payload.movie] }
        : {
            shows: [
              {
                ...(payload.show as Record<string, unknown>),
                seasons: [
                  {
                    number: (payload.episode as Record<string, unknown>).season,
                    episodes: [{ number: (payload.episode as Record<string, unknown>).number }],
                  },
                ],
              },
            ],
          };
    const { status } = await this.request('POST', '/sync/history', creds, body);
    return { ok: status >= 200 && status < 300, status };
  }

  public async addToWatchlist(
    creds: TraktCredentials,
    media: TraktMediaRef
  ): Promise<{ ok: boolean; status: number }> {
    if (!creds.clientId || !creds.accessToken) {
      return { ok: false, status: 401 };
    }
    const cleaned = cleanMediaTitleForTmdb(media.title);
    const yearNum = Number(media.year || cleaned.year) || undefined;
    const ids: Record<string, string | number> = {};
    if (media.tmdbId && media.tmdbId > 0) ids.tmdb = media.tmdbId;
    if (media.imdbId) ids.imdb = media.imdbId;

    const itemObj = {
      title: cleaned.title,
      ...(yearNum ? { year: yearNum } : {}),
      ...(Object.keys(ids).length > 0 ? { ids } : {}),
    };
    const body = media.kind === 'series' ? { shows: [itemObj] } : { movies: [itemObj] };
    const { status } = await this.request('POST', '/sync/watchlist', creds, body);
    return { ok: status >= 200 && status < 300, status };
  }
}
