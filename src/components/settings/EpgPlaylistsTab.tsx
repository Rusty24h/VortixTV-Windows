import React, { useEffect, useRef, useState } from 'react';
import { Check, RefreshCw, Trash2 } from 'lucide-react';
import type { EpgChannelMapping } from '../../shared/types/media';
import type {
  AppSettings,
  PlaylistAutoUpdateMode,
  PortalProfile,
} from '../../shared/types/profile';
import {
  isEpgPresetActive,
  MAX_EPG_SOURCE_URLS,
  parseEpgUrlLines,
  REGIONAL_EPG_PRESETS,
  toggleEpgPresetUrl,
} from '../../core/epgPresets';
import {
  SELECT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface EpgPlaylistsTabProps {
  settings: AppSettings;
  activeProfile: PortalProfile | undefined;
  epgMappings: EpgChannelMapping[];
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onSaveProfile: (profile: PortalProfile) => Promise<void>;
  onUpdateProfileMetadata?: (profile: PortalProfile) => Promise<void>;
  onReloadEpg: (urls: string[]) => Promise<void>;
  onLoadPortalEpg?: () => Promise<void>;
  onDeleteEpgMapping: (channelKey: string) => Promise<void>;
  onStatusMessage: (msg: string) => void;
  t?: (key: string, fallback?: string) => string;
}

export const EpgPlaylistsTab: React.FC<EpgPlaylistsTabProps> = ({
  settings,
  activeProfile,
  epgMappings,
  onUpdateSettings,
  onSaveProfile,
  onUpdateProfileMetadata,
  onReloadEpg,
  onLoadPortalEpg,
  onDeleteEpgMapping,
  onStatusMessage,
  t = (_key: string, fallback?: string) => fallback || _key,
}) => {
  const [xmltvUrlsText, setXmltvUrlsText] = useState('');
  const [loadingPortalEpg, setLoadingPortalEpg] = useState(false);
  const xmltvUrlsRef = useRef('');
  xmltvUrlsRef.current = xmltvUrlsText;

  useEffect(() => {
    if (activeProfile) {
      const urls = [activeProfile.epgUrl, ...(activeProfile.extraEpgUrls || [])].filter(Boolean);
      setXmltvUrlsText(urls.join('\n'));
    } else {
      setXmltvUrlsText('');
    }
  }, [activeProfile?.id, activeProfile?.epgUrl, activeProfile?.extraEpgUrls]);

  const handleApplyXmltv = async () => {
    const urls = xmltvUrlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (activeProfile) {
      const updated: PortalProfile = {
        ...activeProfile,
        epgUrl: urls[0],
        extraEpgUrls: urls.slice(1),
      };
      if (onUpdateProfileMetadata) {
        await onUpdateProfileMetadata(updated);
      } else {
        await onSaveProfile(updated);
      }
    }
    if (urls.length > 0) {
      await onReloadEpg(urls);
      onStatusMessage(`Loaded XMLTV from ${urls.length} feed(s).`);
    }
  };

  return (
    <>
      <SettingsPageHeader
        title={t('settings_cat_epg', 'EPG & Playlists')}
        subtitle="Automatic portal EPG, XMLTV guide feeds (.xml and .xml.gz), refresh schedules, and channel overrides."
      />

      {activeProfile && (activeProfile.type === 'xtream' || activeProfile.type === 'stalker') && (
        <SettingsGroup title="Built-in portal EPG">
          <div className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-[13px] font-semibold text-white">
                {activeProfile.type === 'xtream'
                  ? 'Xtream Codes Built-In XMLTV (xmltv.php)'
                  : 'Stalker MAG Built-In Portal EPG (get_epg_info)'}
              </div>
              <div className="text-xs text-slate-400">
                VortixTV automatically fetches and caches guide schedules from your active{' '}
                {activeProfile.type === 'xtream' ? 'Xtream' : 'Stalker'} portal—even with no custom
                XMLTV URL configured.
              </div>
            </div>
            {onLoadPortalEpg && (
              <button
                type="button"
                disabled={loadingPortalEpg}
                onClick={async () => {
                  setLoadingPortalEpg(true);
                  try {
                    await onLoadPortalEpg();
                  } finally {
                    setLoadingPortalEpg(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer shrink-0 disabled:opacity-50"
                style={{ background: 'var(--accent-primary)' }}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingPortalEpg ? 'animate-spin' : ''}`} />
                {loadingPortalEpg ? 'Loading EPG…' : t('load_portal_epg_now', 'Load Portal EPG Now')}
              </button>
            )}
          </div>
        </SettingsGroup>
      )}

      <SettingsGroup title="One-click regional XMLTV EPG presets">
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Click any region to add its free{' '}
              <code className="text-slate-300">.xml.gz</code> guide feed (up to{' '}
              {MAX_EPG_SOURCE_URLS} active feeds).
            </span>
            <span className="font-mono text-[11px] text-slate-300 shrink-0">
              {parseEpgUrlLines(xmltvUrlsText).length}/{MAX_EPG_SOURCE_URLS}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {REGIONAL_EPG_PRESETS.map((preset) => {
              const currentUrls = parseEpgUrlLines(xmltvUrlsText);
              const active = isEpgPresetActive(currentUrls, preset.url);
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-epg-preset={preset.id}
                  aria-pressed={active}
                  onClick={() => {
                    const res = toggleEpgPresetUrl(
                      parseEpgUrlLines(xmltvUrlsRef.current),
                      preset.url
                    );
                    if (res.action === 'limit-reached') {
                      onStatusMessage(
                        `Maximum ${MAX_EPG_SOURCE_URLS} XMLTV feeds reached — remove one first.`
                      );
                      return;
                    }
                    const nextText = res.urls.join('\n');
                    xmltvUrlsRef.current = nextText;
                    setXmltvUrlsText(nextText);
                    onStatusMessage(
                      res.action === 'added'
                        ? `Added ${preset.region} XMLTV preset — click Save & Reload EPG.`
                        : `Removed ${preset.region} XMLTV preset.`
                    );
                  }}
                  title={preset.description}
                  className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    active
                      ? 'text-white'
                      : 'border-white/10 bg-black/30 hover:bg-white/[0.07] text-slate-200'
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
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{preset.region}</div>
                    <div className="text-[10px] text-slate-400 truncate">{preset.description}</div>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 inline-flex items-center gap-0.5 ${
                      active
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {active ? <Check className="w-3 h-3" /> : preset.badge}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="XMLTV EPG sources">
        <div className="p-4 space-y-3">
          <div className="text-xs text-slate-400">
            Enter one URL per line (up to 5 feeds). Both <code className="text-slate-300">.xml</code>{' '}
            and <code className="text-slate-300">.xml.gz</code> feeds are supported.
          </div>
          <textarea
            rows={4}
            value={xmltvUrlsText}
            onChange={(e) => setXmltvUrlsText(e.target.value)}
            placeholder="https://example.com/guide.xml.gz"
            className="w-full p-3 rounded-xl text-xs font-mono bg-black/40 border border-white/15 text-white focus:outline-none focus:border-white/35"
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void handleApplyXmltv()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <RefreshCw className="w-3.5 h-3.5" /> Save &amp; Reload EPG
            </button>
          </div>
        </div>

        <SettingsToggleRow
          title="Smart fuzzy channel matching"
          description="Match channels to EPG entries even when naming conventions differ slightly."
          checked={settings.epgFuzzyEnabled}
          onChange={(next) => void onUpdateSettings({ epgFuzzyEnabled: next })}
        />
      </SettingsGroup>

      <SettingsGroup title="Auto-refresh schedules">
        <SettingsRow
          title="XMLTV EPG Auto-Refresh"
          description="How often VortixTV refreshes your XMLTV guide in the background."
          action={
            <select
              value={settings.epgRefreshHours ?? 12}
              onChange={(e) => void onUpdateSettings({ epgRefreshHours: Number(e.target.value) })}
              aria-label="XMLTV EPG Auto-Refresh"
              className={SELECT_CLASS}
            >
              <option value={0} className="bg-slate-900">
                Manual Only
              </option>
              <option value={6} className="bg-slate-900">
                Every 6 hours
              </option>
              <option value={12} className="bg-slate-900">
                Every 12 hours
              </option>
              <option value={24} className="bg-slate-900">
                Every 24 hours
              </option>
            </select>
          }
        />

        <SettingsRow
          title="Playlist Auto-Update"
          description="Keep channels, movies, and series synchronized automatically."
          action={
            <select
              value={settings.playlistAutoUpdate || 'manual'}
              onChange={(e) =>
                void onUpdateSettings({
                  playlistAutoUpdate: e.target.value as PlaylistAutoUpdateMode,
                })
              }
              aria-label="Playlist Auto-Update"
              className={SELECT_CLASS}
            >
              <option value="manual" className="bg-slate-900">
                Manual Only
              </option>
              <option value="startup" className="bg-slate-900">
                Every App Startup
              </option>
              <option value="6h" className="bg-slate-900">
                Every 6 hours
              </option>
              <option value="12h" className="bg-slate-900">
                Every 12 hours
              </option>
              <option value="24h" className="bg-slate-900">
                Every 24 hours
              </option>
            </select>
          }
        />
      </SettingsGroup>

      <SettingsGroup title={`Manual channel-to-EPG overrides (${epgMappings.length})`}>
        {epgMappings.length === 0 ? (
          <div className="px-4 py-4 text-xs text-slate-400">
            No manual overrides yet. Right-click any channel in Live TV → Map EPG channel.
          </div>
        ) : (
          <div className="max-h-44 overflow-y-auto vtx-scroll divide-y divide-white/[0.06]">
            {epgMappings.map((m) => (
              <div
                key={`${m.profileId || 'g'}:${m.channelKey}`}
                className="flex items-center justify-between px-4 py-2.5 text-xs"
              >
                <span className="font-mono text-slate-300 truncate">
                  {m.channelKey} → <strong className="text-white">{m.epgChannelId}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => void onDeleteEpgMapping(m.channelKey)}
                  className="p-1.5 text-red-400 hover:bg-red-500/20 rounded-lg cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsGroup>
    </>
  );
};
