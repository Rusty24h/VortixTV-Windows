import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Film, Radio, Search, Settings, UserCheck, X } from 'lucide-react';
import type { CatalogItem } from '../shared/types/media';
import type { PortalProfile } from '../shared/types/profile';
import { getDesktopBridge, type SettingsTabId } from '../core/desktopBridge';

export interface CommandPaletteResult {
  id: string;
  group: 'live' | 'vod' | 'series' | 'profile' | 'setting';
  title: string;
  subtitle?: string;
  item?: CatalogItem;
  profileId?: string;
  settingsTab?: SettingsTabId;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  activeProfileId: string;
  profiles: PortalProfile[];
  liveItems: CatalogItem[];
  vodItems: CatalogItem[];
  seriesItems: CatalogItem[];
  onSelectMedia: (item: CatalogItem) => void;
  onSelectProfile: (profileId: string) => void;
  onOpenSettings: (tab: SettingsTabId) => void;
}

const SETTING_COMMANDS: CommandPaletteResult[] = [
  {
    id: 'set_profiles',
    group: 'setting',
    title: 'Manage Portal Profiles (Stalker / Xtream / M3U)',
    subtitle: 'Settings → Profiles',
    settingsTab: 'profiles',
  },
  {
    id: 'set_sync',
    group: 'setting',
    title: 'VTX1: Portable Sync Code Import & Export',
    subtitle: 'Settings → VTX1 Sync',
    settingsTab: 'sync',
  },
  {
    id: 'set_epg',
    group: 'setting',
    title: 'XMLTV EPG Sources (.xml / .xml.gz) & Mappings',
    subtitle: 'Settings → EPG & XMLTV',
    settingsTab: 'epg',
  },
  {
    id: 'set_player',
    group: 'setting',
    title: 'Player Engine (Web / MPV / VLC), Aspect Ratio & Night Mode',
    subtitle: 'Settings → Player Engine',
    settingsTab: 'player',
  },
  {
    id: 'set_subtitles',
    group: 'setting',
    title: 'Subtitles Appearance, Dual Subtitles, Sync Offset & OpenSubtitles',
    subtitle: 'Settings → Subtitles',
    settingsTab: 'subtitles',
  },
  {
    id: 'set_integrations',
    group: 'setting',
    title: 'TMDB Metadata API Key & Trakt.tv Scrobbling',
    subtitle: 'Settings → TMDB & Trakt',
    settingsTab: 'integrations',
  },
  {
    id: 'set_parental',
    group: 'setting',
    title: 'Parental Control & Adult PIN Lock',
    subtitle: 'Settings → Parental Control',
    settingsTab: 'parental',
  },
  {
    id: 'set_theme',
    group: 'setting',
    title: 'Theme Switcher (Liquid Glass / Classic Dark & Accents)',
    subtitle: 'Settings → Appearance',
    settingsTab: 'appearance',
  },
  {
    id: 'set_lang',
    group: 'setting',
    title: 'App Display Language (43 Locales + RTL)',
    subtitle: 'Settings → Appearance',
    settingsTab: 'appearance',
  },
  {
    id: 'set_system_updater',
    group: 'setting',
    title: 'Check for App Updates, JSON Backup & Favorites .m3u Export',
    subtitle: 'Settings → System & Tools',
    settingsTab: 'system',
  },
  {
    id: 'set_system_keymap',
    group: 'setting',
    title: 'Keyboard Shortcuts, Startup Mode, 12h/24h Clock & Speed Diagnostics',
    subtitle: 'Settings → System & Tools',
    settingsTab: 'system',
  },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  activeProfileId,
  profiles,
  liveItems,
  vodItems,
  seriesItems,
  onSelectMedia,
  onSelectProfile,
  onOpenSettings,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [workerHits, setWorkerHits] = useState<CatalogItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setQuery('');
      setWorkerHits([]);
      setSelectedIndex(0);
      dlg.showModal();
      setTimeout(() => inputRef.current?.focus(), 10);
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  // Query off-thread catalog worker inverted index for 250k+ catalogs
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const bridge = getDesktopBridge();
    if (!trimmed || !activeProfileId || !bridge) {
      setWorkerHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void bridge.catalog
        .search({ profileId: activeProfileId, query: trimmed, limit: 30 })
        .then((res) => {
          if (!cancelled) setWorkerHits(res.items || []);
        })
        .catch(() => {
          if (!cancelled) setWorkerHits([]);
        });
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, activeProfileId]);

  const results = useMemo<CommandPaletteResult[]>(() => {
    if (!open) return [];
    const q = query.trim().toLowerCase();
    const out: CommandPaletteResult[] = [];

    // 1. Catalog matches (worker hits merged with local fallback)
    const seenIds = new Set<string>();
    const addCatalog = (item: CatalogItem) => {
      const k = `${item.kind}:${item.id}`;
      if (seenIds.has(k)) return;
      seenIds.add(k);
      out.push({
        id: k,
        group: item.kind,
        title: item.name,
        subtitle: item.categoryName || item.kind.toUpperCase(),
        item,
      });
    };

    for (const h of workerHits) addCatalog(h);
    if (q && workerHits.length < 15) {
      for (const list of [liveItems, vodItems, seriesItems]) {
        for (const item of list) {
          if (out.length >= 30) break;
          if (item.name.toLowerCase().includes(q)) {
            addCatalog(item);
          }
        }
      }
    }

    // 2. Profiles
    for (const p of profiles) {
      if (!q || p.name.toLowerCase().includes(q) || p.type.toLowerCase().includes(q)) {
        out.push({
          id: `prof:${p.id}`,
          group: 'profile',
          title: `Switch Profile: ${p.name}`,
          subtitle: `${p.type.toUpperCase()}${p.id === activeProfileId ? ' · Active' : ''}`,
          profileId: p.id,
        });
      }
    }

    // 3. Settings items
    for (const s of SETTING_COMMANDS) {
      if (!q || s.title.toLowerCase().includes(q) || (s.subtitle || '').toLowerCase().includes(q)) {
        out.push(s);
      }
    }

    return out.slice(0, 40);
  }, [open, query, workerHits, liveItems, vodItems, seriesItems, profiles, activeProfileId]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [results.length, query]);

  const executeResult = (res: CommandPaletteResult | undefined) => {
    if (!res) return;
    onClose();
    if (res.item) {
      onSelectMedia(res.item);
    } else if (res.profileId) {
      onSelectProfile(res.profileId);
    } else if (res.settingsTab) {
      onOpenSettings(res.settingsTab);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(Math.max(0, results.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // IME-safe Enter check
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      executeResult(results[selectedIndex]);
    }
  };

  const renderIcon = (group: CommandPaletteResult['group']) => {
    switch (group) {
      case 'live':
        return <Radio className="w-4 h-4 text-emerald-400 shrink-0" />;
      case 'vod':
        return <Film className="w-4 h-4 text-blue-400 shrink-0" />;
      case 'series':
        return <Clapperboard className="w-4 h-4 text-purple-400 shrink-0" />;
      case 'profile':
        return <UserCheck className="w-4 h-4 text-amber-400 shrink-0" />;
      case 'setting':
        return <Settings className="w-4 h-4 text-slate-400 shrink-0" />;
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="command-palette-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="vtx-dialog w-[640px]"
    >
      {open && (
      <div className="flex flex-col max-h-[75vh]">
        <h1 id="command-palette-title" className="sr-only">
          Command Palette Search
        </h1>
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/10">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <label htmlFor="vtx-cmd-search" className="sr-only">
            Search channels, movies, series, profiles, and settings
          </label>
          <input
            id="vtx-cmd-search"
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search Live TV, Movies, Series, Profiles, or Settings…"
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto vtx-scroll p-2 space-y-0.5">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No matching channels, titles, profiles, or settings found.
            </div>
          ) : (
            results.map((res, idx) => {
              const active = idx === selectedIndex;
              return (
                <button
                  key={res.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeResult(res)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                    active ? 'text-white' : 'text-slate-300 hover:bg-white/5'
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
                  {renderIcon(res.group)}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium truncate">{res.title}</div>
                    {res.subtitle && (
                      <div className="text-[11px] text-slate-400 truncate">{res.subtitle}</div>
                    )}
                  </div>
                  <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/10 text-slate-300 shrink-0">
                    {res.group}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-500">
          <span>↑↓ Navigate · Enter Open · Esc Close</span>
          <span>Powered by off-thread NDJSON index</span>
        </div>
      </div>
      )}
    </dialog>
  );
};
