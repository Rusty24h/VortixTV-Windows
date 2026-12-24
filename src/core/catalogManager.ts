import type { CatalogCategory, CatalogItem, CatalogKind, ChannelLink } from '../shared/types/media';
import { isAdultNameOrFlag } from './desktopBridge';

export interface CategoryCurationPrefs {
  hiddenCategoryIds: string[];
  pinnedCategoryIds: string[];
  categoryOrder: string[];
}

export interface ChannelOverride {
  channelId: string;
  customName?: string;
  customLogo?: string;
  hidden?: boolean;
  epgOffsetHours?: number;
}

export interface CustomChannelGroup {
  id: string;
  name: string;
  channelIds: string[];
}

export interface PrefixBucket {
  prefix: string;
  categoryIds: string[];
  count: number;
}

const CAT_PREFS_KEY = 'vtx_catalog_prefs_v1';
const CH_OVERRIDES_KEY = 'vtx_channel_overrides_v1';
const CUSTOM_GROUPS_KEY = 'vtx_custom_groups_v1';

function readStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, val: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors
  }
}

export function getCategoryPrefs(profileId: string, kind: CatalogKind): CategoryCurationPrefs {
  const all = readStorage<Record<string, CategoryCurationPrefs>>(CAT_PREFS_KEY, {});
  const key = `${profileId || 'default'}:${kind}`;
  const entry = all[key];
  return {
    hiddenCategoryIds: Array.isArray(entry?.hiddenCategoryIds) ? entry.hiddenCategoryIds : [],
    pinnedCategoryIds: Array.isArray(entry?.pinnedCategoryIds) ? entry.pinnedCategoryIds : [],
    categoryOrder: Array.isArray(entry?.categoryOrder) ? entry.categoryOrder : [],
  };
}

export function saveCategoryPrefs(
  profileId: string,
  kind: CatalogKind,
  prefs: CategoryCurationPrefs
): CategoryCurationPrefs {
  const all = readStorage<Record<string, CategoryCurationPrefs>>(CAT_PREFS_KEY, {});
  const key = `${profileId || 'default'}:${kind}`;
  const clean: CategoryCurationPrefs = {
    hiddenCategoryIds: Array.from(new Set(prefs.hiddenCategoryIds)),
    pinnedCategoryIds: Array.from(new Set(prefs.pinnedCategoryIds)),
    categoryOrder: Array.from(new Set(prefs.categoryOrder)),
  };
  all[key] = clean;
  writeStorage(CAT_PREFS_KEY, all);
  return clean;
}

/**
 * Extracts normalized country/language/provider prefixes from category names
 * (e.g. "UK| Sports" -> "UK", "AR - MBC" -> "AR", "4K-NF Movies" -> "4K", "VIP: Cinema" -> "VIP").
 */
export function extractCategoryPrefix(name: string): string {
  const s = String(name || '').trim();
  if (!s) return 'OTHER';
  const m = s.match(/^[\s★☆•●▪\-[]*([A-Za-z0-9]{2,6})(?:\s*[-|:/\]>]+|\s+)/);
  if (m && m[1]) {
    const tok = m[1].toUpperCase();
    if (!/^(?:THE|AND|FOR|ALL|TOP|NEW|HOT)$/.test(tok)) {
      return tok;
    }
  }
  return 'OTHER';
}

export function groupCategoriesByPrefix(categories: CatalogCategory[]): PrefixBucket[] {
  const map = new Map<string, string[]>();
  for (const cat of categories) {
    const p = extractCategoryPrefix(cat.name);
    const list = map.get(p) || [];
    list.push(cat.id);
    map.set(p, list);
  }
  const buckets: PrefixBucket[] = Array.from(map.entries()).map(([prefix, categoryIds]) => ({
    prefix,
    categoryIds,
    count: categoryIds.length,
  }));
  buckets.sort((a, b) => {
    if (a.prefix === 'OTHER') return 1;
    if (b.prefix === 'OTHER') return -1;
    return b.count - a.count || a.prefix.localeCompare(b.prefix);
  });
  return buckets;
}

/**
 * Applies Hidden, Pinned, Custom Order, Hide Empty, and Hide Adult rules to a category list.
 */
export function applyCategoryCuration(
  categories: CatalogCategory[],
  prefs: CategoryCurationPrefs,
  opts: { hideEmpty?: boolean; hideAdult?: boolean; includeHidden?: boolean } = {}
): CatalogCategory[] {
  const hiddenSet = new Set(prefs.hiddenCategoryIds);
  const pinnedSet = new Set(prefs.pinnedCategoryIds);
  const orderIdx = new Map<string, number>();
  prefs.categoryOrder.forEach((id, idx) => orderIdx.set(id, idx));

  const filtered = categories.filter((c) => {
    if (!opts.includeHidden && hiddenSet.has(c.id)) return false;
    if (opts.hideEmpty && typeof c.count === 'number' && c.count === 0) return false;
    if (opts.hideAdult && isAdultNameOrFlag(c.name, c.censored)) return false;
    return true;
  });

  return filtered.slice().sort((a, b) => {
    const aPin = pinnedSet.has(a.id) ? 0 : 1;
    const bPin = pinnedSet.has(b.id) ? 0 : 1;
    if (aPin !== bPin) return aPin - bPin;

    const aOrd = orderIdx.has(a.id) ? orderIdx.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const bOrd = orderIdx.has(b.id) ? orderIdx.get(b.id)! : Number.MAX_SAFE_INTEGER;
    if (aOrd !== bOrd) return aOrd - bOrd;
    return 0;
  });
}

// --- Channel Overrides & Custom Groups ---

export function getChannelOverrides(profileId: string): Record<string, ChannelOverride> {
  const all = readStorage<Record<string, Record<string, ChannelOverride>>>(CH_OVERRIDES_KEY, {});
  return all[profileId || 'default'] || {};
}

export function saveChannelOverride(
  profileId: string,
  override: ChannelOverride
): Record<string, ChannelOverride> {
  const all = readStorage<Record<string, Record<string, ChannelOverride>>>(CH_OVERRIDES_KEY, {});
  const pid = profileId || 'default';
  const cur = { ...(all[pid] || {}) };
  cur[override.channelId] = {
    channelId: override.channelId,
    customName: override.customName?.trim() || undefined,
    customLogo: override.customLogo?.trim() || undefined,
    hidden: Boolean(override.hidden),
    epgOffsetHours:
      typeof override.epgOffsetHours === 'number' && Number.isFinite(override.epgOffsetHours)
        ? override.epgOffsetHours
        : undefined,
  };
  all[pid] = cur;
  writeStorage(CH_OVERRIDES_KEY, all);
  return cur;
}

export function clearChannelOverride(
  profileId: string,
  channelId: string
): Record<string, ChannelOverride> {
  const all = readStorage<Record<string, Record<string, ChannelOverride>>>(CH_OVERRIDES_KEY, {});
  const pid = profileId || 'default';
  const cur = { ...(all[pid] || {}) };
  delete cur[channelId];
  all[pid] = cur;
  writeStorage(CH_OVERRIDES_KEY, all);
  return cur;
}

export function listCustomGroups(profileId: string): CustomChannelGroup[] {
  const all = readStorage<Record<string, CustomChannelGroup[]>>(CUSTOM_GROUPS_KEY, {});
  const list = all[profileId || 'default'];
  return Array.isArray(list) ? list : [];
}

export function saveCustomGroup(
  profileId: string,
  group: Omit<CustomChannelGroup, 'id'> & { id?: string }
): CustomChannelGroup[] {
  const all = readStorage<Record<string, CustomChannelGroup[]>>(CUSTOM_GROUPS_KEY, {});
  const pid = profileId || 'default';
  const list = Array.isArray(all[pid]) ? all[pid].slice() : [];
  const id = group.id || `cg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const clean: CustomChannelGroup = {
    id,
    name: group.name.trim() || 'Custom Group',
    channelIds: Array.from(new Set(group.channelIds)),
  };
  const idx = list.findIndex((g) => g.id === id);
  if (idx >= 0) list[idx] = clean;
  else list.push(clean);
  all[pid] = list;
  writeStorage(CUSTOM_GROUPS_KEY, all);
  return list;
}

export function deleteCustomGroup(profileId: string, groupId: string): CustomChannelGroup[] {
  const all = readStorage<Record<string, CustomChannelGroup[]>>(CUSTOM_GROUPS_KEY, {});
  const pid = profileId || 'default';
  const next = (Array.isArray(all[pid]) ? all[pid] : []).filter((g) => g.id !== groupId);
  all[pid] = next;
  writeStorage(CUSTOM_GROUPS_KEY, all);
  return next;
}

export function toggleChannelInCustomGroup(
  profileId: string,
  groupId: string,
  channelId: string
): CustomChannelGroup[] {
  const groups = listCustomGroups(profileId);
  const target = groups.find((g) => g.id === groupId);
  if (!target) return groups;
  const exists = target.channelIds.includes(channelId);
  const nextIds = exists
    ? target.channelIds.filter((id) => id !== channelId)
    : [...target.channelIds, channelId];
  return saveCustomGroup(profileId, { ...target, channelIds: nextIds });
}

export function applyChannelOverridesToList(
  channels: CatalogItem[],
  overrides: Record<string, ChannelOverride>,
  opts: { showHidden?: boolean } = {}
): CatalogItem[] {
  const out: CatalogItem[] = [];
  for (const ch of channels) {
    const ov = overrides[ch.id];
    if (ov?.hidden && !opts.showHidden) continue;
    if (!ov) {
      out.push(ch);
    } else {
      out.push({
        ...ch,
        name: ov.customName || ch.name,
        logo: ov.customLogo || ch.logo,
      });
    }
  }
  return out;
}

// --- Duplicate Quality Channel Dedup / Merge ---

function scoreChannelQuality(name: string): { rank: number; label: string } {
  const s = String(name || '');
  if (/8K|4320/i.test(s)) return { rank: 6, label: '8K' };
  if (/4K|UHD|2160|ᵁᴴᴰ|³⁸⁴⁰/i.test(s)) return { rank: 5, label: '4K UHD' };
  if (/RAW|ᴿᴬᵂ|HEVC|H265|50FPS|60FPS/i.test(s)) return { rank: 4, label: 'FHD RAW' };
  if (/FHD|1080/i.test(s)) return { rank: 3, label: '1080p FHD' };
  if (/\bHD\b|720/i.test(s)) return { rank: 2, label: '720p HD' };
  if (/\bSD\b|480/i.test(s)) return { rank: 1, label: 'SD' };
  return { rank: 2, label: 'Stream' };
}

export function normalizeChannelDedupKey(name: string): string {
  return String(name || '')
    .replace(/[ᵁᴴᴰᴿᴬᵂ³⁸⁴⁰ᴾ⁶⁰ᶠᵖˢ⁸ᴷ◉●★☆]+/g, ' ')
    .replace(/\b(?:8K|4K|UHD|FHD|HD|SD|RAW|HEVC|H\.?265|H\.?264|1080p?|720p?|2160p?|50fps|60fps|VIP|BACKUP|BKUP|SERVER\s*\d+|S\d+)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF]+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Collapses duplicate quality variants of the same channel into the highest-quality primary
 * channel while preserving alternate/backup streams in `item.cmds`.
 */
export function deduplicateQualityChannels(channels: CatalogItem[]): CatalogItem[] {
  const groups = new Map<string, CatalogItem[]>();
  const order: string[] = [];

  for (const ch of channels) {
    if (!ch.name || ch.name.includes('#####')) {
      const uniqueKey = `__raw_${ch.id}`;
      order.push(uniqueKey);
      groups.set(uniqueKey, [ch]);
      continue;
    }
    const key = normalizeChannelDedupKey(ch.name) || `__raw_${ch.id}`;
    if (!groups.has(key)) {
      order.push(key);
      groups.set(key, [ch]);
    } else {
      groups.get(key)!.push(ch);
    }
  }

  const result: CatalogItem[] = [];
  for (const key of order) {
    const items = groups.get(key)!;
    if (items.length === 1) {
      result.push(items[0]);
      continue;
    }
    const sorted = items.slice().sort((a, b) => {
      return scoreChannelQuality(b.name).rank - scoreChannelQuality(a.name).rank;
    });
    const best = sorted[0];
    const links: ChannelLink[] = sorted.map((it) => ({
      cmd: it.cmd,
      useTmp: it.useTmpLink,
      label: `${scoreChannelQuality(it.name).label} · ${it.name}`,
      drmMeta: it.drmMeta,
    }));
    result.push({
      ...best,
      cmds: links,
    });
  }

  return result;
}

/**
 * Formats an Xtream Unix epoch or Stalker ISO/date expiry string into a compact status badge.
 */
export function formatAccountExpiryBadge(rawExp?: string): {
  label: string;
  expired: boolean;
  expiringSoon: boolean;
} | null {
  const s = String(rawExp || '').trim();
  if (!s || s === '0' || s.toLowerCase() === 'null' || s.toLowerCase() === 'unlimited') {
    return s.toLowerCase() === 'unlimited'
      ? { label: 'Unlimited', expired: false, expiringSoon: false }
      : null;
  }
  let ms = NaN;
  if (/^\d{9,13}$/.test(s)) {
    const num = Number(s);
    ms = s.length <= 10 ? num * 1000 : num;
  } else {
    ms = Date.parse(s);
  }
  if (!Number.isFinite(ms)) {
    return { label: s.slice(0, 16), expired: false, expiringSoon: false };
  }
  const now = Date.now();
  const daysLeft = Math.ceil((ms - now) / 86_400_000);
  const dateStr = new Date(ms).toISOString().slice(0, 10);
  if (daysLeft < 0) {
    return { label: `Expired (${dateStr})`, expired: true, expiringSoon: false };
  }
  if (daysLeft <= 14) {
    return { label: `Exp ${daysLeft}d (${dateStr})`, expired: false, expiringSoon: true };
  }
  return { label: `Exp ${dateStr}`, expired: false, expiringSoon: false };
}
