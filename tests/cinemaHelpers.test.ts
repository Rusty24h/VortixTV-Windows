import { beforeEach, describe, expect, it } from 'vitest';
import {
  addVodBookmark,
  computeSkipIntroState,
  findNextEpisode,
  findSimilarCatalogItems,
  getSeasonProgressSummary,
  getSeriesIntroSkipSec,
  listVodBookmarks,
  matchesDiscoveryFilter,
  removeVodBookmark,
  saveSeriesIntroSkipSec,
  shouldOfferResumePrompt,
} from '../src/core/cinemaHelpers';
import type { CatalogItem, SeriesSeason } from '../src/shared/types/media';
import type { PlaybackProgressRecord } from '../src/shared/types/playback';

// Minimal in-memory localStorage mock for Node test environment
const memoryStore = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (memoryStore.has(k) ? memoryStore.get(k)! : null),
    setItem: (k: string, v: string) => {
      memoryStore.set(k, String(v));
    },
    removeItem: (k: string) => {
      memoryStore.delete(k);
    },
    clear: () => memoryStore.clear(),
  },
  configurable: true,
});

describe('Group 1 — Cinema VOD & Binge-Watching helpers', () => {
  beforeEach(() => {
    memoryStore.clear();
  });

  it('persists, deduplicates nearby, sorts, and deletes VOD bookmarks per media item', () => {
    addVodBookmark('vod_1', 640, 'Action scene');
    addVodBookmark('vod_1', 125, 'Opening');
    // Within 3s deduplicates instead of creating noisy duplicate
    addVodBookmark('vod_1', 126, 'Opening refined');
    const list = listVodBookmarks('vod_1');
    expect(list).toHaveLength(2);
    expect(list[0].positionSec).toBe(126);
    expect(list[0].label).toBe('Opening refined');
    expect(list[1].positionSec).toBe(640);

    const remaining = removeVodBookmark('vod_1', list[0].id);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].positionSec).toBe(640);
  });

  it('persists custom per-series Skip Intro duration and computes active Skip Intro window', () => {
    expect(getSeriesIntroSkipSec('ser_1', 85)).toBe(85);
    expect(saveSeriesIntroSkipSec('ser_1', 105)).toBe(105);
    expect(getSeriesIntroSkipSec('ser_1', 85)).toBe(105);

    expect(computeSkipIntroState(1, 2700, 105).visible).toBe(false);
    expect(computeSkipIntroState(12, 2700, 105)).toEqual({
      visible: true,
      introSec: 105,
      targetSec: 105,
    });
    expect(computeSkipIntroState(104, 2700, 105).visible).toBe(false);
    // Short clips don't show Skip Intro
    expect(computeSkipIntroState(10, 110, 105).visible).toBe(false);
  });

  it('decides Resume Prompt eligibility cleanly and finds next episodes across seasons', () => {
    const mkRec = (mediaId: string, positionSec: number, durationSec: number, completed = false): PlaybackProgressRecord => ({
      mediaId,
      player: 'html5',
      positionSec,
      durationSec,
      completed,
      updatedAt: Date.now(),
    });

    expect(shouldOfferResumePrompt(mkRec('v1', 20, 3600))).toBe(false);
    expect(shouldOfferResumePrompt(mkRec('v1', 420, 3600))).toBe(true);
    expect(shouldOfferResumePrompt(mkRec('v1', 3500, 3600))).toBe(false); // >= 94%
    expect(shouldOfferResumePrompt(mkRec('v1', 420, 3600, true))).toBe(false);
    expect(shouldOfferResumePrompt(mkRec('v1', 420, 3600), false)).toBe(false);

    const seasons: SeriesSeason[] = [
      {
        seasonNum: 1,
        name: 'Season 1',
        episodes: [
          { id: 'e1', seasonNum: 1, episodeNum: 1, title: 'Pilot', cmd: 'http://a/1.mp4' },
          { id: 'e2', seasonNum: 1, episodeNum: 2, title: 'Second', cmd: 'http://a/2.mp4' },
        ],
      },
      {
        seasonNum: 2,
        name: 'Season 2',
        episodes: [
          { id: 'e3', seasonNum: 2, episodeNum: 1, title: 'Return', cmd: 'http://a/3.mp4' },
        ],
      },
    ];

    expect(findNextEpisode(seasons, 1, 'e1')?.episode.id).toBe('e2');
    // Rolls over from S1 finale to S2E1
    expect(findNextEpisode(seasons, 1, 'e2')?.episode.id).toBe('e3');
    expect(findNextEpisode(seasons, 2, 'e3')).toBeNull();

    const progMap = new Map<string, PlaybackProgressRecord>([
      ['e1', mkRec('e1', 2400, 2400, true)],
      ['e2', mkRec('e2', 2250, 2400, false)],
    ]);
    expect(getSeasonProgressSummary(seasons[0], progMap)).toEqual({
      watched: 2,
      total: 2,
      allWatched: true,
    });
  });

  it('filters by clickable Genre/Director/Cast chips and ranks More Like This titles cleanly', () => {
    const mkVod = (id: string, name: string, extra: Partial<CatalogItem> = {}): CatalogItem => ({
      id,
      kind: 'vod',
      name,
      categoryId: 'cat_scifi',
      categoryName: 'Sci-Fi Movies',
      cmd: `http://vod/${id}.mp4`,
      ...extra,
    });

    const target = mkVod('m1', '4K - The Matrix (1999)', {
      genre: 'Action, Sci-Fi',
      director: 'Lana Wachowski',
      cast: 'Keanu Reeves, Laurence Fishburne',
      year: '1999',
    });

    const pool: CatalogItem[] = [
      target,
      mkVod('m1_dup', 'HD - The Matrix (1999)'), // duplicate quality copy should be excluded
      mkVod('m2', 'Inception (2010)', { genre: 'Sci-Fi, Thriller', year: '2010', rating: '8.8' }),
      mkVod('m3', 'John Wick (2014)', {
        categoryId: 'cat_action',
        genre: 'Action',
        cast: 'Keanu Reeves',
        year: '2014',
      }),
      mkVod('m4', 'Dark City (1998)', { genre: 'Sci-Fi', year: '1998', rating: '7.6' }),
      mkVod('m5', 'Random Comedy (2023)', { categoryId: 'cat_com', categoryName: 'Comedy', genre: 'Comedy', year: '2023' }),
    ];

    expect(matchesDiscoveryFilter(pool[3], { kind: 'cast', value: 'Keanu Reeves' })).toBe(true);
    expect(matchesDiscoveryFilter(pool[0], { kind: 'director', value: 'Wachowski' })).toBe(true);
    expect(matchesDiscoveryFilter(pool[2], { kind: 'genre', value: 'Sci-Fi' })).toBe(true);
    expect(matchesDiscoveryFilter(pool[5], { kind: 'genre', value: 'Sci-Fi' })).toBe(false);

    const similar = findSimilarCatalogItems(target, pool, {
      targetGenres: ['Action', 'Sci-Fi'],
      targetCast: ['Keanu Reeves'],
      tmdbSimilarTitles: ['Dark City'],
      limit: 5,
    });

    expect(similar.map((s) => s.id)).not.toContain('m1');
    expect(similar.map((s) => s.id)).not.toContain('m1_dup');
    // TMDB recommendation 'Dark City' ranks first
    expect(similar[0].id).toBe('m4');
    // Keanu Reeves + Action movie 'John Wick' is included
    expect(similar.map((s) => s.id)).toContain('m3');
  });
});
