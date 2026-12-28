import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AppSettings,
  FavoriteEntry,
  PortalProfile,
  SurfaceTheme,
  ThemeAccent,
  VortixBackupPayload,
  WatchHistoryEntry,
} from '../../src/shared/types/profile';
import { buildVortixBackupPayload, isAllowedVtxStorageKey } from './vtxSync';

interface PersistedAppState {
  version: 1;
  profiles: PortalProfile[];
  activeProfileId: string;
  settings: AppSettings;
  storage: Record<string, string>;
  favorites: FavoriteEntry[];
  history: WatchHistoryEntry[];
  parentalPinHash?: string;
  parentalDisabledByUser?: boolean;
}

const MAX_HISTORY_ENTRIES = 150;
const PIN_RE = /^\d{4,8}$/;
const DEFAULT_PARENTAL_PIN = '0000';

function hashParentalPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyParentalPinHash(pin: string, storedHash?: string): boolean {
  if (!storedHash || !pin) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  try {
    const expected = Buffer.from(hex, 'hex');
    const actual = crypto.scryptSync(pin, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'blue',
  surfaceTheme: 'liquid-glass',
  uiScale: 100,
  uiFontSize: 'normal',
  uiEffectsMode: 'full',
  posterDensity: 'comfortable',
  channelDensity: 'comfortable',
  showPosterTitles: true,
  stripChannelPrefixes: false,
  reduceMotion: false,
  language: 'en',
  streamFormat: 'auto',
  epgFuzzyEnabled: true,
  autoplayNextEpisode: true,
  nextEpisodeCountdownSec: 10,
  resumePromptEnabled: true,
  defaultSkipIntroSec: 85,
  defaultAspectRatio: 'fit',
  audioNightMode: false,
  audioDelayMs: 0,
  osdTimeoutSec: 3,
  autoReconnectEnabled: true,
  preferredAudioLang: 'auto',
  preferredSubLang: 'off',
  subtitleFont: 'sans',
  subtitleSize: 'medium',
  subtitleColor: '#ffffff',
  subtitleTextOpacity: 100,
  subtitleBgColor: '#000000',
  subtitleBgOpacity: 68,
  subtitleEdge: 'outline',
  subtitlePosition: 'bottom',
  subtitleOffsetSec: 0,
  dualSubtitlesEnabled: false,
  openSubtitlesAutoFetch: false,
  hideEmptyCategories: false,
  hideAdultCategories: false,
  hideDividerChannels: false,
  dedupChannelsEnabled: false,
  mergedLivePlaylists: false,
  timeshiftEnabled: true,
  playlistAutoUpdate: 'manual',
  epgRefreshHours: 12,
  startupMode: 'home',
  windowStartupMode: 'last',
  clockFormat: '24h',
  backupReminderDays: 30,
  checkUpdatesOnStartup: true,
  parentalEnabled: true,
  autoFallbackExternalMpv: false,
  minimizeToTray: false,
  ambientGlow: 'subtle',
};

const VALID_THEMES = new Set<ThemeAccent>(['blue', 'purple', 'cyan', 'green', 'red', 'amber', 'rose']);
const VALID_SURFACES = new Set<SurfaceTheme>(['liquid-glass', 'classic-dark', 'black-oled']);
const VALID_AMBIENT_GLOW = new Set(['off', 'subtle', 'vivid']);

export class ProfileStore {
  private readonly filePath: string;
  private loadPromise: Promise<void> | null = null;
  private state: PersistedAppState = {
    version: 1,
    profiles: [],
    activeProfileId: '',
    settings: { ...DEFAULT_SETTINGS },
    storage: {},
    favorites: [],
    history: [],
  };

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'vortix-state.json');
  }

  private ensureLoaded(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = await fs.readFile(this.filePath, 'utf8');
          const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
          if (parsed && typeof parsed === 'object') {
            const disabledByUser = Boolean(parsed.parentalDisabledByUser);
            const hasExistingHash =
              typeof parsed.parentalPinHash === 'string' && parsed.parentalPinHash.length > 0;
            const mergedSettings: AppSettings = {
              ...DEFAULT_SETTINGS,
              ...(parsed.settings || {}),
              uiEffectsMode: 'full',
            };
            let pinHash: string | undefined = hasExistingHash ? parsed.parentalPinHash : undefined;
            if (!pinHash && !disabledByUser) {
              pinHash = hashParentalPin(DEFAULT_PARENTAL_PIN);
              mergedSettings.parentalEnabled = true;
            } else if (disabledByUser) {
              mergedSettings.parentalEnabled = false;
            }
            this.state = {
              version: 1,
              profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
              activeProfileId: String(parsed.activeProfileId || ''),
              settings: mergedSettings,
              storage: parsed.storage && typeof parsed.storage === 'object' ? parsed.storage : {},
              favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
              history: Array.isArray(parsed.history) ? parsed.history : [],
              parentalPinHash: pinHash,
              parentalDisabledByUser: disabledByUser,
            };
            return;
          }
        } catch {
          // first launch: lock adult categories by default with PIN 0000
        }
        this.state.parentalPinHash = hashParentalPin(DEFAULT_PARENTAL_PIN);
        this.state.parentalDisabledByUser = false;
        this.state.settings.parentalEnabled = true;
      })();
    }
    return this.loadPromise;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }

  public async listProfiles(): Promise<{ profiles: PortalProfile[]; activeProfileId: string }> {
    await this.ensureLoaded();
    return {
      profiles: this.state.profiles.slice(),
      activeProfileId: this.state.activeProfileId,
    };
  }

  public async getProfileById(id: string): Promise<PortalProfile | null> {
    await this.ensureLoaded();
    return this.state.profiles.find((p) => p.id === id) || null;
  }

  public async saveProfile(profile: PortalProfile): Promise<PortalProfile> {
    await this.ensureLoaded();
    const id = String(profile.id || '').trim() || `prof_${Date.now()}`;
    const clean: PortalProfile = { ...profile, id };
    const idx = this.state.profiles.findIndex((p) => p.id === id);
    if (idx >= 0) {
      this.state.profiles[idx] = clean;
    } else {
      this.state.profiles.push(clean);
    }
    if (!this.state.activeProfileId) {
      this.state.activeProfileId = id;
    }
    await this.persist();
    return clean;
  }

  public async deleteProfile(profileId: string): Promise<boolean> {
    await this.ensureLoaded();
    const before = this.state.profiles.length;
    this.state.profiles = this.state.profiles.filter((p) => p.id !== profileId);
    if (this.state.profiles.length === before) {
      return false;
    }
    if (this.state.activeProfileId === profileId) {
      this.state.activeProfileId = this.state.profiles[0]?.id || '';
    }
    await this.persist();
    return true;
  }

  public async setActiveProfile(profileId: string): Promise<string> {
    await this.ensureLoaded();
    this.state.activeProfileId = String(profileId || '');
    await this.persist();
    return this.state.activeProfileId;
  }

  public async getSettings(): Promise<AppSettings> {
    await this.ensureLoaded();
    return {
      ...this.state.settings,
      parentalPinSet: Boolean(this.state.parentalPinHash),
      parentalEnabled: Boolean(this.state.parentalPinHash && this.state.settings.parentalEnabled),
    };
  }

  public async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    await this.ensureLoaded();
    const safePatch: Partial<AppSettings> = { ...patch };
    delete safePatch.parentalPinSet;
    // Prevent disabling parental lock without PIN verification via disableParental()
    if (this.state.parentalPinHash && this.state.settings.parentalEnabled && safePatch.parentalEnabled === false) {
      delete safePatch.parentalEnabled;
    }
    const merged: AppSettings = { ...this.state.settings, ...safePatch, uiEffectsMode: 'full' };
    if (!VALID_THEMES.has(merged.theme)) {
      merged.theme = this.state.settings.theme;
    }
    if (!VALID_SURFACES.has(merged.surfaceTheme)) {
      merged.surfaceTheme = this.state.settings.surfaceTheme;
    }
    if (merged.ambientGlow && !VALID_AMBIENT_GLOW.has(merged.ambientGlow)) {
      merged.ambientGlow = this.state.settings.ambientGlow || 'subtle';
    }
    if (typeof merged.uiScale === 'number' && Number.isFinite(merged.uiScale)) {
      merged.uiScale = Math.max(85, Math.min(150, Math.round(merged.uiScale)));
    } else {
      merged.uiScale = 100;
    }
    merged.parentalEnabled = Boolean(this.state.parentalPinHash && merged.parentalEnabled);
    this.state.settings = merged;
    await this.persist();
    return this.getSettings();
  }

  // --- Favorites (persisted + mirrored into VTX1 storage under fav_<profileId>) ---

  private syncFavoriteStorage(profileId: string): void {
    const ids = this.state.favorites
      .filter((f) => f.profileId === profileId)
      .map((f) => f.id);
    this.state.storage[`fav_${profileId || 'default'}`] = JSON.stringify(ids);
  }

  public async listFavorites(profileId?: string): Promise<FavoriteEntry[]> {
    await this.ensureLoaded();
    const list = profileId
      ? this.state.favorites.filter((f) => f.profileId === profileId)
      : this.state.favorites;
    return list.slice().sort((a, b) => b.addedAt - a.addedAt);
  }

  public async toggleFavorite(
    entry: Omit<FavoriteEntry, 'addedAt'>
  ): Promise<{ isFavorite: boolean; favorites: FavoriteEntry[] }> {
    await this.ensureLoaded();
    const pid = String(entry.profileId || 'default');
    const idx = this.state.favorites.findIndex((f) => f.profileId === pid && f.id === entry.id);
    let isFavorite = false;
    if (idx >= 0) {
      this.state.favorites.splice(idx, 1);
      isFavorite = false;
    } else {
      this.state.favorites.unshift({
        ...entry,
        profileId: pid,
        addedAt: Date.now(),
      });
      isFavorite = true;
    }
    this.syncFavoriteStorage(pid);
    await this.persist();
    return {
      isFavorite,
      favorites: await this.listFavorites(pid),
    };
  }

  public async clearFavorites(profileId?: string): Promise<boolean> {
    await this.ensureLoaded();
    if (profileId) {
      this.state.favorites = this.state.favorites.filter((f) => f.profileId !== profileId);
      this.syncFavoriteStorage(profileId);
    } else {
      this.state.favorites = [];
      for (const k of Object.keys(this.state.storage)) {
        if (k.startsWith('fav_')) delete this.state.storage[k];
      }
    }
    await this.persist();
    return true;
  }

  // --- Watch History (capped at 150, deduplicated, mirrored under hist_<profileId>) ---

  private syncHistoryStorage(profileId: string): void {
    const ids = this.state.history
      .filter((h) => h.profileId === profileId)
      .slice(0, 50)
      .map((h) => h.id);
    this.state.storage[`hist_${profileId || 'default'}`] = JSON.stringify(ids);
  }

  public async listHistory(profileId?: string): Promise<WatchHistoryEntry[]> {
    await this.ensureLoaded();
    const list = profileId
      ? this.state.history.filter((h) => h.profileId === profileId)
      : this.state.history;
    return list.slice().sort((a, b) => b.watchedAt - a.watchedAt);
  }

  public async recordHistory(
    entry: Omit<WatchHistoryEntry, 'watchedAt'>
  ): Promise<WatchHistoryEntry[]> {
    await this.ensureLoaded();
    const pid = String(entry.profileId || 'default');
    this.state.history = this.state.history.filter(
      (h) => !(h.profileId === pid && h.id === entry.id)
    );
    this.state.history.unshift({
      ...entry,
      profileId: pid,
      watchedAt: Date.now(),
    });
    if (this.state.history.length > MAX_HISTORY_ENTRIES) {
      this.state.history = this.state.history.slice(0, MAX_HISTORY_ENTRIES);
    }
    this.syncHistoryStorage(pid);
    await this.persist();
    return this.listHistory(pid);
  }

  public async removeHistory(id: string, profileId?: string): Promise<WatchHistoryEntry[]> {
    await this.ensureLoaded();
    this.state.history = this.state.history.filter((h) =>
      profileId ? !(h.profileId === profileId && h.id === id) : h.id !== id
    );
    if (profileId) this.syncHistoryStorage(profileId);
    await this.persist();
    return this.listHistory(profileId);
  }

  public async clearHistory(profileId?: string): Promise<boolean> {
    await this.ensureLoaded();
    if (profileId) {
      this.state.history = this.state.history.filter((h) => h.profileId !== profileId);
      this.syncHistoryStorage(profileId);
    } else {
      this.state.history = [];
      for (const k of Object.keys(this.state.storage)) {
        if (k.startsWith('hist_')) delete this.state.storage[k];
      }
    }
    await this.persist();
    return true;
  }

  // --- Parental PIN Control (scrypt hashed, timing-safe verified) ---

  public async setParentalPin(
    newPin: string,
    currentPin?: string
  ): Promise<{ ok: boolean; error?: string }> {
    await this.ensureLoaded();
    const cleanNew = String(newPin || '').trim();
    if (!PIN_RE.test(cleanNew)) {
      return { ok: false, error: 'PIN must be 4 to 8 numeric digits.' };
    }
    if (this.state.parentalPinHash) {
      if (!verifyParentalPinHash(String(currentPin || '').trim(), this.state.parentalPinHash)) {
        return { ok: false, error: 'Current PIN is incorrect.' };
      }
    }
    this.state.parentalPinHash = hashParentalPin(cleanNew);
    this.state.parentalDisabledByUser = false;
    this.state.settings.parentalEnabled = true;
    await this.persist();
    return { ok: true };
  }

  public async verifyParentalPin(pin: string): Promise<boolean> {
    await this.ensureLoaded();
    if (!this.state.parentalPinHash) return true;
    return verifyParentalPinHash(String(pin || '').trim(), this.state.parentalPinHash);
  }

  public async disableParental(currentPin: string): Promise<{ ok: boolean; error?: string }> {
    await this.ensureLoaded();
    if (this.state.parentalPinHash) {
      if (!verifyParentalPinHash(String(currentPin || '').trim(), this.state.parentalPinHash)) {
        return { ok: false, error: 'Current PIN is incorrect.' };
      }
    }
    this.state.parentalPinHash = undefined;
    this.state.parentalDisabledByUser = true;
    this.state.settings.parentalEnabled = false;
    await this.persist();
    return { ok: true };
  }

  public async exportBackupPayload(
    overrides?: Partial<VortixBackupPayload> & { compactQr?: boolean }
  ): Promise<VortixBackupPayload> {
    await this.ensureLoaded();
    return buildVortixBackupPayload({
      profiles: overrides?.profiles ?? this.state.profiles,
      activeProfileId: overrides?.activeProfileId ?? this.state.activeProfileId,
      theme: overrides?.theme ?? this.state.settings.theme,
      uiFontSize: overrides?.uiFontSize ?? this.state.settings.uiFontSize,
      uiEffectsMode: overrides?.uiEffectsMode ?? this.state.settings.uiEffectsMode,
      storage: overrides?.compactQr
        ? {}
        : { ...this.state.storage, ...(overrides?.storage || {}) },
    });
  }

  public async applyBackupPayload(payload: VortixBackupPayload): Promise<{
    restoredKeys: number;
    restoredProfiles: number;
  }> {
    await this.ensureLoaded();
    let restoredKeys = 0;
    for (const [k, v] of Object.entries(payload.storage || {})) {
      if (isAllowedVtxStorageKey(k)) {
        this.state.storage[k] = String(v);
        restoredKeys += 1;
      }
    }
    let restoredProfiles = 0;
    if (Array.isArray(payload.profiles) && payload.profiles.length > 0) {
      this.state.profiles = payload.profiles;
      restoredProfiles = payload.profiles.length;
    }
    if (payload.activeProfileId) {
      this.state.activeProfileId = payload.activeProfileId;
    }
    if (VALID_THEMES.has(payload.theme as ThemeAccent)) {
      this.state.settings.theme = payload.theme as ThemeAccent;
    }
    if (payload.uiEffectsMode === 'full' || payload.uiEffectsMode === 'lite') {
      this.state.settings.uiEffectsMode = payload.uiEffectsMode;
    }
    await this.persist();
    return { restoredKeys, restoredProfiles };
  }

  public async exportFullJsonBackup(
    rendererExtras?: Record<string, string>
  ): Promise<string> {
    await this.ensureLoaded();
    this.state.settings.lastBackupAt = Date.now();
    await this.persist();
    const doc = {
      format: 'vortixtv-windows-backup-v1',
      exportedAt: new Date().toISOString(),
      profiles: this.state.profiles,
      activeProfileId: this.state.activeProfileId,
      settings: this.state.settings,
      favorites: this.state.favorites,
      history: this.state.history,
      storage: this.state.storage,
      rendererExtras: rendererExtras && typeof rendererExtras === 'object' ? rendererExtras : {},
    };
    return JSON.stringify(doc, null, 2);
  }

  public async importFullJsonBackup(rawJson: string): Promise<{
    ok: boolean;
    restoredProfiles: number;
    restoredFavorites: number;
    rendererExtras: Record<string, string>;
    error?: string;
  }> {
    await this.ensureLoaded();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        restoredProfiles: 0,
        restoredFavorites: 0,
        rendererExtras: {},
        error: 'Invalid JSON backup file.',
      };
    }

    if (!parsed || typeof parsed !== 'object' || parsed.format !== 'vortixtv-windows-backup-v1') {
      return {
        ok: false,
        restoredProfiles: 0,
        restoredFavorites: 0,
        rendererExtras: {},
        error: 'Unrecognized VortixTV backup format.',
      };
    }

    let restoredProfiles = 0;
    if (Array.isArray(parsed.profiles)) {
      this.state.profiles = parsed.profiles as PortalProfile[];
      restoredProfiles = this.state.profiles.length;
    }
    if (typeof parsed.activeProfileId === 'string') {
      this.state.activeProfileId = parsed.activeProfileId;
    } else if (this.state.profiles.length > 0 && !this.state.activeProfileId) {
      this.state.activeProfileId = this.state.profiles[0].id;
    }
    if (parsed.settings && typeof parsed.settings === 'object') {
      const incoming = parsed.settings as Partial<AppSettings>;
      delete incoming.parentalPinSet;
      this.state.settings = { ...DEFAULT_SETTINGS, ...this.state.settings, ...incoming };
      this.state.settings.parentalEnabled = Boolean(
        this.state.parentalPinHash && this.state.settings.parentalEnabled
      );
    }
    let restoredFavorites = 0;
    if (Array.isArray(parsed.favorites)) {
      this.state.favorites = parsed.favorites as FavoriteEntry[];
      restoredFavorites = this.state.favorites.length;
    }
    if (Array.isArray(parsed.history)) {
      this.state.history = (parsed.history as WatchHistoryEntry[]).slice(0, MAX_HISTORY_ENTRIES);
    }
    if (parsed.storage && typeof parsed.storage === 'object') {
      for (const [k, v] of Object.entries(parsed.storage as Record<string, unknown>)) {
        if (isAllowedVtxStorageKey(k)) {
          this.state.storage[k] = String(v);
        }
      }
    }

    const rendererExtras: Record<string, string> = {};
    if (parsed.rendererExtras && typeof parsed.rendererExtras === 'object') {
      for (const [k, v] of Object.entries(parsed.rendererExtras as Record<string, unknown>)) {
        if (k.startsWith('vtx_') && typeof v === 'string') {
          rendererExtras[k] = v;
        }
      }
    }

    await this.persist();
    return {
      ok: true,
      restoredProfiles,
      restoredFavorites,
      rendererExtras,
    };
  }
}
