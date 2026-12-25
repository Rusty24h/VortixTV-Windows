import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import zlib from 'node:zlib';
import type {
  EpgChannelMeta,
  EpgMatchResult,
  EpgProgram,
  XmltvCatalog,
} from '../../src/shared/types/media';
import type { EpgMappingStore } from './epgMappingStore';
import {
  isCrossOrigin,
  resolveSafeTarget,
  sanitizeHeaders,
  sanitizeHeaderValue,
  stripSensitiveHeadersForCrossOrigin,
} from './urlSafety';

const XMLTV_COMPACT_RE =
  /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{2}:?\d{2}|Z|UTC|GMT)?$/i;
const XMLTV_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2}|UTC|GMT)?$/i;

export function decodeXmlEntities(raw: string): string {
  if (!raw || !raw.includes('&')) return raw;
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

export function parseXmltvDateSec(raw: string): number {
  const s = String(raw || '').trim();
  if (!s) return 0;

  let m = s.match(XMLTV_COMPACT_RE);
  if (!m) {
    m = s.match(XMLTV_ISO_RE);
  }
  if (!m) return 0;

  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  const hour = parseInt(m[4], 10);
  const min = parseInt(m[5], 10);
  const sec = m[6] ? parseInt(m[6], 10) : 0;

  let utcMs = Date.UTC(year, month, day, hour, min, sec);
  const tz = String(m[7] || '').toUpperCase();
  if (tz && tz !== 'Z' && tz !== 'UTC' && tz !== 'GMT') {
    const sign = tz.startsWith('-') ? -1 : 1;
    const digits = tz.slice(1).replace(':', '');
    const tzH = parseInt(digits.slice(0, 2), 10) || 0;
    const tzM = digits.length >= 4 ? parseInt(digits.slice(2, 4), 10) || 0 : 0;
    utcMs -= sign * (tzH * 60 + tzM) * 60000;
  }
  return Math.floor(utcMs / 1000);
}

function extractXmlAttr(attrStr: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrStr.match(re);
  return m ? decodeXmlEntities(m[1] ?? m[2] ?? '').trim() : '';
}

function extractXmlTagText(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'i');
  const m = block.match(re);
  if (!m) return '';
  return decodeXmlEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
}

function extractAllXmlTagTexts(block: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)</${tagName}>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const text = decodeXmlEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim();
    if (text && !out.includes(text)) {
      out.push(text);
    }
  }
  return out;
}

export interface StreamingXmltvParseOptions {
  nowSec?: number;
  windowPastSec?: number;
  windowFutureSec?: number;
  maxProgramsPerChannel?: number;
}

/**
 * Streaming XMLTV parser consuming chunks incrementally (works identically on
 * plain .xml and gunzipped .xml.gz streams without loading huge XML DOMs).
 */
export async function parseXmltvStream(
  inputStream: Readable,
  sourceUrl: string,
  opts?: StreamingXmltvParseOptions
): Promise<XmltvCatalog> {
  const nowSec = opts?.nowSec ?? Math.floor(Date.now() / 1000);
  const hasWindow = opts?.windowPastSec !== undefined || opts?.windowFutureSec !== undefined;
  const minSec = hasWindow ? nowSec - (opts?.windowPastSec ?? 24 * 3600) : 0;
  const maxSec = hasWindow ? nowSec + (opts?.windowFutureSec ?? 72 * 3600) : Number.MAX_SAFE_INTEGER;
  const maxPerChannel = opts?.maxProgramsPerChannel ?? 96;

  const channelsById: Record<string, EpgChannelMeta> = {};
  const programsByChannel: Record<string, EpgProgram[]> = {};

  let carry = '';

  const processBuffer = (flushAll: boolean) => {
    while (true) {
      const chStart = carry.indexOf('<channel');
      const prStart = carry.indexOf('<programme');

      if (chStart === -1 && prStart === -1) {
        if (!flushAll && carry.length > 64) {
          carry = carry.slice(-64);
        }
        break;
      }

      const nextIsChannel = chStart !== -1 && (prStart === -1 || chStart < prStart);
      if (nextIsChannel) {
        const closeTag = '</channel>';
        const endIdx = carry.indexOf(closeTag, chStart);
        if (endIdx === -1) {
          if (chStart > 0) carry = carry.slice(chStart);
          break;
        }
        const block = carry.slice(chStart, endIdx + closeTag.length);
        carry = carry.slice(endIdx + closeTag.length);

        const openEnd = block.indexOf('>');
        const attrs = openEnd > 0 ? block.slice(8, openEnd) : '';
        const id = extractXmlAttr(attrs, 'id');
        if (id) {
          const displayNames = extractAllXmlTagTexts(block, 'display-name');
          const iconMatch = block.match(/<icon\b([^>]*)\/?>/i);
          const icon = iconMatch ? extractXmlAttr(iconMatch[1], 'src') : '';
          const existing = channelsById[id];
          if (existing) {
            for (const dn of displayNames) {
              if (!existing.displayNames.includes(dn)) existing.displayNames.push(dn);
            }
            if (!existing.icon && icon) existing.icon = icon;
          } else {
            channelsById[id] = {
              id,
              displayNames,
              icon: icon || undefined,
            };
          }
        }
        continue;
      }

      const closeTag = '</programme>';
      const endIdx = carry.indexOf(closeTag, prStart);
      if (endIdx === -1) {
        if (prStart > 0) carry = carry.slice(prStart);
        break;
      }
      const block = carry.slice(prStart, endIdx + closeTag.length);
      carry = carry.slice(endIdx + closeTag.length);

      const openEnd = block.indexOf('>');
      const attrs = openEnd > 0 ? block.slice(10, openEnd) : '';
      const channelId = extractXmlAttr(attrs, 'channel');
      const startSec = parseXmltvDateSec(extractXmlAttr(attrs, 'start'));
      const stopSec = parseXmltvDateSec(extractXmlAttr(attrs, 'stop'));
      if (!channelId || !startSec) continue;

      const effectiveStop = stopSec > startSec ? stopSec : startSec + 1800;
      if (hasWindow && (effectiveStop < minSec || startSec > maxSec)) {
        continue;
      }

      let list = programsByChannel[channelId];
      if (!list) {
        list = [];
        programsByChannel[channelId] = list;
      }
      if (list.length >= maxPerChannel) continue;

      const title = extractXmlTagText(block, 'title');
      if (!title) continue;
      const desc = extractXmlTagText(block, 'desc');
      const category = extractXmlTagText(block, 'category');

      list.push({
        channelId,
        title,
        desc: desc ? desc.slice(0, 300) : undefined,
        category: category || undefined,
        startSec,
        stopSec: effectiveStop,
      });
    }
  };

  for await (const chunk of inputStream) {
    carry += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    processBuffer(false);
  }
  processBuffer(true);

  for (const list of Object.values(programsByChannel)) {
    list.sort((a, b) => a.startSec - b.startSec);
  }

  return {
    channelsById,
    programsByChannel,
    sourceUrls: [sourceUrl],
    fetchedAt: Date.now(),
  };
}

/**
 * Auto-detects gzip magic bytes (0x1f 0x8b) on a Readable stream and transparently
 * pipes through zlib.createGunzip(), otherwise passes plain XML bytes through.
 */
export function createAutoGunzipStream(source: Readable, contentEncoding?: string): Readable {
  const enc = String(contentEncoding || '').toLowerCase();
  if (enc.includes('gzip')) {
    return source.pipe(zlib.createGunzip());
  }
  if (enc.includes('br')) {
    return source.pipe(zlib.createBrotliDecompress());
  }
  if (enc.includes('deflate')) {
    return source.pipe(zlib.createInflate());
  }

  const output = new PassThrough();
  let decided = false;
  let sniffBuf = Buffer.alloc(0);

  const forwardError = (err: Error) => {
    output.destroy(err);
  };
  source.on('error', forwardError);

  const onData = (chunk: Buffer | string) => {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (decided) return;
    sniffBuf = Buffer.concat([sniffBuf, b]);
    if (sniffBuf.length < 2) return;

    decided = true;
    source.pause();
    source.removeListener('data', onData);
    source.removeListener('end', onEnd);

    const isGzip = sniffBuf[0] === 0x1f && sniffBuf[1] === 0x8b;
    if (isGzip) {
      const gunzip = zlib.createGunzip();
      gunzip.on('error', forwardError);
      gunzip.pipe(output);
      gunzip.write(sniffBuf);
      source.pipe(gunzip);
      source.resume();
    } else {
      output.write(sniffBuf);
      source.pipe(output);
      source.resume();
    }
  };

  const onEnd = () => {
    if (!decided) {
      decided = true;
      if (sniffBuf.length > 0) output.write(sniffBuf);
      output.end();
    }
  };

  source.on('data', onData);
  source.on('end', onEnd);

  return output;
}

export async function parseXmltvBuffer(
  buf: Buffer,
  sourceName = 'memory',
  opts?: StreamingXmltvParseOptions
): Promise<XmltvCatalog> {
  const rawStream = Readable.from([buf]);
  const decoded = createAutoGunzipStream(rawStream);
  return parseXmltvStream(decoded, sourceName, opts);
}

export function normalizeFuzzyBaseName(rawName: string): string {
  let s = String(rawName || '');
  s = s.replace(
    /^\s*(?:\[[A-Za-z0-9\s]{1,8}\]|\([A-Za-z0-9\s]{1,8}\)|\|[A-Za-z0-9\s]{1,8}\||[A-Za-z]{2,3}\s*[:|\-/])\s*/g,
    ''
  );
  s = s.replace(
    /[[(]\s*(?:FHD|UHD|4K|8K|HD|SD|1080p|720p|480p|HEVC|H\.?265|H\.?264|RAW|VIP|DRM|BACKUP|MULTI|AUTO|LQ|HQ|50FPS|60FPS|LIVE|EN|US|UK|CA|FR|DE|ES|IT|AR|TR|NL|PT|PL|RU)\s*[\])]/gi,
    ' '
  );
  s = s.replace(
    /\b(?:FHD|UHD|4K|8K|HD|SD|1080p|720p|480p|HEVC|H265|H264|RAW|VIP|DRM|BACKUP|MULTI|AUTO|LQ|HQ|50FPS|60FPS|SERVER\s*\d+|BK\d*)\b/gi,
    ' '
  );
  s = s.replace(/\+\s*1\b/g, ' plus1 ');
  s = s.replace(/\bIII\b/g, ' 3 ').replace(/\bII\b/g, ' 2 ').replace(/\bIV\b/g, ' 4 ');
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function computeBigramDiceSimilarity(a: string, b: string): number {
  const s1 = String(a || '').toLowerCase().replace(/\s+/g, '');
  const s2 = String(b || '').toLowerCase().replace(/\s+/g, '');
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const counts = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) || 0) + 1);
  }
  let overlap = 0;
  for (let j = 0; j < s2.length - 1; j++) {
    const bg = s2.slice(j, j + 2);
    const n = counts.get(bg) || 0;
    if (n > 0) {
      overlap++;
      counts.set(bg, n - 1);
    }
  }
  return (2 * overlap) / (s1.length - 1 + (s2.length - 1));
}

interface FuzzyIndexEntry {
  id: string;
  compact: string;
}

class XmltvMatcherIndex {
  private readonly exactIdMap = new Map<string, string>();
  private readonly lowerIdMap = new Map<string, string>();
  private readonly normalizedNameMap = new Map<string, string>();
  private readonly fuzzyEntries: FuzzyIndexEntry[] = [];
  private readonly gramIndex = new Map<string, number[]>();

  constructor(private readonly catalog: XmltvCatalog) {
    const seenFuzzy = new Set<string>();
    const allIds = new Set<string>([
      ...Object.keys(catalog.channelsById),
      ...Object.keys(catalog.programsByChannel),
    ]);

    for (const cid of allIds) {
      this.exactIdMap.set(cid, cid);
      this.lowerIdMap.set(cid.toLowerCase(), cid);

      const meta = catalog.channelsById[cid];
      const candidates = [cid, ...(meta?.displayNames || [])];
      for (const cand of candidates) {
        const norm = normalizeFuzzyBaseName(cand);
        const compact = norm.replace(/\s+/g, '');
        if (!compact) continue;
        if (!this.normalizedNameMap.has(compact)) {
          this.normalizedNameMap.set(compact, cid);
        }
        if (compact.length < 3) continue;
        const dedupKey = `${cid}|${compact}`;
        if (seenFuzzy.has(dedupKey)) continue;
        seenFuzzy.add(dedupKey);

        const idx = this.fuzzyEntries.length;
        this.fuzzyEntries.push({ id: cid, compact });
        const gLen = compact.length >= 4 ? 3 : 2;
        const seenG = new Set<string>();
        for (let i = 0; i <= compact.length - gLen; i++) {
          const gram = compact.slice(i, i + gLen);
          if (seenG.has(gram)) continue;
          seenG.add(gram);
          let bucket = this.gramIndex.get(gram);
          if (!bucket) {
            bucket = [];
            this.gramIndex.set(gram, bucket);
          }
          if (bucket.length < 260) {
            bucket.push(idx);
          }
        }
      }
    }
  }

  public match(
    input: { channelKey?: string; epgChannelId?: string; tvgName?: string; name: string },
    manualEpgChannelId?: string,
    fuzzyEnabled = true
  ): EpgMatchResult {
    const withIcon = (
      id: string,
      strategy: EpgMatchResult['strategy'],
      score?: number
    ): EpgMatchResult => ({
      epgChannelId: id,
      strategy,
      score,
      icon: this.catalog.channelsById[id]?.icon,
    });

    if (manualEpgChannelId) {
      const exactManual =
        this.exactIdMap.get(manualEpgChannelId) ||
        this.lowerIdMap.get(manualEpgChannelId.toLowerCase()) ||
        manualEpgChannelId;
      return withIcon(exactManual, 'manual', 1);
    }

    const idCandidates = [input.epgChannelId, input.tvgName, input.channelKey].filter(
      Boolean
    ) as string[];
    for (const cand of idCandidates) {
      const exact = this.exactIdMap.get(cand);
      if (exact) return withIcon(exact, 'exact', 1);
      const low = this.lowerIdMap.get(cand.toLowerCase());
      if (low) return withIcon(low, 'exact', 1);
    }

    const nameCandidates = [input.epgChannelId, input.tvgName, input.name].filter(Boolean) as string[];
    for (const cand of nameCandidates) {
      const compact = normalizeFuzzyBaseName(cand).replace(/\s+/g, '');
      if (compact) {
        const hit = this.normalizedNameMap.get(compact);
        if (hit) return withIcon(hit, 'normalized', 1);
      }
    }

    if (!fuzzyEnabled) {
      return { epgChannelId: '', strategy: 'none' };
    }

    for (const cand of nameCandidates) {
      const compact = normalizeFuzzyBaseName(cand).replace(/\s+/g, '');
      if (compact.length < 3) continue;
      const gLen = compact.length >= 4 ? 3 : 2;
      const maxLenDiff = Math.max(5, Math.floor(compact.length * 0.55));
      const hitCounts = new Map<number, number>();
      const seenQ = new Set<string>();

      for (let i = 0; i <= compact.length - gLen; i++) {
        const qg = compact.slice(i, i + gLen);
        if (seenQ.has(qg)) continue;
        seenQ.add(qg);
        const bucket = this.gramIndex.get(qg);
        if (!bucket) continue;
        for (const eIdx of bucket) {
          hitCounts.set(eIdx, (hitCounts.get(eIdx) || 0) + 1);
        }
      }

      const minHits = seenQ.size >= 4 && hitCounts.size > 48 ? 2 : 1;
      let bestId = '';
      let bestScore = 0;
      for (const [eIdx, count] of hitCounts.entries()) {
        if (count < minHits) continue;
        const row = this.fuzzyEntries[eIdx];
        if (Math.abs(row.compact.length - compact.length) > maxLenDiff) continue;
        const sim = computeBigramDiceSimilarity(compact, row.compact);
        if (sim > bestScore) {
          bestScore = sim;
          bestId = row.id;
          if (bestScore >= 0.99) break;
        }
      }

      if (bestScore >= 0.78 && bestId) {
        return withIcon(bestId, 'fuzzy', bestScore);
      }
    }

    return { epgChannelId: '', strategy: 'none' };
  }
}

export function mergeXmltvCatalogs(catalogs: XmltvCatalog[]): XmltvCatalog {
  const channelsById: Record<string, EpgChannelMeta> = {};
  const programsByChannel: Record<string, EpgProgram[]> = {};
  const sourceUrls: string[] = [];

  for (const cat of catalogs) {
    for (const u of cat.sourceUrls) {
      if (!sourceUrls.includes(u)) sourceUrls.push(u);
    }
    for (const [cid, meta] of Object.entries(cat.channelsById)) {
      if (!channelsById[cid]) {
        channelsById[cid] = {
          id: cid,
          displayNames: [...meta.displayNames],
          icon: meta.icon,
        };
      } else {
        for (const dn of meta.displayNames) {
          if (!channelsById[cid].displayNames.includes(dn)) {
            channelsById[cid].displayNames.push(dn);
          }
        }
        if (!channelsById[cid].icon && meta.icon) {
          channelsById[cid].icon = meta.icon;
        }
      }
    }
    for (const [cid, progs] of Object.entries(cat.programsByChannel)) {
      if (!programsByChannel[cid] || programsByChannel[cid].length === 0) {
        programsByChannel[cid] = progs.slice();
      }
    }
  }

  return {
    channelsById,
    programsByChannel,
    sourceUrls,
    fetchedAt: Date.now(),
  };
}

function sanitizeCacheKey(profileId: string): string {
  return String(profileId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'default';
}

function pruneExpiredPrograms(catalog: XmltvCatalog, nowSec = Math.floor(Date.now() / 1000)): XmltvCatalog {
  const cutoffSec = nowSec - 24 * 3600;
  const prunedPrograms: Record<string, EpgProgram[]> = {};
  for (const [cid, list] of Object.entries(catalog.programsByChannel)) {
    const kept = list.filter((p) => (p.stopSec || p.startSec) >= cutoffSec);
    if (kept.length > 0) {
      prunedPrograms[cid] = kept;
    }
  }
  return {
    channelsById: catalog.channelsById,
    programsByChannel: prunedPrograms,
    sourceUrls: catalog.sourceUrls,
    fetchedAt: catalog.fetchedAt,
  };
}

/**
 * Converts a portal EPG program map (such as Stalker get_epg_info keyed by channel ID)
 * into a standard XmltvCatalog so Now/Next, 2D Grid, Zapping OSD, and Ctrl+K Guide search
 * all work identically across M3U, Xtream, and Stalker portals.
 */
export function buildCatalogFromProgramMap(
  programsByChannel: Record<string, EpgProgram[]>,
  sourceUrl: string,
  nowSec = Math.floor(Date.now() / 1000)
): XmltvCatalog {
  const minSec = nowSec - 6 * 3600;
  const maxSec = nowSec + 48 * 3600;
  const channelsById: Record<string, EpgChannelMeta> = {};
  const cleanPrograms: Record<string, EpgProgram[]> = {};

  for (const [chId, rawList] of Object.entries(programsByChannel || {})) {
    if (!chId || !Array.isArray(rawList) || rawList.length === 0) continue;
    const valid = rawList
      .filter((p) => {
        if (!p || !p.title || !p.startSec) return false;
        const stop = p.stopSec > p.startSec ? p.stopSec : p.startSec + 1800;
        return stop >= minSec && p.startSec <= maxSec;
      })
      .map((p) => ({
        ...p,
        channelId: p.channelId || chId,
        stopSec: p.stopSec > p.startSec ? p.stopSec : p.startSec + 1800,
      }))
      .sort((a, b) => a.startSec - b.startSec)
      .slice(0, 64);

    if (valid.length === 0) continue;
    channelsById[chId] = { id: chId, displayNames: [chId] };
    cleanPrograms[chId] = valid;
  }

  return {
    channelsById,
    programsByChannel: cleanPrograms,
    sourceUrls: [sourceUrl],
    fetchedAt: Date.now(),
  };
}

export class XmltvService {
  private readonly allowLoopbackUpstream: boolean;
  private readonly cacheDir?: string;
  private activeCatalog: XmltvCatalog | null = null;
  private matcherIndex: XmltvMatcherIndex | null = null;

  constructor(
    private readonly mappingStore: EpgMappingStore,
    opts?: { allowLoopbackUpstream?: boolean; cacheDir?: string }
  ) {
    this.allowLoopbackUpstream = Boolean(opts?.allowLoopbackUpstream);
    this.cacheDir = opts?.cacheDir;
  }

  private getCacheFilePath(profileId: string): string | null {
    if (!this.cacheDir) return null;
    return path.join(this.cacheDir, `${sanitizeCacheKey(profileId)}.json`);
  }

  public async saveToDiskCache(profileId: string, catalog: XmltvCatalog): Promise<void> {
    const filePath = this.getCacheFilePath(profileId);
    if (!filePath) return;
    try {
      const pruned = pruneExpiredPrograms(catalog);
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(pruned), 'utf8');
      await fsp.rename(tmp, filePath);
    } catch {
      // non-fatal disk cache failure
    }
  }

  public async loadFromDiskCache(profileId: string): Promise<XmltvCatalog | null> {
    const filePath = this.getCacheFilePath(profileId);
    if (!filePath) return null;
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as XmltvCatalog;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.channelsById ||
        !parsed.programsByChannel
      ) {
        return null;
      }
      const pruned = pruneExpiredPrograms(parsed);
      if (Object.keys(pruned.programsByChannel).length === 0) {
        return null;
      }
      this.setCatalog(pruned);
      return pruned;
    } catch {
      return null;
    }
  }

  public setCatalog(catalog: XmltvCatalog): void {
    this.activeCatalog = catalog;
    this.matcherIndex = new XmltvMatcherIndex(catalog);
  }

  public getCatalog(): XmltvCatalog | null {
    return this.activeCatalog;
  }

  public ingestPortalPrograms(
    profileId: string,
    programsByChannel: Record<string, EpgProgram[]>,
    sourceLabel: string,
    extraCatalog?: XmltvCatalog | null
  ): XmltvCatalog {
    const portalCat = buildCatalogFromProgramMap(programsByChannel, sourceLabel);
    const finalCat =
      extraCatalog && Object.keys(extraCatalog.programsByChannel).length > 0
        ? mergeXmltvCatalogs([portalCat, extraCatalog])
        : portalCat;
    this.setCatalog(finalCat);
    if (profileId && Object.keys(finalCat.programsByChannel).length > 0) {
      void this.saveToDiskCache(profileId, finalCat);
    }
    return finalCat;
  }

  public async loadFromFile(
    filePath: string,
    opts?: StreamingXmltvParseOptions
  ): Promise<XmltvCatalog> {
    const fileStream = fs.createReadStream(filePath);
    const decoded = createAutoGunzipStream(fileStream);
    const catalog = await parseXmltvStream(decoded, filePath, opts);
    this.setCatalog(catalog);
    return catalog;
  }

  public async loadFromUrls(
    urls: string[],
    opts?: { profileId?: string; userAgent?: string; referer?: string } & StreamingXmltvParseOptions
  ): Promise<XmltvCatalog> {
    const cleanUrls = Array.from(
      new Set(urls.map((u) => String(u || '').trim()).filter(Boolean))
    ).slice(0, 16);
    if (cleanUrls.length === 0) {
      const empty: XmltvCatalog = {
        channelsById: {},
        programsByChannel: {},
        sourceUrls: [],
        fetchedAt: Date.now(),
      };
      this.setCatalog(empty);
      return empty;
    }

    // Fetch with bounded concurrency (4) and settle individually so one dead feed never aborts the rest
    const concurrency = Math.min(4, cleanUrls.length);
    const settled: Array<{ ok: boolean; catalog?: XmltvCatalog; error?: unknown }> = new Array(
      cleanUrls.length
    );
    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (cursor < cleanUrls.length) {
        const idx = cursor++;
        try {
          const catalog = await this.fetchAndParseSingleUrl(cleanUrls[idx], opts);
          settled[idx] = { ok: true, catalog };
        } catch (error) {
          settled[idx] = { ok: false, error };
        }
      }
    });
    await Promise.all(workers);

    const results = settled
      .filter((s): s is { ok: true; catalog: XmltvCatalog } => Boolean(s?.ok && s.catalog))
      .map((s) => s.catalog);
    if (results.length === 0) {
      const firstErr = settled.find((s) => !s?.ok)?.error;
      throw firstErr instanceof Error ? firstErr : new Error('All XMLTV EPG feeds failed to load');
    }

    const merged = results.length === 1 ? results[0] : mergeXmltvCatalogs(results);
    this.setCatalog(merged);
    if (opts?.profileId) {
      void this.saveToDiskCache(opts.profileId, merged);
    }
    return merged;
  }

  private async fetchAndParseSingleUrl(
    initialUrl: string,
    opts?: { userAgent?: string; referer?: string } & StreamingXmltvParseOptions
  ): Promise<XmltvCatalog> {
    let currentUrl = initialUrl;
    let currentHeaders = sanitizeHeaders({
      'User-Agent': sanitizeHeaderValue(opts?.userAgent) || 'VortixTV/1.0 (Windows x64)',
      Accept: 'application/xml, text/xml, application/gzip, */*',
      'Accept-Encoding': 'gzip, deflate, br',
      ...(opts?.referer ? { Referer: opts.referer } : {}),
    });
    let redirectsUsed = 0;

    while (true) {
      const safeTarget = await resolveSafeTarget(currentUrl, {
        allowLoopback: this.allowLoopbackUpstream,
      });

      const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const client = safeTarget.isHttps ? https : http;
        const req = client.request(
          {
            hostname: safeTarget.resolvedIp,
            port: safeTarget.port,
            path: safeTarget.path,
            method: 'GET',
            servername: safeTarget.hostname,
            headers: { ...currentHeaders, Host: safeTarget.url.host },
            rejectUnauthorized: false,
            timeout: 45000,
          },
          resolve
        );
        req.once('timeout', () => req.destroy(new Error('XMLTV download timed out')));
        req.once('error', reject);
        req.end();
      });

      const status = res.statusCode || 502;
      if (
        (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
        res.headers.location
      ) {
        res.resume();
        if (redirectsUsed >= 5) {
          throw new Error('XMLTV exceeded max redirects (5)');
        }
        const nextUrl = new URL(res.headers.location, safeTarget.url);
        if (isCrossOrigin(safeTarget.url, nextUrl)) {
          currentHeaders = stripSensitiveHeadersForCrossOrigin(currentHeaders);
        }
        currentUrl = nextUrl.toString();
        redirectsUsed++;
        continue;
      }

      if (status >= 400) {
        res.resume();
        throw new Error(`XMLTV HTTP ${status}`);
      }

      const decodedStream = createAutoGunzipStream(res, res.headers['content-encoding']);
      return parseXmltvStream(decodedStream, safeTarget.url.toString(), opts);
    }
  }

  public async matchChannel(
    channel: { channelKey: string; epgChannelId?: string; tvgName?: string; name: string },
    profileId?: string,
    fuzzyEnabled = true
  ): Promise<EpgMatchResult> {
    const manual = await this.mappingStore.get(channel.channelKey, profileId);
    if (!this.matcherIndex) {
      return manual
        ? { epgChannelId: manual.epgChannelId, strategy: 'manual', score: 1 }
        : { epgChannelId: '', strategy: 'none' };
    }
    return this.matcherIndex.match(channel, manual?.epgChannelId, fuzzyEnabled);
  }

  public getProgramsInRange(
    epgChannelId: string,
    fromSec: number,
    toSec: number,
    offsetHours = 0
  ): EpgProgram[] {
    if (!this.activeCatalog) return [];
    const progs = this.activeCatalog.programsByChannel[epgChannelId] || [];
    const shift = Math.round(offsetHours * 3600);
    return progs
      .map((p) =>
        shift === 0
          ? p
          : { ...p, startSec: p.startSec + shift, stopSec: p.stopSec + shift }
      )
      .filter((p) => p.stopSec >= fromSec && p.startSec <= toSec);
  }

  public async getNowNextBatch(req: {
    profileId?: string;
    channels: Array<{ channelKey: string; epgChannelId?: string; tvgName?: string; name: string }>;
    offsetHours?: number;
    fuzzy?: boolean;
    nowSec?: number;
  }) {
    const nowSec = req.nowSec ?? Math.floor(Date.now() / 1000);
    const shift = Math.round((req.offsetHours ?? 0) * 3600);
    const out = [];
    for (const ch of req.channels) {
      const matched = await this.matchChannel(ch, req.profileId, req.fuzzy ?? true);
      let now: EpgProgram | undefined;
      let next: EpgProgram | undefined;
      if (matched.epgChannelId && this.activeCatalog) {
        const list = this.activeCatalog.programsByChannel[matched.epgChannelId] || [];
        for (const raw of list) {
          const startSec = raw.startSec + shift;
          const stopSec = raw.stopSec + shift;
          if (startSec <= nowSec && stopSec > nowSec) {
            now = { ...raw, startSec, stopSec };
          } else if (startSec > nowSec && !next) {
            next = { ...raw, startSec, stopSec };
            break;
          }
        }
      }
      out.push({
        channelKey: ch.channelKey,
        epgChannelId: matched.epgChannelId,
        matchStrategy: matched.strategy,
        icon: matched.icon,
        now,
        next,
      });
    }
    return out;
  }

  public async searchPrograms(req: {
    query: string;
    profileId?: string;
    channels?: Array<{
      id: string;
      channelKey: string;
      epgChannelId?: string;
      tvgName?: string;
      name: string;
    }>;
    offsetHours?: number;
    fuzzy?: boolean;
    nowSec?: number;
    horizonHours?: number;
    limit?: number;
  }): Promise<
    Array<{
      epgChannelId: string;
      channelId?: string;
      channelKey?: string;
      channelName: string;
      icon?: string;
      program: EpgProgram;
      isLiveNow: boolean;
    }>
  > {
    const q = String(req.query || '').trim().toLowerCase();
    if (!this.activeCatalog) return [];
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const nowSec = req.nowSec ?? Math.floor(Date.now() / 1000);
    const maxSec = nowSec + Math.max(1, Math.min(72, req.horizonHours ?? 24)) * 3600;
    const shift = Math.round((req.offsetHours ?? 0) * 3600);
    const limit = Math.max(1, Math.min(60, req.limit ?? 30));

    // Build reverse lookup: epgChannelId -> user's live channel(s)
    const liveByEpgId = new Map<
      string,
      { id: string; channelKey: string; name: string; icon?: string }
    >();
    if (Array.isArray(req.channels) && req.channels.length > 0) {
      const subset = req.channels.slice(0, 2500);
      for (const ch of subset) {
        const matched = await this.matchChannel(ch, req.profileId, req.fuzzy ?? true);
        if (matched.epgChannelId && !liveByEpgId.has(matched.epgChannelId)) {
          liveByEpgId.set(matched.epgChannelId, {
            id: ch.id,
            channelKey: ch.channelKey,
            name: ch.name,
            icon: matched.icon,
          });
        }
      }
    }

    const hits: Array<{
      epgChannelId: string;
      channelId?: string;
      channelKey?: string;
      channelName: string;
      icon?: string;
      program: EpgProgram;
      isLiveNow: boolean;
      rank: number;
    }> = [];

    const PLACEHOLDER_TITLE_RE =
      /^(?:no title available|no information|no epg|no data|unknown|n\/a|\.+|-+)$/i;
    const entries = Object.entries(this.activeCatalog.programsByChannel);

    for (const [epgChannelId, progs] of entries) {
      const mapped = liveByEpgId.get(epgChannelId);
      const meta = this.activeCatalog.channelsById[epgChannelId];
      const channelName = mapped?.name || meta?.displayNames?.[0] || epgChannelId;

      for (const raw of progs) {
        const cleanTitle = String(raw.title || '').trim();
        if (!cleanTitle || PLACEHOLDER_TITLE_RE.test(cleanTitle)) continue;
        const startSec = raw.startSec + shift;
        const stopSec = raw.stopSec + shift;
        if (stopSec <= nowSec || startSec > maxSec) continue;

        const isLiveNow = startSec <= nowSec && stopSec > nowSec;
        if (tokens.length === 0) {
          // Empty query in Guide tab: list currently airing live shows
          if (!isLiveNow) continue;
        } else {
          const hay = `${cleanTitle} ${raw.desc || ''} ${raw.category || ''}`.toLowerCase();
          let matchedAll = true;
          for (const tok of tokens) {
            if (!hay.includes(tok)) {
              matchedAll = false;
              break;
            }
          }
          if (!matchedAll) continue;
        }

        const titleLow = cleanTitle.toLowerCase();
        const titleHit = tokens.length > 0 && tokens.every((t) => titleLow.includes(t));
        const rank =
          (isLiveNow ? 1000 : 0) +
          (titleHit ? 200 : 0) +
          (mapped ? 150 : 0) -
          Math.max(0, startSec - nowSec) / 3600;

        hits.push({
          epgChannelId,
          channelId: mapped?.id,
          channelKey: mapped?.channelKey,
          channelName,
          icon: mapped?.icon || meta?.icon,
          program: { ...raw, title: cleanTitle, startSec, stopSec },
          isLiveNow,
          rank,
        });
      }
    }

    hits.sort((a, b) => b.rank - a.rank || a.program.startSec - b.program.startSec);
    return hits.slice(0, limit).map(({ rank: _rank, ...rest }) => rest);
  }
}
