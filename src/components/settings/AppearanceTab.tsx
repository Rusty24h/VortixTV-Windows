import React from 'react';
import { Check, RotateCcw } from 'lucide-react';
import type { AmbientGlowMode, AppSettings, UiDensity } from '../../shared/types/profile';
import {
  ACCENT_PALETTES,
  SettingsGroup,
  SettingsPageHeader,
  SettingsRow,
  SettingsToggleRow,
  SURFACE_THEME_CARDS,
} from './SettingsPrimitives';

interface AppearanceTabProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

export const AppearanceTab: React.FC<AppearanceTabProps> = ({
  settings,
  onUpdateSettings,
  onStatusMessage,
}) => {
  const activeAccentMeta =
    ACCENT_PALETTES.find((p) => p.id === settings.theme) || ACCENT_PALETTES[0];

  return (
    <>
      <SettingsPageHeader
        title="Appearance"
        subtitle="Visual theme, accent palette, cover grid layout, and interface zoom."
      />

      <SettingsGroup title="Visual theme">
        <div className="p-4 space-y-3.5">
          <div>
            <div className="text-[13px] font-semibold text-white">Visual theme</div>
            <div className="text-xs text-slate-400 mt-0.5">
              Select the surface theme of the application
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {SURFACE_THEME_CARDS.map((card) => {
              const active = settings.surfaceTheme === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => void onUpdateSettings({ surfaceTheme: card.id })}
                  aria-pressed={active}
                  className={`group rounded-2xl border p-2.5 text-left cursor-pointer transition-all ${
                    active
                      ? 'bg-white/[0.06] ring-1'
                      : 'border-white/10 bg-black/25 hover:border-white/25 hover:bg-white/[0.04]'
                  }`}
                  style={
                    active
                      ? {
                          borderColor: 'var(--accent-light)',
                          boxShadow: '0 0 0 1px var(--accent-border)',
                        }
                      : undefined
                  }
                >
                  <div
                    className="h-20 rounded-xl border border-white/10 overflow-hidden flex p-1.5 gap-1.5"
                    style={{ background: card.canvasBg }}
                  >
                    <div
                      className="w-6 rounded-lg p-1 flex flex-col gap-1 border border-white/[0.07]"
                      style={{ background: card.sidebarBg }}
                    >
                      <span
                        className="h-1.5 w-full rounded-full"
                        style={{ background: activeAccentMeta.swatch }}
                      />
                      <span className="h-1 w-3/4 rounded-full bg-white/25" />
                      <span className="h-1 w-2/3 rounded-full bg-white/20" />
                      <span className="h-1 w-3/4 rounded-full bg-white/15" />
                    </div>
                    <div
                      className="flex-1 rounded-lg p-1.5 flex flex-col gap-1.5 border border-white/[0.07]"
                      style={{ background: card.cardBg }}
                    >
                      <div
                        className="h-1.5 w-3/4 rounded-full"
                        style={{ background: card.barBg }}
                      />
                      <div className="h-1 w-1/2 rounded-full bg-white/20" />
                      <div className="mt-auto flex items-center gap-1.5">
                        <span
                          className="h-4 w-10 rounded-md"
                          style={{ background: activeAccentMeta.swatch }}
                        />
                        <span className="h-4 flex-1 rounded-md bg-white/[0.08]" />
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{card.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{card.desc}</div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border ${
                        active
                          ? 'border-transparent text-white'
                          : 'border-white/25 bg-transparent'
                      }`}
                      style={active ? { background: 'var(--accent-primary)' } : undefined}
                    >
                      {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-white">Accent color</div>
            <div className="text-xs text-slate-400 mt-0.5">
              Highlights selections, progress bars, and focus rings.
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {ACCENT_PALETTES.map((pal) => {
              const active = settings.theme === pal.id;
              return (
                <button
                  key={pal.id}
                  type="button"
                  onClick={() => void onUpdateSettings({ theme: pal.id })}
                  title={pal.label}
                  aria-label={`Accent color ${pal.label}`}
                  aria-pressed={active}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                    active
                      ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-slate-950'
                      : 'opacity-85 hover:opacity-100 hover:scale-105'
                  }`}
                  style={{ background: pal.swatch }}
                />
              );
            })}
            <span className="text-[11px] text-slate-400 pl-1 hidden sm:inline">
              {activeAccentMeta.label}
            </span>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Covers & layout">
        <SettingsRow
          title="Cover size"
          description="Adjust the size of poster cards across Movies & Series grids. Larger sizes work well on TVs; smaller sizes fit more per row."
          action={
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
              {(
                [
                  { id: 'compact' as UiDensity, label: 'Small' },
                  { id: 'comfortable' as UiDensity, label: 'Medium' },
                  { id: 'large' as UiDensity, label: 'Large' },
                ] as const
              ).map((opt) => {
                const active = (settings.posterDensity || 'comfortable') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ posterDensity: opt.id })}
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
          title="Show titles under covers"
          description="Turn off for a posters-only wall in Movie and Series grids; the title appears on the cover when you hover or focus it."
          checked={settings.showPosterTitles !== false}
          onChange={(next) => void onUpdateSettings({ showPosterTitles: next })}
        />

        <SettingsRow
          title="Live channel list rows"
          description="Adjust row spacing in the Live TV channel sidebar."
          action={
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
              {(
                [
                  { id: 'compact' as UiDensity, label: 'Compact' },
                  { id: 'comfortable' as UiDensity, label: 'Normal' },
                  { id: 'large' as UiDensity, label: 'Large' },
                ] as const
              ).map((opt) => {
                const active = (settings.channelDensity || 'comfortable') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ channelDensity: opt.id })}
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
      </SettingsGroup>

      <SettingsGroup title="Display scale & typography">
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-white">UI Scale (Interface Size)</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Make the entire app bigger or smaller for 4K monitors and TVs. Shortcuts:{' '}
                <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">Ctrl +</kbd>{' '}
                <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">Ctrl -</kbd>{' '}
                <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">Ctrl 0</kbd>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-label="Decrease UI scale"
                onClick={() =>
                  void onUpdateSettings({
                    uiScale: Math.max(85, (settings.uiScale || 100) - 5),
                  })
                }
                className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                −
              </button>
              <span
                data-ui-scale-badge="true"
                className="w-14 text-center font-mono text-xs font-bold text-white px-2 py-1 rounded-lg bg-black/45 border border-white/15"
              >
                {settings.uiScale || 100}%
              </span>
              <button
                type="button"
                aria-label="Increase UI scale"
                onClick={() =>
                  void onUpdateSettings({
                    uiScale: Math.min(150, (settings.uiScale || 100) + 5),
                  })
                }
                className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                +
              </button>
            </div>
          </div>

          <input
            type="range"
            min={85}
            max={150}
            step={5}
            value={settings.uiScale || 100}
            onChange={(e) => void onUpdateSettings({ uiScale: Number(e.target.value) })}
            aria-label="UI Scale percentage"
            className="w-full cursor-pointer"
          />

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {[90, 100, 110, 125, 140, 150].map((pct) => {
              const active = (settings.uiScale || 100) === pct;
              return (
                <button
                  key={pct}
                  type="button"
                  onClick={() => void onUpdateSettings({ uiScale: pct })}
                  className={`py-1.5 px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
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
                  {pct}%{pct === 100 ? ' Default' : ''}
                </button>
              );
            })}
          </div>
        </div>

        <SettingsRow
          title="Text size"
          description="Adjust typography readability independently of interface zoom."
          action={
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
              {(
                [
                  { id: 'compact', label: 'Compact' },
                  { id: 'normal', label: 'Normal' },
                  { id: 'large', label: 'Large' },
                  { id: 'xlarge', label: 'XL' },
                ] as const
              ).map((opt) => {
                const active = (settings.uiFontSize || 'normal') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ uiFontSize: opt.id })}
                    className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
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
      </SettingsGroup>

      <SettingsGroup title="Effects & comfort">
        <SettingsRow
          title="Visual effects mode"
          description="Switch to Lite to disable glass blur & backdrop gradients for maximum laptop performance."
          action={
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
              {(
                [
                  { id: 'full', label: 'Full Glass' },
                  { id: 'lite', label: 'Lite (Fast)' },
                ] as const
              ).map((opt) => {
                const active = (settings.uiEffectsMode || 'full') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdateSettings({ uiEffectsMode: opt.id })}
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

        <SettingsRow
          title="Ambient cinema glow"
          description="Real-time dynamic edge backlight sampled at low FPS from the playing video."
          action={
            <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
              {(
                [
                  { id: 'off' as AmbientGlowMode, label: 'Off' },
                  { id: 'subtle' as AmbientGlowMode, label: 'Subtle' },
                  { id: 'vivid' as AmbientGlowMode, label: 'Vivid' },
                ] as const
              ).map((opt) => {
                const active = (settings.ambientGlow || 'subtle') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-ambient-glow-setting={opt.id}
                    onClick={() => void onUpdateSettings({ ambientGlow: opt.id })}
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
          title="Reduce motion"
          description="Minimize animations, spinners, and hover scale effects for visual comfort."
          checked={Boolean(settings.reduceMotion)}
          onChange={(next) => void onUpdateSettings({ reduceMotion: next })}
        />
      </SettingsGroup>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            void onUpdateSettings({
              uiScale: 100,
              uiFontSize: 'normal',
              posterDensity: 'comfortable',
              channelDensity: 'comfortable',
              showPosterTitles: true,
              surfaceTheme: 'liquid-glass',
              theme: 'blue',
              uiEffectsMode: 'full',
              ambientGlow: 'subtle',
              reduceMotion: false,
            });
            onStatusMessage('Appearance reset to defaults.');
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white cursor-pointer transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Reset Appearance to Defaults
        </button>
      </div>
    </>
  );
};
