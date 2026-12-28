import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignJustify,
  Bell,
  Check,
  CircleDot,
  Clock,
  Copy,
  ExternalLink,
  Filter,
  GanttChart,
  Layers,
  Link2,
  Lock,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Tv,
  X,
} from 'lucide-react';
import type {
  CatalogCategory,
  CatalogItem,
  EpgChannelMapping,
  EpgProgram,
} from '../shared/types/media';
import type { EpgNowNextEntry } from '../shared/types/ipc';
import type { ExternalPlayerKind } from '../shared/types/playback';
import type { AppSettings, PortalProfile } from '../shared/types/profile';
import {
  applyCategoryCuration,
  applyChannelOverridesToList,
  deduplicateQualityChannels,
  getCategoryPrefs,
  getChannelOverrides,
  listCustomGroups,
} from '../core/catalogManager';
import {
  formatClockTime,
  formatLiveChannelDisplayName,
  getDesktopBridge,
  isCategoryLocked,
  isItemLocked,
  type ActivePlaybackMedia,
} from '../core/desktopBridge';
import { isSeparatorChannelName } from '../core/cinemaHelpers';
import { buildProgramSlotKey } from '../core/epgScheduler';
import { ChannelEditorModal } from './ChannelEditorModal';

interface LiveTvWorkspaceProps {
  profile: PortalProfile | null;
  profileId: string;
  settings: AppSettings;
  parentalUnlocked: boolean;
  onRequestParentalUnlock: (afterUnlock?: () => void, targetName?: string) => void;
  favoriteIds: Set<string>;
  favoriteLiveItems: CatalogItem[];
  onToggleFavorite: (item: CatalogItem) => void;
  categories: CatalogCategory[];
  channels: CatalogItem[];
  totalChannelCount: number;
  selectedCategoryId: string;
  searchQuery: string;
  onFilterChange: (next: { categoryId: string; query: string }) => void;
  activeMedia: ActivePlaybackMedia | null;
  nowNextByChannel: Record<string, EpgNowNextEntry>;
  epgMappings: EpgChannelMapping[];
  videoStage: React.ReactNode;
  onPlayChannel: (channel: CatalogItem, playerOverride?: 'web' | ExternalPlayerKind) => void;
  onPlayArchive: (channel: CatalogItem, program: EpgProgram) => void;
  onToggleRecordChannel?: (channel: CatalogItem) => void;
  recordingChannelIds?: Set<string>;
  onMappingsChanged: () => void;
  epgOffsetHours: number;
  profileCount?: number;
  catalogPrefsRev?: number;
  onOpenQuickClean?: () => void;
  onToggleMergedPlaylists?: () => void;
  reminderSlotIds?: Set<string>;
  scheduledDvrSlotIds?: Set<string>;
  onToggleReminder?: (channel: CatalogItem, program: EpgProgram) => void;
  onToggleScheduledDvr?: (channel: CatalogItem, program: EpgProgram) => void;
  onActiveProgramsLoaded?: (channel: CatalogItem, programs: EpgProgram[]) => void;
}

const ROW_HEIGHT = 56;
const OVERSCAN = 8;

export const LiveTvWorkspace: React.FC<LiveTvWorkspaceProps> = ({
  profile,
  profileId,
  settings,
  parentalUnlocked,
  onRequestParentalUnlock,
  favoriteIds,
  favoriteLiveItems,
  onToggleFavorite,
  categories,
  channels,
  totalChannelCount,
  selectedCategoryId,
  searchQuery,
  onFilterChange,
  activeMedia,
  nowNextByChannel,
  epgMappings,
  videoStage,
  onPlayChannel,
  onPlayArchive,
  onToggleRecordChannel,
  recordingChannelIds,
  onMappingsChanged,
  epgOffsetHours,
  profileCount = 1,
  catalogPrefsRev = 0,
  onOpenQuickClean,
  onToggleMergedPlaylists,
  reminderSlotIds,
  scheduledDvrSlotIds,
  onToggleReminder,
  onToggleScheduledDvr,
  onActiveProgramsLoaded,
}) => {
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [channelEditRev, setChannelEditRev] = useState(0);
  const [editingChannel, setEditingChannel] = useState<CatalogItem | null>(null);
  const [channelEditorOpen, setChannelEditorOpen] = useState(false);
  // Independent channel sidebar width (separate from main app Sidebar)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('vtx_live_sidebar_w') || 310);
    return Number.isFinite(saved) && saved >= 220 && saved <= 480 ? saved : 310;
  });
  const draggingRef = useRef(false);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);
  const listViewportRef = useRef<HTMLDivElement>(null);

  // Horizontal EPG timeline vs List toggle underneath video stage
  const [epgViewMode, setEpgViewMode] = useState<'timeline' | 'list'>('timeline');
  const [activePrograms, setActivePrograms] = useState<EpgProgram[]>([]);
  const epgScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (epgViewMode !== 'timeline' || activePrograms.length === 0) return;
    const scroller = epgScrollRef.current;
    if (!scroller) return;
    // Center the "NOW" playhead (~40% into the 10-hour track) smoothly near the left third
    const nowRatio = 4 / 10;
    const targetLeft = Math.max(
      0,
      Math.round(scroller.scrollWidth * nowRatio - scroller.clientWidth * 0.28)
    );
    scroller.scrollTo({ left: targetLeft, behavior: 'auto' });
  }, [activePrograms, epgViewMode]);

  // Right-click context menu & Map EPG Channel dialog
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    channel: CatalogItem;
  } | null>(null);
  const [mapTargetChannel, setMapTargetChannel] = useState<CatalogItem | null>(null);
  const [manualEpgInput, setManualEpgInput] = useState('');

  useEffect(() => {
    const el = listViewportRef.current;
    if (!el) return;
    const update = () => setViewportHeight(el.clientHeight || 500);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const containerLeft = listViewportRef.current?.getBoundingClientRect().left ?? 0;
      const next = Math.max(220, Math.min(480, e.clientX - containerLeft));
      setSidebarWidth(next);
    };
    const onUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false;
        localStorage.setItem('vtx_live_sidebar_w', String(Math.round(sidebarWidth)));
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [sidebarWidth]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
    };
  }, [ctxMenu]);

  // Load XMLTV / Archive / Short EPG schedule (including past Catch-Up programmes) for active Live channel
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge || !activeMedia || activeMedia.kind !== 'live') {
      setActivePrograms([]);
      return;
    }
    const chKey = activeMedia.channelKey || activeMedia.id;
    const matched = nowNextByChannel[chKey];
    const epgId = matched?.epgChannelId || activeMedia.epgChannelId;
    const nowSec = Math.floor(Date.now() / 1000);
    let cancelled = false;
    setActivePrograms([]);

    const deliverPrograms = (progs: EpgProgram[]) => {
      setActivePrograms(progs);
      if (progs.length > 0 && activeMedia.sourceChannel) {
        onActiveProgramsLoaded?.(activeMedia.sourceChannel, progs);
      }
    };

    const loadSchedule = async () => {
      if (profile?.type === 'xtream') {
        const streamId = (activeMedia.sourceChannel?.xtreamStreamId || chKey).replace(/^xt_live_/, '');
        const archiveProgs = await bridge.xtream
          .getArchiveEpg(profile, streamId)
          .catch(() => []);
        if (!cancelled && archiveProgs.length > 0) {
          const windowed = archiveProgs.filter(
            (p) => p.stopSec >= nowSec - 48 * 3600 && p.startSec <= nowSec + 12 * 3600
          );
          if (windowed.length > 0) {
            deliverPrograms(windowed);
            return;
          }
        }
      }

      if (epgId) {
        const chOverride = getChannelOverrides(profileId)[chKey];
        const effectiveOffset =
          typeof chOverride?.epgOffsetHours === 'number'
            ? chOverride.epgOffsetHours
            : epgOffsetHours;
        const xmlProgs = await bridge.epg
          .getPrograms({
            epgChannelId: epgId,
            fromSec: nowSec - 24 * 3600,
            toSec: nowSec + 10 * 3600,
            offsetHours: effectiveOffset,
          })
          .catch(() => []);
        if (!cancelled && xmlProgs.length > 0) {
          deliverPrograms(xmlProgs);
          return;
        }
      }

      if (profile?.type === 'stalker') {
        const shortProgs = await bridge.stalker
          .getShortEpg(profile, chKey, 15)
          .catch(() => []);
        if (!cancelled) {
          deliverPrograms(shortProgs);
          return;
        }
      } else if (profile?.type === 'xtream') {
        const streamId = chKey.replace(/^xt_live_/, '');
        const shortProgs = await bridge.xtream
          .getShortEpg(profile, streamId, 15)
          .catch(() => []);
        if (!cancelled) {
          deliverPrograms(shortProgs);
          return;
        }
      }

      if (!cancelled) setActivePrograms([]);
    };

    void loadSchedule();
    return () => {
      cancelled = true;
    };
  }, [activeMedia, nowNextByChannel, epgOffsetHours, profile, profileId, onActiveProgramsLoaded]);

  const lockedCatIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of categories) {
      if (isCategoryLocked(c, settings, parentalUnlocked)) s.add(c.id);
    }
    return s;
  }, [categories, settings, parentalUnlocked]);

  const catPrefs = useMemo(
    () => getCategoryPrefs(profileId, 'live'),
    [profileId, catalogPrefsRev]
  );

  const pinnedCatIdSet = useMemo(
    () => new Set(catPrefs.pinnedCategoryIds),
    [catPrefs.pinnedCategoryIds]
  );

  const customGroups = useMemo(
    () => listCustomGroups(profileId),
    [profileId, channelEditRev, catalogPrefsRev]
  );

  const channelOverrides = useMemo(
    () => getChannelOverrides(profileId),
    [profileId, channelEditRev]
  );

  const visibleCategories = useMemo(() => {
    const curated = applyCategoryCuration(categories, catPrefs, {
      hideEmpty: Boolean(settings.hideEmptyCategories),
      hideAdult: Boolean(settings.hideAdultCategories),
    });
    if (!settings.parentalHideLocked) return curated;
    return curated.filter((c) => !lockedCatIdSet.has(c.id));
  }, [
    categories,
    catPrefs,
    settings.hideEmptyCategories,
    settings.hideAdultCategories,
    settings.parentalHideLocked,
    lockedCatIdSet,
  ]);

  const filteredChannels = useMemo(() => {
    let base: CatalogItem[];
    if (selectedCategoryId.startsWith('__cg_')) {
      const grpId = selectedCategoryId.slice(5);
      const grp = customGroups.find((g) => g.id === grpId);
      const idSet = new Set(grp?.channelIds || []);
      const q = searchQuery.trim().toLowerCase();
      base = channels.filter(
        (c) => idSet.has(c.id) && (!q || c.name.toLowerCase().includes(q))
      );
    } else if (favoritesOnly) {
      base = favoriteLiveItems.filter((c) => {
        const q = searchQuery.trim().toLowerCase();
        return !q || c.name.toLowerCase().includes(q);
      });
    } else {
      const hiddenCatSet = new Set(catPrefs.hiddenCategoryIds);
      base =
        selectedCategoryId === '*' && hiddenCatSet.size > 0
          ? channels.filter((c) => !hiddenCatSet.has(c.categoryId))
          : channels;
    }

    base = applyChannelOverridesToList(base, channelOverrides);
    if (settings.hideDividerChannels) {
      base = base.filter((c) => !isSeparatorChannelName(c.name));
    }
    if (settings.dedupChannelsEnabled) {
      base = deduplicateQualityChannels(base);
    }
    if (!settings.parentalHideLocked) return base;
    return base.filter((c) => !isItemLocked(c, settings, parentalUnlocked, lockedCatIdSet));
  }, [
    selectedCategoryId,
    customGroups,
    favoritesOnly,
    favoriteLiveItems,
    searchQuery,
    channels,
    catPrefs.hiddenCategoryIds,
    channelOverrides,
    settings,
    parentalUnlocked,
    lockedCatIdSet,
  ]);

  const activeLiveChannel = useMemo(() => {
    if (activeMedia?.sourceChannel) return activeMedia.sourceChannel;
    if (!activeMedia) return null;
    const chKey = activeMedia.channelKey || activeMedia.id;
    return (
      channels.find((c) => c.id === chKey) ||
      favoriteLiveItems.find((c) => c.id === chKey) ||
      null
    );
  }, [activeMedia, channels, favoriteLiveItems]);

  const rowHeight =
    settings.channelDensity === 'compact'
      ? 48
      : settings.channelDensity === 'large'
        ? 68
        : ROW_HEIGHT;
  const logoSizeClass =
    settings.channelDensity === 'compact'
      ? 'w-7 h-7'
      : settings.channelDensity === 'large'
        ? 'w-10 h-10'
        : 'w-8 h-8';
  const channelTitleClass =
    settings.channelDensity === 'large' ? 'text-sm font-semibold truncate' : 'text-xs font-medium truncate';

  // Virtualized window indices
  const totalHeight = filteredChannels.length * rowHeight;
  const startIdx = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN);
  const endIdx = Math.min(
    filteredChannels.length,
    Math.ceil((scrollTop + viewportHeight) / rowHeight) + OVERSCAN
  );
  const visibleSlice = filteredChannels.slice(startIdx, endIdx);

  const mappingByKey = useMemo(() => {
    const m = new Map<string, EpgChannelMapping>();
    for (const item of epgMappings) {
      m.set(item.channelKey, item);
    }
    return m;
  }, [epgMappings]);

  const knownEpgChannelIds = useMemo(() => {
    const set = new Set<string>();
    for (const entry of Object.values(nowNextByChannel)) {
      if (entry.epgChannelId) set.add(entry.epgChannelId);
    }
    for (const ch of channels) {
      if (ch.epgChannelId) set.add(ch.epgChannelId);
    }
    return Array.from(set).sort().slice(0, 200);
  }, [nowNextByChannel, channels]);

  const handleSaveManualMapping = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !mapTargetChannel) return;
    const cleanId = manualEpgInput.trim();
    if (!cleanId) return;
    await bridge.epg.setMapping({
      channelKey: mapTargetChannel.id,
      epgChannelId: cleanId,
      profileId: profileId || undefined,
    });
    setMapTargetChannel(null);
    setManualEpgInput('');
    onMappingsChanged();
  };

  const handleClearManualMapping = async (channel: CatalogItem) => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    await bridge.epg.deleteMapping(channel.id, profileId || undefined);
    setMapTargetChannel(null);
    onMappingsChanged();
  };

  const activeChannelSupportsCatchup = Boolean(
    activeLiveChannel &&
      (activeLiveChannel.catchup ||
        (activeLiveChannel.catchupDays && activeLiveChannel.catchupDays > 0) ||
        profile?.type === 'stalker')
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const timelineStartSec = nowSec - 4 * 3600; // 4h before now so past Catch-Up programmes are visible
  const timelineSpanSec = 10 * 3600; // 10-hour horizontal window

  const attemptPlayChannel = (ch: CatalogItem, playerOverride?: 'web' | ExternalPlayerKind) => {
    if (isItemLocked(ch, settings, parentalUnlocked, lockedCatIdSet)) {
      onRequestParentalUnlock(() => onPlayChannel(ch, playerOverride), ch.name);
      return;
    }
    onPlayChannel(ch, playerOverride);
  };

  return (
    <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
      {/* Pane 1: Independent Resizable Channel Sidebar */}
      <section
        style={{ width: sidebarWidth }}
        className="shrink-0 flex flex-col border-r vtx-panel min-h-0"
        aria-label="Live TV Channels"
      >
        <div className="p-2.5 border-b border-white/10 space-y-2">
          <div className="flex items-center gap-1.5">
            <select
              value={selectedCategoryId}
              onChange={(e) => {
                const nextCatId = e.target.value;
                if (nextCatId !== '*' && lockedCatIdSet.has(nextCatId)) {
                  const lockedCat = visibleCategories.find((c) => c.id === nextCatId);
                  // Let native OS <select> popup finish closing before opening modal <dialog>
                  e.currentTarget.blur();
                  setTimeout(() => {
                    onRequestParentalUnlock(() => {
                      setFavoritesOnly(false);
                      onFilterChange({ categoryId: nextCatId, query: searchQuery });
                      listViewportRef.current?.scrollTo({ top: 0 });
                    }, lockedCat?.name);
                  }, 25);
                  return;
                }
                setFavoritesOnly(false);
                onFilterChange({ categoryId: nextCatId, query: searchQuery });
                listViewportRef.current?.scrollTo({ top: 0 });
              }}
              aria-label="Channel Category"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-slate-100 focus:outline-none focus:border-blue-400"
            >
              <option value="*" className="bg-slate-900">
                {settings.mergedLivePlaylists
                  ? `All Portals (${channels.length.toLocaleString()})`
                  : `All Categories (${totalChannelCount.toLocaleString()})`}
              </option>
              {customGroups.map((grp) => (
                <option key={`cg_${grp.id}`} value={`__cg_${grp.id}`} className="bg-slate-900">
                  ★ {grp.name} ({grp.channelIds.length})
                </option>
              ))}
              {visibleCategories.map((cat) => (
                <option key={cat.id} value={cat.id} className="bg-slate-900">
                  {pinnedCatIdSet.has(cat.id) ? '📌 ' : ''}
                  {lockedCatIdSet.has(cat.id) ? `🔒 ${cat.name}` : cat.name}
                </option>
              ))}
            </select>
            {onOpenQuickClean && (
              <button
                type="button"
                onClick={onOpenQuickClean}
                title="Quick Clean & Manage Categories"
                aria-label="Quick clean categories"
                className="p-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white shrink-0 cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" />
              </button>
            )}
            {profileCount > 1 && onToggleMergedPlaylists && (
              <button
                type="button"
                onClick={onToggleMergedPlaylists}
                title={
                  settings.mergedLivePlaylists
                    ? 'Merged Multi-Playlist Live View: ON (Click for active profile only)'
                    : 'Merge Live TV channels across all profiles'
                }
                aria-label="Toggle merged playlists"
                aria-pressed={Boolean(settings.mergedLivePlaylists)}
                className={`p-1.5 rounded-lg border shrink-0 cursor-pointer transition-colors ${
                  settings.mergedLivePlaylists
                    ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                    : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFavoritesOnly((v) => !v);
                listViewportRef.current?.scrollTo({ top: 0 });
              }}
              title="Filter Favorite Channels"
              aria-label="Filter favorite channels"
              aria-pressed={favoritesOnly}
              className={`px-2 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                favoritesOnly
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-300 font-semibold'
                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-amber-300' : ''}`} />
              {favoriteLiveItems.length > 0 && (
                <span className="text-[10px]">{favoriteLiveItems.length}</span>
              )}
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onFilterChange({ categoryId: selectedCategoryId, query: e.target.value })}
              placeholder={`Search ${totalChannelCount.toLocaleString()} channels…`}
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>
        </div>

        {/* Virtualized Channel List */}
        <div
          ref={listViewportRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="flex-1 overflow-y-auto vtx-scroll relative"
        >
          {filteredChannels.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 space-y-1">
              <Tv className="w-8 h-8 mx-auto opacity-30" />
              <p>No live channels loaded.</p>
              <p className="text-[11px] text-slate-500">
                Add a Stalker, Xtream, or M3U profile in Settings.
              </p>
            </div>
          ) : (
            <div style={{ height: totalHeight, position: 'relative' }}>
              <div
                style={{
                  position: 'absolute',
                  top: startIdx * rowHeight,
                  left: 0,
                  right: 0,
                }}
              >
                {visibleSlice.map((ch) => {
                  const isActive =
                    activeMedia?.id === ch.id || activeMedia?.channelKey === ch.id;
                  const isFav = favoriteIds.has(ch.id);
                  const isLocked = isItemLocked(ch, settings, parentalUnlocked, lockedCatIdSet);
                  const hasCatchup = Boolean(ch.catchup || (ch.catchupDays && ch.catchupDays > 0));
                  const epgInfo = nowNextByChannel[ch.id];
                  const hasManualMap = mappingByKey.has(ch.id);
                  const nowProg = epgInfo?.now;
                  const pct =
                    nowProg && nowProg.stopSec > nowProg.startSec
                      ? Math.max(
                          0,
                          Math.min(
                            100,
                            ((nowSec - nowProg.startSec) / (nowProg.stopSec - nowProg.startSec)) *
                              100
                          )
                        )
                      : 0;

                  return (
                    <div
                      key={ch.id}
                      style={{
                        height: rowHeight,
                        ...(isActive
                          ? {
                              background: 'var(--accent-surface)',
                              borderLeft: '3px solid var(--accent-primary)',
                            }
                          : { borderLeft: '3px solid transparent' }),
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu({ x: e.clientX, y: e.clientY, channel: ch });
                      }}
                      className={`group w-full flex items-center border-b border-white/5 transition-colors ${
                        isActive ? 'text-white' : 'text-slate-200 hover:bg-white/5'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => attemptPlayChannel(ch)}
                        className="flex-1 min-w-0 h-full px-2.5 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        {ch.logo ? (
                          <img
                            src={ch.logo}
                            alt=""
                            loading="lazy"
                            className={`${logoSizeClass} rounded-md object-contain bg-black/40 p-0.5 shrink-0`}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <div
                            className={`${logoSizeClass} rounded-md bg-white/5 flex items-center justify-center text-[10px] font-bold text-slate-400 shrink-0`}
                          >
                            {ch.num ?? 'TV'}
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isLocked && (
                              <Lock
                                className="w-3 h-3 text-amber-400 shrink-0"
                                aria-label="Parental locked"
                              />
                            )}
                            <span className={channelTitleClass}>
                              {formatLiveChannelDisplayName(ch.name, settings.stripChannelPrefixes)}
                            </span>
                            {ch.cmds && ch.cmds.length > 1 && (
                              <span
                                title={`${ch.cmds.length} merged quality backup streams (right-click to switch)`}
                                className="px-1 rounded text-[9px] font-mono bg-blue-500/20 text-blue-200 shrink-0"
                              >
                                {ch.cmds.length}x
                              </span>
                            )}
                            {ch.sourceProfileName && settings.mergedLivePlaylists && (
                              <span className="px-1 rounded text-[9px] bg-cyan-500/20 text-cyan-200 truncate max-w-[60px] shrink-0">
                                {ch.sourceProfileName}
                              </span>
                            )}
                            {hasCatchup && (
                              <span
                                title={`TV Archive / Catch-Up${ch.catchupDays ? ` (${ch.catchupDays}d)` : ''}`}
                                className="inline-flex items-center text-amber-300/80 shrink-0"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                              </span>
                            )}
                            {hasManualMap && (
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ background: 'var(--accent-light)' }}
                                title="Manual EPG mapping active"
                              />
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {isLocked
                              ? 'PIN protected'
                              : nowProg
                                ? nowProg.title
                                : ch.categoryName || 'Live Stream'}
                          </div>
                          {nowProg && !isLocked && (
                            <div className="w-full h-0.5 bg-white/10 rounded-full mt-1 overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${pct}%`, background: 'var(--accent-light)' }}
                              />
                            </div>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(ch)}
                        title={isFav ? 'Remove from Favorites' : 'Add to Favorites'}
                        aria-label={isFav ? `Remove ${ch.name} from favorites` : `Add ${ch.name} to favorites`}
                        className={`mr-2 p-1 rounded-md cursor-pointer transition-opacity shrink-0 ${
                          isFav
                            ? 'text-amber-400 opacity-100'
                            : 'text-slate-500 opacity-0 group-hover:opacity-100 hover:text-amber-300'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Independent Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize channel sidebar"
        onMouseDown={() => {
          draggingRef.current = true;
        }}
        className="w-1 shrink-0 cursor-col-resize hover:bg-blue-400/50 active:bg-blue-400 transition-colors"
      />

      {/* Pane 2 & 3: Video Stage + Horizontal Live EPG Timeline Underneath */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col p-3 gap-3 overflow-hidden">
        <div className="flex-1 min-h-[260px] flex">{videoStage}</div>

        {/* Underneath EPG Panel with Timeline <-> List Toggle */}
        <section className="h-44 shrink-0 rounded-xl border vtx-panel flex flex-col overflow-hidden">
          <div className="px-3 py-1.5 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200 min-w-0">
              <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-light)' }} />
              <span className="truncate">
                {activeMedia?.kind === 'live'
                  ? `EPG Schedule — ${activeMedia.title}`
                  : 'Live EPG Timeline'}
              </span>
            </div>

            <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={() => setEpgViewMode('timeline')}
                className={`px-2 py-0.5 rounded-md text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  epgViewMode === 'timeline'
                    ? 'bg-white/15 text-white font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <GanttChart className="w-3 h-3" />
                Timeline
              </button>
              <button
                type="button"
                onClick={() => setEpgViewMode('list')}
                className={`px-2 py-0.5 rounded-md text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  epgViewMode === 'list'
                    ? 'bg-white/15 text-white font-medium'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <AlignJustify className="w-3 h-3" />
                List
              </button>
            </div>
          </div>

          <div ref={epgScrollRef} className="flex-1 overflow-auto vtx-scroll p-2.5">
            {activePrograms.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No EPG programme entries for this channel. Right-click a channel to map an XMLTV
                channel ID, or configure XMLTV in Settings.
              </div>
            ) : epgViewMode === 'timeline' ? (
              <div className="relative h-full min-w-[1440px] flex flex-col justify-center">
                {/* Now indicator */}
                <div
                  className="absolute top-0 bottom-0 w-0.5 z-10 pointer-events-none"
                  style={{
                    left: `${((nowSec - timelineStartSec) / timelineSpanSec) * 100}%`,
                    background: 'var(--accent-light)',
                  }}
                />
                <div className="relative h-24 w-full">
                  {activePrograms.map((prog, idx) => {
                    const leftPct = Math.max(
                      0,
                      ((prog.startSec - timelineStartSec) / timelineSpanSec) * 100
                    );
                    const rightPct = Math.min(
                      100,
                      ((prog.stopSec - timelineStartSec) / timelineSpanSec) * 100
                    );
                    const widthPct = Math.max(3, rightPct - leftPct);
                    if (rightPct <= 0 || leftPct >= 100) return null;
                    const isNarrow = widthPct < 7;
                    const isCurrent = prog.startSec <= nowSec && prog.stopSec > nowSec;
                    const isPast = prog.stopSec > 0 && prog.stopSec <= nowSec;
                    const isFuture = prog.startSec > nowSec;
                    const canCatchup = Boolean(isPast && activeLiveChannel && activeChannelSupportsCatchup);
                    const slotId = activeLiveChannel
                      ? buildProgramSlotKey(activeLiveChannel.id, prog.startSec)
                      : '';
                    const hasReminder = Boolean(slotId && reminderSlotIds?.has(slotId));
                    const hasScheduledDvr = Boolean(slotId && scheduledDvrSlotIds?.has(slotId));
                    return (
                      <div
                        key={`${prog.startSec}_${idx}`}
                        onClick={() => {
                          if (canCatchup && activeLiveChannel) {
                            onPlayArchive(activeLiveChannel, prog);
                          } else if (isFuture && activeLiveChannel && onToggleReminder) {
                            onToggleReminder(activeLiveChannel, prog);
                          }
                        }}
                        onContextMenu={(e) => {
                          if (isFuture && activeLiveChannel && onToggleScheduledDvr) {
                            e.preventDefault();
                            onToggleScheduledDvr(activeLiveChannel, prog);
                          }
                        }}
                        style={{
                          left: `calc(${leftPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                          ...(isCurrent
                            ? {
                                background: 'var(--accent-surface)',
                                borderColor: 'var(--accent-border)',
                              }
                            : undefined),
                        }}
                        className={`absolute top-1 bottom-1 px-2.5 py-1.5 rounded-lg border overflow-hidden flex flex-col justify-between ${
                          hasScheduledDvr
                            ? 'border-red-400/60 bg-red-500/15'
                            : hasReminder
                              ? 'border-amber-400/60 bg-amber-500/15'
                              : 'border-white/10 bg-white/5'
                        } ${
                          canCatchup
                            ? 'cursor-pointer hover:border-amber-400/60 hover:bg-amber-500/15'
                            : isFuture
                              ? 'cursor-pointer hover:border-blue-400/60 hover:bg-white/10'
                              : ''
                        }`}
                        title={
                          canCatchup
                            ? `Watch Catch-Up: ${prog.title} (${formatClockTime(prog.startSec)} – ${formatClockTime(prog.stopSec)})`
                            : isFuture
                              ? `${prog.title} · Click: 🔔 Reminder · Right-click: 🔴 Schedule DVR`
                              : `${prog.title} (${formatClockTime(prog.startSec)} – ${formatClockTime(prog.stopSec)})`
                        }
                      >
                        <div className="flex items-center gap-1 min-w-0">
                          {canCatchup && (
                            <RotateCcw className="w-3 h-3 text-amber-400 shrink-0" />
                          )}
                          {hasReminder && (
                            <Bell className="w-3 h-3 text-amber-300 fill-amber-300 shrink-0" />
                          )}
                          {hasScheduledDvr && (
                            <CircleDot className="w-3 h-3 text-red-400 shrink-0" />
                          )}
                          <div className="text-xs font-semibold text-white truncate">
                            {prog.title}
                          </div>
                        </div>
                        {!isNarrow && (
                          <div className="text-[10px] text-slate-300 truncate">
                            {prog.desc || `${formatClockTime(prog.startSec)} – ${formatClockTime(prog.stopSec)}`}
                          </div>
                        )}
                        <div className="text-[10px] font-mono text-slate-400 whitespace-nowrap truncate">
                          {formatClockTime(prog.startSec)} – {formatClockTime(prog.stopSec)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                {activePrograms.map((prog, idx) => {
                  const isCurrent = prog.startSec <= nowSec && prog.stopSec > nowSec;
                  const isPast = prog.stopSec > 0 && prog.stopSec <= nowSec;
                  const isFuture = prog.startSec > nowSec;
                  const slotId = activeLiveChannel
                    ? buildProgramSlotKey(activeLiveChannel.id, prog.startSec)
                    : '';
                  const hasReminder = Boolean(slotId && reminderSlotIds?.has(slotId));
                  const hasScheduledDvr = Boolean(slotId && scheduledDvrSlotIds?.has(slotId));
                  return (
                    <div
                      key={`${prog.startSec}_${idx}`}
                      className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs ${
                        isCurrent ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      <span className="font-mono text-[11px] text-slate-400 shrink-0 w-24">
                        {formatClockTime(prog.startSec)} – {formatClockTime(prog.stopSec)}
                      </span>
                      <span className="font-medium truncate flex-1">{prog.title}</span>
                      {isPast && activeLiveChannel && activeChannelSupportsCatchup && (
                        <button
                          type="button"
                          onClick={() => onPlayArchive(activeLiveChannel, prog)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/20 hover:bg-amber-500/35 text-amber-300 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-2.5 h-2.5" /> Catch-Up
                        </button>
                      )}
                      {isCurrent && activeLiveChannel && activeChannelSupportsCatchup && (
                        <button
                          type="button"
                          onClick={() => onPlayArchive(activeLiveChannel, prog)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-2.5 h-2.5" /> Start Over
                        </button>
                      )}
                      {isFuture && activeLiveChannel && onToggleReminder && (
                        <button
                          type="button"
                          onClick={() => onToggleReminder(activeLiveChannel, prog)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer shrink-0 ${
                            hasReminder
                              ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                              : 'bg-white/5 hover:bg-white/15 text-slate-300'
                          }`}
                        >
                          <Bell className={`w-2.5 h-2.5 ${hasReminder ? 'fill-amber-300' : ''}`} />
                          {hasReminder ? 'Reminded' : 'Remind'}
                        </button>
                      )}
                      {isFuture && activeLiveChannel && onToggleScheduledDvr && (
                        <button
                          type="button"
                          onClick={() => onToggleScheduledDvr(activeLiveChannel, prog)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer shrink-0 ${
                            hasScheduledDvr
                              ? 'bg-red-600/30 text-red-200 border border-red-400/40'
                              : 'bg-white/5 hover:bg-white/15 text-slate-300'
                          }`}
                        >
                          <CircleDot className="w-2.5 h-2.5 text-red-400" />
                          {hasScheduledDvr ? 'Scheduled' : 'Schedule Rec'}
                        </button>
                      )}
                      {isCurrent && (
                        <span
                          className="text-[10px] font-semibold px-1.5 py-0.5 rounded uppercase"
                          style={{
                            background: 'var(--accent-surface)',
                            color: 'var(--accent-bright)',
                          }}
                        >
                          Now
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Channel Right-Click Context Menu */}
      {ctxMenu && (
        <div
          style={{
            left: Math.min(ctxMenu.x, window.innerWidth - 236),
            top: Math.min(ctxMenu.y, window.innerHeight - 280),
          }}
          className="fixed z-50 w-56 rounded-xl border vtx-panel-strong shadow-2xl p-1.5 text-xs space-y-0.5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 truncate border-b border-white/10 mb-1">
            {ctxMenu.channel.name}
          </div>
          <button
            type="button"
            onClick={() => {
              attemptPlayChannel(ctxMenu.channel, 'web');
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" /> Play in Built-in Player
          </button>
          <button
            type="button"
            onClick={() => {
              onToggleFavorite(ctxMenu.channel);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-amber-300 hover:bg-white/10 cursor-pointer"
          >
            <Star
              className={`w-3.5 h-3.5 ${favoriteIds.has(ctxMenu.channel.id) ? 'fill-amber-300' : ''}`}
            />
            {favoriteIds.has(ctxMenu.channel.id) ? 'Remove from Favorites' : 'Add to Favorites'}
          </button>
          {onToggleRecordChannel && (
            <button
              type="button"
              onClick={() => {
                onToggleRecordChannel(ctxMenu.channel);
                setCtxMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-red-300 hover:bg-white/10 cursor-pointer"
            >
              <CircleDot className="w-3.5 h-3.5" />
              {recordingChannelIds?.has(ctxMenu.channel.id)
                ? 'Stop Recording'
                : 'Record Channel (.ts)'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              attemptPlayChannel(ctxMenu.channel, 'mpv');
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open in External MPV
          </button>
          <button
            type="button"
            onClick={() => {
              attemptPlayChannel(ctxMenu.channel, 'vlc');
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open in External VLC
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingChannel(ctxMenu.channel);
              setChannelEditorOpen(true);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" /> Edit Channel / Custom Groups…
          </button>
          {ctxMenu.channel.cmds && ctxMenu.channel.cmds.length > 1 && (
            <div className="pt-1 mt-1 border-t border-white/10 space-y-0.5">
              <div className="px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-400">
                Quality / Backup Links ({ctxMenu.channel.cmds.length})
              </div>
              {ctxMenu.channel.cmds.slice(0, 4).map((lnk, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    attemptPlayChannel(
                      {
                        ...ctxMenu.channel,
                        cmd: lnk.cmd,
                        drmMeta: lnk.drmMeta || ctxMenu.channel.drmMeta,
                      },
                      'web'
                    );
                    setCtxMenu(null);
                  }}
                  className="w-full text-left px-2.5 py-1 rounded-lg text-[11px] text-cyan-200 hover:bg-white/10 truncate cursor-pointer"
                >
                  {lnk.label || `Stream #${idx + 1}`}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              const existing = mappingByKey.get(ctxMenu.channel.id);
              setManualEpgInput(existing?.epgChannelId || ctxMenu.channel.epgChannelId || '');
              setMapTargetChannel(ctxMenu.channel);
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg font-medium hover:bg-white/10 cursor-pointer"
            style={{ color: 'var(--accent-light)' }}
          >
            <Link2 className="w-3.5 h-3.5" /> Map EPG channel…
          </button>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(ctxMenu.channel.cmd || '');
              setCtxMenu(null);
            }}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" /> Copy Stream URL
          </button>
        </div>
      )}

      {/* Manual "Map EPG channel" Override Overlay */}
      {mapTargetChannel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setMapTargetChannel(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border vtx-panel-strong shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Map EPG Channel Override</h2>
              <button
                type="button"
                onClick={() => setMapTargetChannel(null)}
                className="p-1 rounded hover:bg-white/10 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Bind <strong className="text-white">{mapTargetChannel.name}</strong> to an exact XMLTV
              channel ID:
            </p>
            <input
              type="text"
              value={manualEpgInput}
              onChange={(e) => setManualEpgInput(e.target.value)}
              placeholder="e.g. bbc1.uk or sky.sports.main"
              list="vtx-epg-id-suggestions"
              className="w-full px-3 py-2 rounded-lg text-xs bg-white/5 border border-white/15 text-white focus:outline-none focus:border-blue-400"
            />
            <datalist id="vtx-epg-id-suggestions">
              {knownEpgChannelIds.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
            <div className="flex items-center justify-between pt-2">
              {mappingByKey.has(mapTargetChannel.id) ? (
                <button
                  type="button"
                  onClick={() => void handleClearManualMapping(mapTargetChannel)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-red-300 hover:bg-red-500/15 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Override
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMapTargetChannel(null)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-white/10 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveManualMapping()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Check className="w-3.5 h-3.5" /> Save Mapping
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <ChannelEditorModal
        open={channelEditorOpen}
        onClose={() => setChannelEditorOpen(false)}
        profileId={profileId}
        channel={editingChannel}
        onChanged={() => setChannelEditRev((r) => r + 1)}
      />
    </div>
  );
};
