import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CircleDot,
  Clapperboard,
  Film,
  Radio,
  Search,
  Settings,
  UserCheck,
  X,
} from 'lucide-react';
import type { CatalogItem, EpgProgram } from '../shared/types/media';
import type { EpgNowNextEntry, EpgProgramSearchHit } from '../shared/types/ipc';
import type { ClockFormatKind, PortalProfile } from '../shared/types/profile';
import { isSeparatorChannelName } from '../core/cinemaHelpers';
import { getDesktopBridge, type SettingsTabId } from '../core/desktopBridge';
import { buildProgramSlotKey } from '../core/epgScheduler';
import { formatClockTime } from '../core/systemTools';

export interface CommandPaletteResult {
  id: string;
  group: 'live' | 'epg' | 'vod' | 'series' | 'profile' | 'setting';
  title: string;
  subtitle?: string;
  item?: CatalogItem;
  epgHit?: EpgProgramSearchHit;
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
  nowNextByChannel?: Record<string, EpgNowNextEntry>;
  epgOffsetHours?: number;
  epgFuzzyEnabled?: boolean;
  hideDividerChannels?: boolean;
  clockFormat?: ClockFormatKind;
  reminderSlotIds?: Set<string>;
  scheduledDvrSlotIds?: Set<string>;
  onToggleReminder?: (channel: CatalogItem, program: EpgProgram) => void;
  onToggleScheduledDvr?: (channel: CatalogItem, program: EpgProgram) => void;
  onSelectMedia: (item: CatalogItem) => void;
  onSelectProfile: (profileId: string) => void;
  onOpenSettings: (tab: SettingsTabId) => void;
  t?: (key: string, fallback?: string) => string;
}

const SETTING_COMMANDS: CommandPaletteResult[] = [
  {
    id: 'set_general',
    group: 'setting',
    title: 'General Settings (Language, Startup View, Window Mode, VOD Download Folder, Clock)',
    subtitle: 'Settings → General',
    settingsTab: 'general',
  },
  {
    id: 'set_download_path',
    group: 'setting',
    title: 'VOD Download Path & DVR Recordings Save Folder',
    subtitle: 'Settings → General → Downloads & Recordings',
    settingsTab: 'general',
  },
  {
    id: 'set_theme',
    group: 'setting',
    title: 'Appearance (Liquid Glass / Classic Dark / Black OLED, Accents, Covers, UI Scale)',
    subtitle: 'Settings → Appearance',
    settingsTab: 'appearance',
  },
  {
    id: 'set_player',
    group: 'setting',
    title: 'Playback Engine (Web / MPV / VLC), Aspect Ratio & Night Mode',
    subtitle: 'Settings → Playback',
    settingsTab: 'player',
  },
  {
    id: 'set_epg',
    group: 'setting',
    title: 'XMLTV EPG Sources (.xml / .xml.gz), Refresh Schedules & Mappings',
    subtitle: 'Settings → EPG & Playlists',
    settingsTab: 'epg',
  },
  {
    id: 'set_subtitles',
    group: 'setting',
    title: 'Subtitles Appearance, Dual Subtitles, Sync Offset & OpenSubtitles',
    subtitle: 'Settings → Subtitles',
    settingsTab: 'subtitles',
  },
  {
    id: 'set_profiles',
    group: 'setting',
    title: 'Manage Portal Profiles (Stalker / Xtream / M3U) & Avatars',
    subtitle: 'Settings → Profiles',
    settingsTab: 'profiles',
  },
  {
    id: 'set_integrations',
    group: 'setting',
    title: 'TMDB Metadata API Key & Trakt.tv Scrobbling',
    subtitle: 'Settings → Metadata & Trakt',
    settingsTab: 'integrations',
  },
  {
    id: 'set_parental',
    group: 'setting',
    title: 'Parental Control & Adult PIN Lock',
    subtitle: 'Settings → Parental Lock',
    settingsTab: 'parental',
  },
  {
    id: 'set_sync',
    group: 'setting',
    title: 'VTX1: Portable Sync Code Import & Export',
    subtitle: 'Settings → VTX1: Sync',
    settingsTab: 'sync',
  },
  {
    id: 'set_system_updater',
    group: 'setting',
    title: 'Software Updates, JSON Backups, Favorites .m3u Export, Shortcuts & Diagnostics',
    subtitle: 'Settings → Backup & System',
    settingsTab: 'system',
  },
  {
    id: 'set_about_kofi',
    group: 'setting',
    title: 'About VortixTV & Support on Ko-fi (QR Code & Link)',
    subtitle: 'Settings → About',
    settingsTab: 'about',
  },
];

export type SearchScope = 'all' | 'live' | 'epg' | 'vod' | 'series';

const SEARCH_SCOPE_TABS: Array<{
  id: SearchScope;
  label: string;
  placeholder: string;
}> = [
  {
    id: 'all',
    label: 'All',
    placeholder: 'Search All (Live TV, EPG Shows, Movies, Series, Profiles, Settings)…',
  },
  {
    id: 'live',
    label: 'Live TV',
    placeholder: 'Search Live TV channels & airing shows…',
  },
  {
    id: 'epg',
    label: 'Guide',
    placeholder: 'Search Live & Upcoming TV Shows, Sports, News in EPG…',
  },
  {
    id: 'vod',
    label: 'Movies',
    placeholder: 'Search Movies…',
  },
  {
    id: 'series',
    label: 'Series',
    placeholder: 'Search Series…',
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
  nowNextByChannel = {},
  epgOffsetHours = 0,
  epgFuzzyEnabled = true,
  hideDividerChannels = false,
  clockFormat = '24h',
  reminderSlotIds,
  scheduledDvrSlotIds,
  onToggleReminder,
  onToggleScheduledDvr,
  onSelectMedia,
  onSelectProfile,
  onOpenSettings,
  t = (_key: string, fallback?: string) => fallback || _key,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [scope, setScope] = useState<SearchScope>('all');
  const [query, setQuery] = useState('');
  const [workerHits, setWorkerHits] = useState<CatalogItem[]>([]);
  const [workerTotal, setWorkerTotal] = useState(0);
  const [epgHits, setEpgHits] = useState<EpgProgramSearchHit[]>([]);
  const [catalogCounts, setCatalogCounts] = useState<{
    live: number;
    vod: number;
    series: number;
  }>({ live: 0, vod: 0, series: 0 });
  const [searching, setSearching] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const liveById = useMemo(() => {
    const map = new Map<string, CatalogItem>();
    for (const ch of liveItems) {
      map.set(ch.id, ch);
    }
    return map;
  }, [liveItems]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setScope('all');
      setQuery('');
      setWorkerHits([]);
      setWorkerTotal(0);
      setEpgHits([]);
      setSearching(false);
      setSelectedIndex(0);
      dlg.showModal();
      setTimeout(() => inputRef.current?.focus(), 10);
      const bridge = getDesktopBridge();
      if (bridge && activeProfileId) {
        void bridge.catalog
          .getStats(activeProfileId)
          .then((st) => {
            setCatalogCounts({
              live: st.counts.live || 0,
              vod: st.counts.vod || 0,
              series: st.counts.series || 0,
            });
          })
          .catch(() => undefined);
      }
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, activeProfileId]);

  // Query off-thread catalog worker inverted index for 250k+ catalogs, filtered by active scope
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const bridge = getDesktopBridge();
    if (!trimmed || scope === 'epg' || !activeProfileId || !bridge) {
      setWorkerHits([]);
      setWorkerTotal(0);
      if (scope !== 'epg') setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      void bridge.catalog
        .search({
          profileId: activeProfileId,
          query: trimmed,
          kinds: scope === 'all' ? undefined : [scope],
          limit: 40,
        })
        .then((res) => {
          if (!cancelled) {
            const rawItems = res.items || [];
            const filtered = hideDividerChannels
              ? rawItems.filter((it) => !(it.kind === 'live' && isSeparatorChannelName(it.name)))
              : rawItems;
            const dropped = rawItems.length - filtered.length;
            setWorkerHits(filtered);
            setWorkerTotal(Math.max(filtered.length, (res.total || rawItems.length) - dropped));
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setWorkerHits([]);
            setWorkerTotal(0);
            setSearching(false);
          }
        });
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, scope, activeProfileId, hideDividerChannels]);

  // Query live & upcoming XMLTV EPG programs when in Guide, Live TV, or All scope
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const wantsEpg = scope === 'epg' || (trimmed.length >= 2 && (scope === 'all' || scope === 'live'));
    const bridge = getDesktopBridge();
    if (!wantsEpg || !bridge?.epg?.searchPrograms) {
      setEpgHits([]);
      return;
    }
    let cancelled = false;
    if (scope === 'epg') setSearching(true);
    const timer = setTimeout(() => {
      const channelsPayload = liveItems.slice(0, 1500).map((ch) => ({
        id: ch.id,
        channelKey: ch.id,
        epgChannelId: ch.epgChannelId,
        tvgName: ch.tvgName,
        name: ch.name,
      }));
      void bridge.epg
        .searchPrograms({
          query: trimmed,
          profileId: activeProfileId || undefined,
          channels: channelsPayload,
          offsetHours: epgOffsetHours,
          fuzzy: epgFuzzyEnabled,
          horizonHours: 24,
          limit: scope === 'epg' ? 40 : 12,
        })
        .then((hits) => {
          if (!cancelled) {
            setEpgHits(hits || []);
            if (scope === 'epg') setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setEpgHits([]);
            if (scope === 'epg') setSearching(false);
          }
        });
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, scope, activeProfileId, liveItems, epgOffsetHours, epgFuzzyEnabled]);

  const results = useMemo<CommandPaletteResult[]>(() => {
    if (!open) return [];
    const q = query.trim().toLowerCase();
    const out: CommandPaletteResult[] = [];

    const fmtProgWindow = (prog: EpgProgram, isLiveNow: boolean) => {
      const startStr = formatClockTime(new Date(prog.startSec * 1000), clockFormat);
      const stopStr = formatClockTime(new Date(prog.stopSec * 1000), clockFormat);
      return isLiveNow ? `ON AIR · ${startStr}–${stopStr}` : `Upcoming · ${startStr}–${stopStr}`;
    };

    const seenEpgKeys = new Set<string>();
    const addEpgHit = (hit: EpgProgramSearchHit) => {
      if (hideDividerChannels && isSeparatorChannelName(hit.channelName)) return;
      const key = `${hit.epgChannelId}:${hit.program.startSec}:${hit.program.title}`;
      if (seenEpgKeys.has(key)) return;
      seenEpgKeys.add(key);
      const matchedCh =
        hit.channelItem || (hit.channelId ? liveById.get(hit.channelId) : undefined);
      out.push({
        id: `epg:${key}`,
        group: 'epg',
        title: hit.program.title,
        subtitle: `${hit.channelName} · ${fmtProgWindow(hit.program, hit.isLiveNow)}${
          hit.program.category ? ` · ${hit.program.category}` : ''
        }`,
        item: matchedCh,
        epgHit: hit,
      });
    };

    // Dedicated EPG Guide scope: IPC hits + instant nowNext fallback
    if (scope === 'epg') {
      for (const hit of epgHits) addEpgHit(hit);
      if (out.length < 25) {
        const nowSec = Math.floor(Date.now() / 1000);
        for (const ch of liveItems) {
          if (out.length >= 40) break;
          const entry = nowNextByChannel[ch.id];
          if (!entry) continue;
          for (const prog of [entry.now, entry.next]) {
            if (!prog) continue;
            const hay = `${prog.title} ${prog.desc || ''} ${prog.category || ''}`.toLowerCase();
            if (q && !hay.includes(q)) continue;
            const isLiveNow = prog.startSec <= nowSec && prog.stopSec > nowSec;
            if (!q && !isLiveNow) continue;
            addEpgHit({
              epgChannelId: entry.epgChannelId || prog.channelId,
              channelId: ch.id,
              channelKey: ch.id,
              channelName: ch.name,
              icon: ch.logo || entry.icon,
              program: prog,
              isLiveNow,
            });
          }
        }
      }
      return out.slice(0, 45);
    }

    // 1. Catalog matches (worker hits merged with scoped local fallback)
    const seenIds = new Set<string>();
    const addCatalog = (item: CatalogItem) => {
      if (scope !== 'all' && item.kind !== scope) return;
      if (hideDividerChannels && item.kind === 'live' && isSeparatorChannelName(item.name)) return;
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
    const localPools: CatalogItem[][] =
      scope === 'live'
        ? [liveItems]
        : scope === 'vod'
          ? [vodItems]
          : scope === 'series'
            ? [seriesItems]
            : [liveItems, vodItems, seriesItems];

    if (q && out.length < 25) {
      for (const list of localPools) {
        for (const item of list) {
          if (out.length >= 40) break;
          if (item.name.toLowerCase().includes(q)) {
            addCatalog(item);
          }
        }
      }
    } else if (!q && scope !== 'all') {
      // Show quick browse sample of the active scope when query is empty
      for (const item of localPools[0].slice(0, 20)) {
        addCatalog(item);
      }
    }

    // 1b. Merge live/upcoming EPG program hits into All & Live TV searches
    if (q && (scope === 'all' || scope === 'live') && epgHits.length > 0) {
      for (const hit of epgHits.slice(0, 8)) {
        addEpgHit(hit);
      }
    }

    // 2. Profiles & Settings appear in "All" scope
    if (scope === 'all') {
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

      for (const s of SETTING_COMMANDS) {
        if (!q || s.title.toLowerCase().includes(q) || (s.subtitle || '').toLowerCase().includes(q)) {
          out.push(s);
        }
      }
    }

    return out.slice(0, 45);
  }, [
    open,
    scope,
    query,
    workerHits,
    epgHits,
    hideDividerChannels,
    liveItems,
    vodItems,
    seriesItems,
    nowNextByChannel,
    liveById,
    clockFormat,
    profiles,
    activeProfileId,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [results.length, query, scope]);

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

  const selectScope = (nextScope: SearchScope, focusInput = false) => {
    setScope(nextScope);
    if (focusInput) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const cycleScope = (delta: number) => {
    const curIdx = SEARCH_SCOPE_TABS.findIndex((t) => t.id === scope);
    const nextIdx = (curIdx + delta + SEARCH_SCOPE_TABS.length) % SEARCH_SCOPE_TABS.length;
    setScope(SEARCH_SCOPE_TABS[nextIdx].id);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      cycleScope(e.shiftKey ? -1 : 1);
      return;
    }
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

  const handleTabKeyDown = (idx: number, e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextIdx =
        (idx + (e.key === 'ArrowRight' ? 1 : -1) + SEARCH_SCOPE_TABS.length) %
        SEARCH_SCOPE_TABS.length;
      setScope(SEARCH_SCOPE_TABS[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      setScope(SEARCH_SCOPE_TABS[0].id);
      tabRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = SEARCH_SCOPE_TABS.length - 1;
      setScope(SEARCH_SCOPE_TABS[last].id);
      tabRefs.current[last]?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  const activeScopeMeta =
    SEARCH_SCOPE_TABS.find((t) => t.id === scope) || SEARCH_SCOPE_TABS[0];

  const renderIcon = (group: CommandPaletteResult['group']) => {
    switch (group) {
      case 'live':
        return <Radio className="w-4 h-4 text-emerald-400 shrink-0" />;
      case 'epg':
        return <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />;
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

  const getTabCount = (id: SearchScope): number => {
    const liveN = catalogCounts.live || liveItems.length;
    const vodN = catalogCounts.vod || vodItems.length;
    const seriesN = catalogCounts.series || seriesItems.length;
    if (id === 'live') return liveN;
    if (id === 'epg') {
      return Object.values(nowNextByChannel).filter((e) => Boolean(e.now || e.next)).length;
    }
    if (id === 'vod') return vodN;
    if (id === 'series') return seriesN;
    return liveN + vodN + seriesN;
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
      className="vtx-dialog w-[880px] max-w-[94vw] h-[78vh] max-h-[760px]"
    >
      {open && (
      <div className="flex flex-col h-full">
        {/* Spacious Header */}
        <div className="flex items-center justify-between gap-4 px-6 pt-5 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <Search className="w-5 h-5 shrink-0" style={{ color: 'var(--accent-light)' }} />
            <h1 id="command-palette-title" className="text-base font-bold text-white truncate">
              {t('mode_search', 'Global Search')}
            </h1>
            <span
              aria-live="polite"
              className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-white/10 text-slate-300 shrink-0"
            >
              {query.trim()
                ? searching
                  ? 'Searching…'
                  : `${Math.max(results.length, workerTotal).toLocaleString()} match${Math.max(results.length, workerTotal) === 1 ? '' : 'es'}`
                : activeScopeMeta.label}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer shrink-0"
            aria-label="Close command palette"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Dedicated Spacious 5-Tab Scope Bar: All | Live TV | Guide | Movies | Series */}
        <div
          role="tablist"
          aria-label="Search scope"
          className="grid grid-cols-5 gap-2 px-6 py-3.5 border-b border-white/10 bg-black/20 shrink-0"
        >
          {SEARCH_SCOPE_TABS.map((tab, idx) => {
            const isSelected = scope === tab.id;
            const count = getTabCount(tab.id);
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                id={`vtx-search-tab-${tab.id}`}
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => selectScope(tab.id, true)}
                onKeyDown={(e) => handleTabKeyDown(idx, e)}
                className={`relative flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${
                  isSelected
                    ? 'text-white shadow-lg'
                    : 'text-slate-300 bg-white/5 hover:text-white hover:bg-white/10 border border-white/10'
                }`}
                style={
                  isSelected
                    ? {
                        background: 'var(--accent-surface)',
                        border: '1px solid var(--accent-border)',
                      }
                    : undefined
                }
              >
                {tab.id === 'live' && <Radio className="w-4 h-4 text-emerald-400 shrink-0" />}
                {tab.id === 'epg' && <Calendar className="w-4 h-4 text-cyan-400 shrink-0" />}
                {tab.id === 'vod' && <Film className="w-4 h-4 text-blue-400 shrink-0" />}
                {tab.id === 'series' && <Clapperboard className="w-4 h-4 text-purple-400 shrink-0" />}
                {tab.id === 'all' && <Search className="w-4 h-4 text-slate-200 shrink-0" />}
                <span className="truncate">
                  {tab.id === 'all'
                    ? t('scope_all', tab.label)
                    : tab.id === 'live'
                      ? t('mode_live', tab.label)
                      : tab.id === 'epg'
                        ? t('mode_guide', tab.label)
                        : tab.id === 'vod'
                          ? t('mode_vod', tab.label)
                          : t('mode_series', tab.label)}
                </span>
                {count > 0 && (
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-md bg-black/35 text-slate-300 shrink-0">
                    {count.toLocaleString()}
                  </span>
                )}
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 border-b-2 rounded-full"
                    style={{ borderColor: 'var(--accent-primary)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Spacious Search Input Box */}
        <div className="px-6 py-3.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-black/35 border border-white/15 focus-within:border-blue-400 transition-colors">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <label htmlFor="vtx-cmd-search" className="sr-only">
              {activeScopeMeta.placeholder}
            </label>
            <input
              id="vtx-cmd-search"
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={activeScopeMeta.placeholder}
              className="flex-1 bg-transparent text-sm sm:text-base text-white placeholder:text-slate-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white cursor-pointer shrink-0"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Spacious Results Panel */}
        <div
          role="tabpanel"
          aria-labelledby={`vtx-search-tab-${scope}`}
          className="flex-1 overflow-y-auto vtx-scroll px-5 py-3 space-y-1.5"
        >
          {results.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">
              {query.trim()
                ? scope === 'epg'
                  ? `No matching EPG programs found for "${query.trim()}".`
                  : `No matching ${scope === 'all' ? 'results' : activeScopeMeta.label.toLowerCase()} found for "${query.trim()}".`
                : scope === 'epg'
                  ? 'No live EPG programs loaded yet — configure an XMLTV EPG URL in Settings → EPG & Playlists.'
                  : `Type to search ${activeScopeMeta.label}.`}
            </div>
          ) : (
            results.map((res, idx) => {
              const active = idx === selectedIndex;
              const thumb = res.item?.poster || res.item?.logo || res.epgHit?.icon;
              const isEpgUpcoming = Boolean(res.epgHit && !res.epgHit.isLiveNow && res.item);
              const slotKey =
                isEpgUpcoming && res.item && res.epgHit
                  ? buildProgramSlotKey(res.item.id, res.epgHit.program.startSec)
                  : '';
              const hasRem = Boolean(slotKey && reminderSlotIds?.has(slotKey));
              const hasDvr = Boolean(slotKey && scheduledDvrSlotIds?.has(slotKey));

              return (
                <div
                  key={res.id}
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeResult(res)}
                  className={`w-full flex items-center gap-3.5 px-4 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                    active ? 'text-white' : 'text-slate-200 hover:bg-white/5'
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
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      loading="lazy"
                      className={
                        res.group === 'live' || res.group === 'epg'
                          ? 'w-10 h-10 rounded-lg object-contain bg-black/40 border border-white/10 p-1 shrink-0'
                          : 'w-9 h-12 rounded-lg object-cover bg-slate-900 border border-white/10 shrink-0'
                      }
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                      {renderIcon(res.group)}
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold truncate">{res.title}</div>
                    {res.subtitle && (
                      <div className="text-xs text-slate-400 truncate mt-0.5">{res.subtitle}</div>
                    )}
                  </div>
                  {isEpgUpcoming && res.item && res.epgHit && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onToggleReminder && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleReminder(res.item!, res.epgHit!.program);
                          }}
                          title="Toggle Auto-Tune Reminder"
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            hasRem
                              ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                              : 'bg-white/10 hover:bg-white/20 text-slate-200'
                          }`}
                        >
                          <Bell className="w-3 h-3" />
                          {hasRem ? 'Reminded' : 'Remind'}
                        </button>
                      )}
                      {onToggleScheduledDvr && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleScheduledDvr(res.item!, res.epgHit!.program);
                          }}
                          title="Schedule DVR Recording"
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                            hasDvr
                              ? 'bg-red-500/25 text-red-200 border border-red-400/40'
                              : 'bg-white/10 hover:bg-white/20 text-slate-200'
                          }`}
                        >
                          <CircleDot className="w-3 h-3" />
                          {hasDvr ? 'Scheduled' : 'Record'}
                        </button>
                      )}
                    </div>
                  )}
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-lg shrink-0 ${
                      res.epgHit?.isLiveNow
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/35'
                        : 'bg-white/10 text-slate-200'
                    }`}
                  >
                    {res.epgHit?.isLiveNow
                      ? 'On Air'
                      : res.group === 'epg'
                        ? 'Guide'
                        : res.group === 'vod'
                          ? 'Movie'
                          : res.group}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="px-6 py-2.5 border-t border-white/10 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <span>Tab Switch Scope · ↑↓ Navigate · Enter Open · Esc Close</span>
        </div>
      </div>
      )}
    </dialog>
  );
};
