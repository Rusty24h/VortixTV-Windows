import fs from 'node:fs/promises';
import path from 'node:path';
import type { PlaybackProgressRecord } from '../../src/shared/types/playback';

interface PersistedProgressFile {
  version: 1;
  records: Record<string, PlaybackProgressRecord>;
}

/**
 * Atomic JSON-backed store for media resume positions and completion status in userData.
 */
export class PlaybackProgressStore {
  private readonly filePath: string;
  private loadPromise: Promise<void> | null = null;
  private records = new Map<string, PlaybackProgressRecord>();
  private writeChain: Promise<void> = Promise.resolve();

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'playback-progress.json');
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = await fs.readFile(this.filePath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<PersistedProgressFile>;
          if (parsed?.records && typeof parsed.records === 'object') {
            for (const [k, rec] of Object.entries(parsed.records)) {
              if (rec && typeof rec.mediaId === 'string') {
                this.records.set(k, rec);
              }
            }
          }
        } catch {
          // File not created yet
        }
      })();
    }
    return this.loadPromise;
  }

  private persist(): Promise<void> {
    const task = async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const data: PersistedProgressFile = {
        version: 1,
        records: Object.fromEntries(this.records.entries()),
      };
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      await fs.rename(tmpPath, this.filePath);
    };
    this.writeChain = this.writeChain.then(task, task);
    return this.writeChain;
  }

  public async get(mediaId: string): Promise<PlaybackProgressRecord | null> {
    await this.ensureLoaded();
    const key = String(mediaId || '').trim();
    if (!key) return null;
    return this.records.get(key) || null;
  }

  public async save(
    input: Omit<PlaybackProgressRecord, 'updatedAt'> & { updatedAt?: number }
  ): Promise<PlaybackProgressRecord> {
    await this.ensureLoaded();
    const mediaId = String(input.mediaId || '').trim();
    if (!mediaId) {
      throw new Error('mediaId is required to persist playback progress');
    }
    const rawPos = Math.max(0, Number.isFinite(input.positionSec) ? input.positionSec : 0);
    const durationSec = Math.max(0, Number.isFinite(input.durationSec) ? input.durationSec : 0);
    // Treat >= 95% watched (or within last 15s of a >= 2 min video) as completed so Up Next skips
    // don't leave episodes stuck 3s before the end on next open.
    const reachedEndThreshold =
      durationSec >= 120 && (rawPos / durationSec >= 0.95 || durationSec - rawPos <= 15);
    const completed = Boolean(input.completed || reachedEndThreshold);
    const record: PlaybackProgressRecord = {
      mediaId,
      positionSec: completed ? 0 : rawPos,
      durationSec,
      completed,
      player: input.player,
      updatedAt: input.updatedAt ?? Date.now(),
    };
    this.records.set(mediaId, record);
    await this.persist();
    return record;
  }

  public async list(): Promise<PlaybackProgressRecord[]> {
    await this.ensureLoaded();
    return Array.from(this.records.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public async delete(mediaId: string): Promise<boolean> {
    await this.ensureLoaded();
    const existed = this.records.delete(String(mediaId || '').trim());
    if (existed) {
      await this.persist();
    }
    return existed;
  }
}
