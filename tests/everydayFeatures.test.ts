import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileStore } from '../electron/services/profileStore';
import { buildXtreamTimeshiftUrl } from '../electron/services/xtreamService';
import {
  buildM3uCatchupUrl,
  formatRatingBadge,
  isAdultNameOrFlag,
  isCategoryLocked,
  isItemLocked,
} from '../src/core/desktopBridge';
import type { CatalogItem } from '../src/shared/types/media';
import type { AppSettings } from '../src/shared/types/profile';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe('Everyday IPTV Polish — Favorites, History, Parental PIN & Catch-Up', () => {
  it('persists Favorites & Watch History per profile and mirrors them into VTX1 backup storage', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-everyday-'));
    tempDirs.push(dir);

    const store = new ProfileStore(dir);
    const ch: CatalogItem = {
      id: 'xt_live_101',
      kind: 'live',
      name: 'BBC News HD',
      categoryId: 'news',
      cmd: 'http://example.com/live/u/p/101.ts',
    };

    const addRes = await store.toggleFavorite({
      id: ch.id,
      profileId: 'prof_1',
      kind: 'live',
      item: ch,
    });
    expect(addRes.isFavorite).toBe(true);
    expect(addRes.favorites).toHaveLength(1);

    await store.recordHistory({
      id: ch.id,
      profileId: 'prof_1',
      kind: 'live',
      title: ch.name,
      item: ch,
    });
    await store.recordHistory({
      id: 'xt_vod_55',
      profileId: 'prof_1',
      kind: 'vod',
      title: 'Inception',
    });
    // Re-watching ch moves it back to index 0 without duplicating
    await store.recordHistory({
      id: ch.id,
      profileId: 'prof_1',
      kind: 'live',
      title: ch.name,
      item: ch,
    });

    // Reload from disk in fresh instance
    const reloaded = new ProfileStore(dir);
    const favs = await reloaded.listFavorites('prof_1');
    expect(favs).toHaveLength(1);
    expect(favs[0].id).toBe('xt_live_101');

    const hist = await reloaded.listHistory('prof_1');
    expect(hist.map((h) => h.id)).toEqual(['xt_live_101', 'xt_vod_55']);

    // Backup payload carries fav_prof_1 & hist_prof_1 for VTX1 sync compatibility
    const backup = await reloaded.exportBackupPayload();
    expect(backup.storage.fav_prof_1).toContain('xt_live_101');
    expect(backup.storage.hist_prof_1).toContain('xt_vod_55');

    // Toggle again removes favorite cleanly
    const remRes = await reloaded.toggleFavorite({
      id: ch.id,
      profileId: 'prof_1',
      kind: 'live',
      item: ch,
    });
    expect(remRes.isFavorite).toBe(false);
    expect(remRes.favorites).toHaveLength(0);
  });

  it('locks adult categories by default with PIN 0000, hashes with scrypt, blocks unauthorized disable, and persists disable', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-pin-'));
    tempDirs.push(dir);

    const store = new ProfileStore(dir);
    // Fresh install starts locked with default PIN 0000
    const initialSettings = await store.getSettings();
    expect(initialSettings.parentalEnabled).toBe(true);
    expect(initialSettings.parentalPinSet).toBe(true);
    expect(await store.verifyParentalPin('0000')).toBe(true);
    expect(await store.verifyParentalPin('9999')).toBe(false);

    const badLen = await store.setParentalPin('12', '0000');
    expect(badLen.ok).toBe(false);

    // Changing PIN without valid current PIN fails
    const wrongCurrent = await store.setParentalPin('2468', '9999');
    expect(wrongCurrent.ok).toBe(false);

    const setRes = await store.setParentalPin('2468', '0000');
    expect(setRes.ok).toBe(true);

    const settings = await store.getSettings();
    expect(settings.parentalEnabled).toBe(true);
    expect(settings.parentalPinSet).toBe(true);
    // Raw hash must never leak through getSettings()
    expect('parentalPinHash' in (settings as unknown as Record<string, unknown>)).toBe(false);

    // Attempting to bypass PIN via updateSettings({ parentalEnabled: false }) is ignored
    const afterBypassAttempt = await store.updateSettings({ parentalEnabled: false });
    expect(afterBypassAttempt.parentalEnabled).toBe(true);

    expect(await store.verifyParentalPin('0000')).toBe(false);
    expect(await store.verifyParentalPin('2468')).toBe(true);

    const wrongDisable = await store.disableParental('0000');
    expect(wrongDisable.ok).toBe(false);

    const okDisable = await store.disableParental('2468');
    expect(okDisable.ok).toBe(true);
    expect((await store.getSettings()).parentalEnabled).toBe(false);

    // Explicit disable stays disabled across cold restart
    const reloaded = new ProfileStore(dir);
    const reloadedSettings = await reloaded.getSettings();
    expect(reloadedSettings.parentalEnabled).toBe(false);
    expect(reloadedSettings.parentalPinSet).toBe(false);
  });

  it('detects adult/censored categories and builds Xtream + M3U Catch-Up archive URLs', () => {
    const baseSettings: AppSettings = {
      theme: 'blue',
      surfaceTheme: 'liquid-glass',
      uiFontSize: 'normal',
      uiEffectsMode: 'full',
      language: 'en',
      streamFormat: 'auto',
      epgFuzzyEnabled: true,
      parentalEnabled: true,
      parentalPinSet: true,
    };

    expect(isAdultNameOrFlag('18+ Adult Channels', false)).toBe(true);
    expect(isAdultNameOrFlag('UK | XXX VIP', false)).toBe(true);
    expect(isAdultNameOrFlag('FOR ADULTS', false)).toBe(true);
    expect(isAdultNameOrFlag('UK | Sports 4K', false)).toBe(false);
    // Mainstream animation / YA labels must never trigger false-positive adult locks
    expect(isAdultNameOrFlag('4K ADULT-SWIM', false)).toBe(false);
    expect(isAdultNameOrFlag('Animation (Adult Swim)', false)).toBe(false);
    expect(isAdultNameOrFlag('Young Adult Movies', false)).toBe(false);
    expect(isAdultNameOrFlag('Adult Swim XXX', false)).toBe(true);

    expect(formatRatingBadge('6.385')).toBe('6.4');
    expect(formatRatingBadge('8.987')).toBe('9.0');
    expect(formatRatingBadge(7)).toBe('7.0');
    expect(formatRatingBadge('0')).toBeNull();
    expect(formatRatingBadge('0.0')).toBeNull();
    expect(formatRatingBadge('')).toBeNull();
    expect(formatRatingBadge(undefined)).toBeNull();
    expect(isCategoryLocked({ id: '99', name: 'For Adults 18+' }, baseSettings, false)).toBe(true);
    expect(isCategoryLocked({ id: '99', name: 'For Adults 18+' }, baseSettings, true)).toBe(false);
    expect(
      isItemLocked(
        { name: 'Regular Title', categoryId: '99', censored: true },
        baseSettings,
        false
      )
    ).toBe(true);

    // Xtream timeshift URL
    const xtUrl = buildXtreamTimeshiftUrl(
      { id: 'p', name: 'X', type: 'xtream', xtreamUrl: 'http://panel.test:8080', xtreamUser: 'u', xtreamPass: 'p' },
      '12345',
      1735000000,
      3600
    );
    expect(xtUrl).toBe('http://panel.test:8080/timeshift/u/p/60/2024-12-24:00-26/12345.ts');

    // M3U catchup template (append + flussonic)
    const m3uAppend = buildM3uCatchupUrl(
      {
        id: 'm1',
        kind: 'live',
        name: 'News',
        categoryId: 'news',
        cmd: 'http://cdn.test/live/ch1.m3u8',
        catchup: 'append',
        catchupSource: '?utc={utc}&duration={duration}',
      },
      { channelId: 'news', title: 'Morning Show', startSec: 1735000000, stopSec: 1735001800 }
    );
    expect(m3uAppend).toBe('http://cdn.test/live/ch1.m3u8?utc=1735000000&duration=1800');

    const m3uFlussonic = buildM3uCatchupUrl(
      {
        id: 'm2',
        kind: 'live',
        name: 'Sport',
        categoryId: 'sport',
        cmd: 'http://cdn.test/sport/index.m3u8',
        catchup: 'flussonic',
      },
      { channelId: 'sport', title: 'Match', startSec: 1735000000, stopSec: 1735003600 }
    );
    expect(m3uFlussonic).toBe('http://cdn.test/sport/archive-1735000000-3600.m3u8');
  });
});
