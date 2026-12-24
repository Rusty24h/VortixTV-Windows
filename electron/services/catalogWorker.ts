import fs from 'node:fs/promises';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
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

const PARTITION_SIZE = 10_000;
const MAX_PREFIX_TOKEN_EXPANSIONS = 320;
const KINDS: CatalogKind[] = ['live', 'vod', 'series'];

interface WorkerConfig {
  userDataDir: string;
}

interface PartitionManifest {
  version: 1;
  profileId: string;
  kind: CatalogKind;
  totalItems: number;
  partitionSize: number;
  partitionFiles: string[];
  categories: CatalogCategory[];
  indexedAt: number;
}

interface IndexedKindState {
  profileId: string;
  kind: CatalogKind;
  dirPath: string;
  totalItems: number;
  partitionFiles: string[];
  categories: CatalogCategory[];
  partIndices: Uint16Array;
  byteOffsets: Float64Array;
  byteLengths: Uint32Array;
  namesLower: string[];
  categoryIds: string[];
  addedScores: Float64Array;
  ratingScores: Float32Array;
  byCategory: Map<string, number[]>;
  postings: Map<string, number[]>;
  sortedTokens: string[];
}

export type CatalogWorkerMessage =
  | {
      reqId: number;
      action: 'indexItems';
      payload: {
        profileId: string;
        kind: CatalogKind;
        items: CatalogItem[];
        categories?: CatalogCategory[];
      };
    }
  | { reqId: number; action: 'queryPage'; payload: CatalogPageRequest }
  | { reqId: number; action: 'search'; payload: CatalogSearchRequest }
  | { reqId: number; action: 'getStats'; payload: { profileId: string } }
  | { reqId: number; action: 'clear'; payload: { profileId: string; kind?: CatalogKind } }
  | { reqId: number; action: 'shutdown'; payload?: undefined };

export interface CatalogWorkerReply {
  reqId: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

const rootDir = path.join((workerData as WorkerConfig).userDataDir, 'catalog-index');
const store = new Map<string, IndexedKindState>();

function safeSegment(raw: string): string {
  const cleaned = String(raw || 'default')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(0, 64);
  return cleaned || 'default';
}

function stateKey(profileId: string, kind: CatalogKind): string {
  return `${safeSegment(profileId)}::${kind}`;
}

function kindDirPath(profileId: string, kind: CatalogKind): string {
  return path.join(rootDir, safeSegment(profileId), kind);
}

function normalizeForTokens(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0400-\u04ff\u0590-\u05ff\u0600-\u06ff\u4e00-\u9fff]+/g, ' ')
    .trim();
}

function tokenizeUnique(raw: string): string[] {
  const norm = normalizeForTokens(raw);
  if (!norm) return [];
  const parts = norm.split(/\s+/);
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    unique.push(p);
  }
  return unique;
}

function lowerBound(arr: string[], target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function buildInMemoryIndex(
  profileId: string,
  kind: CatalogKind,
  dirPath: string,
  partitionFiles: string[],
  categories: CatalogCategory[],
  metaRows: Array<{
    partIdx: number;
    byteOffset: number;
    byteLen: number;
    name: string;
    categoryId: string;
    categoryName?: string;
    added?: number;
    rating?: string;
  }>
): IndexedKindState {
  const totalItems = metaRows.length;
  const partIndices = new Uint16Array(totalItems);
  const byteOffsets = new Float64Array(totalItems);
  const byteLengths = new Uint32Array(totalItems);
  const namesLower = new Array<string>(totalItems);
  const categoryIds = new Array<string>(totalItems);
  const addedScores = new Float64Array(totalItems);
  const ratingScores = new Float32Array(totalItems);
  const byCategory = new Map<string, number[]>();
  const postings = new Map<string, number[]>();

  for (let i = 0; i < totalItems; i++) {
    const row = metaRows[i];
    partIndices[i] = row.partIdx;
    byteOffsets[i] = row.byteOffset;
    byteLengths[i] = row.byteLen;
    const lowName = String(row.name || '').toLowerCase();
    namesLower[i] = lowName;
    const catId = String(row.categoryId || '');
    categoryIds[i] = catId;
    addedScores[i] = Number(row.added) || 0;
    ratingScores[i] = Number.parseFloat(String(row.rating || '0')) || 0;

    let catList = byCategory.get(catId);
    if (!catList) {
      catList = [];
      byCategory.set(catId, catList);
    }
    catList.push(i);

    const searchText = row.categoryName ? `${row.name} ${row.categoryName}` : row.name;
    const tokens = tokenizeUnique(searchText);
    for (const tok of tokens) {
      let list = postings.get(tok);
      if (!list) {
        list = [];
        postings.set(tok, list);
      }
      list.push(i);
    }
  }

  const sortedTokens = Array.from(postings.keys()).sort();
  return {
    profileId,
    kind,
    dirPath,
    totalItems,
    partitionFiles,
    categories,
    partIndices,
    byteOffsets,
    byteLengths,
    namesLower,
    categoryIds,
    addedScores,
    ratingScores,
    byCategory,
    postings,
    sortedTokens,
  };
}

async function handleIndexItems(payload: {
  profileId: string;
  kind: CatalogKind;
  items: CatalogItem[];
  categories?: CatalogCategory[];
}): Promise<{ indexed: number; partitions: number }> {
  const { profileId, kind, items } = payload;
  const dirPath = kindDirPath(profileId, kind);
  await fs.mkdir(dirPath, { recursive: true });

  const totalItems = items.length;
  const numPartitions = totalItems === 0 ? 0 : Math.ceil(totalItems / PARTITION_SIZE);
  const partitionFiles: string[] = [];
  const metaRows: Array<{
    partIdx: number;
    byteOffset: number;
    byteLen: number;
    name: string;
    categoryId: string;
    categoryName?: string;
    added?: number;
    rating?: string;
  }> = new Array(totalItems);

  for (let p = 0; p < numPartitions; p++) {
    const start = p * PARTITION_SIZE;
    const end = Math.min(start + PARTITION_SIZE, totalItems);
    const fileName = `part-${String(p).padStart(3, '0')}.ndjson`;
    partitionFiles.push(fileName);

    const chunks: Buffer[] = [];
    let offset = 0;
    for (let i = start; i < end; i++) {
      const item = items[i];
      const lineBuf = Buffer.from(JSON.stringify(item) + '\n', 'utf8');
      metaRows[i] = {
        partIdx: p,
        byteOffset: offset,
        byteLen: lineBuf.length,
        name: item.name,
        categoryId: item.categoryId,
        categoryName: item.categoryName,
        added: item.added,
        rating: item.rating,
      };
      chunks.push(lineBuf);
      offset += lineBuf.length;
    }

    const partPath = path.join(dirPath, fileName);
    const tmpPath = `${partPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, Buffer.concat(chunks));
    await fs.rename(tmpPath, partPath);
  }

  // Remove stale partition files if previous catalog had more partitions
  try {
    const existingFiles = await fs.readdir(dirPath);
    const activeSet = new Set(partitionFiles);
    for (const f of existingFiles) {
      if (f.startsWith('part-') && f.endsWith('.ndjson') && !activeSet.has(f)) {
        await fs.unlink(path.join(dirPath, f)).catch(() => undefined);
      }
    }
  } catch {
    // ignore cleanup failure
  }

  const categories = Array.isArray(payload.categories) ? payload.categories : [];
  const manifest: PartitionManifest = {
    version: 1,
    profileId,
    kind,
    totalItems,
    partitionSize: PARTITION_SIZE,
    partitionFiles,
    categories,
    indexedAt: Date.now(),
  };
  const manifestPath = path.join(dirPath, 'manifest.json');
  const tmpManifest = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpManifest, JSON.stringify(manifest), 'utf8');
  await fs.rename(tmpManifest, manifestPath);

  const built = buildInMemoryIndex(
    profileId,
    kind,
    dirPath,
    partitionFiles,
    categories,
    metaRows
  );
  store.set(stateKey(profileId, kind), built);

  return { indexed: totalItems, partitions: numPartitions };
}

async function ensureLoadedFromDisk(
  profileId: string,
  kind: CatalogKind
): Promise<IndexedKindState | null> {
  const key = stateKey(profileId, kind);
  const existing = store.get(key);
  if (existing) return existing;

  const dirPath = kindDirPath(profileId, kind);
  const manifestPath = path.join(dirPath, 'manifest.json');
  let manifest: PartitionManifest;
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    manifest = JSON.parse(raw) as PartitionManifest;
  } catch {
    return null;
  }

  const metaRows: Array<{
    partIdx: number;
    byteOffset: number;
    byteLen: number;
    name: string;
    categoryId: string;
    categoryName?: string;
    added?: number;
    rating?: string;
  }> = [];

  for (let p = 0; p < manifest.partitionFiles.length; p++) {
    const partPath = path.join(dirPath, manifest.partitionFiles[p]);
    let buf: Buffer;
    try {
      buf = await fs.readFile(partPath);
    } catch {
      continue;
    }

    let lineStart = 0;
    while (lineStart < buf.length) {
      let nl = buf.indexOf(10, lineStart);
      if (nl === -1) nl = buf.length;
      const byteLen = nl < buf.length ? nl - lineStart + 1 : nl - lineStart;
      if (nl > lineStart) {
        const lineStr = buf.subarray(lineStart, nl).toString('utf8');
        try {
          const item = JSON.parse(lineStr) as CatalogItem;
          metaRows.push({
            partIdx: p,
            byteOffset: lineStart,
            byteLen,
            name: item.name,
            categoryId: item.categoryId,
            categoryName: item.categoryName,
            added: item.added,
            rating: item.rating,
          });
        } catch {
          // skip corrupt line
        }
      }
      lineStart = nl + 1;
    }
  }

  const built = buildInMemoryIndex(
    profileId,
    kind,
    dirPath,
    manifest.partitionFiles,
    manifest.categories || [],
    metaRows
  );
  store.set(key, built);
  return built;
}

async function hydrateItemsByIndices(
  state: IndexedKindState,
  indices: number[]
): Promise<CatalogItem[]> {
  if (indices.length === 0) return [];
  const results = new Array<CatalogItem | null>(indices.length).fill(null);

  const byPart = new Map<number, Array<{ outPos: number; itemIdx: number }>>();
  for (let pos = 0; pos < indices.length; pos++) {
    const itemIdx = indices[pos];
    if (itemIdx < 0 || itemIdx >= state.totalItems) continue;
    const pIdx = state.partIndices[itemIdx];
    let group = byPart.get(pIdx);
    if (!group) {
      group = [];
      byPart.set(pIdx, group);
    }
    group.push({ outPos: pos, itemIdx });
  }

  for (const [pIdx, requests] of byPart.entries()) {
    const fileName = state.partitionFiles[pIdx];
    if (!fileName) continue;
    const filePath = path.join(state.dirPath, fileName);
    const handle = await fs.open(filePath, 'r');
    try {
      for (const req of requests) {
        const len = state.byteLengths[req.itemIdx];
        const off = state.byteOffsets[req.itemIdx];
        const buf = Buffer.allocUnsafe(len);
        const { bytesRead } = await handle.read(buf, 0, len, off);
        const text = buf.subarray(0, bytesRead).toString('utf8').trim();
        if (text) {
          results[req.outPos] = JSON.parse(text) as CatalogItem;
        }
      }
    } finally {
      await handle.close();
    }
  }

  return results.filter((x): x is CatalogItem => x !== null);
}

async function handleQueryPage(req: CatalogPageRequest): Promise<CatalogPageResponse> {
  const state = await ensureLoadedFromDisk(req.profileId, req.kind);
  const offset = Math.max(0, Math.floor(req.offset || 0));
  const limit = Math.max(1, Math.min(2500, Math.floor(req.limit || 50)));

  if (!state || state.totalItems === 0) {
    return { items: [], total: 0, offset, limit };
  }

  let candidateIndices: number[];
  if (req.categoryId && req.categoryId !== '*') {
    candidateIndices = (state.byCategory.get(req.categoryId) || []).slice();
  } else {
    candidateIndices = new Array<number>(state.totalItems);
    for (let i = 0; i < state.totalItems; i++) candidateIndices[i] = i;
  }

  if (req.sortBy === 'name') {
    candidateIndices.sort((a, b) =>
      state.namesLower[a] < state.namesLower[b]
        ? -1
        : state.namesLower[a] > state.namesLower[b]
          ? 1
          : a - b
    );
  } else if (req.sortBy === 'added') {
    candidateIndices.sort((a, b) => state.addedScores[b] - state.addedScores[a] || a - b);
  } else if (req.sortBy === 'rating') {
    candidateIndices.sort((a, b) => state.ratingScores[b] - state.ratingScores[a] || a - b);
  }

  const total = candidateIndices.length;
  const pageIndices = candidateIndices.slice(offset, offset + limit);
  const items = await hydrateItemsByIndices(state, pageIndices);
  return { items, total, offset, limit };
}

function collectPostingCandidatesForToken(state: IndexedKindState, queryToken: string): Set<number> {
  const hits = new Set<number>();
  const exact = state.postings.get(queryToken);
  if (exact) {
    for (const id of exact) hits.add(id);
  }

  const tokens = state.sortedTokens;
  let idx = lowerBound(tokens, queryToken);
  let expanded = 0;
  while (idx < tokens.length && expanded < MAX_PREFIX_TOKEN_EXPANSIONS) {
    const tok = tokens[idx];
    if (!tok.startsWith(queryToken)) break;
    if (tok !== queryToken) {
      const list = state.postings.get(tok);
      if (list) {
        for (const id of list) hits.add(id);
      }
      expanded++;
    }
    idx++;
  }
  return hits;
}

async function handleSearch(req: CatalogSearchRequest): Promise<CatalogSearchResponse> {
  const startTs = performance.now();
  const queryNorm = normalizeForTokens(req.query);
  const limit = Math.max(1, Math.min(200, Math.floor(req.limit || 50)));
  const offset = Math.max(0, Math.floor(req.offset || 0));

  if (!queryNorm) {
    return { items: [], total: 0, tookMs: Math.round(performance.now() - startTs) };
  }

  const queryTokens = tokenizeUnique(queryNorm);
  const targetKinds: CatalogKind[] =
    Array.isArray(req.kinds) && req.kinds.length > 0 ? req.kinds : KINDS;

  const scoredMatches: Array<{ state: IndexedKindState; itemIdx: number; score: number }> = [];

  for (const kind of targetKinds) {
    const state = await ensureLoadedFromDisk(req.profileId, kind);
    if (!state || state.totalItems === 0) continue;

    // Collect inverted-index posting sets for each query token and intersect smallest-first
    const tokenSets = queryTokens.map((tok) => collectPostingCandidatesForToken(state, tok));
    tokenSets.sort((a, b) => a.size - b.size);
    if (tokenSets.length === 0 || tokenSets[0].size === 0) continue;

    const categoryFilter = req.categoryId && req.categoryId !== '*' ? req.categoryId : '';

    for (const candidateIdx of tokenSets[0]) {
      if (categoryFilter && state.categoryIds[candidateIdx] !== categoryFilter) {
        continue;
      }
      let matchesAll = true;
      for (let t = 1; t < tokenSets.length; t++) {
        if (!tokenSets[t].has(candidateIdx)) {
          matchesAll = false;
          break;
        }
      }
      if (!matchesAll) continue;

      const lowName = state.namesLower[candidateIdx];
      let score = 200;
      if (lowName === queryNorm) {
        score = 1000;
      } else if (lowName.startsWith(queryNorm)) {
        score = 750;
      } else if (lowName.includes(queryNorm)) {
        score = 500;
      } else {
        score = 300;
      }
      score += Math.min(10, state.ratingScores[candidateIdx]) * 4;
      scoredMatches.push({ state, itemIdx: candidateIdx, score });
    }
  }

  scoredMatches.sort((a, b) => b.score - a.score || a.itemIdx - b.itemIdx);
  const total = scoredMatches.length;
  const pageSlice = scoredMatches.slice(offset, offset + limit);

  // Hydrate grouped by state preserving ranked order
  const hydrated = new Array<CatalogItem | null>(pageSlice.length).fill(null);
  const groupsByState = new Map<IndexedKindState, Array<{ outPos: number; itemIdx: number }>>();
  for (let i = 0; i < pageSlice.length; i++) {
    const entry = pageSlice[i];
    let g = groupsByState.get(entry.state);
    if (!g) {
      g = [];
      groupsByState.set(entry.state, g);
    }
    g.push({ outPos: i, itemIdx: entry.itemIdx });
  }

  for (const [st, reqs] of groupsByState.entries()) {
    const items = await hydrateItemsByIndices(
      st,
      reqs.map((r) => r.itemIdx)
    );
    for (let i = 0; i < reqs.length && i < items.length; i++) {
      hydrated[reqs[i].outPos] = items[i];
    }
  }

  const tookMs = Math.max(0, Math.round((performance.now() - startTs) * 100) / 100);
  return {
    items: hydrated.filter((x): x is CatalogItem => x !== null),
    total,
    tookMs,
  };
}

async function handleGetStats(profileId: string): Promise<CatalogStatsResponse> {
  const counts: Record<CatalogKind, number> = { live: 0, vod: 0, series: 0 };
  const categories: Record<CatalogKind, CatalogCategory[]> = { live: [], vod: [], series: [] };
  const partitions: Record<CatalogKind, number> = { live: 0, vod: 0, series: 0 };

  for (const kind of KINDS) {
    const st = await ensureLoadedFromDisk(profileId, kind);
    if (st) {
      counts[kind] = st.totalItems;
      categories[kind] = st.categories;
      partitions[kind] = st.partitionFiles.length;
    }
  }

  return { profileId, counts, categories, partitions };
}

async function handleClear(profileId: string, kind?: CatalogKind): Promise<void> {
  const targets = kind ? [kind] : KINDS;
  for (const k of targets) {
    store.delete(stateKey(profileId, k));
    const dir = kindDirPath(profileId, k);
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (parentPort) {
  parentPort.on('message', async (msg: CatalogWorkerMessage) => {
    const reply = (out: CatalogWorkerReply) => {
      parentPort?.postMessage(out);
    };
    try {
      switch (msg.action) {
        case 'indexItems': {
          const result = await handleIndexItems(msg.payload);
          reply({ reqId: msg.reqId, ok: true, result });
          break;
        }
        case 'queryPage': {
          const result = await handleQueryPage(msg.payload);
          reply({ reqId: msg.reqId, ok: true, result });
          break;
        }
        case 'search': {
          const result = await handleSearch(msg.payload);
          reply({ reqId: msg.reqId, ok: true, result });
          break;
        }
        case 'getStats': {
          const result = await handleGetStats(msg.payload.profileId);
          reply({ reqId: msg.reqId, ok: true, result });
          break;
        }
        case 'clear': {
          await handleClear(msg.payload.profileId, msg.payload.kind);
          reply({ reqId: msg.reqId, ok: true, result: true });
          break;
        }
        case 'shutdown': {
          store.clear();
          reply({ reqId: msg.reqId, ok: true, result: true });
          process.exit(0);
          break;
        }
      }
    } catch (err) {
      reply({
        reqId: msg.reqId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
