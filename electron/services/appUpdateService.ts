import fs from 'node:fs';
import path from 'node:path';
import type { AutoUpdateStatus } from '../../src/shared/types/profile';

export const VORTIX_GITHUB_OWNER = 'Rusty24h';
export const VORTIX_GITHUB_REPO = 'VortixTV-Windows';
export const VORTIX_RELEASES_PAGE_URL = `https://github.com/${VORTIX_GITHUB_OWNER}/${VORTIX_GITHUB_REPO}/releases`;
export const VORTIX_RELEASES_API_URL = `https://api.github.com/repos/${VORTIX_GITHUB_OWNER}/${VORTIX_GITHUB_REPO}/releases`;

export interface UpdaterFeedOptions {
  provider: 'github';
  owner: string;
  repo: string;
  private?: boolean;
  token?: string;
}

export interface ElectronUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit?: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  channel: string | null;
  setFeedURL(options: UpdaterFeedOptions): void;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<string[]>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: 'checking-for-update', listener: () => void): this;
  on(
    event: 'update-available',
    listener: (info: { version: string; releaseName?: string | null; releaseNotes?: string | unknown[] | null }) => void
  ): this;
  on(event: 'update-not-available', listener: (info: { version?: string }) => void): this;
  on(
    event: 'download-progress',
    listener: (p: { percent: number; bytesPerSecond?: number; transferred?: number; total?: number }) => void
  ): this;
  on(
    event: 'update-downloaded',
    listener: (info: { version: string; releaseName?: string | null; releaseNotes?: string | unknown[] | null }) => void
  ): this;
  on(event: 'error', listener: (err: Error) => void): this;
}

export interface GitHubReleaseJson {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
}

export type ReleaseFetcherLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; statusText?: string; json(): Promise<unknown> }>;

export function normalizeVersion(value?: string | null): string {
  return String(value || '')
    .trim()
    .replace(/^v/i, '');
}

/**
 * Compares two semver strings (`a` vs `b`). Returns >0 if `a > b`, <0 if `a < b`, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const cleanA = normalizeVersion(a).split('-')[0];
  const cleanB = normalizeVersion(b).split('-')[0];
  const pa = cleanA.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = cleanB.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

/**
 * Strips giant HTTP header/cookie dumps from electron-updater errors into crisp,
 * single-line human-readable messages that never break UI layout.
 */
export function sanitizeUpdaterError(err: unknown, hasToken = false): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const compact = raw.replace(/\s+/g, ' ').trim();

  if (/\b404\b/.test(compact) || /releases\.atom/i.test(compact) || /No published versions/i.test(compact)) {
    return hasToken
      ? 'GitHub returned HTTP 404. Verify your GitHub token has read access to this repository.'
      : 'Cannot access GitHub Releases (HTTP 404 — repository is private). Make the repo public or enter a GitHub token below.';
  }
  if (/\b401\b|\b403\b|Unauthorized|Bad credentials/i.test(compact)) {
    return 'GitHub authentication failed (HTTP 401/403). Check your GitHub token or rate limit.';
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|fetch failed|network/i.test(compact)) {
    return 'Unable to reach GitHub Releases — please check your internet connection.';
  }
  if (/sha512|checksum|signature/i.test(compact)) {
    return 'Downloaded update failed integrity verification. Please retry or download manually.';
  }

  // Strip raw JSON header blobs or cookies if present
  const firstLine = raw.split(/\r?\n/)[0].replace(/Headers:.*$/i, '').trim();
  const clean = (firstLine || compact).slice(0, 150);
  return clean.length < firstLine.length ? `${clean}…` : clean || 'Unable to check for updates.';
}

export function isWindowsSelfUpdateSupported(opts: {
  isPackaged: boolean;
  platform?: NodeJS.Platform;
  resourcesPath?: string;
  env?: NodeJS.ProcessEnv;
}): boolean {
  if (!opts.isPackaged) return false;
  const plat = opts.platform ?? process.platform;
  if (plat !== 'win32') return false;
  const env = opts.env ?? process.env;
  // electron-builder Portable sets PORTABLE_EXECUTABLE_DIR and cannot run NSIS self-update
  if (env.PORTABLE_EXECUTABLE_DIR) return false;
  if (opts.resourcesPath) {
    try {
      return fs.existsSync(path.join(opts.resourcesPath, 'app-update.yml'));
    } catch {
      return false;
    }
  }
  return true;
}

export interface AppUpdateServiceOptions {
  currentVersion: string;
  isPackaged: boolean;
  resourcesPath?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  updater?: ElectronUpdaterLike | null;
  fetcher?: ReleaseFetcherLike;
  getToken: () => Promise<string | undefined>;
  getCheckOnStartup: () => Promise<boolean>;
  onStatusChange: (status: AutoUpdateStatus) => void;
}

/**
 * IPTVnator-inspired Electron Auto-Update Service:
 * - Applies explicit GitHub feed configuration (`setFeedURL` + `channel='latest'` + `allowDowngrade=false`)
 *   before every check (including optional token for private GitHub repos).
 * - Uses `electron-updater` for installed Windows NSIS builds (`supportedSelfUpdate: true`),
 *   and cleanly checks the GitHub Releases REST API for Portable / unpacked builds with release notes & manual download links.
 * - Sanitizes all updater errors so raw HTTP headers / cookies never reach the UI.
 */
export class AppUpdateService {
  private readonly currentVersion: string;
  private readonly supportedSelfUpdate: boolean;
  private readonly updater: ElectronUpdaterLike | null;
  private readonly fetcher: ReleaseFetcherLike;
  private status: AutoUpdateStatus;
  private checkInFlight: Promise<AutoUpdateStatus> | null = null;
  private lastTokenUsed = false;

  constructor(private readonly options: AppUpdateServiceOptions) {
    this.currentVersion = normalizeVersion(options.currentVersion) || '1.0.0';
    this.supportedSelfUpdate = isWindowsSelfUpdateSupported({
      isPackaged: options.isPackaged,
      platform: options.platform,
      resourcesPath: options.resourcesPath,
      env: options.env,
    });
    this.updater = this.supportedSelfUpdate ? (options.updater ?? null) : null;
    this.fetcher =
      options.fetcher ??
      ((url, init) => fetch(url, init) as Promise<{ ok: boolean; status: number; statusText?: string; json(): Promise<unknown> }>);

    this.status = {
      state: 'idle',
      currentVersion: this.currentVersion,
      releaseUrl: VORTIX_RELEASES_PAGE_URL,
      supportedSelfUpdate: this.supportedSelfUpdate,
      message: this.supportedSelfUpdate
        ? 'Ready to check GitHub Releases for updates.'
        : 'Portable / unpacked mode — checks GitHub Releases for manual download.',
    };

    if (this.updater) {
      this.updater.autoDownload = false;
      this.updater.autoInstallOnAppQuit = false;
      this.attachUpdaterListeners(this.updater);
    }
  }

  public getStatus(): AutoUpdateStatus {
    return { ...this.status };
  }

  public async checkOnStartup(): Promise<AutoUpdateStatus> {
    if (!this.options.isPackaged) {
      return this.getStatus();
    }
    const enabled = await this.options.getCheckOnStartup().catch(() => true);
    if (!enabled) {
      return this.getStatus();
    }
    return this.checkForUpdates();
  }

  public checkForUpdates(): Promise<AutoUpdateStatus> {
    if (this.checkInFlight) return this.checkInFlight;
    this.checkInFlight = this.runCheck().finally(() => {
      this.checkInFlight = null;
    });
    return this.checkInFlight;
  }

  public async downloadUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (!this.updater || !this.supportedSelfUpdate) {
      return {
        ok: false,
        error: 'Automatic in-app download is available in the installed Windows setup build. Use Open Releases Page for Portable.',
      };
    }
    if (this.status.state !== 'available') {
      return { ok: false, error: 'No pending update to download.' };
    }
    this.publish({
      state: 'downloading',
      progressPct: 0,
      message: `Downloading VortixTV v${this.status.availableVersion || ''}…`,
    });
    try {
      await this.updater.downloadUpdate();
      return { ok: true };
    } catch (err) {
      const msg = sanitizeUpdaterError(err, this.lastTokenUsed);
      this.publish({ state: 'error', message: msg });
      return { ok: false, error: msg };
    }
  }

  public installUpdate(): boolean {
    if (!this.updater || this.status.state !== 'downloaded') {
      return false;
    }
    try {
      this.updater.quitAndInstall(false, true);
      return true;
    } catch (err) {
      this.publish({
        state: 'error',
        message: sanitizeUpdaterError(err, this.lastTokenUsed),
      });
      return false;
    }
  }

  private attachUpdaterListeners(updater: ElectronUpdaterLike): void {
    updater.on('checking-for-update', () => {
      this.publish({
        state: 'checking',
        message: 'Checking GitHub Releases…',
      });
    });

    updater.on('update-available', (info) => {
      const ver = normalizeVersion(info.version);
      const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined;
      this.publish({
        state: 'available',
        availableVersion: ver,
        releaseName: info.releaseName || `VortixTV v${ver}`,
        releaseNotes: notes,
        releaseUrl: `${VORTIX_RELEASES_PAGE_URL}/tag/v${ver}`,
        checkedAt: Date.now(),
        message: `Update v${ver} is available.`,
      });
    });

    updater.on('update-not-available', () => {
      this.publish({
        state: 'not-available',
        availableVersion: undefined,
        checkedAt: Date.now(),
        message: `VortixTV v${this.currentVersion} is up to date.`,
      });
    });

    updater.on('download-progress', (p) => {
      const pct = Math.max(0, Math.min(100, Math.round((p.percent || 0) * 10) / 10));
      this.publish({
        state: 'downloading',
        progressPct: pct,
        bytesPerSecond: p.bytesPerSecond,
        transferredBytes: p.transferred,
        totalBytes: p.total,
        message: `Downloading update (${Math.round(pct)}%)…`,
      });
    });

    updater.on('update-downloaded', (info) => {
      const ver = normalizeVersion(info.version);
      this.publish({
        state: 'downloaded',
        availableVersion: ver,
        progressPct: 100,
        releaseUrl: `${VORTIX_RELEASES_PAGE_URL}/tag/v${ver}`,
        message: `v${ver} is ready — restart VortixTV to install.`,
      });
    });

    updater.on('error', (err) => {
      this.publish({
        state: 'error',
        checkedAt: Date.now(),
        message: sanitizeUpdaterError(err, this.lastTokenUsed),
      });
    });
  }

  private async runCheck(): Promise<AutoUpdateStatus> {
    const token = String((await this.options.getToken().catch(() => '')) || '').trim();
    this.lastTokenUsed = Boolean(token);

    this.publish({
      state: 'checking',
      message: 'Checking GitHub Releases…',
    });

    try {
      // 1. Check GitHub Releases REST API first (fast, returns clean release notes, works for Portable & private+token)
      const latest = await this.fetchLatestGitHubRelease(token || undefined);

      // 2. If NSIS self-update is supported and GitHub found a newer release (or to drive native differential download)
      if (this.updater) {
        this.applyFeedConfig(this.updater, token || undefined);
        if (latest && compareSemver(latest.version, this.currentVersion) <= 0) {
          this.publish({
            state: 'not-available',
            availableVersion: undefined,
            releaseNotes: latest.body || undefined,
            releaseUrl: latest.htmlUrl,
            checkedAt: Date.now(),
            message: `VortixTV v${this.currentVersion} is up to date.`,
          });
          return this.getStatus();
        }
        await this.updater.checkForUpdates();
        // Enrich with GitHub markdown release notes if electron-updater omitted them
        if (latest && this.status.state === 'available' && !this.status.releaseNotes && latest.body) {
          this.publish({
            releaseNotes: latest.body,
            releaseUrl: latest.htmlUrl,
          });
        }
        return this.getStatus();
      }

      // 3. Portable / unpacked build path: evaluate directly from GitHub Releases API
      if (!latest) {
        this.publish({
          state: 'not-available',
          checkedAt: Date.now(),
          message: `No published releases found. Running v${this.currentVersion}.`,
        });
        return this.getStatus();
      }

      if (compareSemver(latest.version, this.currentVersion) > 0) {
        this.publish({
          state: 'available',
          availableVersion: latest.version,
          releaseName: latest.name || `VortixTV v${latest.version}`,
          releaseNotes: latest.body || undefined,
          releaseUrl: latest.htmlUrl,
          checkedAt: Date.now(),
          message: `Update v${latest.version} is available on GitHub Releases.`,
        });
      } else {
        this.publish({
          state: 'not-available',
          availableVersion: undefined,
          releaseUrl: latest.htmlUrl,
          checkedAt: Date.now(),
          message: `VortixTV v${this.currentVersion} is up to date.`,
        });
      }
      return this.getStatus();
    } catch (err) {
      this.publish({
        state: 'error',
        checkedAt: Date.now(),
        message: sanitizeUpdaterError(err, this.lastTokenUsed),
      });
      return this.getStatus();
    }
  }

  private applyFeedConfig(updater: ElectronUpdaterLike, token?: string): void {
    const feed: UpdaterFeedOptions = {
      provider: 'github',
      owner: VORTIX_GITHUB_OWNER,
      repo: VORTIX_GITHUB_REPO,
    };
    if (token) {
      feed.private = true;
      feed.token = token;
    }
    updater.setFeedURL(feed);
    updater.allowPrerelease = false;
    updater.channel = 'latest';
    updater.allowDowngrade = false;
  }

  private async fetchLatestGitHubRelease(token?: string): Promise<{
    version: string;
    name: string;
    body: string;
    htmlUrl: string;
  } | null> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': `VortixTV-Windows/${this.currentVersion}`,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await this.fetcher(`${VORTIX_RELEASES_API_URL}?per_page=10`, {
        headers,
        signal: ctrl.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
      }
      const list = await res.json();
      if (!Array.isArray(list)) return null;

      for (const item of list as GitHubReleaseJson[]) {
        if (!item || item.draft || item.prerelease || !item.tag_name) continue;
        const version = normalizeVersion(item.tag_name);
        if (!version) continue;
        return {
          version,
          name: item.name || item.tag_name,
          body: String(item.body || '').trim(),
          htmlUrl: item.html_url || `${VORTIX_RELEASES_PAGE_URL}/tag/${item.tag_name}`,
        };
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private publish(patch: Partial<AutoUpdateStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      currentVersion: this.currentVersion,
      supportedSelfUpdate: this.supportedSelfUpdate,
      releaseUrl: patch.releaseUrl || this.status.releaseUrl || VORTIX_RELEASES_PAGE_URL,
    };
    this.options.onStatusChange(this.getStatus());
  }
}
