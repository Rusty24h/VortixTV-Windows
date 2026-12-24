import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DvrRecorderService } from '../electron/services/dvrRecorder';
import { LocalProxyService } from '../electron/services/localProxy';
import { VodDownloaderService } from '../electron/services/vodDownloader';

const tempDirs: string[] = [];
const servers: http.Server[] = [];
const proxies: LocalProxyService[] = [];

function startHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<string> {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    servers.push(srv);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

afterEach(async () => {
  while (proxies.length > 0) {
    await proxies.pop()!.stop().catch(() => undefined);
  }
  while (servers.length > 0) {
    const srv = servers.pop()!;
    srv.closeAllConnections?.();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Power Desktop Features — DVR Recorder (.ts), Offline VOD Downloader & Local-File Range Proxy', () => {
  it('captures live MPEG-TS and live HLS streams to .ts files cleanly and supports stop/delete', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-dvr-'));
    tempDirs.push(dir);
    const outDir = path.join(dir, 'recordings');

    const segA = Buffer.alloc(188 * 10, 0x47);
    const segB = Buffer.alloc(188 * 12, 0x48);

    const baseUrl = await startHttpServer((req, res) => {
      if (req.url === '/live.ts') {
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        const interval = setInterval(() => {
          if (res.writableEnded || res.destroyed) {
            clearInterval(interval);
            return;
          }
          res.write(segA);
        }, 40);
        req.once('close', () => clearInterval(interval));
        return;
      }
      if (req.url === '/live.m3u8') {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\n/seg1.ts\n#EXTINF:2.0,\n/seg2.ts\n#EXT-X-ENDLIST\n');
        return;
      }
      if (req.url === '/seg1.ts') {
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        res.end(segA);
        return;
      }
      if (req.url === '/seg2.ts') {
        res.writeHead(200, { 'Content-Type': 'video/mp2t' });
        res.end(segB);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const dvr = new DvrRecorderService({
      userDataDir: dir,
      defaultRecordingsDir: outDir,
    });

    // 1. Continuous TS capture -> stop -> verify file size
    const recTs = await dvr.start({
      channelId: 'ch_ts',
      channelName: 'Sports 4K',
      proxyUrl: `${baseUrl}/live.ts`,
    });
    await new Promise((r) => setTimeout(r, 220));
    const stopped = await dvr.stop(recTs.id);
    expect(stopped?.status).toBe('stopped');
    expect((stopped?.bytesWritten || 0) >= segA.length * 2).toBe(true);
    const statTs = await fs.stat(recTs.filePath);
    expect(statTs.size).toBe(stopped?.bytesWritten);

    // 2. HLS segment concatenation capture -> auto-completes on #EXT-X-ENDLIST
    const recHls = await dvr.start({
      channelId: 'ch_hls',
      channelName: 'News HLS',
      proxyUrl: `${baseUrl}/live.m3u8`,
    });
    await new Promise((r) => setTimeout(r, 350));
    const hlsDone = await dvr.getById(recHls.id);
    expect(hlsDone?.status).toBe('completed');
    expect(hlsDone?.bytesWritten).toBe(segA.length + segB.length);

    // 3. Delete removes file from disk and list
    expect(await dvr.delete(recTs.id)).toBe(true);
    await expect(fs.stat(recTs.filePath)).rejects.toThrow();
    expect((await dvr.list()).map((r) => r.id)).toEqual([recHls.id]);
  });

  it('downloads VOD files with HTTP Range pause/resume and streams completed files via LocalProxy /local-file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-dl-'));
    tempDirs.push(dir);
    const dlDir = path.join(dir, 'downloads');

    const payload = Buffer.alloc(64 * 1024);
    for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251;

    let sawRangeRequest = false;
    const baseUrl = await startHttpServer((req, res) => {
      if (req.url === '/movie.mp4') {
        const range = req.headers.range;
        if (range && range.startsWith('bytes=')) {
          sawRangeRequest = true;
          const start = parseInt(range.slice(6).split('-')[0], 10);
          const slice = payload.subarray(start);
          res.writeHead(206, {
            'Content-Type': 'video/mp4',
            'Content-Length': slice.length,
            'Content-Range': `bytes ${start}-${payload.length - 1}/${payload.length}`,
            'Accept-Ranges': 'bytes',
          });
          res.end(slice);
          return;
        }
        // Throttle initial full download slightly so pause mid-flight is deterministic
        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': payload.length,
          'Accept-Ranges': 'bytes',
        });
        let offset = 0;
        const step = 8192;
        const iv = setInterval(() => {
          if (res.writableEnded || res.destroyed) {
            clearInterval(iv);
            return;
          }
          const chunk = payload.subarray(offset, offset + step);
          offset += step;
          res.write(chunk);
          if (offset >= payload.length) {
            clearInterval(iv);
            res.end();
          }
        }, 40);
        req.once('close', () => clearInterval(iv));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const downloader = new VodDownloaderService({
      userDataDir: dir,
      defaultDownloadsDir: dlDir,
    });

    const rec = await downloader.enqueue({
      mediaId: 'vod_1',
      title: 'Test Movie (2026)',
      kind: 'vod',
      proxyUrl: `${baseUrl}/movie.mp4`,
      ext: 'mp4',
    });

    // Let ~16KB download, then pause
    await new Promise((r) => setTimeout(r, 110));
    const paused = await downloader.pause(rec.id);
    expect(paused?.status).toBe('paused');
    expect((paused?.bytesDownloaded || 0) > 0).toBe(true);
    expect((paused?.bytesDownloaded || 0) < payload.length).toBe(true);

    // Resume via HTTP Range: bytes=<offset>-
    await downloader.resume(rec.id);
    const deadline = Date.now() + 4000;
    let finalRec = await downloader.getById(rec.id);
    while (finalRec?.status !== 'completed' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      finalRec = await downloader.getById(rec.id);
    }

    expect(sawRangeRequest).toBe(true);
    expect(finalRec?.status).toBe('completed');
    expect(finalRec?.bytesDownloaded).toBe(payload.length);

    const diskBytes = await fs.readFile(finalRec!.filePath);
    expect(diskBytes.equals(payload)).toBe(true);

    // Verify LocalProxy /local-file streams registered offline file with 206 Range + rejects unregistered IDs
    const proxy = new LocalProxyService({ allowLoopbackUpstream: true });
    proxies.push(proxy);
    await proxy.start();

    const playUrl = proxy.registerLocalFile(finalRec!.id, finalRec!.filePath);
    const rangeRes = await fetch(playUrl, { headers: { Range: 'bytes=100-199' } });
    expect(rangeRes.status).toBe(206);
    const rangeBuf = Buffer.from(await rangeRes.arrayBuffer());
    expect(rangeBuf.length).toBe(100);
    expect(rangeBuf.equals(payload.subarray(100, 200))).toBe(true);

    // Unregistered ID returns 404
    const badUrl = playUrl.replace(finalRec!.id, 'unregistered_id');
    const badRes = await fetch(badUrl);
    expect(badRes.status).toBe(404);
  });
});
