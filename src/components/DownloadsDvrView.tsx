import React, { useEffect, useState } from 'react';
import {
  Bell,
  CalendarClock,
  CircleDot,
  Download,
  FolderOpen,
  HardDriveDownload,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type { DvrRecordingRecord, VodDownloadRecord } from '../shared/types/media';
import type { AppSettings } from '../shared/types/profile';
import {
  findScheduledDvrConflicts,
  type DvrWatchlistRule,
  type EpgReminder,
  type ScheduledDvrJob,
} from '../core/epgScheduler';
import {
  formatBytes,
  formatClockTime,
  formatRelativeTime,
  formatTimeSec,
  getDesktopBridge,
} from '../core/desktopBridge';

interface DownloadsDvrViewProps {
  recordings: DvrRecordingRecord[];
  downloads: VodDownloadRecord[];
  settings: AppSettings;
  reminders?: EpgReminder[];
  scheduledJobs?: ScheduledDvrJob[];
  watchlistRules?: DvrWatchlistRule[];
  onDeleteReminder?: (id: string) => void;
  onDeleteScheduledJob?: (id: string) => void;
  onAddWatchlistRule?: (rule: {
    keyword: string;
    channelFilter?: string;
    autoRecord: boolean;
    autoTune: boolean;
  }) => void;
  onToggleWatchlistRule?: (id: string) => void;
  onDeleteWatchlistRule?: (id: string) => void;
  onStopRecording: (id: string) => void;
  onPlayRecording: (rec: DvrRecordingRecord) => void;
  onDeleteRecording: (id: string) => void;
  onRevealRecording: (id: string) => void;
  onBrowseRecordingsDir: () => void;
  onPauseDownload: (id: string) => void;
  onResumeDownload: (dl: VodDownloadRecord) => void;
  onPlayDownload: (dl: VodDownloadRecord) => void;
  onDeleteDownload: (id: string) => void;
  onRevealDownload: (id: string) => void;
  onBrowseDownloadsDir: () => void;
  onResetDownloadsDir?: () => void;
  onResetRecordingsDir?: () => void;
}

export const DownloadsDvrView: React.FC<DownloadsDvrViewProps> = ({
  recordings,
  downloads,
  settings,
  reminders = [],
  scheduledJobs = [],
  watchlistRules = [],
  onDeleteReminder,
  onDeleteScheduledJob,
  onAddWatchlistRule,
  onToggleWatchlistRule,
  onDeleteWatchlistRule,
  onStopRecording,
  onPlayRecording,
  onDeleteRecording,
  onRevealRecording,
  onBrowseRecordingsDir,
  onPauseDownload,
  onResumeDownload,
  onPlayDownload,
  onDeleteDownload,
  onRevealDownload,
  onBrowseDownloadsDir,
  onResetDownloadsDir,
  onResetRecordingsDir,
}) => {
  const [subTab, setSubTab] = useState<'dvr' | 'downloads' | 'schedules'>('dvr');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [ruleKeyword, setRuleKeyword] = useState('');
  const [ruleChannel, setRuleChannel] = useState('');
  const [ruleAutoRecord, setRuleAutoRecord] = useState(true);
  const [ruleAutoTune, setRuleAutoTune] = useState(false);
  const [defaultDownloadsDir, setDefaultDownloadsDir] = useState('');
  const [defaultRecordingsDir, setDefaultRecordingsDir] = useState('');

  useEffect(() => {
    const bridge = getDesktopBridge();
    void bridge?.downloads
      ?.getDefaultDir?.()
      .then((d) => setDefaultDownloadsDir(d || ''))
      .catch(() => undefined);
    void bridge?.dvr
      ?.getDefaultDir?.()
      .then((d) => setDefaultRecordingsDir(d || ''))
      .catch(() => undefined);
  }, []);

  const activeRecCount = recordings.filter((r) => r.status === 'recording').length;
  const activeDlCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'queued'
  ).length;
  const schedulesTotal = scheduledJobs.length + reminders.length + watchlistRules.length;

  useEffect(() => {
    if (activeRecCount === 0) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [activeRecCount]);

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 vtx-panel flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <HardDriveDownload className="w-5 h-5" style={{ color: 'var(--accent-light)' }} />
          <div>
            <h1 className="text-sm font-bold text-white">DVR Recordings &amp; Offline Downloads</h1>
            <p className="text-[11px] text-slate-400">
              Pure pass-through .ts live captures &amp; resumable offline movies/episodes
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
            <button
              type="button"
              onClick={() => setSubTab('dvr')}
              className={`px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'dvr' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
              style={subTab === 'dvr' ? { background: 'var(--accent-primary)' } : undefined}
            >
              <CircleDot className={`w-3.5 h-3.5 ${activeRecCount > 0 ? 'text-red-400 animate-pulse' : ''}`} />
              <span>DVR Recordings ({recordings.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('downloads')}
              className={`px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'downloads' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
              style={subTab === 'downloads' ? { background: 'var(--accent-primary)' } : undefined}
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                Offline VOD ({downloads.length}
                {activeDlCount > 0 ? ` · ${activeDlCount} active` : ''})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('schedules')}
              className={`px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                subTab === 'schedules' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
              style={subTab === 'schedules' ? { background: 'var(--accent-primary)' } : undefined}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Schedules &amp; Rules ({schedulesTotal})</span>
            </button>
          </div>

          {subTab !== 'schedules' && (
            <button
              type="button"
              onClick={subTab === 'dvr' ? onBrowseRecordingsDir : onBrowseDownloadsDir}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
              title={
                subTab === 'dvr'
                  ? settings.recordingsDir || 'Default Videos/VortixTV Recordings'
                  : settings.downloadsDir || 'Default Downloads/VortixTV Downloads'
              }
            >
              <FolderOpen className="w-3.5 h-3.5" /> Change Folder…
            </button>
          )}
        </div>
      </div>

      {/* Active Save Folder Strip (visible on DVR & Offline VOD tabs) */}
      {subTab !== 'schedules' && (
        <div
          data-downloads-folder-bar="true"
          className="px-4 py-2 border-b border-white/10 bg-black/25 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-slate-400 shrink-0">
              {subTab === 'dvr' ? 'DVR Save Path:' : 'VOD Download Path:'}
            </span>
            <span
              className="font-mono text-[11px] text-slate-200 truncate"
              title={
                subTab === 'dvr'
                  ? settings.recordingsDir || defaultRecordingsDir || 'Default Videos\\VortixTV Recordings'
                  : settings.downloadsDir || defaultDownloadsDir || 'Default Downloads\\VortixTV Downloads'
              }
            >
              {subTab === 'dvr'
                ? settings.recordingsDir || defaultRecordingsDir || 'Default Videos\\VortixTV Recordings'
                : settings.downloadsDir || defaultDownloadsDir || 'Default Downloads\\VortixTV Downloads'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={subTab === 'dvr' ? onBrowseRecordingsDir : onBrowseDownloadsDir}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              Choose Folder…
            </button>
            <button
              type="button"
              onClick={() =>
                void (subTab === 'dvr'
                  ? getDesktopBridge()?.dvr.openDir()
                  : getDesktopBridge()?.downloads.openDir())
              }
              className="px-2.5 py-1 rounded-lg text-[11px] bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 cursor-pointer"
            >
              Open
            </button>
            {((subTab === 'dvr' && settings.recordingsDir && onResetRecordingsDir) ||
              (subTab === 'downloads' && settings.downloadsDir && onResetDownloadsDir)) && (
              <button
                type="button"
                onClick={subTab === 'dvr' ? onResetRecordingsDir : onResetDownloadsDir}
                className="p-1 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer"
                title="Reset to default folder"
                aria-label="Reset save folder to default"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto vtx-scroll p-4">
        {subTab === 'schedules' ? (
          <div className="space-y-6 max-w-5xl">
            {/* Keyword Watchlist Auto-Record / Auto-Tune Rules */}
            <section className="rounded-xl border border-white/10 vtx-panel p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-300" />
                <div>
                  <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                    Keyword Watchlist Rules (Auto-Record &amp; Auto-Tune)
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    Automatically schedule DVR recordings or Auto-Tune reminders whenever upcoming
                    EPG programmes match your keywords.
                  </p>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const kw = ruleKeyword.trim();
                  if (!kw || (!ruleAutoRecord && !ruleAutoTune)) return;
                  onAddWatchlistRule?.({
                    keyword: kw,
                    channelFilter: ruleChannel.trim() || undefined,
                    autoRecord: ruleAutoRecord,
                    autoTune: ruleAutoTune,
                  });
                  setRuleKeyword('');
                  setRuleChannel('');
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={ruleKeyword}
                  onChange={(e) => setRuleKeyword(e.target.value)}
                  placeholder="Keyword (e.g. Champions League, News, F1)"
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg text-xs bg-black/35 border border-white/15 text-white placeholder:text-slate-500"
                />
                <input
                  type="text"
                  value={ruleChannel}
                  onChange={(e) => setRuleChannel(e.target.value)}
                  placeholder="Optional channel filter (e.g. Sky)"
                  className="w-48 px-3 py-1.5 rounded-lg text-xs bg-black/35 border border-white/15 text-white placeholder:text-slate-500"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-200 cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={ruleAutoRecord}
                    onChange={(e) => setRuleAutoRecord(e.target.checked)}
                    className="accent-red-500"
                  />
                  Auto-Record
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-200 cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={ruleAutoTune}
                    onChange={(e) => setRuleAutoTune(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Auto-Tune
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Rule
                </button>
              </form>

              {watchlistRules.length === 0 ? (
                <p className="text-xs text-slate-500 pt-1">No keyword watchlist rules yet.</p>
              ) : (
                <div className="space-y-1.5 pt-1">
                  {watchlistRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => onToggleWatchlistRule?.(rule.id)}
                          aria-label={`Toggle rule ${rule.keyword}`}
                          className="accent-blue-500 cursor-pointer"
                        />
                        <span
                          className={`font-semibold truncate ${
                            rule.enabled ? 'text-white' : 'text-slate-500 line-through'
                          }`}
                        >
                          &ldquo;{rule.keyword}&rdquo;
                        </span>
                        {rule.channelFilter && (
                          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-slate-300">
                            Channel: {rule.channelFilter}
                          </span>
                        )}
                        {rule.autoRecord && (
                          <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-[10px] text-red-300 font-semibold">
                            Auto-Record
                          </span>
                        )}
                        {rule.autoTune && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] text-amber-200 font-semibold">
                            Auto-Tune
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteWatchlistRule?.(rule.id)}
                        className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
                        aria-label={`Delete rule ${rule.keyword}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Scheduled Future DVR Recordings */}
            <section className="rounded-xl border border-white/10 vtx-panel p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <CircleDot className="w-4 h-4 text-red-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  Scheduled Future DVR Recordings ({scheduledJobs.length})
                </h2>
              </div>
              {scheduledJobs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Right-click any upcoming show in the EPG Guide (G) or click &ldquo;Schedule Rec&rdquo;
                  in Live TV EPG List to queue an unattended recording.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {scheduledJobs.map((job) => {
                    const conflicts = findScheduledDvrConflicts(scheduledJobs, job);
                    return (
                      <div
                        key={job.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
                          conflicts.length > 0
                            ? 'bg-amber-500/10 border-amber-400/40'
                            : 'bg-white/5 border-white/10'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                job.status === 'recording'
                                  ? 'bg-red-600 text-white animate-pulse'
                                  : job.status === 'completed'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : 'bg-red-500/20 text-red-300'
                              }`}
                            >
                              {job.status}
                            </span>
                            {conflicts.length > 0 && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/25 text-amber-200"
                                title={`Time overlap with: ${conflicts.map((c) => `${c.programTitle} (${c.channelName})`).join(', ')}`}
                              >
                                Overlap ({conflicts.length})
                              </span>
                            )}
                            <span className="font-semibold text-white truncate">
                              {job.programTitle}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {job.channelName} ·{' '}
                            <span className="font-mono">
                              {formatClockTime(job.startSec)} – {formatClockTime(job.stopSec)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteScheduledJob?.(job.id)}
                          className="p-1.5 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
                          aria-label={`Cancel scheduled DVR ${job.programTitle}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* EPG Auto-Tune Reminders */}
            <section className="rounded-xl border border-white/10 vtx-panel p-4 space-y-2.5">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-300" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  EPG Program Reminders &amp; Auto-Tune ({reminders.length})
                </h2>
              </div>
              {reminders.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Click any future programme in the 2D EPG Guide (G) or Live TV EPG List to set an
                  auto-tune reminder.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {reminders.map((rem) => (
                    <div
                      key={rem.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-semibold">
                            {rem.triggered ? 'Triggered' : rem.autoTune ? 'Auto-Tune' : 'Alert'}
                          </span>
                          <span className="font-semibold text-white truncate">
                            {rem.programTitle}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {rem.channelName} ·{' '}
                          <span className="font-mono">
                            {formatClockTime(rem.startSec)} – {formatClockTime(rem.stopSec)}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteReminder?.(rem.id)}
                        className="p-1.5 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
                        aria-label={`Delete reminder ${rem.programTitle}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : subTab === 'dvr' ? (
          recordings.length === 0 ? (
            <div className="py-24 text-center text-xs text-slate-400 space-y-2">
              <CircleDot className="w-10 h-10 mx-auto opacity-25" />
              <p className="text-sm font-medium text-slate-300">No DVR recordings yet</p>
              <p className="text-slate-500">
                Click the Record button in the live video player or right-click any Live TV channel
                to capture a .ts stream directly to disk.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-w-5xl">
              {recordings.map((rec) => {
                const isLiveRec = rec.status === 'recording';
                const elapsedSec = Math.max(
                  0,
                  Math.floor(((rec.endedAt || nowMs) - rec.startedAt) / 1000)
                );
                return (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-white/10 vtx-panel px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        {isLiveRec ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-600 text-white uppercase animate-pulse">
                            <CircleDot className="w-2.5 h-2.5" /> REC
                          </span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                              rec.status === 'error'
                                ? 'bg-red-500/20 text-red-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {rec.status}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-white truncate">
                          {rec.channelName}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 font-mono">
                        <span>{formatTimeSec(elapsedSec)}</span>
                        <span>{formatBytes(rec.bytesWritten)}</span>
                        <span className="font-sans text-slate-500">
                          {formatRelativeTime(rec.startedAt)}
                        </span>
                        <span className="truncate max-w-xs text-slate-500">{rec.fileName}</span>
                      </div>
                      {rec.error && <p className="text-[11px] text-red-400">{rec.error}</p>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isLiveRec ? (
                        <button
                          type="button"
                          onClick={() => onStopRecording(rec.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5 fill-white" /> Stop
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPlayRecording(rec)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <Play className="w-3.5 h-3.5 fill-white" /> Play
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRevealRecording(rec.id)}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer"
                        title="Show in Explorer"
                        aria-label="Show recording in Explorer"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRecording(rec.id)}
                        className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-400 cursor-pointer"
                        title="Delete Recording"
                        aria-label="Delete recording"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : downloads.length === 0 ? (
          <div className="py-24 text-center text-xs text-slate-400 space-y-2">
            <Download className="w-10 h-10 mx-auto opacity-25" />
            <p className="text-sm font-medium text-slate-300">No offline downloads yet</p>
            <p className="text-slate-500">
              Click the Download button on any Movie or Series episode to save it for offline
              playback.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 max-w-5xl">
            {downloads.map((dl) => {
              const pct =
                dl.totalBytes > 0
                  ? Math.min(100, Math.round((dl.bytesDownloaded / dl.totalBytes) * 1000) / 10)
                  : dl.status === 'completed'
                    ? 100
                    : 0;

              return (
                <div
                  key={dl.id}
                  className="rounded-xl border border-white/10 vtx-panel px-4 py-3 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                            dl.status === 'completed'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : dl.status === 'downloading'
                                ? 'bg-blue-500/20 text-blue-300'
                                : dl.status === 'error'
                                  ? 'bg-red-500/20 text-red-300'
                                  : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          {dl.status}
                        </span>
                        <span className="text-xs font-semibold text-white truncate">
                          {dl.title}
                        </span>
                        {dl.subtitleFilePath && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 shrink-0">
                            CC .srt
                          </span>
                        )}
                        {dl.status === 'downloading' && (dl.retryCount || 0) > 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-200 shrink-0">
                            Retry {dl.retryCount}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
                        <span>
                          {formatBytes(dl.bytesDownloaded)}
                          {dl.totalBytes > 0 ? ` / ${formatBytes(dl.totalBytes)}` : ''}
                        </span>
                        {dl.status === 'downloading' && dl.speedBps > 0 && (
                          <span className="text-blue-300">{formatBytes(dl.speedBps)}/s</span>
                        )}
                        {pct > 0 && <span>{pct}%</span>}
                      </div>
                      {dl.error && <p className="text-[11px] text-red-400">{dl.error}</p>}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {dl.status === 'downloading' || dl.status === 'queued' ? (
                        <button
                          type="button"
                          onClick={() => onPauseDownload(dl.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" /> Pause
                        </button>
                      ) : dl.status === 'paused' || dl.status === 'error' ? (
                        <button
                          type="button"
                          onClick={() => onResumeDownload(dl)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <Play className="w-3.5 h-3.5 fill-white" /> Resume
                        </button>
                      ) : dl.status === 'completed' ? (
                        <button
                          type="button"
                          onClick={() => onPlayDownload(dl)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <Play className="w-3.5 h-3.5 fill-white" /> Play Offline
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => onRevealDownload(dl.id)}
                        className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer"
                        title="Show in Explorer"
                        aria-label="Show download in Explorer"
                      >
                        <FolderOpen className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteDownload(dl.id)}
                        className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-400 cursor-pointer"
                        title="Cancel & Delete"
                        aria-label="Delete download"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {dl.status !== 'completed' && (
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(2, pct)}%`,
                          background: 'var(--accent-primary)',
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
