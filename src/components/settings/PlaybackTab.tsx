import React from 'react';
import { FolderOpen } from 'lucide-react';
import type {
  DetectedPlayersResult,
  ExternalPlayerKind,
  HdrToneMappingMode,
} from '../../shared/types/playback';
import type { AppSettings, AspectRatioMode } from '../../shared/types/profile';
import { getDesktopBridge } from '../../core/desktopBridge';
import {
  SELECT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface PlaybackTabProps {
  settings: AppSettings;
  livePreferredPlayer: 'web' | ExternalPlayerKind;
  preferredPlayer: 'web' | ExternalPlayerKind;
  detectedPlayers: DetectedPlayersResult | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onChangeLivePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onRefreshDetectedPlayers: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  t?: (key: string, fallback?: string) => string;
}

export const PlaybackTab: React.FC<PlaybackTabProps> = ({
  settings,
  livePreferredPlayer,
  preferredPlayer,
  detectedPlayers,
  onUpdateSettings,
  onChangeLivePreferredPlayer,
  onChangePreferredPlayer,
  onRefreshDetectedPlayers,
  onStatusMessage,
  t = (_key: string, fallback?: string) => fallback || _key,
}) => {
  const handleBrowsePlayer = async (player: ExternalPlayerKind) => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const picked = await bridge.browsePlayerExe(player);
    if (picked) {
      await onRefreshDetectedPlayers();
      onStatusMessage(`Configured ${player.toUpperCase()} path: ${picked}`);
    }
  };

  return (
    <>
      <SettingsPageHeader
        title={t('settings_cat_playback', 'Playback')}
        subtitle="Default player engine, external MPV / VLC paths, cinema binge-watching, picture processing, and reliability."
      />

      <SettingsGroup title="Player engine">
        <div className="p-4 space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white">
                {t('live_player_engine', 'Live TV Default Player')}
              </div>
              <span className="text-[11px] text-slate-400">Default: Web Player</span>
            </div>
            <div className="grid grid-cols-3 gap-2.5" data-live-player-picker="true">
              {(['web', 'mpv', 'vlc'] as const).map((eng) => {
                const active = livePreferredPlayer === eng;
                return (
                  <button
                    key={eng}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeLivePreferredPlayer(eng)}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      active
                        ? 'text-white'
                        : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                    }`}
                    style={
                      active
                        ? {
                            background: 'var(--accent-surface)',
                            borderColor: 'var(--accent-border)',
                          }
                        : undefined
                    }
                  >
                    <div className="text-xs font-bold uppercase">
                      {eng === 'web' ? 'Web Player' : eng}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {eng === 'web'
                        ? 'Built-in player'
                        : eng === 'mpv'
                          ? (settings.mpvWindowMode || 'embedded') === 'embedded'
                            ? 'In-App Player'
                            : 'External Window'
                          : 'External Player'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.06]">
            <div className="text-xs font-semibold text-white">
              {t('vod_player_engine', 'Movies & Series Default Player')}
            </div>
            <div className="grid grid-cols-3 gap-2.5" data-vod-player-picker="true">
              {(['web', 'mpv', 'vlc'] as const).map((eng) => {
                const active = preferredPlayer === eng;
                return (
                  <button
                    key={eng}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangePreferredPlayer(eng)}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      active
                        ? 'text-white'
                        : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                    }`}
                    style={
                      active
                        ? {
                            background: 'var(--accent-surface)',
                            borderColor: 'var(--accent-border)',
                          }
                        : undefined
                    }
                  >
                    <div className="text-xs font-bold uppercase">
                      {eng === 'web' ? 'Web Player' : eng}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {eng === 'web'
                        ? 'Built-in player'
                        : eng === 'mpv'
                          ? (settings.mpvWindowMode || 'embedded') === 'embedded'
                            ? 'In-App Player'
                            : 'External Window'
                          : 'External Player'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {(['mpv', 'vlc'] as const).map((p) => {
          const info = detectedPlayers?.[p];
          return (
            <SettingsRow
              key={p}
              title={`${p.toUpperCase()} Executable`}
              badge={info?.found ? `Detected · ${info.source}` : 'Not Detected'}
              description={
                <span className="font-mono text-[11px] break-all">
                  {info?.exePath || 'Click Locate .exe to select manually'}
                </span>
              }
              action={
                <button
                  type="button"
                  onClick={() => void handleBrowsePlayer(p)}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/20 text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> Locate .exe
                </button>
              }
            />
          );
        })}

        <SettingsRow
          title="Live Stream Format"
          description="Preferred Xtream / Stalker transport format. Applies immediately on next channel tune."
          action={
            <select
              value={settings.streamFormat}
              onChange={(e) =>
                void onUpdateSettings({
                  streamFormat: e.target.value as AppSettings['streamFormat'],
                })
              }
              className={SELECT_CLASS}
            >
              <option value="auto" className="bg-slate-900">
                Auto
              </option>
              <option value="hls" className="bg-slate-900">
                HLS (.m3u8)
              </option>
              <option value="ts" className="bg-slate-900">
                MPEG-TS (.ts)
              </option>
            </select>
          }
        />

        <SettingsRow
          title="MPV Playback Window Mode"
          description="Play MPV inside VortixTV's player stage or open it in a separate window."
          action={
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
              {(
                [
                  { id: 'embedded', label: 'Embedded In-App' },
                  { id: 'external', label: 'External Window' },
                ] as const
              ).map((opt) => {
                const active = (settings.mpvWindowMode || 'embedded') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ mpvWindowMode: opt.id })}
                    className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                      active ? 'text-white font-semibold' : 'text-slate-400 hover:text-white'
                    }`}
                    style={active ? { background: 'var(--accent-surface)' } : undefined}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          }
        />

        <SettingsToggleRow
          title="Auto-switch to native MPV on unsupported codecs"
          description="Automatically hand off streams with unsupported DTS, TrueHD, or HEVC tracks straight to bundled MPV without needing a manual click."
          checked={Boolean(settings.autoFallbackExternalMpv)}
          onChange={(next) => void onUpdateSettings({ autoFallbackExternalMpv: next })}
        />
      </SettingsGroup>

      <SettingsGroup title="Cinema VOD & binge-watching">
        <SettingsToggleRow
          title="Auto-Play Next Episode"
          description="Show Up-Next countdown and advance episodes automatically."
          checked={settings.autoplayNextEpisode !== false}
          onChange={(next) => void onUpdateSettings({ autoplayNextEpisode: next })}
        />

        <SettingsRow
          title="Up-Next Countdown"
          description="Seconds before automatically playing the next episode."
          action={
            <select
              value={settings.nextEpisodeCountdownSec ?? 10}
              onChange={(e) =>
                void onUpdateSettings({
                  nextEpisodeCountdownSec: Number(e.target.value),
                })
              }
              className={SELECT_CLASS}
            >
              {[5, 10, 15, 20].map((sec) => (
                <option key={sec} value={sec} className="bg-slate-900">
                  {sec}s
                </option>
              ))}
            </select>
          }
        />

        <SettingsToggleRow
          title="Resume Prompt Dialog"
          description="Ask to Resume or Start Over when reopening partially watched titles."
          checked={settings.resumePromptEnabled !== false}
          onChange={(next) => void onUpdateSettings({ resumePromptEnabled: next })}
        />

        <SettingsRow
          title="Default Skip Intro"
          description="Default intro duration (can be fine-tuned per series in player)."
          action={
            <select
              value={settings.defaultSkipIntroSec ?? 85}
              onChange={(e) =>
                void onUpdateSettings({
                  defaultSkipIntroSec: Number(e.target.value),
                })
              }
              className={SELECT_CLASS}
            >
              {[45, 60, 75, 85, 90, 120].map((sec) => (
                <option key={sec} value={sec} className="bg-slate-900">
                  {sec}s
                </option>
              ))}
            </select>
          }
        />
      </SettingsGroup>

      <SettingsGroup title="Video, picture & audio">
        <SettingsRow
          title="Default Aspect Ratio"
          description="Press A in player to cycle & save per channel."
          action={
            <select
              value={settings.defaultAspectRatio || 'fit'}
              onChange={(e) =>
                void onUpdateSettings({
                  defaultAspectRatio: e.target.value as AspectRatioMode,
                })
              }
              className={SELECT_CLASS}
            >
              <option value="fit" className="bg-slate-900">
                Fit (Original)
              </option>
              <option value="16:9" className="bg-slate-900">
                16:9 Widescreen
              </option>
              <option value="zoom" className="bg-slate-900">
                Zoom (Crop Bars)
              </option>
              <option value="stretch" className="bg-slate-900">
                Stretch Fill
              </option>
            </select>
          }
        />

        <SettingsToggleRow
          title="Deinterlace live TV (1080i Sports)"
          description="Smooths interlaced broadcast feeds in native MPV (also toggleable live inside the player Picture tab)."
          checked={Boolean(settings.videoDeinterlace)}
          onChange={(next) => void onUpdateSettings({ videoDeinterlace: next })}
        />

        <SettingsRow
          title="HDR Tone-Mapping (Native MPV)"
          description="Converts 4K HDR10/HLG streams cleanly for SDR monitors."
          action={
            <select
              value={settings.videoHdrToneMapping || 'auto'}
              onChange={(e) =>
                void onUpdateSettings({
                  videoHdrToneMapping: e.target.value as HdrToneMappingMode,
                })
              }
              className={SELECT_CLASS}
            >
              <option value="auto" className="bg-slate-900">
                Auto
              </option>
              <option value="bt.2446a" className="bg-slate-900">
                BT.2446a (Balanced)
              </option>
              <option value="hable" className="bg-slate-900">
                Hable (Filmic)
              </option>
              <option value="clip" className="bg-slate-900">
                Clip (Bright)
              </option>
            </select>
          }
        />

        <SettingsToggleRow
          title="Audio Night Mode"
          description="Dynamic range compressor tames loud scenes and boosts quiet dialogue."
          checked={Boolean(settings.audioNightMode)}
          onChange={(next) => void onUpdateSettings({ audioNightMode: next })}
        />

        <SettingsRow
          title="Audio Sync Delay"
          description={`Fine-tune lip-sync offset (${settings.audioDelayMs || 0} ms).`}
          action={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    audioDelayMs: Math.max(-500, (settings.audioDelayMs || 0) - 50),
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
              >
                -50ms
              </button>
              <span className="w-16 text-center font-mono text-xs text-slate-200">
                {(settings.audioDelayMs || 0) > 0 ? '+' : ''}
                {settings.audioDelayMs || 0}ms
              </span>
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    audioDelayMs: Math.min(2000, (settings.audioDelayMs || 0) + 50),
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
              >
                +50ms
              </button>
            </div>
          }
        />

        <SettingsRow
          title={t('auto_hide_controls', 'Auto-Hide Controls')}
          description={t(
            'auto_hide_controls_desc',
            'Seconds of inactivity before player controls automatically hide.'
          )}
          action={
            <select
              value={settings.osdTimeoutSec ?? 3}
              onChange={(e) => void onUpdateSettings({ osdTimeoutSec: Number(e.target.value) })}
              aria-label={t('auto_hide_controls', 'Auto-Hide Controls')}
              className={SELECT_CLASS}
            >
              <option value={0} className="bg-slate-900">
                {t('auto_hide_off', 'Off (Always Show)')}
              </option>
              {[3, 5, 7, 10].map((sec) => (
                <option key={sec} value={sec} className="bg-slate-900">
                  {sec}s
                </option>
              ))}
            </select>
          }
        />

        <SettingsToggleRow
          title="Auto-Reconnect on Stream Freeze / Drop"
          description="Automatically reconnect frozen live streams."
          checked={settings.autoReconnectEnabled !== false}
          onChange={(next) => void onUpdateSettings({ autoReconnectEnabled: next })}
        />

        <SettingsToggleRow
          title="Smart Backup Channel Failover"
          description="Automatically tune a matching alternate mirror feed (e.g. RAW → FHD → HD) if the active live channel stays down after retries."
          checked={settings.liveBackupFailoverEnabled !== false}
          onChange={(next) => void onUpdateSettings({ liveBackupFailoverEnabled: next })}
        />

        <SettingsToggleRow
          title="Live Time-Shift Buffer Scrubbing"
          description="Pause, rewind (-15s), and scrub inside live channels."
          checked={settings.timeshiftEnabled !== false}
          onChange={(next) => void onUpdateSettings({ timeshiftEnabled: next })}
        />
      </SettingsGroup>
    </>
  );
};
