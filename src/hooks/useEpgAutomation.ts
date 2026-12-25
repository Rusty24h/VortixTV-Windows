import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CatalogItem, EpgProgram } from '../shared/types/media';
import type { AppSettings, PortalProfile } from '../shared/types/profile';
import { getDesktopBridge, type AppNavTab } from '../core/desktopBridge';
import {
  evaluateWatchlistRulesForChannel,
  findDueReminders,
  findDueScheduledDvrJobs,
  findScheduledDvrConflicts,
  getPlaylistAutoUpdateIntervalMs,
  isAutoRefreshDue,
  listEpgReminders,
  listScheduledDvrJobs,
  listWatchlistRules,
  markAutoRefreshed,
  markReminderTriggered,
  toggleEpgReminder,
  toggleScheduledDvrJob,
  updateScheduledDvrStatus,
  type DvrWatchlistRule,
  type EpgReminder,
  type ScheduledDvrJob,
} from '../core/epgScheduler';

interface UseEpgAutomationOptions {
  activeProfile: PortalProfile | null;
  activeProfileId: string;
  settings: AppSettings;
  liveChannels: CatalogItem[];
  favoriteLiveItems: CatalogItem[];
  mergedLiveChannels: CatalogItem[] | null;
  resolveStreamToProxy: (
    rawUrl: string,
    opts: {
      drmMeta?: CatalogItem['drmMeta'];
      isLive?: boolean;
      cmd?: string;
      streamType?: 'itv' | 'vod' | 'series';
      multiView?: boolean;
    }
  ) => Promise<{ proxyUrl: string; originalUrl: string }>;
  onPlayChannel: (ch: CatalogItem) => Promise<void>;
  onSwitchTab: (tab: AppNavTab) => void;
  syncProfileCatalog: (prof: PortalProfile) => Promise<void>;
  ensureProfileEpgLoaded: (
    prof: PortalProfile,
    channels: CatalogItem[],
    opts?: { forceReload?: boolean }
  ) => Promise<void>;
  showToast: (msg: string) => void;
}

export function useEpgAutomation({
  activeProfile,
  activeProfileId,
  settings,
  liveChannels,
  favoriteLiveItems,
  mergedLiveChannels,
  resolveStreamToProxy,
  onPlayChannel,
  onSwitchTab,
  syncProfileCatalog,
  ensureProfileEpgLoaded,
  showToast,
}: UseEpgAutomationOptions) {
  const [epgReminders, setEpgReminders] = useState<EpgReminder[]>(() => listEpgReminders());
  const [scheduledDvrJobs, setScheduledDvrJobs] = useState<ScheduledDvrJob[]>(() =>
    listScheduledDvrJobs()
  );
  const [watchlistRules, setWatchlistRules] = useState<DvrWatchlistRule[]>(() =>
    listWatchlistRules()
  );
  const [activeReminderBanner, setActiveReminderBanner] = useState<{
    reminder: EpgReminder;
    countdownSec: number;
  } | null>(null);
  const [activeLiveProgramMap, setActiveLiveProgramMap] = useState<Record<string, EpgProgram>>({});

  const reminderSlotIdSet = useMemo(() => new Set(epgReminders.map((r) => r.id)), [epgReminders]);
  const scheduledDvrSlotIdSet = useMemo(
    () => new Set(scheduledDvrJobs.map((j) => j.id)),
    [scheduledDvrJobs]
  );

  const handleToggleProgramReminder = useCallback(
    (channel: CatalogItem, program: EpgProgram) => {
      const res = toggleEpgReminder({
        profileId: activeProfileId || 'default',
        channelId: channel.id,
        channelName: channel.name,
        programTitle: program.title,
        startSec: program.startSec,
        stopSec: program.stopSec,
        autoTune: true,
      });
      setEpgReminders(res.reminders);
      showToast(
        res.added
          ? `Reminder set: "${program.title}" on ${channel.name} (auto-tune)`
          : `Removed reminder for "${program.title}"`
      );
    },
    [activeProfileId, showToast]
  );

  const handleToggleProgramScheduledDvr = useCallback(
    (channel: CatalogItem, program: EpgProgram) => {
      const res = toggleScheduledDvrJob({
        profileId: activeProfileId || 'default',
        channelId: channel.id,
        channelName: channel.name,
        programTitle: program.title,
        startSec: program.startSec,
        stopSec: program.stopSec,
      });
      setScheduledDvrJobs(res.jobs);
      if (res.added) {
        const conflicts = findScheduledDvrConflicts(res.jobs, {
          channelId: channel.id,
          startSec: program.startSec,
          stopSec: program.stopSec,
        });
        showToast(
          conflicts.length > 0
            ? `Scheduled DVR: "${program.title}" (⚠ overlaps with ${conflicts[0].programTitle})`
            : `Scheduled DVR recording: "${program.title}" on ${channel.name}`
        );
      } else {
        showToast(`Cancelled scheduled recording for "${program.title}"`);
      }
    },
    [activeProfileId, showToast]
  );

  const handleActiveProgramsLoaded = useCallback(
    (channel: CatalogItem, programs: EpgProgram[]) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const current = programs.find((p) => p.startSec <= nowSec && p.stopSec > nowSec);
      if (current) {
        setActiveLiveProgramMap((prev) => ({ ...prev, [channel.id]: current }));
      }
      const evalRes = evaluateWatchlistRulesForChannel(
        activeProfileId || 'default',
        channel,
        programs,
        nowSec
      );
      if (evalRes.scheduledJobs > 0 || evalRes.addedReminders > 0) {
        setScheduledDvrJobs(listScheduledDvrJobs());
        setEpgReminders(listEpgReminders());
        showToast(
          `Watchlist matched on ${channel.name}: +${evalRes.scheduledJobs} DVR, +${evalRes.addedReminders} reminders`
        );
      }
    },
    [activeProfileId, showToast]
  );

  const findChannelById = useCallback(
    async (channelId: string, channelName: string): Promise<CatalogItem | null> => {
      const direct =
        liveChannels.find((c) => c.id === channelId) ||
        favoriteLiveItems.find((c) => c.id === channelId) ||
        mergedLiveChannels?.find((c) => c.id === channelId);
      if (direct) return direct;
      const bridge = getDesktopBridge();
      if (!bridge || !activeProfileId) return null;
      const res = await bridge.catalog
        .search({ profileId: activeProfileId, query: channelName, kinds: ['live'], limit: 10 })
        .catch(() => ({ items: [] as CatalogItem[] }));
      return res.items.find((c) => c.id === channelId) || res.items[0] || null;
    },
    [liveChannels, favoriteLiveItems, mergedLiveChannels, activeProfileId]
  );

  // Background 5-second scheduler loop for EPG Auto-Tune Reminders & Scheduled DVR Jobs
  useEffect(() => {
    const tick = async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const bridge = getDesktopBridge();
      const dueReminders = findDueReminders(listEpgReminders(), nowSec, 15);
      if (dueReminders.length > 0) {
        const first = dueReminders[0];
        setEpgReminders(markReminderTriggered(first.id));
        setActiveReminderBanner({ reminder: first, countdownSec: 15 });
        void bridge?.app?.notify?.({
          title: `Starting Soon: ${first.programTitle}`,
          body: `${first.channelName}${first.autoTune ? ' — auto-tuning in 15s' : ''}`,
        });
      }

      const dueJobs = findDueScheduledDvrJobs(listScheduledDvrJobs(), nowSec);
      if (dueJobs.length > 0 && bridge) {
        for (const job of dueJobs) {
          setScheduledDvrJobs(updateScheduledDvrStatus(job.id, 'recording'));
          const ch = await findChannelById(job.channelId, job.channelName);
          if (!ch) {
            setScheduledDvrJobs(updateScheduledDvrStatus(job.id, 'missed'));
            continue;
          }
          try {
            const { proxyUrl } = await resolveStreamToProxy(ch.cmd, {
              drmMeta: ch.drmMeta,
              isLive: false,
              cmd: ch.cmd,
              streamType: 'itv',
              multiView: true,
            });
            const durationLimitSec = Math.max(60, Math.floor(job.stopSec - nowSec));
            await bridge.dvr.start({
              channelId: ch.id,
              channelName: `${ch.name} - ${job.programTitle}`,
              profileId: activeProfileId || undefined,
              proxyUrl,
              durationLimitSec,
            });
            showToast(`Scheduled DVR started: "${job.programTitle}" on ${ch.name}`);
          } catch {
            setScheduledDvrJobs(updateScheduledDvrStatus(job.id, 'missed'));
          }
        }
      }
    };

    const timer = setInterval(() => void tick(), 5000);
    return () => clearInterval(timer);
  }, [activeProfileId, findChannelById, resolveStreamToProxy, showToast]);

  // Countdown tick for active Auto-Tune Reminder Banner
  useEffect(() => {
    if (!activeReminderBanner) return;
    if (activeReminderBanner.countdownSec <= 0) {
      const rem = activeReminderBanner.reminder;
      setActiveReminderBanner(null);
      if (rem.autoTune) {
        void findChannelById(rem.channelId, rem.channelName).then((ch) => {
          if (ch) {
            onSwitchTab('live');
            void onPlayChannel(ch);
            showToast(`Auto-tuned to ${ch.name} for "${rem.programTitle}"`);
          }
        });
      }
      return;
    }
    const t = setTimeout(() => {
      setActiveReminderBanner((prev) =>
        prev ? { ...prev, countdownSec: prev.countdownSec - 1 } : null
      );
    }, 1000);
    return () => clearTimeout(t);
  }, [activeReminderBanner, findChannelById, onPlayChannel, onSwitchTab, showToast]);

  // Periodic background Playlist Auto-Update & XMLTV EPG Auto-Refresh timer (checks every 5 min)
  useEffect(() => {
    if (!activeProfile) return;
    const timer = setInterval(() => {
      const playlistMs = getPlaylistAutoUpdateIntervalMs(settings.playlistAutoUpdate);
      if (playlistMs > 0 && isAutoRefreshDue(`playlist_${activeProfile.id}`, playlistMs)) {
        markAutoRefreshed(`playlist_${activeProfile.id}`);
        void syncProfileCatalog(activeProfile);
      }
      const epgHrs = settings.epgRefreshHours ?? 12;
      if (
        epgHrs > 0 &&
        (activeProfile.epgUrl ||
          (activeProfile.extraEpgUrls && activeProfile.extraEpgUrls.length > 0)) &&
        isAutoRefreshDue(`epg_${activeProfile.id}`, epgHrs * 3600_000)
      ) {
        markAutoRefreshed(`epg_${activeProfile.id}`);
        void ensureProfileEpgLoaded(activeProfile, liveChannels, { forceReload: true });
      }
    }, 5 * 60_000);
    return () => clearInterval(timer);
  }, [
    activeProfile,
    settings.playlistAutoUpdate,
    settings.epgRefreshHours,
    liveChannels,
    syncProfileCatalog,
    ensureProfileEpgLoaded,
  ]);

  return {
    epgReminders,
    setEpgReminders,
    scheduledDvrJobs,
    setScheduledDvrJobs,
    watchlistRules,
    setWatchlistRules,
    activeReminderBanner,
    setActiveReminderBanner,
    activeLiveProgramMap,
    reminderSlotIdSet,
    scheduledDvrSlotIdSet,
    handleToggleProgramReminder,
    handleToggleProgramScheduledDvr,
    handleActiveProgramsLoaded,
    findChannelById,
  };
}
