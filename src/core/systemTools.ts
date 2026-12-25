import type { AppKeymap, AppSettings, ClockFormatKind } from '../shared/types/profile';

export const DEFAULT_KEYMAP: AppKeymap = {
  epg: 'g',
  channels: 'c',
  episodes: 'e',
  multiview: 'm',
  aspect: 'a',
  recall: 'l',
  bookmark: 'b',
};

export const KEYMAP_ACTIONS: Array<{
  action: keyof AppKeymap;
  label: string;
  description: string;
}> = [
  { action: 'epg', label: '2D EPG Guide', description: 'Toggle the multi-channel EPG matrix' },
  { action: 'channels', label: 'Channel Drawer', description: 'Open fullscreen quick channel list' },
  { action: 'episodes', label: 'Episodes Drawer', description: 'Open in-player episode switcher' },
  { action: 'multiview', label: 'Multi-View 2x2', description: 'Toggle 4-stream Multi-View grid' },
  { action: 'aspect', label: 'Cycle Aspect Ratio', description: 'Switch Fit / 16:9 / Zoom / Stretch' },
  { action: 'recall', label: 'Recall Last Channel', description: 'Jump back to previous live channel' },
  { action: 'bookmark', label: 'Add VOD Bookmark', description: 'Save timestamp bookmark in movie/episode' },
];

export function resolveKeymap(partial?: Partial<AppKeymap>): AppKeymap {
  const out: AppKeymap = { ...DEFAULT_KEYMAP };
  if (!partial) return out;
  for (const key of Object.keys(DEFAULT_KEYMAP) as Array<keyof AppKeymap>) {
    const val = String(partial[key] || '').trim().toLowerCase();
    if (val.length === 1 && /^[a-z0-9]$/.test(val)) {
      out[key] = val;
    }
  }
  return out;
}

const CLOCK_FMT_KEY = 'vtx_clock_format_v1';
let cachedClockFormat: ClockFormatKind = '24h';

export function setPreferredClockFormat(fmt: ClockFormatKind): void {
  cachedClockFormat = fmt === '12h' ? '12h' : '24h';
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CLOCK_FMT_KEY, cachedClockFormat);
    }
  } catch {
    // ignore
  }
}

export function getPreferredClockFormat(): ClockFormatKind {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(CLOCK_FMT_KEY);
      if (saved === '12h' || saved === '24h') {
        cachedClockFormat = saved;
      }
    }
  } catch {
    // ignore
  }
  return cachedClockFormat;
}

export function formatClockTime(date: Date, fmt?: ClockFormatKind): string {
  const mode = fmt || getPreferredClockFormat();
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: mode === '12h',
  });
}

export function isBackupOverdue(settings: AppSettings, nowMs = Date.now()): boolean {
  const days = settings.backupReminderDays ?? 30;
  if (days <= 0) return false;
  const last = settings.lastBackupAt || 0;
  if (!last) return false; // only remind once user has taken at least one backup or explicitly opts in
  return nowMs - last >= days * 86_400_000;
}

/**
 * Collects renderer-side VortixTV localStorage keys (category curation, channel overrides,
 * custom groups, watchlist rules, bookmarks, intro skip timings) for inclusion in Full JSON Backups.
 */
export function collectRendererBackupExtras(): Record<string, string> {
  const extras: Record<string, string> = {};
  try {
    if (typeof localStorage === 'undefined') return extras;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('vtx_')) continue;
      const val = localStorage.getItem(key);
      if (val !== null) extras[key] = val;
    }
  } catch {
    // ignore
  }
  return extras;
}

export function applyRendererBackupExtras(extras?: Record<string, string>): number {
  if (!extras || typeof extras !== 'object') return 0;
  let restored = 0;
  try {
    if (typeof localStorage === 'undefined') return 0;
    for (const [k, v] of Object.entries(extras)) {
      if (k.startsWith('vtx_') && typeof v === 'string') {
        localStorage.setItem(k, v);
        restored += 1;
      }
    }
  } catch {
    // ignore
  }
  return restored;
}
