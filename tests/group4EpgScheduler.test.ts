import { beforeEach, describe, expect, it } from 'vitest';
import {
  addWatchlistRule,
  deleteWatchlistRule,
  evaluateWatchlistRulesForChannel,
  findDueReminders,
  findDueScheduledDvrJobs,
  getPlaylistAutoUpdateIntervalMs,
  isAutoRefreshDue,
  listEpgReminders,
  listScheduledDvrJobs,
  listWatchlistRules,
  markAutoRefreshed,
  markReminderTriggered,
  toggleEpgReminder,
  toggleScheduledDvrJob,
  toggleWatchlistRule,
  updateScheduledDvrStatus,
} from '../src/core/epgScheduler';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, val: string) {
    this.store.set(key, String(val));
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}

describe('Group 4 — Smart EPG Scheduler, Scheduled DVR & Auto-Refresh', () => {
  beforeEach(() => {
    const mem = new MemoryStorage();
    (globalThis as unknown as { localStorage: MemoryStorage }).localStorage = mem;
  });

  it('toggles EPG reminders and detects due auto-tune reminders within lead window', () => {
    const baseSec = 1_750_000_000;
    const added = toggleEpgReminder({
      profileId: 'p1',
      channelId: 'ch_sky',
      channelName: 'Sky Sports Main',
      programTitle: 'Premier League Live',
      startSec: baseSec + 100,
      stopSec: baseSec + 3700,
      autoTune: true,
    });
    expect(added.added).toBe(true);
    expect(listEpgReminders()).toHaveLength(1);

    // Too early (100s before start, lead is 15s)
    expect(findDueReminders(listEpgReminders(), baseSec, 15)).toHaveLength(0);
    // Inside lead window (10s before start)
    const due = findDueReminders(listEpgReminders(), baseSec + 90, 15);
    expect(due).toHaveLength(1);
    expect(due[0].programTitle).toBe('Premier League Live');

    // Triggering prevents firing again
    markReminderTriggered(due[0].id);
    expect(findDueReminders(listEpgReminders(), baseSec + 95, 15)).toHaveLength(0);

    // Toggling the same slot removes it
    const removed = toggleEpgReminder({
      profileId: 'p1',
      channelId: 'ch_sky',
      channelName: 'Sky Sports Main',
      programTitle: 'Premier League Live',
      startSec: baseSec + 100,
      stopSec: baseSec + 3700,
      autoTune: true,
    });
    expect(removed.added).toBe(false);
    expect(listEpgReminders()).toHaveLength(0);
  });

  it('schedules future DVR recordings and fires them only during active airing window', () => {
    const baseSec = 1_750_000_000;
    const res = toggleScheduledDvrJob({
      profileId: 'p1',
      channelId: 'ch_bbc',
      channelName: 'BBC One',
      programTitle: 'Planet Earth',
      startSec: baseSec + 600,
      stopSec: baseSec + 4200,
    });
    expect(res.added).toBe(true);
    expect(findDueScheduledDvrJobs(listScheduledDvrJobs(), baseSec + 599)).toHaveLength(0);
    const due = findDueScheduledDvrJobs(listScheduledDvrJobs(), baseSec + 605);
    expect(due).toHaveLength(1);

    updateScheduledDvrStatus(due[0].id, 'recording');
    expect(findDueScheduledDvrJobs(listScheduledDvrJobs(), baseSec + 610)).toHaveLength(0);
    expect(listScheduledDvrJobs()[0].status).toBe('recording');
  });

  it('evaluates keyword watchlist rules with channel filter and prevents duplicates', () => {
    const nowSec = 1_750_000_000;
    const rules = addWatchlistRule({
      keyword: 'Champions League',
      channelFilter: 'Sky',
      autoRecord: true,
      autoTune: true,
      enabled: true,
    });
    expect(rules).toHaveLength(1);

    const programs = [
      {
        channelId: 'sky.sports.main',
        title: 'UEFA Champions League Final',
        desc: 'Live coverage',
        startSec: nowSec + 1800,
        stopSec: nowSec + 7200,
      },
      {
        channelId: 'sky.sports.main',
        title: 'Evening News',
        desc: 'Headlines',
        startSec: nowSec + 7200,
        stopSec: nowSec + 9000,
      },
    ];

    // Non-matching channel filter skips
    const skipped = evaluateWatchlistRulesForChannel(
      'p1',
      { id: 'ch_cnn', name: 'CNN International' },
      programs,
      nowSec
    );
    expect(skipped).toEqual({ scheduledJobs: 0, addedReminders: 0 });

    // Matching channel schedules both DVR & Auto-Tune reminder
    const matched = evaluateWatchlistRulesForChannel(
      'p1',
      { id: 'ch_sky', name: 'UK: Sky Sports Main' },
      programs,
      nowSec
    );
    expect(matched).toEqual({ scheduledJobs: 1, addedReminders: 1 });
    expect(listScheduledDvrJobs()).toHaveLength(1);
    expect(listEpgReminders()).toHaveLength(1);

    // Running again produces zero duplicates
    const secondRun = evaluateWatchlistRulesForChannel(
      'p1',
      { id: 'ch_sky', name: 'UK: Sky Sports Main' },
      programs,
      nowSec
    );
    expect(secondRun).toEqual({ scheduledJobs: 0, addedReminders: 0 });

    // Toggle & delete rule
    toggleWatchlistRule(rules[0].id);
    expect(listWatchlistRules()[0].enabled).toBe(false);
    deleteWatchlistRule(rules[0].id);
    expect(listWatchlistRules()).toHaveLength(0);
  });

  it('computes playlist & XMLTV auto-refresh intervals accurately', () => {
    expect(getPlaylistAutoUpdateIntervalMs('manual')).toBe(0);
    expect(getPlaylistAutoUpdateIntervalMs('startup')).toBe(0);
    expect(getPlaylistAutoUpdateIntervalMs('6h')).toBe(6 * 3600_000);
    expect(getPlaylistAutoUpdateIntervalMs('12h')).toBe(12 * 3600_000);
    expect(getPlaylistAutoUpdateIntervalMs('24h')).toBe(24 * 3600_000);

    const t0 = 1_750_000_000_000;
    expect(isAutoRefreshDue('epg_p1', 6 * 3600_000, t0)).toBe(true);
    markAutoRefreshed('epg_p1', t0);
    expect(isAutoRefreshDue('epg_p1', 6 * 3600_000, t0 + 3600_000)).toBe(false);
    expect(isAutoRefreshDue('epg_p1', 6 * 3600_000, t0 + 6 * 3600_000)).toBe(true);
  });
});
