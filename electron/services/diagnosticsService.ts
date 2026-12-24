import type {
  ChannelProbeResult,
  FavoriteEntry,
  SpeedTestResult,
} from '../../src/shared/types/profile';

const DEFAULT_SPEED_TEST_URL = 'https://speed.cloudflare.com/__down?bytes=6000000';

function escapeM3uAttr(value?: string): string {
  return String(value || '')
    .replace(/[\r\n"]+/g, ' ')
    .trim();
}

/**
 * Exports Favorite Live Channels / VOD entries into a clean standard `#EXTM3U` playlist file.
 */
export function buildFavoritesM3u(favorites: FavoriteEntry[]): string {
  const lines: string[] = ['#EXTM3U'];
  for (const fav of favorites) {
    const item = fav.item;
    const url = String(item?.cmd || '').trim();
    if (!item || !url || !/^https?:\/\//i.test(url)) continue;
    const tvgId = escapeM3uAttr(item.epgChannelId || item.id);
    const tvgName = escapeM3uAttr(item.tvgName || item.name);
    const logo = escapeM3uAttr(item.logo || item.poster);
    const group = escapeM3uAttr(
      item.categoryName || (fav.kind === 'live' ? 'Favorites Live' : 'Favorites VOD')
    );
    const displayName = escapeM3uAttr(item.name) || 'Untitled';
    lines.push(
      `#EXTINF:-1 tvg-id="${tvgId}" tvg-name="${tvgName}" tvg-logo="${logo}" group-title="${group}",${displayName}`
    );
    lines.push(url);
  }
  return `${lines.join('\n')}\n`;
}

export function classifySpeedTier(mbps: number): {
  tier: SpeedTestResult['tier'];
  recommendedBuffer: string;
} {
  if (mbps >= 25) {
    return {
      tier: '4K UHD Ready',
      recommendedBuffer: 'Auto / Low Latency (4K HEVC & 50fps RAW streams supported)',
    };
  }
  if (mbps >= 10) {
    return {
      tier: '1080p HD Ready',
      recommendedBuffer: 'Standard Buffer (1080p FHD & Multi-View 2x2 ready)',
    };
  }
  if (mbps >= 4) {
    return {
      tier: '720p SD Ready',
      recommendedBuffer: 'HLS (.m3u8) recommended for smoother adaptive playback',
    };
  }
  return {
    tier: 'Slow Connection',
    recommendedBuffer: 'Use HLS (.m3u8) or External MPV with larger network cache',
  };
}

/**
 * Benchmarks download throughput & TTFB latency against a test endpoint (or user portal URL).
 */
export async function runNetworkSpeedTest(
  targetUrl?: string,
  opts?: { maxBytes?: number; timeoutMs?: number }
): Promise<SpeedTestResult> {
  const url =
    targetUrl && /^https?:\/\//i.test(targetUrl.trim())
      ? targetUrl.trim()
      : DEFAULT_SPEED_TEST_URL;
  const maxBytes = Math.max(256 * 1024, opts?.maxBytes ?? 6_000_000);
  const timeoutMs = Math.max(2000, opts?.timeoutMs ?? 12_000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  let ttfb = 0;
  let bytes = 0;

  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'VortixTV-Windows/1.0 SpeedTest',
      },
    });
    ttfb = Math.max(1, Date.now() - t0);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const reader = res.body?.getReader();
    const dlStart = Date.now();
    if (reader) {
      while (bytes < maxBytes) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value?.byteLength || 0;
      }
      await reader.cancel().catch(() => undefined);
    } else {
      const buf = await res.arrayBuffer();
      bytes = buf.byteLength;
    }

    const elapsedMs = Math.max(1, Date.now() - dlStart);
    const mbps = Math.round(((bytes * 8) / (elapsedMs / 1000) / 1_000_000) * 100) / 100;
    const { tier, recommendedBuffer } = classifySpeedTier(mbps);
    return {
      mbps,
      latencyMs: ttfb,
      bytesDownloaded: bytes,
      elapsedMs,
      tier,
      recommendedBuffer,
      testedUrl: url,
    };
  } catch (err) {
    const elapsedMs = Math.max(1, Date.now() - t0);
    return {
      mbps: 0,
      latencyMs: ttfb || elapsedMs,
      bytesDownloaded: bytes,
      elapsedMs,
      tier: 'Slow Connection',
      recommendedBuffer: 'Unable to complete speed benchmark — check internet or firewall.',
      testedUrl: url,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes a single IPTV stream URL with an aborted GET to verify HTTP availability & latency
 * without downloading the whole stream.
 */
export async function probeChannelStream(
  channelId: string,
  url: string,
  opts?: { timeoutMs?: number; userAgent?: string; referer?: string }
): Promise<ChannelProbeResult> {
  const cleanUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    return {
      channelId,
      ok: false,
      status: 0,
      latencyMs: 0,
      error: 'Non-HTTP stream command (resolve via portal first)',
    };
  }
  const timeoutMs = Math.max(1000, Math.min(10_000, opts?.timeoutMs ?? 4500));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();

  try {
    const headers: Record<string, string> = {
      'User-Agent': opts?.userAgent || 'VortixTV-Windows/1.0',
    };
    if (opts?.referer) headers.Referer = opts.referer;

    const res = await fetch(cleanUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: ctrl.signal,
      headers,
    });
    const latencyMs = Math.max(1, Date.now() - t0);
    // Cancel body immediately after status headers arrive
    await res.body?.cancel().catch(() => undefined);
    const ok = res.status >= 200 && res.status < 400;
    return {
      channelId,
      ok,
      status: res.status,
      latencyMs,
      error: ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      channelId,
      ok: false,
      status: 0,
      latencyMs: Math.max(1, Date.now() - t0),
      error: err instanceof Error && err.name === 'AbortError' ? 'Timeout' : String(err instanceof Error ? err.message : err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeChannelsBatch(
  channels: Array<{ id: string; url: string; userAgent?: string; referer?: string }>,
  opts?: { timeoutMs?: number; concurrency?: number }
): Promise<ChannelProbeResult[]> {
  const capped = channels.slice(0, 40);
  const concurrency = Math.max(1, Math.min(8, opts?.concurrency ?? 6));
  const results: ChannelProbeResult[] = new Array(capped.length);
  let cursor = 0;

  const workers = Array.from({ length: Math.min(concurrency, capped.length) }, async () => {
    while (cursor < capped.length) {
      const idx = cursor++;
      const ch = capped[idx];
      results[idx] = await probeChannelStream(ch.id, ch.url, {
        timeoutMs: opts?.timeoutMs,
        userAgent: ch.userAgent,
        referer: ch.referer,
      });
    }
  });
  await Promise.all(workers);
  return results;
}
