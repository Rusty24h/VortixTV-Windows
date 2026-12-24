import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCategoryCuration,
  applyChannelOverridesToList,
  clearChannelOverride,
  deduplicateQualityChannels,
  deleteCustomGroup,
  extractCategoryPrefix,
  formatAccountExpiryBadge,
  getCategoryPrefs,
  groupCategoriesByPrefix,
  listCustomGroups,
  saveCategoryPrefs,
  saveChannelOverride,
  saveCustomGroup,
  toggleChannelInCustomGroup,
} from '../src/core/catalogManager';
import type { CatalogCategory, CatalogItem } from '../src/shared/types/media';

const memStore = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (memStore.has(k) ? memStore.get(k)! : null),
    setItem: (k: string, v: string) => {
      memStore.set(k, String(v));
    },
    removeItem: (k: string) => memStore.delete(k),
    clear: () => memStore.clear(),
  },
  configurable: true,
});

describe('Group 3 — Quick Clean, Category Curation, Channel Editor, Dedup & Account Badges', () => {
  beforeEach(() => {
    memStore.clear();
  });

  it('extracts normalized country/language prefixes and groups mega-portal categories cleanly', () => {
    expect(extractCategoryPrefix('UK| Sports UHD')).toBe('UK');
    expect(extractCategoryPrefix('AR - MBC Channels')).toBe('AR');
    expect(extractCategoryPrefix('4K-NF Movies')).toBe('4K');
    expect(extractCategoryPrefix('Documentaries')).toBe('OTHER');

    const cats: CatalogCategory[] = [
      { id: 'c1', name: 'UK| Sports', kind: 'live' },
      { id: 'c2', name: 'UK| Movies', kind: 'live' },
      { id: 'c3', name: 'AR - News', kind: 'live' },
      { id: 'c4', name: 'General', kind: 'live' },
    ];
    const buckets = groupCategoriesByPrefix(cats);
    expect(buckets[0]).toEqual({ prefix: 'UK', categoryIds: ['c1', 'c2'], count: 2 });
    expect(buckets[buckets.length - 1].prefix).toBe('OTHER');
  });

  it('applies pin-to-top, hidden, custom ordering, hide-empty, and hide-adult curation', () => {
    const cats: CatalogCategory[] = [
      { id: 'c1', name: 'US| Sports', kind: 'live', count: 50 },
      { id: 'c2', name: 'UK| News', kind: 'live', count: 20 },
      { id: 'c3', name: 'Empty Cat', kind: 'live', count: 0 },
      { id: 'c4', name: 'XXX Adult 18+', kind: 'live', count: 10 },
      { id: 'c5', name: 'FR| Cinema', kind: 'live', count: 35 },
    ];

    const prefs = saveCategoryPrefs('p1', 'live', {
      hiddenCategoryIds: ['c1'],
      pinnedCategoryIds: ['c5'],
      categoryOrder: ['c5', 'c2'],
    });
    expect(getCategoryPrefs('p1', 'live').pinnedCategoryIds).toEqual(['c5']);

    const curated = applyCategoryCuration(cats, prefs, { hideEmpty: true, hideAdult: true });
    expect(curated.map((c) => c.id)).toEqual(['c5', 'c2']);
  });

  it('persists Channel Editor overrides (rename, logo, hide, per-channel EPG offset) & Custom Groups', () => {
    const channels: CatalogItem[] = [
      { id: 'ch1', kind: 'live', name: 'UK: BBC ONE', categoryId: 'c1', cmd: 'http://a/1.ts' },
      { id: 'ch2', kind: 'live', name: 'UK: SKY NEWS', categoryId: 'c1', cmd: 'http://a/2.ts' },
    ];

    const ov = saveChannelOverride('p1', {
      channelId: 'ch1',
      customName: 'BBC One HD',
      customLogo: 'https://img/bbc.png',
      epgOffsetHours: 2,
    });
    saveChannelOverride('p1', { channelId: 'ch2', hidden: true });

    const applied = applyChannelOverridesToList(channels, {
      ...ov,
      ch2: { channelId: 'ch2', hidden: true },
    });
    expect(applied).toHaveLength(1);
    expect(applied[0].name).toBe('BBC One HD');
    expect(applied[0].logo).toBe('https://img/bbc.png');

    clearChannelOverride('p1', 'ch2');

    const groups = saveCustomGroup('p1', { name: 'Match Day', channelIds: ['ch1'] });
    expect(groups).toHaveLength(1);
    const toggled = toggleChannelInCustomGroup('p1', groups[0].id, 'ch2');
    expect(toggled[0].channelIds).toEqual(['ch1', 'ch2']);
    expect(deleteCustomGroup('p1', groups[0].id)).toHaveLength(0);
    expect(listCustomGroups('p1')).toHaveLength(0);
  });

  it('deduplicates SD/HD/FHD/4K channel variants preferring highest quality with backup links', () => {
    const channels: CatalogItem[] = [
      { id: '1', kind: 'live', name: 'UK: SKY SPORTS MAIN EVENT SD', categoryId: 'c1', cmd: 'http://s/sd.ts' },
      { id: '2', kind: 'live', name: 'UK: SKY SPORTS MAIN EVENT 4K ᵁᴴᴰ', categoryId: 'c1', cmd: 'http://s/4k.ts' },
      { id: '3', kind: 'live', name: 'UK: SKY SPORTS MAIN EVENT FHD', categoryId: 'c1', cmd: 'http://s/fhd.ts' },
      { id: '4', kind: 'live', name: 'UK: BBC ONE HD', categoryId: 'c1', cmd: 'http://s/bbc.ts' },
    ];

    const deduped = deduplicateQualityChannels(channels);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].id).toBe('2'); // 4K UHD promoted to primary
    expect(deduped[0].cmds).toHaveLength(3); // 4K + FHD + SD backup links preserved
    expect(deduped[0].cmds![1].cmd).toBe('http://s/fhd.ts');
    expect(deduped[0].cmds![2].cmd).toBe('http://s/sd.ts');
  });

  it('formats Xtream epoch & Stalker expiry dates into active / expiring-soon / expired badges', () => {
    const futureEpoch = String(Math.floor((Date.now() + 90 * 86_400_000) / 1000));
    const soonEpoch = String(Math.floor((Date.now() + 5 * 86_400_000) / 1000));
    const pastEpoch = String(Math.floor((Date.now() - 3 * 86_400_000) / 1000));

    expect(formatAccountExpiryBadge(futureEpoch)?.expired).toBe(false);
    expect(formatAccountExpiryBadge(soonEpoch)?.expiringSoon).toBe(true);
    expect(formatAccountExpiryBadge(pastEpoch)?.expired).toBe(true);
    expect(formatAccountExpiryBadge('Unlimited')?.label).toBe('Unlimited');
  });
});
