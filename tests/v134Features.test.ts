import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfileStore } from '../electron/services/profileStore';
import { isSeparatorChannelName } from '../src/core/cinemaHelpers';
import { isAdultNameOrFlag } from '../src/core/desktopBridge';
import languagesMeta from '../src/i18n/languages.json';

const cleanupFns: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanupFns.length > 0) {
    const fn = cleanupFns.pop();
    if (fn) await fn();
  }
});

describe('v1.3.4 Features, Translations & Guardrails', () => {
  it('keeps all 43 language packs at 100% key parity with English and translates new v1.3.4 keys', async () => {
    const localesDir = path.resolve(process.cwd(), 'src', 'i18n', 'locales');
    const enRaw = await fs.readFile(path.join(localesDir, 'en.json'), 'utf8');
    const enDict = JSON.parse(enRaw) as Record<string, string>;
    const enKeys = Object.keys(enDict);

    expect(languagesMeta.length).toBe(43);
    expect(enKeys.length).toBeGreaterThanOrEqual(770);

    const requiredNewKeys = [
      'mode_guide',
      'mode_favorites',
      'mode_history',
      'mode_downloads',
      'auto_hide_controls',
      'auto_hide_off',
      'ambient_glow_label',
      'hide_divider_channels_label',
      'pin_dialog_title',
      'add_source_welcome_title',
      'add_source_connect',
      'drop_to_play_title',
      'load_portal_epg_now',
      'live_player_engine',
      'vod_player_engine',
    ];
    for (const k of requiredNewKeys) {
      expect(enDict[k], `en.json missing ${k}`).toBeTruthy();
    }

    let translatedNonEnglishCount = 0;

    for (const lang of languagesMeta) {
      const filePath = path.join(localesDir, `${lang.code}.json`);
      const raw = await fs.readFile(filePath, 'utf8');
      const dict = JSON.parse(raw) as Record<string, string>;

      const missing = enKeys.filter((k) => typeof dict[k] !== 'string' || dict[k].trim() === '');
      expect(missing, `Locale ${lang.code} has missing/empty keys: ${missing.slice(0, 5).join(', ')}`).toEqual([]);

      if (lang.code !== 'en') {
        const diffCount = requiredNewKeys.filter((k) => dict[k] !== enDict[k]).length;
        expect(diffCount, `Locale ${lang.code} did not translate new v1.3.4 keys`).toBeGreaterThanOrEqual(8);
        translatedNonEnglishCount += 1;
      }
    }

    expect(translatedNonEnglishCount).toBe(42);
  });

  it('detects adult category names with symbols and emojis while avoiding false positives', () => {
    expect(isAdultNameOrFlag('🔞 Adults Only')).toBe(true);
    expect(isAdultNameOrFlag('ADULT_18+')).toBe(true);
    expect(isAdultNameOrFlag('**XXX** Movies')).toBe(true);
    expect(isAdultNameOrFlag('FOR ADULTS')).toBe(true);
    expect(isAdultNameOrFlag('### ADULT ###')).toBe(true);
    expect(isAdultNameOrFlag('Sports HD', true)).toBe(true);

    // Safe entertainment categories should never trigger parental lock
    expect(isAdultNameOrFlag('Adult Swim')).toBe(false);
    expect(isAdultNameOrFlag('Young Adult Drama')).toBe(false);
    expect(isAdultNameOrFlag('US | News HD')).toBe(false);
  });

  it('identifies decorative IPTV divider/header rows so Search and Live TV can hide them', () => {
    expect(isSeparatorChannelName('##### 4K UHD #####')).toBe(true);
    expect(isSeparatorChannelName('===== SPORTS =====')).toBe(true);
    expect(isSeparatorChannelName('*** VIP CHANNELS ***')).toBe(true);
    expect(isSeparatorChannelName('BBC One HD')).toBe(false);
  });

  it('always keeps Full Glass active and supports Auto-Hide Controls Off (0) through 10s', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-v134-'));
    cleanupFns.push(() => fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined));

    // Simulate an older persisted config that had uiEffectsMode: 'lite'
    await fs.writeFile(
      path.join(tmpDir, 'vortix-state.json'),
      JSON.stringify({
        version: 1,
        profiles: [],
        activeProfileId: '',
        settings: { uiEffectsMode: 'lite', osdTimeoutSec: 5 },
        storage: {},
        favorites: [],
        history: [],
      }),
      'utf8'
    );

    const store = new ProfileStore(tmpDir);
    const loaded = await store.getSettings();
    expect(loaded.uiEffectsMode).toBe('full');
    expect(loaded.osdTimeoutSec).toBe(5);

    // Attempting to set lite is forced back to full
    const updatedEffects = await store.updateSettings({ uiEffectsMode: 'lite' });
    expect(updatedEffects.uiEffectsMode).toBe('full');

    // Auto-Hide Controls supports 0 (Off / Always Show) and valid timers
    const offRes = await store.updateSettings({ osdTimeoutSec: 0 });
    expect(offRes.osdTimeoutSec).toBe(0);

    const sevenRes = await store.updateSettings({ osdTimeoutSec: 7 });
    expect(sevenRes.osdTimeoutSec).toBe(7);

    // Reloading fresh instance confirms persistence
    const reloaded = await new ProfileStore(tmpDir).getSettings();
    expect(reloaded.uiEffectsMode).toBe('full');
    expect(reloaded.osdTimeoutSec).toBe(7);
  });
});
