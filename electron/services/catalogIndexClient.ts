import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  CatalogCategory,
  CatalogItem,
  CatalogKind,
} from '../../src/shared/types/media';
import type {
  CatalogPageRequest,
  CatalogPageResponse,
  CatalogSearchRequest,
  CatalogSearchResponse,
  CatalogStatsResponse,
} from '../../src/shared/types/ipc';
import type { CatalogWorkerMessage, CatalogWorkerReply } from './catalogWorker';

export interface ResolveCatalogWorkerPathInput {
  isPackaged: boolean;
  appPath?: string;
  resourcesPath?: string;
  currentDir?: string;
  fileExists?: (candidatePath: string) => boolean;
}

/**
 * Resolves the compiled catalogWorker.js safely for both unpackaged dev/test runs
 * and packaged Electron ASAR builds (pointing into app.asar.unpacked).
 */
export function resolveCatalogWorkerPath(input: ResolveCatalogWorkerPathInput): string {
  const exists = input.fileExists ?? ((p: string) => fs.existsSync(p));
  const currentDir = input.currentDir ?? __dirname;

  if (input.isPackaged) {
    const candidates: string[] = [];
    if (currentDir && /app\.asar(?=[\\/]|$)/i.test(currentDir)) {
      const unpackedDir = currentDir.replace(/app\.asar(?=[\\/]|$)/i, 'app.asar.unpacked');
      candidates.push(path.join(unpackedDir, 'catalogWorker.js'));
    }
    if (input.appPath) {
      const unpackedApp = /app\.asar(?=[\\/]|$)/i.test(input.appPath)
        ? input.appPath.replace(/app\.asar(?=[\\/]|$)/i, 'app.asar.unpacked')
        : path.join(input.appPath, 'app.asar.unpacked');
      candidates.push(path.join(unpackedApp, 'dist', 'electron', 'services', 'catalogWorker.js'));
      candidates.push(path.join(unpackedApp, 'electron', 'services', 'catalogWorker.js'));
    }
    if (input.resourcesPath) {
      candidates.push(
        path.join(
          input.resourcesPath,
          'app.asar.unpacked',
          'dist',
          'electron',
          'services',
          'catalogWorker.js'
        )
      );
      candidates.push(path.join(input.resourcesPath, 'workers', 'catalogWorker.js'));
    }
    for (const candidate of candidates) {
      if (exists(candidate)) {
        return candidate;
      }
    }
    // Always return the canonical app.asar.unpacked path even if called in pure path-resolution tests
    return (
      candidates[0] ||
      path.join(
        input.resourcesPath || currentDir,
        'app.asar.unpacked',
        'dist',
        'electron',
        'services',
        'catalogWorker.js'
      )
    );
  }

  const devCandidates = [
    path.join(currentDir, 'catalogWorker.js'),
    path.join(process.cwd(), 'dist', 'electron', 'services', 'catalogWorker.js'),
    path.join(currentDir, 'catalogWorker.ts'),
  ];
  for (const candidate of devCandidates) {
    if (exists(candidate)) {
      return candidate;
    }
  }
  return devCandidates[0];
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface CatalogIndexClientOptions {
  userDataDir: string;
  isPackaged?: boolean;
  appPath?: string;
  resourcesPath?: string;
  workerPathOverride?: string;
  requestTimeoutMs?: number;
}

export class CatalogIndexClient {
  private readonly userDataDir: string;
  private readonly workerScriptPath: string;
  private readonly requestTimeoutMs: number;
  private worker: Worker | null = null;
  private nextReqId = 1;
  private readonly pending = new Map<number, PendingCall>();

  constructor(opts: CatalogIndexClientOptions) {
    this.userDataDir = opts.userDataDir;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 60_000;
    this.workerScriptPath =
      opts.workerPathOverride ||
      resolveCatalogWorkerPath({
        isPackaged: Boolean(opts.isPackaged),
        appPath: opts.appPath,
        resourcesPath: opts.resourcesPath,
        currentDir: __dirname,
      });
  }

  public getWorkerPath(): string {
    return this.workerScriptPath;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(this.workerScriptPath, {
      workerData: { userDataDir: this.userDataDir },
    });

    worker.on('message', (reply: CatalogWorkerReply) => {
      const pending = this.pending.get(reply.reqId);
      if (!pending) return;
      this.pending.delete(reply.reqId);
      clearTimeout(pending.timer);
      if (reply.ok) {
        pending.resolve(reply.result);
      } else {
        pending.reject(new Error(reply.error || 'Catalog worker error'));
      }
    });

    worker.on('error', (err) => {
      this.rejectAllPending(err);
      if (this.worker === worker) {
        this.worker = null;
      }
    });

    worker.on('exit', (code) => {
      if (code !== 0) {
        this.rejectAllPending(new Error(`Catalog worker exited with code ${code}`));
      }
      if (this.worker === worker) {
        this.worker = null;
      }
    });

    this.worker = worker;
    return worker;
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  private send<T>(action: CatalogWorkerMessage['action'], payload?: unknown): Promise<T> {
    const worker = this.ensureWorker();
    const reqId = this.nextReqId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`Catalog worker request "${action}" timed out`));
      }, this.requestTimeoutMs);

      this.pending.set(reqId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      worker.postMessage({ reqId, action, payload });
    });
  }

  public indexItems(req: {
    profileId: string;
    kind: CatalogKind;
    items: CatalogItem[];
    categories?: CatalogCategory[];
  }): Promise<{ indexed: number; partitions: number }> {
    return this.send('indexItems', req);
  }

  public queryPage(req: CatalogPageRequest): Promise<CatalogPageResponse> {
    return this.send('queryPage', req);
  }

  public search(req: CatalogSearchRequest): Promise<CatalogSearchResponse> {
    return this.send('search', req);
  }

  public getStats(profileId: string): Promise<CatalogStatsResponse> {
    return this.send('getStats', { profileId });
  }

  public clear(profileId: string, kind?: CatalogKind): Promise<void> {
    return this.send('clear', { profileId, kind });
  }

  public async shutdown(): Promise<void> {
    if (!this.worker) return;
    const active = this.worker;
    this.worker = null;
    try {
      await Promise.race([
        new Promise<void>((resolve) => {
          const reqId = this.nextReqId++;
          active.once('exit', () => resolve());
          active.postMessage({ reqId, action: 'shutdown' });
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // ignore shutdown race
    } finally {
      this.rejectAllPending(new Error('Catalog worker shut down'));
      await active.terminate().catch(() => undefined);
    }
  }
}
