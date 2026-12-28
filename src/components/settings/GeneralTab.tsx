import React from 'react';
import { FolderOpen, RotateCcw } from 'lucide-react';
import type {
  AppSettings,
  ClockFormatKind,
  StartupMode,
  WindowStartupMode,
} from '../../shared/types/profile';
import { getDesktopBridge } from '../../core/desktopBridge';
import { LANGUAGES } from '../../i18n';
import {
  SELECT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface GeneralTabProps {
  settings: AppSettings;
  defaultDownloadsDir: string;
  defaultRecordingsDir: string;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onClose: () => void;
  onOpenProfilePicker?: () => void;
  t?: (key: string, fallback?: string) => string;
}

export const GeneralTab: React.FC<GeneralTabProps> = ({
  settings,
  defaultDownloadsDir,
  defaultRecordingsDir,
  onUpdateSettings,
  onStatusMessage,
  onClose,
  onOpenProfilePicker,
  t = (_key: string, fallback?: string) => fallback || _key,
}) => (
  <>
    <SettingsPageHeader
      title={t('settings_cat_general', 'General')}
      subtitle="Language, startup behavior, window mode, downloads, and channel display preferences."
    />

    <SettingsGroup title="Language">
      <SettingsRow
        title="Language"
        description={`Select the interface language (${LANGUAGES.length} locales with automatic RTL layout).`}
        action={
          <select
            value={settings.language}
            onChange={(e) => void onUpdateSettings({ language: e.target.value })}
            aria-label="Display Language"
            className={`${SELECT_CLASS} min-w-[210px]`}
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code} className="bg-slate-900">
                {lang.nativeName} — {lang.englishName}
                {lang.rtl ? ' (RTL)' : ''}
              </option>
            ))}
          </select>
        }
      />
    </SettingsGroup>

    <SettingsGroup title="Startup & System Tray">
      <SettingsRow
        title="Startup view"
        description={
          <span>
            Choose which workspace opens when VortixTV starts.
            {onOpenProfilePicker && (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProfilePicker();
                  }}
                  className="text-blue-400 hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                >
                  Open Profile Picker
                </button>
              </>
            )}
          </span>
        }
        action={
          <select
            value={settings.startupMode || 'home'}
            onChange={(e) =>
              void onUpdateSettings({
                startupMode: e.target.value as StartupMode,
              })
            }
            aria-label="Startup Screen"
            className={`${SELECT_CLASS} min-w-[210px]`}
          >
            <option value="home" className="bg-slate-900">
              Home Hub
            </option>
            <option value="live" className="bg-slate-900">
              Live TV Guide
            </option>
            <option value="last-view" className="bg-slate-900">
              Restore Last View
            </option>
            <option value="resume-last" className="bg-slate-900">
              Resume Last Watched Channel
            </option>
            <option value="favorites" className="bg-slate-900">
              Favorites Library
            </option>
            <option value="profile-picker" className="bg-slate-900">
              Who&apos;s Watching? Profile Picker
            </option>
          </select>
        }
      />

      <SettingsRow
        title="Window on startup"
        badge="Restart"
        description="Choose how the desktop window opens: at its last size and position, maximized, or fullscreen. Press F11 at any time to toggle fullscreen."
        action={
          <select
            value={settings.windowStartupMode || 'last'}
            onChange={(e) =>
              void onUpdateSettings({
                windowStartupMode: e.target.value as WindowStartupMode,
              })
            }
            aria-label="Window on startup"
            className={`${SELECT_CLASS} min-w-[210px]`}
          >
            <option value="last" className="bg-slate-900">
              Last Size &amp; Position
            </option>
            <option value="maximized" className="bg-slate-900">
              Maximized
            </option>
            <option value="fullscreen" className="bg-slate-900">
              Fullscreen
            </option>
          </select>
        }
      />

      <SettingsToggleRow
        title="Minimize to system tray on close"
        description="Keep VortixTV running in the Windows system tray when closing the window. Active DVR recordings and downloads always prompt before exiting."
        checked={Boolean(settings.minimizeToTray)}
        onChange={(next) => void onUpdateSettings({ minimizeToTray: next })}
      />

      <SettingsToggleRow
        title="Windows desktop notifications"
        description="Show native Windows alerts when scheduled DVR recordings start/finish or offline VOD downloads complete."
        checked={settings.desktopNotifications !== false}
        onChange={(next) => void onUpdateSettings({ desktopNotifications: next })}
      />
    </SettingsGroup>

    <SettingsGroup title="Downloads & Recordings">
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-white">VOD Downloads Folder</div>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Choose where offline movies and series episodes are saved on your PC.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-vod-download-dir-btn="true"
              onClick={async () => {
                const dir = await getDesktopBridge()?.downloads.browseDir();
                if (dir) {
                  await onUpdateSettings({ downloadsDir: dir });
                  onStatusMessage(`VOD downloads folder set to: ${dir}`);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <FolderOpen className="w-3.5 h-3.5" /> Choose Folder…
            </button>
            <button
              type="button"
              onClick={() => void getDesktopBridge()?.downloads.openDir()}
              className="px-2.5 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 cursor-pointer"
              title="Open VOD downloads folder in Explorer"
            >
              Open
            </button>
            {settings.downloadsDir && (
              <button
                type="button"
                onClick={async () => {
                  await onUpdateSettings({ downloadsDir: '' });
                  onStatusMessage('VOD downloads folder reset to default.');
                }}
                className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer"
                title="Reset to default Downloads folder"
                aria-label="Reset VOD downloads folder to default"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
        <div
          data-vod-download-dir-path="true"
          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-slate-300 truncate"
          title={
            settings.downloadsDir || defaultDownloadsDir || 'Default Downloads\\VortixTV Downloads'
          }
        >
          {settings.downloadsDir || defaultDownloadsDir || 'Default Downloads\\VortixTV Downloads'}
        </div>
      </div>

      <SettingsToggleRow
        title="Ask where to save before each VOD download"
        description="Prompt with a folder picker every time you click Download Offline on a movie or episode."
        checked={Boolean(settings.askDownloadFolder)}
        onChange={(next) => void onUpdateSettings({ askDownloadFolder: next })}
      />

      <SettingsToggleRow
        title="Auto-download matching .srt subtitle with offline VODs"
        description="Fetches a free keyless subtitle alongside offline movie and season downloads so captions work offline."
        checked={settings.downloadSidecarSubtitles !== false}
        onChange={(next) => void onUpdateSettings({ downloadSidecarSubtitles: next })}
      />

      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-white">DVR Recordings Folder</div>
            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
              Choose where live TV .ts DVR recordings are stored.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const dir = await getDesktopBridge()?.dvr.browseDir();
                if (dir) {
                  await onUpdateSettings({ recordingsDir: dir });
                  onStatusMessage(`DVR recordings folder set to: ${dir}`);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/20 border border-white/10 text-white cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Choose Folder…
            </button>
            <button
              type="button"
              onClick={() => void getDesktopBridge()?.dvr.openDir()}
              className="px-2.5 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 cursor-pointer"
              title="Open DVR recordings folder in Explorer"
            >
              Open
            </button>
            {settings.recordingsDir && (
              <button
                type="button"
                onClick={async () => {
                  await onUpdateSettings({ recordingsDir: '' });
                  onStatusMessage('DVR recordings folder reset to default.');
                }}
                className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer"
                title="Reset to default Videos folder"
                aria-label="Reset DVR recordings folder to default"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
        <div
          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-slate-300 truncate"
          title={
            settings.recordingsDir ||
            defaultRecordingsDir ||
            'Default Videos\\VortixTV Recordings'
          }
        >
          {settings.recordingsDir || defaultRecordingsDir || 'Default Videos\\VortixTV Recordings'}
        </div>
      </div>
    </SettingsGroup>

    <SettingsGroup title="Channels & Clock">
      <SettingsToggleRow
        title="Strip country prefixes from channel names"
        description='Removes country or group prefixes like "US | " or "UK - " from live channel names throughout the guide.'
        checked={Boolean(settings.stripChannelPrefixes)}
        onChange={(next) => void onUpdateSettings({ stripChannelPrefixes: next })}
      />

      <SettingsToggleRow
        title={t('hide_divider_channels_label', 'Hide divider / header channels')}
        description={t(
          'hide_divider_channels_desc',
          'Hide decorative banner rows (##### ... #####) from Live TV and search.'
        )}
        checked={Boolean(settings.hideDividerChannels)}
        onChange={(next) => void onUpdateSettings({ hideDividerChannels: next })}
      />

      <SettingsRow
        title="Clock display format"
        description="Choose 24-hour or 12-hour formatting across the EPG timeline and clock."
        action={
          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
            {(
              [
                { id: '24h' as ClockFormatKind, label: '24-Hour' },
                { id: '12h' as ClockFormatKind, label: '12-Hour' },
              ] as const
            ).map((fmt) => {
              const active = (settings.clockFormat || '24h') === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => void onUpdateSettings({ clockFormat: fmt.id })}
                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                    active ? 'text-white font-semibold' : 'text-slate-400 hover:text-white'
                  }`}
                  style={active ? { background: 'var(--accent-surface)' } : undefined}
                >
                  {fmt.label}
                </button>
              );
            })}
          </div>
        }
      />
    </SettingsGroup>
  </>
);
