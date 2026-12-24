import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  AppUpdateService,
  compareSemver,
  sanitizeUpdaterError,
  type ElectronUpdaterLike,
  type UpdaterFeedOptions,
} from '../electron/services/appUpdateService';
import type { AutoUpdateStatus } from '../src/shared/types/profile';

class FakeElectronUpdater extends EventEmitter implements ElectronUpdaterLike {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  allowPrerelease = true;
  allowDowngrade = true;
  channel: string | null = null;
  lastFeed: UpdaterFeedOptions | null = null;
  installed = false;

  setFeedURL(options: UpdaterFeedOptions): void {
    this.lastFeed = options;
  }

  async checkForUpdates(): Promise<unknown> {
    this.emit('checking-for-update');
    this.emit('update-available', {
      version: '1.2.0',
      releaseName: 'VortixTV v1.2.0',
    });
    return {};
  }

  async downloadUpdate(): Promise<string[]> {
    this.emit('download-progress', {
      percent: 55.4,
      bytesPerSecond: 5_242_880,
      transferred: 70_000_000,
      total: 126_000_000,
    });
    this.emit('update-downloaded', {
      version: '1.2.0',
      releaseName: 'VortixTV v1.2.0',
    });
    return ['VortixTV-1.2.0-win-x64-setup.exe'];
  }

  quitAndInstall(): void {
    this.installed = true;
  }
}

describe('IPTVnator-Style AppUpdateService', () => {
  it('compares semantic versions accurately', () => {
    expect(compareSemver('1.2.0', '1.1.0')).toBeGreaterThan(0);
    expect(compareSemver('v1.1.0', '1.1.0')).toBe(0);
    expect(compareSemver('1.0.9', '1.1.0')).toBeLessThan(0);
    expect(compareSemver('2.0.0', '1.9.9')).toBeGreaterThan(0);
  });

  it('sanitizes giant electron-updater 404 header/cookie dumps into clean single-line messages', () => {
    const rawDump =
      'HttpError: 404 "method: GET url: https://github.com/Rusty24h/VortixTV-Windows/releases.atom\\nPlease double check that your authentication token is correct. Headers: {\\"set-cookie\\": [\\"_gh_sess=secret123\\"]}"';
    const cleanNoToken = sanitizeUpdaterError(new Error(rawDump), false);
    expect(cleanNoToken).not.toContain('_gh_sess');
    expect(cleanNoToken).not.toContain('Headers:');
    expect(cleanNoToken).toContain('HTTP 404');
    expect(cleanNoToken).toContain('private');

    const cleanWithToken = sanitizeUpdaterError(new Error(rawDump), true);
    expect(cleanWithToken).toContain('token');
    expect(cleanWithToken).not.toContain('_gh_sess');
  });

  it('checks GitHub Releases API cleanly for Portable builds (available, up-to-date, and private 404)', async () => {
    const emitted: AutoUpdateStatus[] = [];
    const fetcher = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      if (!init?.headers?.Authorization) {
        return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            tag_name: 'v1.2.0',
            name: 'VortixTV v1.2.0',
            body: '## Highlights\n- New features',
            html_url: 'https://github.com/Rusty24h/VortixTV-Windows/releases/tag/v1.2.0',
            draft: false,
            prerelease: false,
          },
        ],
      };
    });

    let token: string | undefined;
    const svc = new AppUpdateService({
      currentVersion: '1.1.0',
      isPackaged: true,
      platform: 'win32',
      env: { PORTABLE_EXECUTABLE_DIR: 'C:\\Portable' },
      fetcher,
      getToken: async () => token,
      getCheckOnStartup: async () => true,
      onStatusChange: (s) => emitted.push(s),
    });

    expect(svc.getStatus().supportedSelfUpdate).toBe(false);

    // Without token on private repo -> clean sanitized error (no raw headers)
    const errRes = await svc.checkForUpdates();
    expect(errRes.state).toBe('error');
    expect(errRes.message).toContain('HTTP 404');

    // With token -> finds v1.2.0 + release notes + GitHub tag URL
    token = 'ghp_test_token';
    const okRes = await svc.checkForUpdates();
    expect(okRes.state).toBe('available');
    expect(okRes.availableVersion).toBe('1.2.0');
    expect(okRes.releaseNotes).toContain('New features');
    expect(okRes.releaseUrl).toBe(
      'https://github.com/Rusty24h/VortixTV-Windows/releases/tag/v1.2.0'
    );
  });

  it('applies explicit GitHub feed config and runs full NSIS check -> download -> install lifecycle', async () => {
    const fakeUpdater = new FakeElectronUpdater();
    const statuses: AutoUpdateStatus[] = [];
    const fetcher = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [
        {
          tag_name: 'v1.2.0',
          name: 'VortixTV v1.2.0',
          body: 'Bug fixes & faster startup',
          html_url: 'https://github.com/Rusty24h/VortixTV-Windows/releases/tag/v1.2.0',
          draft: false,
          prerelease: false,
        },
      ],
    }));

    const svc = new AppUpdateService({
      currentVersion: '1.1.0',
      isPackaged: true,
      platform: 'win32',
      env: {},
      updater: fakeUpdater,
      fetcher,
      getToken: async () => 'ghp_private_ok',
      getCheckOnStartup: async () => true,
      onStatusChange: (s) => statuses.push(s),
    });

    expect(svc.getStatus().supportedSelfUpdate).toBe(true);
    const checked = await svc.checkForUpdates();
    expect(fakeUpdater.lastFeed).toEqual({
      provider: 'github',
      owner: 'Rusty24h',
      repo: 'VortixTV-Windows',
      private: true,
      token: 'ghp_private_ok',
    });
    expect(fakeUpdater.channel).toBe('latest');
    expect(fakeUpdater.allowDowngrade).toBe(false);
    expect(fakeUpdater.allowPrerelease).toBe(false);
    expect(checked.state).toBe('available');
    expect(checked.releaseNotes).toBe('Bug fixes & faster startup');

    const dl = await svc.downloadUpdate();
    expect(dl.ok).toBe(true);
    expect(svc.getStatus().state).toBe('downloaded');
    expect(statuses.some((s) => s.state === 'downloading' && s.progressPct === 55.4)).toBe(true);

    expect(svc.installUpdate()).toBe(true);
    expect(fakeUpdater.installed).toBe(true);
  });
});
