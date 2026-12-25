import React, { useState } from 'react';
import type {
  AppSettings,
  SubtitleEdgeKind,
  SubtitleFontKind,
  SubtitlePositionKind,
  SubtitleSizeKind,
} from '../../shared/types/profile';
import { buildSubtitleCueStyle } from '../../core/subtitleEngine';
import {
  INPUT_CLASS,
  SELECT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
} from './SettingsPrimitives';

interface SubtitlesTabProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
}

export const SubtitlesTab: React.FC<SubtitlesTabProps> = ({ settings, onUpdateSettings }) => {
  const [subtitlesSubTab, setSubtitlesSubTab] = useState<'style' | 'languages' | 'online'>('style');

  return (
    <>
      <SettingsPageHeader
        title="Subtitles"
        subtitle="Caption styling (.srt / .vtt / .ass), RTL BiDi support, preferred languages, and free or OpenSubtitles online search."
      />

      <div
        role="tablist"
        aria-label="Subtitle settings sections"
        data-settings-subtitles-tablist="true"
        className="vtx-tablist rounded-t-xl bg-white/[0.03] px-1"
      >
        {(
          [
            { id: 'style' as const, label: 'Appearance & Style' },
            { id: 'languages' as const, label: 'Languages & Sync' },
            { id: 'online' as const, label: 'Online Search (Free)' },
          ] as const
        ).map((tab, idx, arr) => {
          const selected = subtitlesSubTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`vtx-set-sub-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setSubtitlesSubTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const nextIdx =
                    (idx + (e.key === 'ArrowRight' ? 1 : -1) + arr.length) % arr.length;
                  setSubtitlesSubTab(arr[nextIdx].id);
                  document.getElementById(`vtx-set-sub-tab-${arr[nextIdx].id}`)?.focus();
                }
              }}
              className="vtx-tab text-xs font-semibold text-center"
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Sub-Tab 1: Appearance & Style */}
      <div
        role="tabpanel"
        aria-labelledby="vtx-set-sub-tab-style"
        hidden={subtitlesSubTab !== 'style'}
      >
        <div className="space-y-5">
          <div className="relative h-24 rounded-2xl border border-white/15 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 flex flex-col items-center justify-center p-3 overflow-hidden">
            {settings.dualSubtitlesEnabled && (
              <span
                dir="auto"
                className="px-2.5 py-0.5 rounded mb-1 text-center leading-snug opacity-90"
                style={{
                  ...buildSubtitleCueStyle(settings),
                  fontSize: '0.85rem',
                }}
              >
                Secondary dual subtitle line · ترجمة ثنائية
              </span>
            )}
            <span
              dir="auto"
              className="px-3 py-1 rounded text-center leading-snug"
              style={buildSubtitleCueStyle(settings)}
            >
              Live Subtitle Preview — VortixTV Cinema
            </span>
          </div>

          <SettingsGroup title="Caption styling">
            <SettingsRow
              title="Font & Size"
              description="Typography family and scale for rendered captions (also adjustable live in the player)."
              action={
                <div className="flex items-center gap-2">
                  <select
                    value={settings.subtitleFont || 'sans'}
                    onChange={(e) =>
                      void onUpdateSettings({
                        subtitleFont: e.target.value as SubtitleFontKind,
                      })
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="sans" className="bg-slate-900">
                      Sans-Serif
                    </option>
                    <option value="serif" className="bg-slate-900">
                      Serif
                    </option>
                    <option value="mono" className="bg-slate-900">
                      Monospace
                    </option>
                    <option value="rounded" className="bg-slate-900">
                      Rounded
                    </option>
                  </select>
                  <select
                    value={settings.subtitleSize || 'medium'}
                    onChange={(e) =>
                      void onUpdateSettings({
                        subtitleSize: e.target.value as SubtitleSizeKind,
                      })
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="small" className="bg-slate-900">
                      Small
                    </option>
                    <option value="medium" className="bg-slate-900">
                      Medium
                    </option>
                    <option value="large" className="bg-slate-900">
                      Large
                    </option>
                    <option value="xlarge" className="bg-slate-900">
                      Extra Large
                    </option>
                  </select>
                </div>
              }
            />

            <SettingsRow
              title="Text color & edge style"
              description="Choose caption text tint and drop-shadow / outline style."
              action={
                <div className="flex items-center gap-2">
                  {['#ffffff', '#fde047', '#67e8f9', '#86efac', '#fdba74'].map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => void onUpdateSettings({ subtitleColor: hex })}
                      className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                        (settings.subtitleColor || '#ffffff') === hex
                          ? 'border-blue-400 scale-110'
                          : 'border-white/25'
                      }`}
                      style={{ background: hex }}
                      aria-label={`Subtitle color ${hex}`}
                    />
                  ))}
                  <select
                    value={settings.subtitleEdge || 'outline'}
                    onChange={(e) =>
                      void onUpdateSettings({
                        subtitleEdge: e.target.value as SubtitleEdgeKind,
                      })
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="outline" className="bg-slate-900">
                      Outline
                    </option>
                    <option value="shadow" className="bg-slate-900">
                      Shadow
                    </option>
                    <option value="raised" className="bg-slate-900">
                      Raised
                    </option>
                    <option value="none" className="bg-slate-900">
                      None
                    </option>
                  </select>
                </div>
              }
            />

            <SettingsRow
              title="Position & backdrop opacity"
              description={`Box opacity: ${settings.subtitleBgOpacity ?? 68}%`}
              action={
                <div className="flex items-center gap-2.5">
                  <select
                    value={settings.subtitlePosition || 'bottom'}
                    onChange={(e) =>
                      void onUpdateSettings({
                        subtitlePosition: e.target.value as SubtitlePositionKind,
                      })
                    }
                    className={SELECT_CLASS}
                  >
                    <option value="bottom" className="bg-slate-900">
                      Bottom
                    </option>
                    <option value="raised" className="bg-slate-900">
                      Raised
                    </option>
                    <option value="top" className="bg-slate-900">
                      Top
                    </option>
                  </select>
                  <input
                    type="range"
                    min={0}
                    max={95}
                    step={5}
                    value={settings.subtitleBgOpacity ?? 68}
                    onChange={(e) =>
                      void onUpdateSettings({
                        subtitleBgOpacity: Number(e.target.value),
                      })
                    }
                    className="w-28 cursor-pointer"
                  />
                </div>
              }
            />

            <SettingsToggleRow
              title="Dual Subtitles Mode"
              description="Render a primary and secondary external subtitle track simultaneously."
              checked={Boolean(settings.dualSubtitlesEnabled)}
              onChange={(next) => void onUpdateSettings({ dualSubtitlesEnabled: next })}
            />
          </SettingsGroup>
        </div>
      </div>

      {/* Sub-Tab 2: Languages & Sync */}
      <div
        role="tabpanel"
        aria-labelledby="vtx-set-sub-tab-languages"
        hidden={subtitlesSubTab !== 'languages'}
      >
        <div className="space-y-5">
          <SettingsGroup title="Preferred track languages">
            <SettingsRow
              title="Preferred audio language"
              description="Automatically select this audio track when multiple languages are available."
              action={
                <select
                  value={settings.preferredAudioLang || 'auto'}
                  onChange={(e) => void onUpdateSettings({ preferredAudioLang: e.target.value })}
                  className={SELECT_CLASS}
                >
                  <option value="auto" className="bg-slate-900">
                    Stream Default
                  </option>
                  <option value="en" className="bg-slate-900">
                    English (en)
                  </option>
                  <option value="ar" className="bg-slate-900">
                    Arabic (ar)
                  </option>
                  <option value="fr" className="bg-slate-900">
                    French (fr)
                  </option>
                  <option value="es" className="bg-slate-900">
                    Spanish (es)
                  </option>
                  <option value="de" className="bg-slate-900">
                    German (de)
                  </option>
                  <option value="it" className="bg-slate-900">
                    Italian (it)
                  </option>
                  <option value="pt" className="bg-slate-900">
                    Portuguese (pt)
                  </option>
                  <option value="tr" className="bg-slate-900">
                    Turkish (tr)
                  </option>
                  <option value="ru" className="bg-slate-900">
                    Russian (ru)
                  </option>
                </select>
              }
            />

            <SettingsRow
              title="Preferred subtitle language"
              description="Default subtitle language for embedded tracks and free online lookup."
              action={
                <select
                  value={settings.preferredSubLang || 'off'}
                  onChange={(e) => void onUpdateSettings({ preferredSubLang: e.target.value })}
                  className={SELECT_CLASS}
                >
                  <option value="off" className="bg-slate-900">
                    Off (Manual)
                  </option>
                  <option value="en" className="bg-slate-900">
                    English (en)
                  </option>
                  <option value="ar" className="bg-slate-900">
                    Arabic (ar)
                  </option>
                  <option value="fr" className="bg-slate-900">
                    French (fr)
                  </option>
                  <option value="es" className="bg-slate-900">
                    Spanish (es)
                  </option>
                  <option value="de" className="bg-slate-900">
                    German (de)
                  </option>
                  <option value="it" className="bg-slate-900">
                    Italian (it)
                  </option>
                  <option value="pt" className="bg-slate-900">
                    Portuguese (pt)
                  </option>
                  <option value="tr" className="bg-slate-900">
                    Turkish (tr)
                  </option>
                </select>
              }
            />

            <SettingsRow
              title="Default subtitle sync offset"
              description="Starting timing shift applied to loaded external subtitles."
              action={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSettings({
                        subtitleOffsetSec: Math.max(
                          -5,
                          Math.round(((settings.subtitleOffsetSec || 0) - 0.25) * 100) / 100
                        ),
                      })
                    }
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                  >
                    -0.25s
                  </button>
                  <span className="w-14 text-center font-mono text-xs text-slate-200">
                    {(settings.subtitleOffsetSec || 0) > 0 ? '+' : ''}
                    {(settings.subtitleOffsetSec || 0).toFixed(2)}s
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSettings({
                        subtitleOffsetSec: Math.min(
                          5,
                          Math.round(((settings.subtitleOffsetSec || 0) + 0.25) * 100) / 100
                        ),
                      })
                    }
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                  >
                    +0.25s
                  </button>
                </div>
              }
            />
          </SettingsGroup>
        </div>
      </div>

      {/* Sub-Tab 3: Online Search (Free Keyless + Optional OpenSubtitles API) */}
      <div
        role="tabpanel"
        aria-labelledby="vtx-set-sub-tab-online"
        hidden={subtitlesSubTab !== 'online'}
      >
        <div className="space-y-5">
          <SettingsGroup title="Free Online Subtitles (Built-In)">
            <div className="p-4 flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-white">
                    Zero-Configuration Free Subtitle Search
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                    Ready · No Key Needed
                  </span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Search and download multi-language <code>.srt</code> subtitles directly inside the
                  video player with no account or API key required.
                </p>
              </div>
            </div>
            <SettingsToggleRow
              title="Auto-fetch online subtitle on VOD / Series start"
              description="Automatically finds and loads a subtitle matching your preferred subtitle language (uses free search if no API key is set)."
              checked={Boolean(settings.openSubtitlesAutoFetch)}
              onChange={(next) => void onUpdateSettings({ openSubtitlesAutoFetch: next })}
            />
          </SettingsGroup>

          <SettingsGroup title="OpenSubtitles.com REST API (Optional)">
            <div className="p-4 space-y-2.5">
              <div className="text-xs text-slate-400">
                Optional personal API key if you prefer using your own OpenSubtitles v1 account
                quota in addition to the built-in free search.
              </div>
              <input
                type="password"
                value={settings.openSubtitlesApiKey || ''}
                onChange={(e) =>
                  void onUpdateSettings({ openSubtitlesApiKey: e.target.value.trim() })
                }
                placeholder="Optional — paste OpenSubtitles API key…"
                className={`${INPUT_CLASS} w-full`}
              />
            </div>
          </SettingsGroup>
        </div>
      </div>
    </>
  );
};
