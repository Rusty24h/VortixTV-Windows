import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import type { VodDownloadRecord } from '../../src/shared/types/media';

export interface VodDownloaderOptions {
  userDataDir: string;
  defaultDownloadsDir: string;
  maxConcurrent?: number;
  onStateChange?: (downloads: VodDownloadRecord[]) => void;
}

export interface StartVodDownloadRequest {
  mediaId: string;
  title: string;
  kind: 'vod' | 'series';
  profileId?: string;
  poster?: string;
  proxyUrl: string;
  ext?: string;
  outputDir?: string;
}

interface ActiveDownloadHandle {
  abort: () => void;
}

function sanitizeDownloadName(title: string, ext = 'mp4'): string {
  const cleanBase = String(title || 'Video')
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  const cleanExt = String(ext || 'mp4')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '') || 'mp4';
  return `${cleanBase || 'Video'}.${cleanExt}`;
}

/**
 * Resumable Offline VOD Downloader supporting HTTP Range pause/resume,
 * queued concurrency (default 2), live speed/progress telemetry, and persistence.
 */
export class VodDownloaderService {
  private readonly storePath: string;
  private readonly defaultDir: string;
  private readonly maxConcurrent: number;
  private readonly onStateChange?: (downloads: VodDownloadRecord[]) => void;

  private loadPromise: Promise<void> | null = null;
  private records: VodDownloadRecord[] = [];
  private readonly active = new Map<string, ActiveDownloadHandle>();

  constructor(opts: VodDownloaderOptions) {
    this.storePath = path.join(opts.userDataDir, 'vod-downloads.json');
    this.defaultDir = opts.defaultDownloadsDir;
    this.maxConcurrent = opts.maxConcurrent ?? 2;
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
          const parsed = JSON.parse(raw) as VodDownloadRecord[];
          if (Array.isArray(parsed)) {
            // Any download that was in-flight when app exited comes back paused (resumable!)
            this.records = parsed.map((r) =>
              r.status === 'downloading' ? { ...r, status: 'paused', speedBps: 0 } : r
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

  public async list(): Promise<VodDownloadRecord[]> {
    await this.ensureLoaded();
    return this.records.map((r) => ({ ...r }));
  }

  public async getById(id: string): Promise<VodDownloadRecord | null> {
    await this.ensureLoaded();
    const hit = this.records.find((r) => r.id === id);
    return hit ? { ...hit } : null;
  }

  public async enqueue(req: StartVodDownloadRequest): Promise<VodDownloadRecord> {
    await this.ensureLoaded();
    const outDir = req.outputDir || this.defaultDir;
    await fsp.mkdir(outDir, { recursive: true });

    // If same mediaId already exists & isn't cancelled, resume/return it
    const existing = this.records.find(
      (r) => r.mediaId === req.mediaId && r.status !== 'cancelled'
    );
    if (existing) {
      if (existing.status === 'paused' || existing.status === 'error') {
        existing.proxyUrl = req.proxyUrl;
        existing.status = 'queued';
        existing.error = undefined;
        await this.persist();
        this.emitState();
        this.pumpQueue();
      }
      return { ...existing };
    }

    const now = Date.now();
    const id = `dl_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const fileName = sanitizeDownloadName(req.title, req.ext);
    let filePath = path.join(outDir, fileName);
    if (fs.existsSync(filePath)) {
      const extWithDot = path.extname(fileName);
      const stem = fileName.slice(0, -extWithDot.length);
      filePath = path.join(outDir, `${stem}_${now.toString().slice(-4)}${extWithDot}`);
    }

    const record: VodDownloadRecord = {
      id,
      mediaId: req.mediaId,
      title: req.title,
      kind: req.kind,
      profileId: req.profileId,
      poster: req.poster,
      proxyUrl: req.proxyUrl,
      filePath,
      fileName: path.basename(filePath),
      status: 'queued',
      bytesDownloaded: 0,
      totalBytes: 0,
      speedBps: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.records.unshift(record);
    await this.persist();
    this.emitState();
    this.pumpQueue();
    return { ...record };
  }

  private pumpQueue(): void {
    while (this.active.size < this.maxConcurrent) {
      const next = this.records.find((r) => r.status === 'queued');
      if (!next) break;
      void this.runDownload(next);
    }
  }

  private async runDownload(record: VodDownloadRecord): Promise<void> {
    let aborted = false;
    let currentReq: http.ClientRequest | null = null;
    let fileStream: fs.WriteStream | null = null;

    // Claim slot and transition status SYNCHRONOUSLY before any await so pumpQueue() never loops
    record.status = 'downloading';
    record.speedBps = 0;
    record.error = undefined;
    record.updatedAt = Date.now();

    const handle: ActiveDownloadHandle = {
      abort: () => {
        aborted = true;
        try {
          currentReq?.destroy();
        } catch {
          // ignore
        }
      },
    };
    this.active.set(record.id, handle);

    const partPath = `${record.filePath}.part`;
    let existingBytes = 0;
    try {
      const st = await fsp.stat(partPath);
      existingBytes = st.size;
    } catch {
      existingBytes = 0;
    }
    if (aborted || record.status !== 'downloading') {
      this.active.delete(record.id);
      return;
    }

    record.bytesDownloaded = existingBytes;
    this.emitState();

    let lastEmitAt = Date.now();
    let lastSampleBytes = existingBytes;

    try {
      const parsed = new URL(record.proxyUrl);
      const client = parsed.protocol === 'https:' ? https : http;
      const headers: Record<string, string> = {};
      if (existingBytes > 0) {
        headers.Range = `bytes=${existingBytes}-`;
      }

      await new Promise<void>((resolve, reject) => {
        const req = client.request(
          {
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: `${parsed.pathname}${parsed.search}`,
            method: 'GET',
            headers,
          },
          (res) => {
            const status = res.statusCode || 502;
            if (status >= 400) {
              res.resume();
              reject(new Error(`Download HTTP ${status}`));
              return;
            }

            const supportsRange = status === 206 && existingBytes > 0;
            const startOffset = supportsRange ? existingBytes : 0;
            const contentLength = Number(res.headers['content-length'] || 0);
            if (supportsRange) {
              const cr = String(res.headers['content-range'] || '');
              const totalMatch = cr.match(/\/(\d+)$/);
              record.totalBytes = totalMatch
                ? Number(totalMatch[1])
                : startOffset + contentLength;
            } else {
              record.totalBytes = contentLength;
              record.bytesDownloaded = 0;
              lastSampleBytes = 0;
            }

            fileStream = fs.createWriteStream(partPath, {
              flags: supportsRange ? 'a' : 'w',
            });

            res.on('data', (chunk: Buffer) => {
              if (aborted) {
                res.destroy();
                return;
              }
              record.bytesDownloaded += chunk.length;
              fileStream?.write(chunk);

              const now = Date.now();
              const elapsedMs = now - lastEmitAt;
              if (elapsedMs >= 500) {
                const deltaBytes = record.bytesDownloaded - lastSampleBytes;
                record.speedBps = Math.round((deltaBytes / elapsedMs) * 1000);
                record.updatedAt = now;
                lastEmitAt = now;
                lastSampleBytes = record.bytesDownloaded;
                this.emitState();
              }
            });

            res.on('end', () => {
              fileStream?.end(() => resolve());
            });
            res.on('error', (err) => {
              fileStream?.end(() => {
                if (aborted) resolve();
                else reject(err);
              });
            });
          }
        );

        currentReq = req;
        req.once('error', (err) => {
          if (aborted) resolve();
          else reject(err);
        });
        req.end();
      });

      this.active.delete(record.id);

      if (!aborted && record.status === 'downloading') {
        await fsp.rename(partPath, record.filePath);
        const finalStat = await fsp.stat(record.filePath).catch(() => null);
        if (finalStat) {
          record.bytesDownloaded = finalStat.size;
          if (!record.totalBytes) record.totalBytes = finalStat.size;
        }
        record.status = 'completed';
        record.speedBps = 0;
        record.completedAt = Date.now();
        record.updatedAt = Date.now();
        await this.persist();
        this.emitState();
      }
    } catch (err) {
      this.active.delete(record.id);
      if (!aborted && record.status === 'downloading') {
        record.status = 'error';
        record.speedBps = 0;
        record.error = err instanceof Error ? err.message : String(err);
        record.updatedAt = Date.now();
        await this.persist();
        this.emitState();
      }
    } finally {
      this.pumpQueue();
    }
  }

  public async pause(id: string): Promise<VodDownloadRecord | null> {
    await this.ensureLoaded();
    const rec = this.records.find((r) => r.id === id);
    if (!rec) return null;
    if (rec.status === 'downloading' || rec.status === 'queued') {
      rec.status = 'paused';
      rec.speedBps = 0;
      rec.updatedAt = Date.now();
      this.active.get(id)?.abort();
      this.active.delete(id);
      await this.persist();
      this.emitState();
      this.pumpQueue();
    }
    return { ...rec };
  }

  public async resume(id: string, freshProxyUrl?: string): Promise<VodDownloadRecord | null> {
    await this.ensureLoaded();
    const rec = this.records.find((r) => r.id === id);
    if (!rec) return null;
    if (freshProxyUrl) rec.proxyUrl = freshProxyUrl;
    if (rec.status === 'paused' || rec.status === 'error') {
      rec.status = 'queued';
      rec.error = undefined;
      rec.updatedAt = Date.now();
      await this.persist();
      this.emitState();
      this.pumpQueue();
    }
    return { ...rec };
  }

  public async cancelAndDelete(id: string): Promise<boolean> {
    await this.ensureLoaded();
    const rec = this.records.find((r) => r.id === id);
    if (!rec) return false;
    rec.status = 'cancelled';
    this.active.get(id)?.abort();
    this.active.delete(id);
    this.records = this.records.filter((r) => r.id !== id);
    await fsp.unlink(`${rec.filePath}.part`).catch(() => undefined);
    await fsp.unlink(rec.filePath).catch(() => undefined);
    await this.persist();
    this.emitState();
    this.pumpQueue();
    return true;
  }

  public async pauseAll(): Promise<void> {
    const ids = Array.from(this.active.keys());
    await Promise.allSettled(ids.map((id) => this.pause(id)));
  }
}
