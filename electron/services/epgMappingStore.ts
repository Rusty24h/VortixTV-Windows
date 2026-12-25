import fs from 'node:fs/promises';
import path from 'node:path';
import type { EpgChannelMapping } from '../../src/shared/types/media';

interface PersistedMappingFile {
  version: 1;
  mappings: Record<string, EpgChannelMapping>;
}

function makeCompositeKey(channelKey: string, profileId?: string): string {
  const cleanChannel = String(channelKey || '').trim();
  const cleanProfile = String(profileId || '').trim();
  return cleanProfile ? `${cleanProfile}::${cleanChannel}` : `global::${cleanChannel}`;
}

/**
 * Atomic JSON-backed persistence for manual channel-to-EPG mappings in userData.
 */
export class EpgMappingStore {
  private readonly filePath: string;
  private loadPromise: Promise<void> | null = null;
  private mappings = new Map<string, EpgChannelMapping>();

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'epg-mappings.json');
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = await fs.readFile(this.filePath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<PersistedMappingFile>;
          if (parsed && parsed.mappings && typeof parsed.mappings === 'object') {
            for (const [k, entry] of Object.entries(parsed.mappings)) {
              if (entry && entry.channelKey && entry.epgChannelId) {
                this.mappings.set(k, entry);
              }
            }
          }
        } catch {
          // file does not exist yet or is empty
        }
      })();
    }
    return this.loadPromise;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const data: PersistedMappingFile = {
      version: 1,
      mappings: Object.fromEntries(this.mappings.entries()),
    };
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  public async get(channelKey: string, profileId?: string): Promise<EpgChannelMapping | null> {
    await this.ensureLoaded();
    if (profileId) {
      const scoped = this.mappings.get(makeCompositeKey(channelKey, profileId));
      if (scoped) return scoped;
    }
    return this.mappings.get(makeCompositeKey(channelKey)) || null;
  }

  public async set(mapping: Omit<EpgChannelMapping, 'updatedAt'>): Promise<EpgChannelMapping> {
    await this.ensureLoaded();
    const record: EpgChannelMapping = {
      channelKey: String(mapping.channelKey || '').trim(),
      epgChannelId: String(mapping.epgChannelId || '').trim(),
      profileId: mapping.profileId ? String(mapping.profileId).trim() : undefined,
      updatedAt: Date.now(),
    };
    if (!record.channelKey || !record.epgChannelId) {
      throw new Error('channelKey and epgChannelId are required');
    }
    this.mappings.set(makeCompositeKey(record.channelKey, record.profileId), record);
    await this.persist();
    return record;
  }

  public async delete(channelKey: string, profileId?: string): Promise<boolean> {
    await this.ensureLoaded();
    const key = makeCompositeKey(channelKey, profileId);
    const existed = this.mappings.delete(key);
    if (existed) {
      await this.persist();
    }
    return existed;
  }

  public async list(profileId?: string): Promise<EpgChannelMapping[]> {
    await this.ensureLoaded();
    const all = Array.from(this.mappings.values());
    if (!profileId) return all;
    return all.filter((m) => !m.profileId || m.profileId === profileId);
  }
}
