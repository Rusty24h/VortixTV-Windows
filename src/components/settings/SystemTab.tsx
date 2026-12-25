import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  Check,
  Download,
  ExternalLink,
  FileDown,
  Gauge,
  Keyboard,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type { CatalogCategory, CatalogItem } from '../../shared/types/media';
import type {
  AppKeymap,
  AppSettings,
  AutoUpdateStatus,
  ChannelProbeResult,
  SpeedTestResult,
} from '../../shared/types/profile';
import { getChannelOverrides, saveChannelOverride } from '../../core/catalogManager';
import { formatBytes, formatRelativeTime, getDesktopBridge } from '../../core/desktopBridge';
import {
  applyRendererBackupExtras,
  collectRendererBackupExtras,
  DEFAULT_KEYMAP,
  KEYMAP_ACTIONS,
  resolveKeymap,
} from '../../core/systemTools';
import {
  SELECT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface SystemTabProps {
  settings: AppSettings;
  activeProfileId: string;
  appVersion?: string;
  effectiveUpdaterStatus: AutoUpdateStatus | null;
  liveCategories: CatalogCategory[];
  liveChannels: CatalogItem[];
  onSetLocalUpdaterStatus: (st: AutoUpdateStatus) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onRefreshSettings?: () => Promise<void>;
  onVtxImported: () => Promise<void>;
  onDeadChannelsHidden?: (count: number) => void;
  onStatusMessage: (msg: string) => void;
}

export const SystemTab: React.FC<SystemTabProps> = ({
  settings,
  activeProfileId,
  appVersion,
  effectiveUpdaterStatus,
  liveCategories,
  liveChannels,
  onSetLocalUpdaterStatus,
  onUpdateSettings,
  onRefreshSettings,
  onVtxImported,
  onDeadChannelsHidden,
  onStatusMessage,
}) => {
  const [recordingKeyAction, setRecordingKeyAction] = useState<keyof AppKeymap | null>(null);
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedResult, setSpeedResult] = useState<SpeedTestResult | null>(null);
  const [scanCategoryId, setScanCategoryId] = useState<string>('*');
  const [scanRunning, setScanRunning] = useState(false);
  const [scanResults, setScanResults] = useState<Array<ChannelProbeResult & { name: string }>>([]);

  useEffect(() => {
    if (!recordingKeyAction) return;
    const onCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingKeyAction(null);
        return;
      }
      const k = e.key.toLowerCase();
      if (/^[a-z0-9]$/.test(k)) {
        const nextMap = { ...resolveKeymap(settings.keymap), [recordingKeyAction]: k };
        void onUpdateSettings({ keymap: nextMap });
        onStatusMessage(`Bound "${recordingKeyAction}" shortcut to "${k.toUpperCase()}".`);
        setRecordingKeyAction(null);
      }
    };
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, [recordingKeyAction, settings.keymap, onUpdateSettings, onStatusMessage]);

  return (
    <>
      <SettingsPageHeader
        title="Backup & System"
        subtitle="Software updates, full JSON backups, favorites export, keyboard shortcuts, and stream diagnostics."
      />

      {/* 1. VortixTV Software Updates */}
      <SettingsGroup title="Software updates">
        <div className="p-4 space-y-3 min-w-0">
          <div className="flex items-start justify-between gap-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-semibold text-white flex items-center gap-2">
                  <ArrowDownToLine
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--accent-light)' }}
                  />
                  VortixTV Software Updates
                </span>
                {effectiveUpdaterStatus?.state === 'not-available' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300">
                    Up to Date
                  </span>
                )}
                {effectiveUpdaterStatus?.state === 'available' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/25 text-blue-200">
                    v{effectiveUpdaterStatus.availableVersion} Available
                  </span>
                )}
                {effectiveUpdaterStatus?.state === 'downloaded' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/25 text-emerald-200">
                    Ready to Install
                  </span>
                )}
                {effectiveUpdaterStatus?.state === 'error' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-300">
                    Check Failed
                  </span>
                )}
              </div>
              <p
                className={`text-xs mt-1 break-words leading-relaxed ${
                  effectiveUpdaterStatus?.state === 'error' ? 'text-amber-200/90' : 'text-slate-400'
                }`}
              >
                {effectiveUpdaterStatus?.message ||
                  'Check GitHub Releases for new Windows builds and install automatically.'}
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-white/10 text-slate-200 shrink-0">
              v{effectiveUpdaterStatus?.currentVersion || appVersion || '1.3.2'}
            </span>
          </div>

          {effectiveUpdaterStatus?.state === 'downloading' && (
            <div className="space-y-1">
              <progress
                value={effectiveUpdaterStatus.progressPct ?? 0}
                max={100}
                className="w-full h-2 rounded overflow-hidden accent-blue-500"
              />
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span>{Math.round(effectiveUpdaterStatus.progressPct ?? 0)}%</span>
                {effectiveUpdaterStatus.transferredBytes && effectiveUpdaterStatus.totalBytes ? (
                  <span>
                    {formatBytes(effectiveUpdaterStatus.transferredBytes)} /{' '}
                    {formatBytes(effectiveUpdaterStatus.totalBytes)}
                    {effectiveUpdaterStatus.bytesPerSecond
                      ? ` · ${formatBytes(effectiveUpdaterStatus.bytesPerSecond)}/s`
                      : ''}
                  </span>
                ) : null}
              </div>
            </div>
          )}

          {effectiveUpdaterStatus?.releaseNotes &&
            (effectiveUpdaterStatus.state === 'available' ||
              effectiveUpdaterStatus.state === 'downloaded') && (
              <div className="p-3 rounded-xl bg-black/35 border border-white/10 max-h-28 overflow-y-auto vtx-scroll text-[11px] text-slate-300 whitespace-pre-wrap break-words">
                {effectiveUpdaterStatus.releaseNotes}
              </div>
            )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={effectiveUpdaterStatus?.state === 'checking'}
              onClick={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                const st = await bridge.updater.check();
                onSetLocalUpdaterStatus(st);
                onStatusMessage(
                  st.state === 'error'
                    ? 'Update check failed — see details below.'
                    : st.message || 'Checked for updates.'
                );
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              style={{ background: 'var(--accent-primary)' }}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  effectiveUpdaterStatus?.state === 'checking' ? 'animate-spin' : ''
                }`}
              />
              Check for Updates
            </button>

            {effectiveUpdaterStatus?.state === 'available' &&
              effectiveUpdaterStatus.supportedSelfUpdate && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await getDesktopBridge()?.updater.download();
                    if (res && !res.ok && res.error) onStatusMessage(res.error);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download v
                  {effectiveUpdaterStatus.availableVersion}
                </button>
              )}

            {effectiveUpdaterStatus?.state === 'downloaded' && (
              <button
                type="button"
                onClick={() => void getDesktopBridge()?.updater.install()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" /> Restart &amp; Install
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                void getDesktopBridge()?.app.openExternal(
                  effectiveUpdaterStatus?.releaseUrl ||
                    'https://github.com/Rusty24h/VortixTV-Windows/releases'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open Releases Page
            </button>
          </div>
        </div>

        <SettingsToggleRow
          title="Check for updates automatically on startup"
          description="Silently checks GitHub Releases shortly after VortixTV launches."
          checked={settings.checkUpdatesOnStartup !== false}
          onChange={(next) => void onUpdateSettings({ checkUpdatesOnStartup: next })}
        />
      </SettingsGroup>

      {/* 2. Full JSON Backup & Favorites Export */}
      <SettingsGroup title="Backup & data">
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-white">
                Full JSON Backups &amp; Favorites Export
              </div>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                Save or restore all profiles, settings, favorites, history, category curation,
                channel edits, and DVR watchlist rules in one portable file.
              </p>
            </div>
            {settings.lastBackupAt && (
              <span className="text-[11px] text-slate-400 shrink-0">
                Last backup: {formatRelativeTime(settings.lastBackupAt)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                const res = await bridge.backup.exportJson(collectRendererBackupExtras());
                if (res.ok) {
                  await onRefreshSettings?.();
                  onStatusMessage(`Exported full backup to ${res.filePath}`);
                } else if (!res.canceled) {
                  onStatusMessage(res.error || 'Backup export failed.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Download className="w-3.5 h-3.5" /> Export Full Backup (.json)
            </button>

            <button
              type="button"
              onClick={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                const res = await bridge.backup.importJson();
                if (res.ok) {
                  applyRendererBackupExtras(res.rendererExtras);
                  await onVtxImported();
                  onStatusMessage(
                    `Restored ${res.restoredProfiles ?? 0} profiles & ${res.restoredFavorites ?? 0} favorites.`
                  );
                } else if (!res.canceled) {
                  onStatusMessage(res.error || 'Backup restore failed.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Restore Backup (.json)
            </button>

            <button
              type="button"
              onClick={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                const res = await bridge.backup.exportFavoritesM3u(activeProfileId || undefined);
                if (res.ok) {
                  onStatusMessage(`Exported ${res.count ?? 0} favorites to .m3u`);
                } else if (!res.canceled) {
                  onStatusMessage(res.error || 'M3U export failed.');
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" /> Export Favorites (.m3u)
            </button>
          </div>
        </div>

        <SettingsRow
          title="Backup reminder frequency"
          description="Remind you to export a fresh local backup on a schedule."
          action={
            <select
              value={settings.backupReminderDays ?? 30}
              onChange={(e) =>
                void onUpdateSettings({
                  backupReminderDays: Number(e.target.value),
                })
              }
              aria-label="Backup Reminder Frequency"
              className={SELECT_CLASS}
            >
              <option value={0} className="bg-slate-900">
                Off
              </option>
              <option value={7} className="bg-slate-900">
                Every 7 days
              </option>
              <option value={30} className="bg-slate-900">
                Every 30 days
              </option>
              <option value={90} className="bg-slate-900">
                Every 90 days
              </option>
            </select>
          }
        />
      </SettingsGroup>

      {/* 3. Keyboard Shortcuts */}
      <SettingsGroup title="Keyboard shortcuts">
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Keyboard
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--accent-light)' }}
              />
              <span>Click any shortcut key and press a new letter or digit (Esc cancels).</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setRecordingKeyAction(null);
                void onUpdateSettings({ keymap: { ...DEFAULT_KEYMAP } });
                onStatusMessage('Keyboard shortcuts reset to defaults.');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Reset Defaults
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {KEYMAP_ACTIONS.map((item) => {
              const activeKey = resolveKeymap(settings.keymap)[item.action];
              const isListening = recordingKeyAction === item.action;
              return (
                <div
                  key={item.action}
                  className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-black/30 border border-white/10"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{item.label}</div>
                    <div className="text-[10px] text-slate-400 truncate">{item.description}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRecordingKeyAction(isListening ? null : item.action)}
                    aria-label={`Rebind ${item.label}`}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono uppercase cursor-pointer shrink-0 border ${
                      isListening
                        ? 'bg-amber-500/25 border-amber-400 text-amber-200 animate-pulse'
                        : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                    }`}
                  >
                    {isListening ? 'Press key…' : activeKey}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </SettingsGroup>

      {/* 4. Network Diagnostics & Dead Channel Scanner */}
      <SettingsGroup title="Diagnostics & maintenance">
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-white flex items-center gap-2">
                <Gauge className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-light)' }} />
                Network Speed Benchmark
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Measure download bandwidth &amp; latency to check 4K / FHD streaming readiness.
              </p>
            </div>
            <button
              type="button"
              disabled={speedRunning}
              onClick={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                setSpeedRunning(true);
                try {
                  const res = await bridge.diagnostics.runSpeedTest();
                  setSpeedResult(res);
                } finally {
                  setSpeedRunning(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Activity className={`w-3.5 h-3.5 ${speedRunning ? 'animate-pulse' : ''}`} />
              {speedRunning ? 'Testing…' : 'Run Speed Test'}
            </button>
          </div>

          {speedResult && (
            <div className="p-3 rounded-xl bg-black/35 border border-white/10 grid grid-cols-3 gap-3 text-center">
              <div>
                <div className="text-[10px] uppercase text-slate-400">Download</div>
                <div className="text-base font-bold font-mono text-white">
                  {speedResult.mbps.toFixed(1)} Mbps
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-400">Latency</div>
                <div className="text-base font-bold font-mono text-white">
                  {speedResult.latencyMs} ms
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-400">Readiness</div>
                <div className="text-xs font-bold text-emerald-300 mt-1">{speedResult.tier}</div>
              </div>
              <div className="col-span-3 text-[11px] text-slate-300 border-t border-white/10 pt-2 text-left">
                {speedResult.error ? `Error: ${speedResult.error}` : speedResult.recommendedBuffer}
              </div>
            </div>
          )}
        </div>

        {/* Dead Channel Scanner */}
        <div className="p-4 space-y-2.5">
          <div>
            <div className="text-[13px] font-semibold text-white">
              Dead Channel Scanner (HTTP Probe)
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Probes up to 25 live channels in parallel to flag offline streams and hide them in one
              click.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={scanCategoryId}
              onChange={(e) => setScanCategoryId(e.target.value)}
              aria-label="Category to scan"
              className={`${SELECT_CLASS} flex-1 min-w-[180px]`}
            >
              <option value="*" className="bg-slate-900">
                Visible Live Channels ({liveChannels.length})
              </option>
              {liveCategories.slice(0, 120).map((cat) => (
                <option key={cat.id} value={cat.id} className="bg-slate-900">
                  {cat.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={scanRunning}
              onClick={async () => {
                const bridge = getDesktopBridge();
                if (!bridge) return;
                setScanRunning(true);
                setScanResults([]);
                try {
                  let candidates =
                    scanCategoryId === '*'
                      ? liveChannels
                      : liveChannels.filter((c) => c.categoryId === scanCategoryId);
                  if (candidates.length === 0 && scanCategoryId !== '*' && activeProfileId) {
                    const pg = await bridge.catalog
                      .queryPage({
                        profileId: activeProfileId,
                        kind: 'live',
                        categoryId: scanCategoryId,
                        offset: 0,
                        limit: 25,
                      })
                      .catch(() => ({ items: [] as CatalogItem[] }));
                    candidates = pg.items;
                  }
                  const sample = candidates.slice(0, 25);
                  const nameById = new Map(sample.map((c) => [c.id, c.name]));
                  const probed = await bridge.diagnostics.probeChannels({
                    channels: sample.map((c) => ({
                      id: c.id,
                      url: c.cmd,
                      userAgent: c.drmMeta?.userAgent,
                    })),
                    timeoutMs: 4000,
                  });
                  setScanResults(
                    probed.map((r) => ({
                      ...r,
                      name: nameById.get(r.channelId) || r.channelId,
                    }))
                  );
                } finally {
                  setScanRunning(false);
                }
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white cursor-pointer disabled:opacity-50"
            >
              {scanRunning ? 'Scanning…' : 'Scan Up to 25 Channels'}
            </button>
          </div>

          {scanResults.length > 0 &&
            (() => {
              const dead = scanResults.filter((r) => !r.ok);
              const alive = scanResults.length - dead.length;
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">
                      Scanned {scanResults.length}:{' '}
                      <strong className="text-emerald-300">{alive} online</strong> ·{' '}
                      <strong className="text-red-300">{dead.length} dead</strong>
                    </span>
                    {dead.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const pid = activeProfileId || 'default';
                          const existing = getChannelOverrides(pid);
                          for (const d of dead) {
                            saveChannelOverride(pid, {
                              ...(existing[d.channelId] || {}),
                              channelId: d.channelId,
                              hidden: true,
                            });
                          }
                          onDeadChannelsHidden?.(dead.length);
                          onStatusMessage(`Hidden ${dead.length} dead channel(s).`);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-red-600/80 hover:bg-red-500 text-white cursor-pointer"
                      >
                        Hide All {dead.length} Dead Channels
                      </button>
                    )}
                  </div>
                  {dead.length > 0 && (
                    <div className="max-h-32 overflow-y-auto vtx-scroll space-y-1">
                      {dead.map((d) => (
                        <div
                          key={d.channelId}
                          className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-[11px]"
                        >
                          <span className="text-slate-200 truncate">{d.name}</span>
                          <span className="font-mono text-red-300 shrink-0 ml-2">
                            {d.error || `HTTP ${d.status}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}
        </div>
      </SettingsGroup>
    </>
  );
};
