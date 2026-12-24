import type { CatalogItem, SeriesEpisode, SeriesSeason } from '../shared/types/media';
import type { PlaybackProgressRecord } from '../shared/types/playback';

export const VOD_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export interface VodBookmark {
  id: string;
  mediaId: string;
  positionSec: number;
  label: string;
  createdAt: number;
}

export interface DiscoveryFilter {
  kind: 'genre' | 'director' | 'cast';
  value: string;
}

const BOOKMARKS_KEY = 'vtx_vod_bookmarks_v1';
const SERIES_INTRO_KEY = 'vtx_series_intro_v1';
const MAX_BOOKMARKS_PER_MEDIA = 25;

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function listVodBookmarks(mediaId: string): VodBookmark[] {
  if (!mediaId) return [];
  const all = readJsonStorage<Record<string, VodBookmark[]>>(BOOKMARKS_KEY, {});
  const list = Array.isArray(all[mediaId]) ? all[mediaId] : [];
  return list.slice().sort((a, b) => a.positionSec - b.positionSec);
}

export function addVodBookmark(
  mediaId: string,
  positionSec: number,
  label?: string
): VodBookmark[] {
  if (!mediaId || !Number.isFinite(positionSec) || positionSec < 0) {
    return listVodBookmarks(mediaId);
  }
  const all = readJsonStorage<Record<string, VodBookmark[]>>(BOOKMARKS_KEY, {});
  const list = Array.isArray(all[mediaId]) ? all[mediaId].slice() : [];
  const rounded = Math.floor(positionSec);
  // Avoid duplicate bookmarks within 3 seconds
  const existingIdx = list.findIndex((b) => Math.abs(b.positionSec - rounded) <= 3);
  const entry: VodBookmark = {
    id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    mediaId,
    positionSec: rounded,
    label: (label || '').trim() || `Bookmark ${list.length + 1}`,
    createdAt: Date.now(),
  };
  if (existingIdx >= 0) {
    list[existingIdx] = { ...list[existingIdx], positionSec: rounded, label: entry.label };
  } else {
    list.push(entry);
  }
  list.sort((a, b) => a.positionSec - b.positionSec);
  if (list.length > MAX_BOOKMARKS_PER_MEDIA) {
    list.splice(0, list.length - MAX_BOOKMARKS_PER_MEDIA);
  }
  all[mediaId] = list;
  writeJsonStorage(BOOKMARKS_KEY, all);
  return list;
}

export function removeVodBookmark(mediaId: string, bookmarkId: string): VodBookmark[] {
  if (!mediaId) return [];
  const all = readJsonStorage<Record<string, VodBookmark[]>>(BOOKMARKS_KEY, {});
  const list = (Array.isArray(all[mediaId]) ? all[mediaId] : []).filter(
    (b) => b.id !== bookmarkId
  );
  if (list.length === 0) {
    delete all[mediaId];
  } else {
    all[mediaId] = list;
  }
  writeJsonStorage(BOOKMARKS_KEY, all);
  return list;
}

export function getSeriesIntroSkipSec(seriesId?: string, fallbackSec = 85): number {
  const safeFallback = Math.max(15, Math.min(300, Math.round(fallbackSec || 85)));
  if (!seriesId) return safeFallback;
  const map = readJsonStorage<Record<string, number>>(SERIES_INTRO_KEY, {});
  const val = map[seriesId];
  if (typeof val === 'number' && Number.isFinite(val) && val >= 15 && val <= 300) {
    return Math.round(val);
  }
  return safeFallback;
}

export function saveSeriesIntroSkipSec(seriesId: string, seconds: number): number {
  const clamped = Math.max(15, Math.min(300, Math.round(seconds)));
  if (!seriesId) return clamped;
  const map = readJsonStorage<Record<string, number>>(SERIES_INTRO_KEY, {});
  map[seriesId] = clamped;
  writeJsonStorage(SERIES_INTRO_KEY, map);
  return clamped;
}

export interface SkipIntroState {
  visible: boolean;
  introSec: number;
  targetSec: number;
}

/**
 * Determines whether the per-series Skip Intro floating button should be displayed.
 * Shown during the opening window [2s, introSec - 2s] when episode length exceeds introSec + 30s.
 */
export function computeSkipIntroState(
  positionSec: number,
  durationSec: number,
  introSec: number
): SkipIntroState {
  const safeIntro = Math.max(15, Math.min(300, Math.round(introSec || 85)));
  const visible =
    Number.isFinite(positionSec) &&
    Number.isFinite(durationSec) &&
    durationSec > safeIntro + 30 &&
    positionSec >= 2 &&
    positionSec < safeIntro - 2;
  return {
    visible,
    introSec: safeIntro,
    targetSec: safeIntro,
  };
}

/**
 * Returns true if the Resume Prompt dialog should be shown before starting a VOD/episode.
 */
export function shouldOfferResumePrompt(
  record: PlaybackProgressRecord | undefined,
  enabled = true
): boolean {
  if (!enabled || !record || record.completed) return false;
  if (record.positionSec < 30) return false;
  if (record.durationSec > 0 && record.positionSec / record.durationSec >= 0.94) {
    return false;
  }
  return true;
}

export interface NextEpisodeMatch {
  season: SeriesSeason;
  episode: SeriesEpisode;
}

/**
 * Finds the immediately following episode in the same season, or rolls over to Season N+1 Episode 1.
 */
export function findNextEpisode(
  seasons: SeriesSeason[],
  currentSeasonNum: number,
  currentEpisodeId: string
): NextEpisodeMatch | null {
  if (!seasons.length) return null;
  const sortedSeasons = seasons.slice().sort((a, b) => a.seasonNum - b.seasonNum);
  const sIdx = sortedSeasons.findIndex((s) => s.seasonNum === currentSeasonNum);
  if (sIdx < 0) return null;

  const season = sortedSeasons[sIdx];
  const epIdx = season.episodes.findIndex((e) => e.id === currentEpisodeId);
  if (epIdx >= 0 && epIdx + 1 < season.episodes.length) {
    return { season, episode: season.episodes[epIdx + 1] };
  }
  // Roll over to next season's first episode
  for (let nextS = sIdx + 1; nextS < sortedSeasons.length; nextS++) {
    const candSeason = sortedSeasons[nextS];
    if (candSeason.episodes.length > 0) {
      return { season: candSeason, episode: candSeason.episodes[0] };
    }
  }
  return null;
}

export function getSeasonProgressSummary(
  season: SeriesSeason,
  progressByMediaId: Map<string, PlaybackProgressRecord>
): { watched: number; total: number; allWatched: boolean } {
  const total = season.episodes.length;
  let watched = 0;
  for (const ep of season.episodes) {
    const rec = progressByMediaId.get(ep.id);
    if (rec?.completed || (rec && rec.durationSec > 0 && rec.positionSec / rec.durationSec >= 0.9)) {
      watched += 1;
    }
  }
  return { watched, total, allWatched: total > 0 && watched === total };
}

function normalizeTitleKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/^(?:4k|8k|uhd|fhd|hd|sd|en|uk|us|fr|de|ar|es|it|nf|amz|vip|top)\s*[-|:]\s*/i, '')
    .replace(/\((?:19|20)\d{2}\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchesDiscoveryFilter(item: CatalogItem, filter: DiscoveryFilter): boolean {
  const needle = filter.value.trim().toLowerCase();
  if (!needle) return true;
  if (filter.kind === 'genre') {
    const hay = `${item.genre || ''} ${item.categoryName || ''} ${item.desc || ''}`.toLowerCase();
    return hay.includes(needle);
  }
  if (filter.kind === 'director') {
    const hay = `${item.director || ''} ${item.desc || ''}`.toLowerCase();
    return hay.includes(needle);
  }
  const hay = `${item.cast || ''} ${item.desc || ''} ${item.name || ''}`.toLowerCase();
  return hay.includes(needle);
}

/**
 * Ranks "More Like This" titles from a candidate pool using TMDB recommendations (if available),
 * shared genres/category/director/cast, release year proximity, and rating, excluding exact self
 * and duplicate-quality copies of the same title.
 */
export function findSimilarCatalogItems(
  target: CatalogItem,
  pool: CatalogItem[],
  opts?: {
    targetGenres?: string[];
    targetDirector?: string;
    targetCast?: string[];
    tmdbSimilarTitles?: string[];
    limit?: number;
  }
): CatalogItem[] {
  const limit = opts?.limit ?? 12;
  const targetNorm = normalizeTitleKey(target.name);
  const targetGenres = new Set(
    (opts?.targetGenres && opts.targetGenres.length > 0
      ? opts.targetGenres
      : (target.genre || '').split(/[,/|]/)
    )
      .map((g) => g.trim().toLowerCase())
      .filter(Boolean)
  );
  const targetDir = (opts?.targetDirector || target.director || '').trim().toLowerCase();
  const targetCast = new Set(
    (opts?.targetCast || (target.cast || '').split(','))
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean)
  );
  const tmdbTitleSet = new Set(
    (opts?.tmdbSimilarTitles || []).map((t) => normalizeTitleKey(t)).filter(Boolean)
  );
  const targetYear = Number(target.year) || 0;

  const seenNorm = new Set<string>([targetNorm]);
  const scored: Array<{ item: CatalogItem; score: number }> = [];

  for (const cand of pool) {
    if (!cand || cand.id === target.id || cand.kind !== target.kind) continue;
    const norm = normalizeTitleKey(cand.name);
    if (!norm || seenNorm.has(norm)) continue;

    let score = 0;

    if (tmdbTitleSet.has(norm)) {
      score += 50;
    } else if (tmdbTitleSet.size > 0) {
      for (const t of tmdbTitleSet) {
        if (t.length >= 4 && (norm.includes(t) || t.includes(norm))) {
          score += 38;
          break;
        }
      }
    }

    if (cand.categoryId && cand.categoryId === target.categoryId) {
      score += 10;
    }

    if (targetGenres.size > 0 && cand.genre) {
      const candGenres = cand.genre.split(/[,/|]/).map((g) => g.trim().toLowerCase());
      for (const g of candGenres) {
        if (targetGenres.has(g)) score += 9;
      }
    }

    if (targetDir && cand.director && cand.director.toLowerCase().includes(targetDir)) {
      score += 16;
    }

    if (targetCast.size > 0 && cand.cast) {
      for (const actor of cand.cast.split(',')) {
        if (targetCast.has(actor.trim().toLowerCase())) score += 8;
      }
    }

    const candYear = Number(cand.year) || 0;
    if (targetYear > 1900 && candYear > 1900) {
      const diff = Math.abs(targetYear - candYear);
      if (diff <= 2) score += 5;
      else if (diff <= 5) score += 2;
    }

    const rating = Number(cand.rating) || 0;
    if (rating >= 7) score += Math.min(4, (rating - 6.5) * 1.2);

    if (score > 0) {
      seenNorm.add(norm);
      scored.push({ item: cand, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}
