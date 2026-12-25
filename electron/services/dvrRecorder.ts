import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { DvrRecordingRecord } from '../../src/shared/types/media';

export interface DvrRecorderOptions {
  userDataDir: string;
  defaultRecordingsDir: string;
  onStateChange?: (recordings: DvrRecordingRecord[]) => void;
}

export interface StartRecordingRequest {
  channelId: string;
  channelName: string;
  profileId?: string;
  proxyUrl: string;
  outputDir?: string;
  durationLimitSec?: number;
}

interface ActiveCapture {
  record: DvrRecordingRecord;
  stop: (reason: 'stopped' | 'completed' | 'error', errMsg?: string) => Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
}

function sanitizeFileSegment(name: string): string {
  const cleaned = String(name || 'Recording')
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'Recording';
}

function formatTimestampForFile(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function fetchBufferSimple(targetUrl: string, signal?: AbortSignal): Promise<{ status: number; contentType: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        timeout: 15000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer | string) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () =>
          resolve({
            status: res.statusCode || 502,
            contentType: String(res.headers['content-type'] || ''),
            body: Buffer.concat(chunks),
          })
        );
        res.on('error', reject);
      }
    );
    const onAbort = () => req.destroy(new Error('Aborted'));
    if (signal) {
      if (signal.aborted) {
        req.destroy(new Error('Aborted'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    req.once('timeout', () => req.destroy(new Error('Timed out')));
    req.once('error', reject);
    req.once('close', () => signal?.removeEventListener('abort', onAbort));
    req.end();
  });
}

/**
 * Pure pass-through Live DVR Recorder writing raw MPEG-TS (.ts) streams directly to disk
 * (supports both continuous TS streams and live HLS .m3u8 segment concatenation, zero FFmpeg).
 */
export class DvrRecorderService {
  private readonly storePath: string;
  private readonly defaultDir: string;
  private readonly onStateChange?: (recordings: DvrRecordingRecord[]) => void;

  private loadPromise: Promise<void> | null = null;
  private records: DvrRecordingRecord[] = [];
  private readonly active = new Map<string, ActiveCapture>();

  constructor(opts: DvrRecorderOptions) {
    this.storePath = path.join(opts.userDataDir, 'dvr-recordings.json');
    this.defaultDir = opts.defaultRecordingsDir;
    this.onStateChange = opts.onStateChange;
  }

  public getActiveCount(): number {
    return this.active.size;
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = await fsp.readFile(this.storePath, 'utf8');
          const parsed = JSON.parse(raw) as DvrRecordingRecord[];
          if (Array.isArray(parsed)) {
            // Any recording left in 'recording' state from an abrupt crash becomes 'stopped'
            this.records = parsed.map((r) =>
              r.status === 'recording' ? { ...r, status: 'stopped', endedAt: r.endedAt || Date.now() } : r
            );
          }
        } catch {
          this.records = [];
        }
      })();
    }
    return this.loadPromise;
  }

  private async persist(): Promise<void> {
    await fsp.mkdir(path.dirname(this.storePath), { recursive: true });
    const tmp = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.records, null, 2), 'utf8');
    await fsp.rename(tmp, this.storePath);
  }

  private emitState(): void {
    this.onStateChange?.(this.records.map((r) => ({ ...r })));
  }

  public getDefaultDirectory(): string {
    return this.defaultDir;
  }

  public async list(): Promise<DvrRecordingRecord[]> {
    await this.ensureLoaded();
    return this.records.map((r) => ({ ...r }));
  }

  public async getById(id: string): Promise<DvrRecordingRecord | null> {
    await this.ensureLoaded();
    const hit = this.records.find((r) => r.id === id);
    return hit ? { ...hit } : null;
  }

  public async start(req: StartRecordingRequest): Promise<DvrRecordingRecord> {
    await this.ensureLoaded();
    const outDir = req.outputDir || this.defaultDir;
    await fsp.mkdir(outDir, { recursive: true });

    const startedAt = Date.now();
    const id = `dvr_${startedAt}_${Math.random().toString(36).slice(2, 7)}`;
    const fileName = `${sanitizeFileSegment(req.channelName)}_${formatTimestampForFile(startedAt)}.ts`;
    const filePath = path.join(outDir, fileName);

    const record: DvrRecordingRecord = {
      id,
      channelId: req.channelId,
      channelName: req.channelName,
      profileId: req.profileId,
      filePath,
      fileName,
      status: 'recording',
      startedAt,
      bytesWritten: 0,
      durationLimitSec: req.durationLimitSec,
    };

    this.records.unshift(record);
    await this.persist();
    this.emitState();

    const fileStream = fs.createWriteStream(filePath);
    const ac = new AbortController();
    let stopped = false;
    let currentReq: http.ClientRequest | null = null;
    let progressTick: ReturnType<typeof setInterval> | null = null;
    let isFmp4Capture = false;

    const finish = async (reason: 'stopped' | 'completed' | 'error', errMsg?: string) => {
      if (stopped) return;
      stopped = true;
      ac.abort();
      if (progressTick) {
        clearInterval(progressTick);
        progressTick = null;
      }
      const act = this.active.get(id);
      if (act?.timer) clearTimeout(act.timer);
      this.active.delete(id);

      try {
        currentReq?.destroy();
      } catch {
        // ignore
      }
      await new Promise<void>((resolve) => {
        fileStream.end(() => resolve());
      });

      if (isFmp4Capture && record.filePath.endsWith('.ts')) {
        const mp4Path = record.filePath.replace(/\.ts$/i, '.mp4');
        try {
          await fsp.rename(record.filePath, mp4Path);
          record.filePath = mp4Path;
          record.fileName = path.basename(mp4Path);
        } catch {
          // keep original path if rename fails
        }
      }

      record.status = reason;
      record.endedAt = Date.now();
      if (errMsg) record.error = errMsg;
      try {
        const st = await fsp.stat(record.filePath);
        record.bytesWritten = st.size;
      } catch {
        // keep tracked byte count
      }
      await this.persist();
      this.emitState();
    };

    const capture: ActiveCapture = { record, stop: finish };
    if (req.durationLimitSec && req.durationLimitSec > 0) {
      capture.timer = setTimeout(() => {
        void finish('completed');
      }, req.durationLimitSec * 1000);
    }
    this.active.set(id, capture);

    progressTick = setInterval(() => {
      if (!stopped) this.emitState();
    }, 1000);

    // Kick off non-blocking capture via loopback proxy URL
    void this.runCaptureLoop(
      req.proxyUrl,
      fileStream,
      record,
      ac.signal,
      (r) => {
        currentReq = r;
      },
      () => {
        isFmp4Capture = true;
      }
    ).then(
      () => void finish('completed'),
      (err) => {
        if (!stopped) {
          void finish('error', err instanceof Error ? err.message : String(err));
        }
      }
    );

    return { ...record };
  }

  private async runCaptureLoop(
    proxyUrl: string,
    fileStream: fs.WriteStream,
    record: DvrRecordingRecord,
    signal: AbortSignal,
    setReq: (r: http.ClientRequest | null) => void,
    markFmp4: () => void
  ): Promise<void> {
    const parsed = new URL(proxyUrl);
    const client = parsed.protocol === 'https:' ? https : http;

    // Open initial request; if upstream responds with an HLS playlist (#EXTM3U), switch to HLS segment recorder
    const initialMode = await new Promise<'streamed' | { hlsPlaylist: string }>((resolve, reject) => {
      const req = client.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: 'GET',
        },
        (res) => {
          const status = res.statusCode || 502;
          if (status >= 400) {
            res.resume();
            reject(new Error(`Stream HTTP ${status}`));
            return;
          }
          const ct = String(res.headers['content-type'] || '').toLowerCase();
          const looksHls =
            ct.includes('mpegurl') ||
            ct.includes('x-mpegurl') ||
            /\.m3u8(?:$|[?&])/i.test(proxyUrl);

          if (looksHls) {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer | string) =>
              chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
            );
            res.on('end', () => resolve({ hlsPlaylist: Buffer.concat(chunks).toString('utf8') }));
            res.on('error', reject);
            return;
          }

          // Continuous MPEG-TS pass-through capture
          res.on('data', (chunk: Buffer) => {
            if (signal.aborted) {
              res.destroy();
              return;
            }
            record.bytesWritten += chunk.length;
            fileStream.write(chunk);
          });
          res.on('end', () => resolve('streamed'));
          res.on('error', (err) => {
            if (signal.aborted) resolve('streamed');
            else reject(err);
          });
        }
      );
      setReq(req);
      const onAbort = () => req.destroy();
      signal.addEventListener('abort', onAbort, { once: true });
      req.once('error', (err) => {
        if (signal.aborted) resolve('streamed');
        else reject(err);
      });
      req.end();
    });

    if (initialMode === 'streamed' || signal.aborted) {
      return;
    }

    // HLS Live Segment Concatenation Loop (zero FFmpeg — raw TS segments append cleanly)
    let activeMediaPlaylistUrl = proxyUrl;
    let playlistText = initialMode.hlsPlaylist;
    const seenSegments = new Set<string>();

    // If master playlist, pick highest-bandwidth variant playlist
    if (playlistText.includes('#EXT-X-STREAM-INF')) {
      const lines = playlistText.split(/\r?\n/).map((l) => l.trim());
      let bestBw = -1;
      let bestUrl = '';
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
          const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
          const bw = bwMatch ? Number(bwMatch[1]) : 0;
          const nextUri = lines[i + 1];
          if (nextUri && !nextUri.startsWith('#') && bw >= bestBw) {
            bestBw = bw;
            bestUrl = new URL(nextUri, activeMediaPlaylistUrl).toString();
          }
        }
      }
      if (bestUrl) {
        activeMediaPlaylistUrl = bestUrl;
        const variantRes = await fetchBufferSimple(activeMediaPlaylistUrl, signal);
        playlistText = variantRes.body.toString('utf8');
      }
    }

    let wroteInitMap = false;

    while (!signal.aborted) {
      const lines = playlistText.split(/\r?\n/).map((l) => l.trim());
      let targetDurationSec = 4;
      let initMapUrl = '';
      const segments: string[] = [];
      for (const line of lines) {
        if (line.startsWith('#EXT-X-TARGETDURATION:')) {
          const td = Number(line.split(':')[1]);
          if (Number.isFinite(td) && td > 0) targetDurationSec = td;
        } else if (line.startsWith('#EXT-X-MAP:')) {
          const uriMatch = line.match(/URI="([^"]+)"/i);
          if (uriMatch?.[1]) {
            try {
              initMapUrl = new URL(uriMatch[1], activeMediaPlaylistUrl).toString();
            } catch {
              // ignore
            }
          }
        } else if (line && !line.startsWith('#')) {
          try {
            segments.push(new URL(line, activeMediaPlaylistUrl).toString());
          } catch {
            // skip malformed URI
          }
        }
      }

      // For CMAF/fMP4 HLS streams, prepend the #EXT-X-MAP init segment (ftyp+moov) once before media fragments
      if (initMapUrl && !wroteInitMap) {
        try {
          const initRes = await fetchBufferSimple(initMapUrl, signal);
          if (initRes.status >= 200 && initRes.status < 300 && initRes.body.length > 0) {
            wroteInitMap = true;
            markFmp4();
            record.bytesWritten += initRes.body.length;
            fileStream.write(initRes.body);
          }
        } catch {
          if (signal.aborted) return;
        }
      }

      for (const segUrl of segments) {
        if (signal.aborted) return;
        if (seenSegments.has(segUrl)) continue;
        seenSegments.add(segUrl);
        if (seenSegments.size > 400) {
          const first = seenSegments.values().next().value;
          if (first) seenSegments.delete(first);
        }
        try {
          const segRes = await fetchBufferSimple(segUrl, signal);
          if (segRes.status >= 200 && segRes.status < 300 && segRes.body.length > 0) {
            record.bytesWritten += segRes.body.length;
            fileStream.write(segRes.body);
          }
        } catch {
          if (signal.aborted) return;
        }
      }

      if (playlistText.includes('#EXT-X-ENDLIST')) {
        return;
      }

      await new Promise<void>((resolve) => {
        const waitMs = Math.max(1500, Math.min(6000, Math.round(targetDurationSec * 500)));
        const t = setTimeout(resolve, waitMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true }
        );
      });

      if (signal.aborted) return;
      const nextPlaylist = await fetchBufferSimple(activeMediaPlaylistUrl, signal);
      if (nextPlaylist.status >= 400) {
        throw new Error(`HLS playlist HTTP ${nextPlaylist.status}`);
      }
      playlistText = nextPlaylist.body.toString('utf8');
    }
  }

  public async stop(id: string): Promise<DvrRecordingRecord | null> {
    await this.ensureLoaded();
    const act = this.active.get(id);
    if (act) {
      await act.stop('stopped');
    }
    return this.getById(id);
  }

  public async delete(id: string): Promise<boolean> {
    await this.ensureLoaded();
    const act = this.active.get(id);
    if (act) {
      await act.stop('stopped');
    }
    const target = this.records.find((r) => r.id === id);
    if (!target) return false;
    this.records = this.records.filter((r) => r.id !== id);
    await fsp.unlink(target.filePath).catch(() => undefined);
    await this.persist();
    this.emitState();
    return true;
  }

  public async stopAll(): Promise<void> {
    const activeIds = Array.from(this.active.keys());
    await Promise.allSettled(activeIds.map((id) => this.stop(id)));
  }
}
