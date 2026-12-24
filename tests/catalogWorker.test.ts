import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CatalogIndexClient,
  resolveCatalogWorkerPath,
} from '../electron/services/catalogIndexClient';
import type { CatalogCategory, CatalogItem } from '../src/shared/types/media';

describe('CatalogIndexClient & catalogWorker — 25,000+ item NDJSON index & ASAR resolution', () => {
  let tmpDir: string;
  let client: CatalogIndexClient;
  const TOTAL_ITEMS = 30_000;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-catalog-'));
    client = new CatalogIndexClient({
      userDataDir: tmpDir,
      isPackaged: false,
    });
  });

  afterAll(async () => {
    await client.shutdown();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('resolves catalogWorker.js inside app.asar.unpacked when app.isPackaged === true', () => {
    const resolved = resolveCatalogWorkerPath({
      isPackaged: true,
      appPath: 'C:\\Program Files\\VortixTV\\resources\\app.asar',
      resourcesPath: 'C:\\Program Files\\VortixTV\\resources',
      currentDir: 'C:\\Program Files\\VortixTV\\resources\\app.asar\\dist\\electron\\services',
      fileExists: (p) => p.includes('app.asar.unpacked'),
    });
    expect(resolved).toContain('app.asar.unpacked');
    expect(resolved).not.toMatch(/app\.asar[\\/]/);
    expect(resolved.endsWith('catalogWorker.js')).toBe(true);
  });

  it('indexes 30,000 items into NDJSON partitions, supports paginated queries, fast Ctrl+K inverted-index search, and cold disk reload', async () => {
    const categories: CatalogCategory[] = [
      { id: 'cat_action', name: 'Action Movies', kind: 'vod' },
      { id: 'cat_scifi', name: 'Sci-Fi Classics', kind: 'vod' },
      { id: 'cat_drama', name: 'Drama Collection', kind: 'vod' },
    ];

    const items: CatalogItem[] = new Array(TOTAL_ITEMS);
    for (let i = 0; i < TOTAL_ITEMS; i++) {
      const cat = categories[i % categories.length];
      items[i] = {
        id: `xt_vod_${i}`,
        kind: 'vod',
        name:
          i === 24_567
            ? 'Interstellar Quantum Odyssey 4K'
            : i === 12_345
              ? 'Interstellar Horizon Director Cut'
              : `Catalog Movie Title ${i} Episode Pack`,
        categoryId: cat.id,
        categoryName: cat.name,
        cmd: `http://xtream.test/movie/u/p/${i}.mp4`,
        added: 1_700_000_000 + i,
        rating: i === 24_567 ? '9.4' : i === 12_345 ? '8.2' : ((i % 90) / 10).toFixed(1),
      };
    }

    const indexRes = await client.indexItems({
      profileId: 'mega_portal',
      kind: 'vod',
      items,
      categories,
    });
    expect(indexRes.indexed).toBe(TOTAL_ITEMS);
    expect(indexRes.partitions).toBe(3); // 10,000 items per NDJSON partition

    // Verify NDJSON partitions exist on disk inside userData
    const partDir = path.join(tmpDir, 'catalog-index', 'mega_portal', 'vod');
    const diskFiles = await fs.readdir(partDir);
    expect(diskFiles).toContain('manifest.json');
    expect(diskFiles).toContain('part-000.ndjson');
    expect(diskFiles).toContain('part-001.ndjson');
    expect(diskFiles).toContain('part-002.ndjson');

    // Paginated category query across partition boundary
    const page = await client.queryPage({
      profileId: 'mega_portal',
      kind: 'vod',
      categoryId: 'cat_scifi',
      offset: 100,
      limit: 25,
      sortBy: 'added',
    });
    expect(page.total).toBe(10_000);
    expect(page.items).toHaveLength(25);
    expect(page.items[0].categoryId).toBe('cat_scifi');
    expect((page.items[0].added || 0) >= (page.items[1].added || 0)).toBe(true);

    // Fast Ctrl+K multi-word prefix search on 30,000 items
    const searchRes = await client.search({
      profileId: 'mega_portal',
      query: 'interst quant',
      kinds: ['vod'],
      limit: 10,
    });
    expect(searchRes.total).toBe(1);
    expect(searchRes.items[0].id).toBe('xt_vod_24567');
    expect(searchRes.items[0].name).toBe('Interstellar Quantum Odyssey 4K');

    // Broad prefix match returns both ranked by rating
    const broadSearch = await client.search({
      profileId: 'mega_portal',
      query: 'interstellar',
      limit: 10,
    });
    expect(broadSearch.total).toBe(2);
    expect(broadSearch.items[0].id).toBe('xt_vod_24567');
    expect(broadSearch.items[1].id).toBe('xt_vod_12345');

    // Shut down worker and verify a brand-new worker reloads cleanly from NDJSON partitions on disk
    await client.shutdown();
    const coldClient = new CatalogIndexClient({
      userDataDir: tmpDir,
      isPackaged: false,
    });
    try {
      const stats = await coldClient.getStats('mega_portal');
      expect(stats.counts.vod).toBe(TOTAL_ITEMS);
      expect(stats.partitions.vod).toBe(3);

      const coldSearch = await coldClient.search({
        profileId: 'mega_portal',
        query: 'quantum odyssey',
      });
      expect(coldSearch.total).toBe(1);
      expect(coldSearch.items[0].id).toBe('xt_vod_24567');
    } finally {
      await coldClient.shutdown();
    }
  });
});
