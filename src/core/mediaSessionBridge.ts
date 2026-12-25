import type { SeriesEpisode, SeriesSeason } from '../shared/types/media';
import type { ActivePlaybackMedia } from './desktopBridge';

export interface MediaSessionMetadataPayload {
  title: string;
  artist: string;
  album: string;
  artwork: MediaImage[];
}

let cachedSilentWavUrl: string | null = null;

/**
 * Builds a minimal 0.5s 8kHz mono 8-bit PCM silent WAV data URL (`data:audio/wav;base64,...`).
 * Used exclusively as an inaudible keepalive while Embedded/External MPV or VLC plays so Windows
 * 10/11 SMTC lock-screen artwork, volume flyout controls, and hardware media keys stay active.
 */
export function createSilentWavDataUrl(): string {
  if (cachedSilentWavUrl) return cachedSilentWavUrl;

  const sampleRate = 8000;
  const numSamples = 4000; // 0.5 seconds
  const dataSize = numSamples; // 8-bit mono = 1 byte/sample
  const totalSize = 44 + dataSize;
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, totalSize - 8, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // Byte rate
  view.setUint16(32, 1, true); // Block align
  view.setUint16(34, 8, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  bytes.fill(128, 44); // 0x80 = exact zero-amplitude silence in unsigned 8-bit PCM

  let base64 = '';
  if (typeof btoa === 'function') {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    base64 = btoa(binary);
  } else if (typeof Buffer !== 'undefined') {
    base64 = Buffer.from(bytes).toString('base64');
  }

  cachedSilentWavUrl = `data:audio/wav;base64,${base64}`;
  return cachedSilentWavUrl;
}

export function inferArtworkMimeType(url: string): string | undefined {
  const clean = String(url || '').split('?')[0].toLowerCase();
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.startsWith('data:image/png')) return 'image/png';
  if (clean.startsWith('data:image/jpeg')) return 'image/jpeg';
  return undefined;
}

export function buildMediaSessionArtwork(
  candidateUrls: Array<string | undefined | null>,
  fallbackUrl?: string
): MediaImage[] {
  const seen = new Set<string>();
  const out: MediaImage[] = [];

  const pushUrl = (raw?: string | null) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed || seen.has(trimmed)) return;
    // Chromium MediaSession rejects file:// MediaImage URIs with console errors; allow http(s), data, blob, and relative dev paths.
    if (!/^(?:https?:\/\/|data:image\/|blob:|\.?\/)/i.test(trimmed)) return;
    seen.add(trimmed);
    const mime = inferArtworkMimeType(trimmed);
    out.push(mime ? { src: trimmed, sizes: '512x512', type: mime } : { src: trimmed, sizes: '512x512' });
  };

  for (const url of candidateUrls) {
    pushUrl(url);
  }
  if (out.length === 0 && fallbackUrl) {
    pushUrl(fallbackUrl);
  }
  return out;
}

export function buildMediaSessionPayload(opts: {
  media: ActivePlaybackMedia;
  nowProgramTitle?: string;
  profileName?: string;
  fallbackArtworkUrl?: string;
}): MediaSessionMetadataPayload {
  const { media, nowProgramTitle, profileName, fallbackArtworkUrl } = opts;

  let artist = media.subtitle || '';
  if (media.kind === 'live' && !media.isArchive) {
    artist = nowProgramTitle
      ? `On Now: ${nowProgramTitle}`
      : media.subtitle || 'Live TV';
  } else if (media.kind === 'series') {
    const epTag =
      media.seasonNum && media.episodeNum
        ? `S${String(media.seasonNum).padStart(2, '0')}E${String(media.episodeNum).padStart(2, '0')}`
        : '';
    artist =
      [media.sourceSeries?.name, epTag, media.currentEpisode?.title]
        .filter(Boolean)
        .join(' · ') ||
      media.subtitle ||
      'Series';
  } else if (!artist) {
    artist = media.kind === 'vod' ? 'Movie' : 'VortixTV';
  }

  const album = profileName ? `VortixTV · ${profileName}` : 'VortixTV';
  const artwork = buildMediaSessionArtwork(
    [
      media.logo,
      media.sourceChannel?.logo,
      media.sourceSeries?.poster,
      media.sourceSeries?.backdrop,
    ],
    fallbackArtworkUrl
  );

  return {
    title: media.title || 'VortixTV',
    artist,
    album,
    artwork,
  };
}

/**
 * Finds the previous (`delta = -1`) or next (`delta = +1`) episode across ordered seasons.
 */
export function findAdjacentSeriesEpisode(
  seasons: SeriesSeason[] | undefined,
  currentEpisode: SeriesEpisode | undefined,
  delta: -1 | 1
): SeriesEpisode | null {
  if (!seasons || seasons.length === 0 || !currentEpisode) return null;
  const flat: SeriesEpisode[] = [];
  for (const season of seasons) {
    for (const ep of season.episodes || []) {
      flat.push(ep);
    }
  }
  const idx = flat.findIndex((e) => e.id === currentEpisode.id);
  if (idx < 0) return null;
  return flat[idx + delta] || null;
}

/**
 * Keeps Windows SMTC alive during Embedded Native MPV / External MPV / VLC playback via a tiny
 * inaudible WAV loop. Automatically stops when Web `<video>` is active or playback stops/pauses.
 */
export class SilentMediaSessionKeepalive {
  private audio: HTMLAudioElement | null = null;
  private active = false;

  public sync(shouldRun: boolean, paused: boolean): void {
    if (typeof Audio === 'undefined') return;
    if (!shouldRun) {
      this.stop();
      return;
    }

    if (!this.audio) {
      const el = new Audio(createSilentWavDataUrl());
      el.loop = true;
      el.volume = 0.01;
      el.preload = 'auto';
      this.audio = el;
    }

    this.active = true;
    if (paused) {
      if (!this.audio.paused) {
        try {
          this.audio.pause();
        } catch {
          // ignore
        }
      }
    } else if (this.audio.paused) {
      void this.audio.play().catch(() => {
        // Autoplay may be deferred until first user gesture
      });
    }
  }

  public stop(): void {
    this.active = false;
    if (!this.audio) return;
    try {
      this.audio.pause();
      this.audio.currentTime = 0;
    } catch {
      // ignore
    }
  }

  public isRunning(): boolean {
    return this.active;
  }

  public dispose(): void {
    this.stop();
    if (this.audio) {
      try {
        this.audio.src = '';
      } catch {
        // ignore
      }
      this.audio = null;
    }
  }
}
