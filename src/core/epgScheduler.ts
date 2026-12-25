import type { CatalogItem, EpgProgram } from '../shared/types/media';
import type { PlaylistAutoUpdateMode } from '../shared/types/profile';

export interface EpgReminder {
  id: string;
  profileId: string;
  channelId: string;
  channelName: string;
  programTitle: string;
  startSec: number;
  stopSec: number;
  autoTune: boolean;
  triggered?: boolean;
}

export interface ScheduledDvrJob {
  id: string;
  profileId: string;
  channelId: string;
  channelName: string;
  programTitle: string;
  startSec: number;
  stopSec: number;
  status: 'scheduled' | 'recording' | 'completed' | 'missed';
  ruleId?: string;
}

export interface DvrWatchlistRule {
  id: string;
  keyword: string;
  channelFilter?: string;
  autoRecord: boolean;
  autoTune: boolean;
  enabled: boolean;
  createdAt: number;
}

const REMINDERS_KEY = 'vtx_epg_reminders_v1';
const SCHEDULED_DVR_KEY = 'vtx_scheduled_dvr_v1';
const WATCHLIST_RULES_KEY = 'vtx_dvr_watchlist_rules_v1';
const AUTO_REFRESH_TS_KEY = 'vtx_auto_refresh_ts_v1';

function readJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

export function buildProgramSlotKey(channelId: string, startSec: number): string {
  return `${channelId}__${Math.floor(startSec)}`;
}

// --- EPG Program Reminders & Watchlist Auto-Tune ---

export function listEpgReminders(): EpgReminder[] {
  const list = readJson<EpgReminder[]>(REMINDERS_KEY, []);
  return Array.isArray(list) ? list.slice().sort((a, b) => a.startSec - b.startSec) : [];
}

export function toggleEpgReminder(
  entry: Omit<EpgReminder, 'id' | 'triggered'>
): { added: boolean; reminders: EpgReminder[] } {
  const list = listEpgReminders();
  const slotId = buildProgramSlotKey(entry.channelId, entry.startSec);
  const idx = list.findIndex((r) => r.id === slotId);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeJson(REMINDERS_KEY, list);
    return { added: false, reminders: list };
  }
  const next: EpgReminder = { ...entry, id: slotId, triggered: false };
  list.push(next);
  list.sort((a, b) => a.startSec - b.startSec);
  writeJson(REMINDERS_KEY, list);
  return { added: true, reminders: list };
}

export function removeEpgReminder(id: string): EpgReminder[] {
  const next = listEpgReminders().filter((r) => r.id !== id);
  writeJson(REMINDERS_KEY, next);
  return next;
}

export function markReminderTriggered(id: string): EpgReminder[] {
  const next = listEpgReminders().map((r) => (r.id === id ? { ...r, triggered: true } : r));
  writeJson(REMINDERS_KEY, next);
  return next;
}

export function findDueReminders(
  reminders: EpgReminder[],
  nowSec: number,
  leadSec = 15
): EpgReminder[] {
  return reminders.filter(
    (r) => !r.triggered && nowSec >= r.startSec - leadSec && nowSec < r.stopSec
  );
}

// --- Scheduled Future DVR Recordings ---

export function listScheduledDvrJobs(): ScheduledDvrJob[] {
  const list = readJson<ScheduledDvrJob[]>(SCHEDULED_DVR_KEY, []);
  return Array.isArray(list) ? list.slice().sort((a, b) => a.startSec - b.startSec) : [];
}

export function toggleScheduledDvrJob(
  entry: Omit<ScheduledDvrJob, 'id' | 'status'>
): { added: boolean; jobs: ScheduledDvrJob[] } {
  const list = listScheduledDvrJobs();
  const slotId = buildProgramSlotKey(entry.channelId, entry.startSec);
  const idx = list.findIndex((j) => j.id === slotId);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeJson(SCHEDULED_DVR_KEY, list);
    return { added: false, jobs: list };
  }
  const next: ScheduledDvrJob = { ...entry, id: slotId, status: 'scheduled' };
  list.push(next);
  list.sort((a, b) => a.startSec - b.startSec);
  writeJson(SCHEDULED_DVR_KEY, list);
  return { added: true, jobs: list };
}

export function updateScheduledDvrStatus(
  id: string,
  status: ScheduledDvrJob['status']
): ScheduledDvrJob[] {
  const next = listScheduledDvrJobs().map((j) => (j.id === id ? { ...j, status } : j));
  writeJson(SCHEDULED_DVR_KEY, next);
  return next;
}

export function removeScheduledDvrJob(id: string): ScheduledDvrJob[] {
  const next = listScheduledDvrJobs().filter((j) => j.id !== id);
  writeJson(SCHEDULED_DVR_KEY, next);
  return next;
}

export function findDueScheduledDvrJobs(
  jobs: ScheduledDvrJob[],
  nowSec: number
): ScheduledDvrJob[] {
  return jobs.filter(
    (j) => j.status === 'scheduled' && nowSec >= j.startSec && nowSec < j.stopSec - 15
  );
}

/**
 * Finds active scheduled or currently-recording DVR jobs whose time window overlaps the candidate slot.
 */
export function findScheduledDvrConflicts(
  jobs: ScheduledDvrJob[],
  candidate: { id?: string; channelId: string; startSec: number; stopSec: number }
): ScheduledDvrJob[] {
  const candidateId = candidate.id || buildProgramSlotKey(candidate.channelId, candidate.startSec);
  return jobs.filter((j) => {
    if (j.id === candidateId) return false;
    if (j.status !== 'scheduled' && j.status !== 'recording') return false;
    return j.startSec < candidate.stopSec && candidate.startSec < j.stopSec;
  });
}

// --- Keyword Watchlist Rules (Auto-Record & Auto-Tune) ---

export function listWatchlistRules(): DvrWatchlistRule[] {
  const list = readJson<DvrWatchlistRule[]>(WATCHLIST_RULES_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function addWatchlistRule(
  rule: Omit<DvrWatchlistRule, 'id' | 'createdAt'>
): DvrWatchlistRule[] {
  const kw = rule.keyword.trim();
  if (!kw) return listWatchlistRules();
  const list = listWatchlistRules();
  const next: DvrWatchlistRule = {
    id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    keyword: kw,
    channelFilter: rule.channelFilter?.trim() || undefined,
    autoRecord: Boolean(rule.autoRecord),
    autoTune: Boolean(rule.autoTune),
    enabled: rule.enabled !== false,
    createdAt: Date.now(),
  };
  list.unshift(next);
  writeJson(WATCHLIST_RULES_KEY, list);
  return list;
}

export function toggleWatchlistRule(id: string): DvrWatchlistRule[] {
  const next = listWatchlistRules().map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
  writeJson(WATCHLIST_RULES_KEY, next);
  return next;
}

export function deleteWatchlistRule(id: string): DvrWatchlistRule[] {
  const next = listWatchlistRules().filter((r) => r.id !== id);
  writeJson(WATCHLIST_RULES_KEY, next);
  return next;
}

/**
 * Evaluates active Keyword Watchlist Rules against a channel's upcoming EPG programmes
 * and auto-schedules matching DVR jobs and/or Auto-Tune reminders without duplicates.
 */
export function evaluateWatchlistRulesForChannel(
  profileId: string,
  channel: Pick<CatalogItem, 'id' | 'name'>,
  programs: EpgProgram[],
  nowSec: number
): { scheduledJobs: number; addedReminders: number } {
  const rules = listWatchlistRules().filter((r) => r.enabled);
  if (!rules.length || !programs.length) return { scheduledJobs: 0, addedReminders: 0 };

  const existingJobs = new Set(listScheduledDvrJobs().map((j) => j.id));
  const existingReminders = new Set(listEpgReminders().map((r) => r.id));
  let scheduledJobs = 0;
  let addedReminders = 0;

  for (const prog of programs) {
    if (prog.stopSec <= nowSec + 60) continue;
    const titleLower = String(prog.title || '').toLowerCase();
    const descLower = String(prog.desc || '').toLowerCase();
    const chLower = channel.name.toLowerCase();

    for (const rule of rules) {
      const kw = rule.keyword.toLowerCase();
      if (!titleLower.includes(kw) && !descLower.includes(kw)) continue;
      if (rule.channelFilter && !chLower.includes(rule.channelFilter.toLowerCase())) continue;

      const slotKey = buildProgramSlotKey(channel.id, prog.startSec);
      if (rule.autoRecord && !existingJobs.has(slotKey)) {
        toggleScheduledDvrJob({
          profileId,
          channelId: channel.id,
          channelName: channel.name,
          programTitle: prog.title,
          startSec: prog.startSec,
          stopSec: prog.stopSec,
          ruleId: rule.id,
        });
        existingJobs.add(slotKey);
        scheduledJobs += 1;
      }
      if (rule.autoTune && !existingReminders.has(slotKey)) {
        toggleEpgReminder({
          profileId,
          channelId: channel.id,
          channelName: channel.name,
          programTitle: prog.title,
          startSec: prog.startSec,
          stopSec: prog.stopSec,
          autoTune: true,
        });
        existingReminders.add(slotKey);
        addedReminders += 1;
      }
    }
  }

  return { scheduledJobs, addedReminders };
}

// --- Auto-Update / XMLTV Auto-Refresh Schedule Helpers ---

export function getPlaylistAutoUpdateIntervalMs(mode?: PlaylistAutoUpdateMode): number {
  switch (mode) {
    case '6h':
      return 6 * 3600_000;
    case '12h':
      return 12 * 3600_000;
    case '24h':
      return 24 * 3600_000;
    default:
      return 0;
  }
}

export function isAutoRefreshDue(key: string, intervalMs: number, nowMs = Date.now()): boolean {
  if (intervalMs <= 0) return false;
  const map = readJson<Record<string, number>>(AUTO_REFRESH_TS_KEY, {});
  const last = map[key] || 0;
  return nowMs - last >= intervalMs;
}

export function markAutoRefreshed(key: string, nowMs = Date.now()): void {
  const map = readJson<Record<string, number>>(AUTO_REFRESH_TS_KEY, {});
  map[key] = nowMs;
  writeJson(AUTO_REFRESH_TS_KEY, map);
}
