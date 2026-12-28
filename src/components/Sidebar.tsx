import React from 'react';
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  HardDriveDownload,
  History,
  Home,
  LayoutGrid,
  Radio,
  Search,
  Settings,
  Star,
} from 'lucide-react';
import type { AppNavTab, SettingsTabId } from '../core/desktopBridge';

interface SidebarProps {
  activeTab: AppNavTab;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectTab: (tab: AppNavTab) => void;
  onOpenEpgGrid: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: (tab?: SettingsTabId) => void;
  preferredPlayer: 'web' | 'mpv' | 'vlc';
  counts: {
    live: number;
    vod: number;
    series: number;
    favorites: number;
    history: number;
    downloadsActive: number;
  };
  t: (key: string, fallback?: string) => string;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  collapsed,
  onToggleCollapse,
  onSelectTab,
  onOpenEpgGrid,
  onOpenCommandPalette,
  onOpenSettings,
  preferredPlayer,
  counts,
  t,
}) => {
  const navItems: Array<{
    id: AppNavTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    count: number;
  }> = [
    { id: 'home', label: t('mode_home', 'Home'), icon: Home, count: 0 },
    { id: 'live', label: t('mode_live', 'Live TV'), icon: Radio, count: counts.live },
    { id: 'vod', label: t('mode_vod', 'Movies'), icon: Film, count: counts.vod },
    { id: 'series', label: t('mode_series', 'Series'), icon: Clapperboard, count: counts.series },
    { id: 'multiview', label: t('qa_multiview', 'Multi-View'), icon: LayoutGrid, count: 0 },
    { id: 'favorites', label: t('mode_favorites', 'Favorites'), icon: Star, count: counts.favorites },
    { id: 'history', label: t('mode_history', 'History'), icon: History, count: counts.history },
    { id: 'downloads', label: t('mode_downloads', 'DVR & Offline'), icon: HardDriveDownload, count: counts.downloadsActive },
  ];

  return (
    <aside
      className={`shrink-0 flex flex-col justify-between border-r vtx-panel transition-[width] duration-150 ${
        collapsed ? 'w-16' : 'w-52'
      }`}
    >
      <div className="p-2 space-y-1">
        <div className="flex items-center justify-between px-1.5 py-1">
          {!collapsed && (
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {t('main_menu', 'MAIN MENU')}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer ml-auto"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="space-y-1" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={item.label}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  active ? 'text-white shadow-sm' : 'text-slate-300 hover:bg-white/5 hover:text-white'
                }`}
                style={
                  active
                    ? {
                        background: 'var(--accent-surface)',
                        border: '1px solid var(--accent-border)',
                      }
                    : { border: '1px solid transparent' }
                }
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? '' : 'text-slate-400'}`}
                />
                {!collapsed && (
                  <>
                    <span className="flex-1 text-left truncate">{item.label}</span>
                    {item.count > 0 && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-slate-300">
                        {item.count.toLocaleString()}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>

        <div className="pt-2 mt-2 border-t border-white/10 space-y-1">
          <button
            type="button"
            onClick={onOpenEpgGrid}
            title="2D EPG Guide (G)"
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
          >
            <CalendarRange className="w-4 h-4 shrink-0 text-slate-400" />
            {!collapsed && (
              <>
                <span className="flex-1 text-left truncate">EPG Grid</span>
                <kbd className="text-[10px] font-mono text-slate-500">G</kbd>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenCommandPalette}
            title="Command Palette (Ctrl+K)"
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
          >
            <Search className="w-4 h-4 shrink-0 text-slate-400" />
            {!collapsed && (
              <>
                <span className="flex-1 text-left truncate">{t('mode_search', 'Search')}</span>
                <kbd className="text-[10px] font-mono text-slate-500">Ctrl+K</kbd>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Bottom engine status + Settings */}
      <div className="p-2 border-t border-white/10 space-y-1.5">
        {!collapsed && (
          <button
            type="button"
            onClick={() => onOpenSettings('player')}
            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-slate-300 transition-colors cursor-pointer"
          >
            <span className="text-slate-400">Engine</span>
            <span className="font-semibold uppercase" style={{ color: 'var(--accent-light)' }}>
              {preferredPlayer}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onOpenSettings('general')}
          title={t('settings_title', 'Settings')}
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
        >
          <Settings className="w-4 h-4 shrink-0 text-slate-400" />
          {!collapsed && <span className="truncate">{t('settings_title', 'Settings')}</span>}
        </button>
      </div>
    </aside>
  );
};
