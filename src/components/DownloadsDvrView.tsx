import React, { useEffect, useState } from 'react';
import {
  CircleDot,
  Download,
  FolderOpen,
  HardDriveDownload,
  Pause,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import type { DvrRecordingRecord, VodDownloadRecord } from '../shared/types/media';
import type { AppSettings } from '../shared/types/profile';
import { formatBytes, formatRelativeTime, formatTimeSec } from '../core/desktopBridge';

interface DownloadsDvrViewProps {
  recordings: DvrRecordingRecord[];
  downloads: VodDownloadRecord[];
  settings: AppSettings;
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
}

export const DownloadsDvrView: React.FC<DownloadsDvrViewProps> = ({
  recordings,
  downloads,
  settings,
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
}) => {
  const [subTab, setSubTab] = useState<'dvr' | 'downloads'>('dvr');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeRecCount = recordings.filter((r) => r.status === 'recording').length;
  const activeDlCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'queued'
  ).length;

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
          </div>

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
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto vtx-scroll p-4">
        {subTab === 'dvr' ? (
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
