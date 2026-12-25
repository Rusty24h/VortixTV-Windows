import React from 'react';
import type { SurfaceTheme, ThemeAccent } from '../../shared/types/profile';

export const SELECT_CLASS =
  'px-3 py-1.5 rounded-xl text-xs bg-black/45 border border-white/15 text-white focus:outline-none focus:border-white/35 transition-colors cursor-pointer';

export const INPUT_CLASS =
  'px-3 py-2 rounded-xl text-xs bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-white/35 transition-colors';

export const ACCENT_PALETTES: Array<{ id: ThemeAccent; label: string; swatch: string }> = [
  { id: 'blue', label: 'Classic Blue', swatch: '#3b82f6' },
  { id: 'cyan', label: 'Cyber Cyan', swatch: '#06b6d4' },
  { id: 'green', label: 'Emerald Green', swatch: '#10b981' },
  { id: 'amber', label: 'Gold Amber', swatch: '#f59e0b' },
  { id: 'red', label: 'Crimson Red', swatch: '#ef4444' },
  { id: 'rose', label: 'Rose Quartz', swatch: '#f43f5e' },
  { id: 'purple', label: 'Royal Purple', swatch: '#a855f7' },
];

export const SURFACE_THEME_CARDS: Array<{
  id: SurfaceTheme;
  name: string;
  desc: string;
  canvasBg: string;
  sidebarBg: string;
  cardBg: string;
  barBg: string;
}> = [
  {
    id: 'liquid-glass',
    name: 'Liquid Glass',
    desc: 'Frosted depth & ambient glow',
    canvasBg: 'linear-gradient(135deg, #0d1b3a 0%, #071022 65%, #061826 100%)',
    sidebarBg: 'rgba(15, 23, 42, 0.78)',
    cardBg: 'rgba(30, 41, 59, 0.72)',
    barBg: 'rgba(226, 232, 240, 0.65)',
  },
  {
    id: 'classic-dark',
    name: 'Classic Dark',
    desc: 'Crisp high-contrast slate',
    canvasBg: '#060913',
    sidebarBg: '#0c1324',
    cardBg: '#111827',
    barBg: 'rgba(203, 213, 225, 0.55)',
  },
  {
    id: 'black-oled',
    name: 'Black OLED',
    desc: 'True #000000 OLED black',
    canvasBg: '#000000',
    sidebarBg: '#09090b',
    cardBg: '#141418',
    barBg: 'rgba(228, 228, 231, 0.58)',
  },
];

export const SettingsPageHeader: React.FC<{
  title: string;
  subtitle: string;
  badge?: React.ReactNode;
}> = ({ title, subtitle, badge }) => (
  <div className="flex items-start justify-between gap-3 pb-1">
    <div className="space-y-1 min-w-0">
      <h2 className="text-xl font-bold tracking-tight text-white">{title}</h2>
      <p className="text-xs text-slate-400 leading-relaxed">{subtitle}</p>
    </div>
    {badge && <div className="shrink-0 pt-1">{badge}</div>}
  </div>
);

export const SettingsGroup: React.FC<{ title?: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <section className="space-y-2">
    {title && (
      <h3 className="text-[12px] font-semibold text-slate-300/90 px-0.5 tracking-tight">
        {title}
      </h3>
    )}
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] divide-y divide-white/[0.07] overflow-hidden">
      {children}
    </div>
  </section>
);

export const SettingsRow: React.FC<{
  title: string;
  description?: React.ReactNode;
  badge?: string;
  action: React.ReactNode;
}> = ({ title, description, badge, action }) => (
  <div className="px-4 py-3.5 flex items-center justify-between gap-4">
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-semibold text-white">{title}</span>
        {badge && (
          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-white/10 text-slate-300 border border-white/10">
            {badge}
          </span>
        )}
      </div>
      {description && (
        <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">{description}</div>
      )}
    </div>
    <div className="shrink-0">{action}</div>
  </div>
);

export const SettingsToggleRow: React.FC<{
  title: string;
  description?: React.ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
}> = ({ title, description, checked, onChange, ariaLabel }) => (
  <label className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.02] transition-colors">
    <div className="min-w-0 flex-1">
      <div className="text-[13px] font-semibold text-white">{title}</div>
      {description && (
        <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">{description}</div>
      )}
    </div>
    <input
      type="checkbox"
      role="switch"
      aria-label={ariaLabel || title}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="vtx-switch"
      {...({ switch: '' } as Record<string, string>)}
    />
  </label>
);
