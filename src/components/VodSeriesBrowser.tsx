import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Download,
  ExternalLink,
  Film,
  Filter,
  FolderOpen,
  ListPlus,
  Lock,
  Play,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import type {
  CastMember,
  CatalogCategory,
  CatalogItem,
  RichMediaMetadata,
  SeriesEpisode,
  SeriesSeason,
} from '../shared/types/media';
import type { ExternalPlayerKind, PlaybackProgressRecord } from '../shared/types/playback';
import type { AppSettings, PortalProfile, WatchHistoryEntry } from '../shared/types/profile';
import {
  formatRatingBadge,
  formatTimeSec,
  getDesktopBridge,
  isCategoryLocked,
  isItemLocked,
  type ActivePlaybackMedia,
} from '../core/desktopBridge';
import {
  applyCategoryCuration,
  getCategoryPrefs,
} from '../core/catalogManager';
import {
  isItemInList,
  WATCHLIST_ID,
  type LocalMediaList,
} from '../core/watchlistStore';
import {
  findSimilarCatalogItems,
  getSeasonProgressSummary,
  matchesDiscoveryFilter,
  shouldOfferResumePrompt,
  type DiscoveryFilter,
} from '../core/cinemaHelpers';
import { ResumePromptModal, type ResumePromptTarget } from './ResumePromptModal';
import { TrailerModal } from './TrailerModal';

interface VodSeriesBrowserProps {
  mode: 'vod' | 'series';
  profile: PortalProfile | null;
  settings: AppSettings;
  parentalUnlocked: boolean;
  onRequestParentalUnlock: (afterUnlock?: () => void) => void;
  favoriteIds: Set<string>;
  favoriteItems: CatalogItem[];
  onToggleFavorite: (item: CatalogItem) => void;
  localLists?: LocalMediaList[];
  onToggleLocalListItem?: (listId: string, item: CatalogItem) => void;
  onCreateLocalList?: (name: string, initialItem?: CatalogItem) => void;
  history: WatchHistoryEntry[];
  categories: CatalogCategory[];
  items: CatalogItem[];
  totalItemCount: number;
  selectedCategoryId: string;
  searchQuery: string;
  sortBy: 'default' | 'name' | 'rating';
  page: number;
  pageSize: number;
  onQueryChange: (next: {
    categoryId: string;
    query: string;
    sortBy: 'default' | 'name' | 'rating';
    page: number;
  }) => void;
  progressRecords: PlaybackProgressRecord[];
  activeMedia: ActivePlaybackMedia | null;
  preferredPlayer: 'web' | ExternalPlayerKind;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  videoStage: React.ReactNode;
  pendingSelection?: { item: CatalogItem; autoPlay: boolean; nonce: number } | null;
  onConsumedPendingSelection?: () => void;
  onPlayVod: (
    item: CatalogItem,
    resumeSec?: number,
    playerOverride?: 'web' | ExternalPlayerKind,
    meta?: RichMediaMetadata | null
  ) => void;
  onPlayEpisode: (
    series: CatalogItem,
    episode: SeriesEpisode,
    resumeSec?: number,
    playerOverride?: 'web' | ExternalPlayerKind,
    meta?: RichMediaMetadata | null,
    seasons?: SeriesSeason[]
  ) => void;
  onExitWatch?: () => void;
  exitWatchNonce?: number;
  onShowToast?: (msg: string) => void;
  onDownloadVod?: (item: CatalogItem) => void;
  onDownloadEpisode?: (series: CatalogItem, ep: SeriesEpisode) => void;
  onBrowseDownloadsDir?: () => void;
  catalogPrefsRev?: number;
  onOpenQuickClean?: () => void;
}

export const VodSeriesBrowser: React.FC<VodSeriesBrowserProps> = ({
  mode,
  profile,
  settings,
  parentalUnlocked,
  onRequestParentalUnlock,
  favoriteIds,
  favoriteItems,
  onToggleFavorite,
  localLists = [],
  onToggleLocalListItem,
  onCreateLocalList,
  history,
  categories,
  items,
  totalItemCount,
  selectedCategoryId,
  searchQuery,
  sortBy,
  page,
  pageSize,
  onQueryChange,
  progressRecords,
  activeMedia,
  preferredPlayer,
  onChangePreferredPlayer,
  videoStage,
  pendingSelection,
  onConsumedPendingSelection,
  onPlayVod,
  onPlayEpisode,
  onExitWatch,
  exitWatchNonce = 0,
  onShowToast,
  onDownloadVod,
  onDownloadEpisode,
  onBrowseDownloadsDir,
  catalogPrefsRev = 0,
  onOpenQuickClean,
}) => {
  // Three-state Full-Screen Poster Grid <-> Full-Screen Cinema Details <-> Watch Theater
  const [viewState, setViewState] = useState<'browse' | 'details' | 'watch'>('browse');
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(1);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [loadedSeasons, setLoadedSeasons] = useState<SeriesSeason[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [richMeta, setRichMeta] = useState<RichMediaMetadata | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [activeListFilterId, setActiveListFilterId] = useState<string>('');
  const [listsMenuOpen, setListsMenuOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [discoveryFilter, setDiscoveryFilter] = useState<DiscoveryFilter | null>(null);
  const [discoveryResults, setDiscoveryResults] = useState<CatalogItem[] | null>(null);
  const [similarPool, setSimilarPool] = useState<CatalogItem[]>([]);
  const [resumePrompt, setResumePrompt] = useState<{
    target: ResumePromptTarget;
    onConfirmResume: () => void;
    onConfirmRestart: () => void;
  } | null>(null);
  const lastConsumedNonceRef = useRef<number>(0);

  // Reset detail selection when switching vod <-> series or changing profiles
  useEffect(() => {
    setViewState('browse');
    setSelectedItem(null);
    setLoadedSeasons([]);
    setRichMeta(null);
    setTrailerOpen(false);
    setActiveListFilterId('');
    setListsMenuOpen(false);
    setDiscoveryFilter(null);
    setDiscoveryResults(null);
    setResumePrompt(null);
  }, [mode, profile?.id]);

  // Query broader candidate pool in active category for "More Like This" shelf
  useEffect(() => {
    if (!selectedItem || !profile) {
      setSimilarPool([]);
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let cancelled = false;
    void bridge.catalog
      .queryPage({
        profileId: profile.id,
        kind: mode,
        categoryId: selectedItem.categoryId || '*',
        offset: 0,
        limit: 120,
      })
      .then((res) => {
        if (!cancelled) setSimilarPool(res.items || []);
      })
      .catch(() => {
        if (!cancelled) setSimilarPool([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedItem, profile, mode]);

  // Run worker search fallback whenever user clicks a Cast / Director / Genre discovery chip
  useEffect(() => {
    if (!discoveryFilter || !profile) {
      setDiscoveryResults(null);
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge) return;
    let cancelled = false;
    void bridge.catalog
      .search({
        profileId: profile.id,
        query: discoveryFilter.value,
        kinds: [mode],
        limit: 96,
      })
      .then((res) => {
        if (cancelled) return;
        const localMatches = items.filter((it) => matchesDiscoveryFilter(it, discoveryFilter));
        const byId = new Map<string, CatalogItem>();
        for (const it of localMatches) byId.set(it.id, it);
        for (const it of res.items || []) {
          if (!byId.has(it.id)) byId.set(it.id, it);
        }
        setDiscoveryResults(Array.from(byId.values()));
      })
      .catch(() => {
        if (!cancelled) {
          setDiscoveryResults(items.filter((it) => matchesDiscoveryFilter(it, discoveryFilter)));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [discoveryFilter, profile, mode, items]);

  // Handle direct VOD / Series jump from Command Palette (Ctrl+K)
  useEffect(() => {
    if (!pendingSelection || pendingSelection.nonce === lastConsumedNonceRef.current) return;
    const { item, autoPlay } = pendingSelection;
    if ((mode === 'vod' && item.kind !== 'vod') || (mode === 'series' && item.kind !== 'series')) {
      return;
    }
    lastConsumedNonceRef.current = pendingSelection.nonce;
    setSelectedItem(item);
    if (autoPlay && mode === 'vod') {
      const saved = progressRecords.find((r) => r.mediaId === item.id);
      const resume = saved && !saved.completed ? saved.positionSec : 0;
      setViewState('watch');
      onPlayVod(item, resume, preferredPlayer);
    } else {
      setViewState('details');
    }
    onConsumedPendingSelection?.();
  }, [pendingSelection, mode, progressRecords, preferredPlayer, onPlayVod, onConsumedPendingSelection]);

  // Allow parent (e.g. VideoStage fullscreen Back button or Embedded MPV Esc/Backspace) to step out of watch theater
  const lastExitNonceRef = useRef(exitWatchNonce);
  useEffect(() => {
    if (exitWatchNonce !== lastExitNonceRef.current) {
      lastExitNonceRef.current = exitWatchNonce;
      if (viewState === 'watch') {
        setViewState(selectedItem ? 'details' : 'browse');
      }
    }
  }, [exitWatchNonce, viewState, selectedItem]);

  // Esc steps cleanly: Watch Theater -> Full-Screen Details -> Full-Screen Poster Grid
  useEffect(() => {
    if (viewState === 'browse') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.fullscreenElement) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (viewState === 'watch') {
        setViewState(selectedItem ? 'details' : 'browse');
        onExitWatch?.();
      } else if (viewState === 'details') {
        setViewState('browse');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewState, selectedItem, onExitWatch]);

  // Fetch rich portal + TMDB metadata (backdrop, plot, runtime, cast, director, YouTube trailer)
  useEffect(() => {
    if (!selectedItem) {
      setRichMeta(null);
      setLoadingMeta(false);
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge) return;

    let cancelled = false;
    setRichMeta(null);
    setLoadingMeta(true);

    const runEnrich = async () => {
      let portalInfo: Record<string, unknown> | undefined;
      if (profile?.type === 'xtream' && selectedItem.xtreamStreamId) {
        try {
          portalInfo =
            mode === 'vod'
              ? await bridge.xtream.getVodInfo(profile, selectedItem.xtreamStreamId)
              : await bridge.xtream.getSeriesInfo(profile, selectedItem.xtreamStreamId);
        } catch {
          portalInfo = undefined;
        }
      } else {
        portalInfo = {
          name: selectedItem.name,
          plot: selectedItem.desc,
          director: selectedItem.director,
          cast: selectedItem.cast,
          genre: selectedItem.genre,
          rating: selectedItem.rating,
          releasedate: selectedItem.year,
          backdrop_path: selectedItem.backdrop ? [selectedItem.backdrop] : undefined,
          poster: selectedItem.poster,
          youtube_trailer: selectedItem.youtubeTrailer,
        };
      }

      if (cancelled) return;
      // Extract audio codec from Xtream get_vod_info (e.g. "eac3", "ac3", "dts", "aac") so HTML5 stays default for AAC
      const infoObj = (portalInfo?.info as Record<string, unknown> | undefined) ?? undefined;
      const audioObj = (infoObj?.audio as Record<string, unknown> | undefined) ?? undefined;
      const portalAudioCodec =
        (typeof audioObj?.codec_name === 'string' && audioObj.codec_name) ||
        (typeof audioObj?.codec_long_name === 'string' && audioObj.codec_long_name) ||
        '';

      const enriched = await bridge.metadata
        .enrich({
          kind: mode,
          title: selectedItem.name,
          year: selectedItem.year,
          portalInfo,
        })
        .catch(() => null);

      if (!cancelled) {
        if (enriched) {
          setRichMeta(portalAudioCodec ? { ...enriched, audioCodec: portalAudioCodec } : enriched);
        } else if (portalAudioCodec) {
          setRichMeta({
            source: 'portal',
            title: selectedItem.name,
            genres: [],
            cast: [],
            audioCodec: portalAudioCodec,
          });
        } else {
          setRichMeta(null);
        }
      }
    };

    void runEnrich().finally(() => {
      if (!cancelled) setLoadingMeta(false);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedItem, mode, profile, settings.tmdbApiKey]);

  // Fetch Series seasons/episodes on demand for Xtream and Stalker portals
  useEffect(() => {
    if (!selectedItem || mode !== 'series') {
      setLoadedSeasons([]);
      return;
    }
    if (selectedItem.seasons && selectedItem.seasons.length > 0) {
      setLoadedSeasons(selectedItem.seasons);
      setSelectedSeasonNum(selectedItem.seasons[0].seasonNum);
      return;
    }
    const bridge = getDesktopBridge();
    if (!bridge || !profile) {
      setLoadedSeasons([]);
      return;
    }

    if (profile.type === 'stalker') {
      let cancelled = false;
      setLoadingDetail(true);
      void bridge.stalker
        .getSeriesSeasons(
          profile,
          selectedItem.id,
          selectedItem.stalkerStreamType === 'vod' ? 'vod' : 'series'
        )
        .then((seasons) => {
          if (cancelled) return;
          setLoadedSeasons(seasons);
          if (seasons.length > 0) {
            setSelectedSeasonNum((prev) =>
              seasons.some((s) => s.seasonNum === prev) ? prev : seasons[0].seasonNum
            );
          }
        })
        .catch(() => {
          if (!cancelled) setLoadedSeasons([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingDetail(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (profile.type !== 'xtream' || !selectedItem.xtreamStreamId) {
      setLoadedSeasons([]);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    void bridge.xtream
      .getSeriesInfo(profile, selectedItem.xtreamStreamId)
      .then((info) => {
        if (cancelled) return;
        const episodesObj = (info?.episodes || {}) as Record<string, Array<Record<string, unknown>>>;
        const seasons: SeriesSeason[] = [];
        const base = String(profile.xtreamUrl || '').replace(/\/+$/, '');
        const user = encodeURIComponent(String(profile.xtreamUser || ''));
        const pass = encodeURIComponent(String(profile.xtreamPass || ''));

        for (const [sKey, epRows] of Object.entries(episodesObj)) {
          if (!Array.isArray(epRows)) continue;
          const sNum = Number(sKey) || 1;
          const eps: SeriesEpisode[] = epRows.map((row, idx) => {
            const epId = String(row.id ?? `${sNum}_${idx}`);
            const ext = String(row.container_extension || 'mp4');
            return {
              id: `xt_ep_${epId}`,
              seasonNum: sNum,
              episodeNum: Number(row.episode_num) || idx + 1,
              title: String(row.title || `Episode ${idx + 1}`),
              cmd: `${base}/series/${user}/${pass}/${epId}.${ext}`,
              ext,
              plot:
                row.info && typeof (row.info as Record<string, unknown>).plot === 'string'
                  ? String((row.info as Record<string, unknown>).plot)
                  : undefined,
            };
          });
          seasons.push({ seasonNum: sNum, name: `Season ${sNum}`, episodes: eps });
        }
        seasons.sort((a, b) => a.seasonNum - b.seasonNum);
        setLoadedSeasons(seasons);
        if (seasons.length > 0) {
          setSelectedSeasonNum((prev) =>
            seasons.some((s) => s.seasonNum === prev) ? prev : seasons[0].seasonNum
          );
        }
      })
      .catch(() => {
        if (!cancelled) setLoadedSeasons([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedItem, mode, profile]);

  const progressByMediaId = useMemo(() => {
    const map = new Map<string, PlaybackProgressRecord>();
    for (const r of progressRecords) map.set(r.mediaId, r);
    return map;
  }, [progressRecords]);

  const continueWatching = useMemo(() => {
    const itemById = new Map<string, CatalogItem>();
    for (const h of history) {
      if (h.item && h.kind === mode) itemById.set(h.id, h.item);
    }
    for (const i of items) itemById.set(i.id, i);
    return progressRecords
      .filter((r) => !r.completed && r.positionSec > 10 && itemById.has(r.mediaId))
      .slice(0, 10)
      .map((r) => ({ record: r, item: itemById.get(r.mediaId)! }));
  }, [progressRecords, items, history, mode]);

  const lockedCatIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const c of categories) {
      if (isCategoryLocked(c, settings, parentalUnlocked)) s.add(c.id);
    }
    return s;
  }, [categories, settings, parentalUnlocked]);

  const catPrefs = useMemo(
    () => getCategoryPrefs(profile?.id || 'default', mode),
    [profile?.id, mode, catalogPrefsRev]
  );

  const pinnedCatIdSet = useMemo(
    () => new Set(catPrefs.pinnedCategoryIds),
    [catPrefs.pinnedCategoryIds]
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

  const totalPages =
    favoritesOnly || activeListFilterId || discoveryFilter
      ? 1
      : Math.max(1, Math.ceil(totalItemCount / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = useMemo(() => {
    const activeList = activeListFilterId
      ? localLists.find((l) => l.id === activeListFilterId) || null
      : null;
    const base = discoveryFilter
      ? discoveryResults ?? items.filter((i) => matchesDiscoveryFilter(i, discoveryFilter))
      : activeList
        ? activeList.items.filter((i) => {
            if (i.kind !== mode) return false;
            const q = searchQuery.trim().toLowerCase();
            return !q || i.name.toLowerCase().includes(q);
          })
        : favoritesOnly
          ? favoriteItems.filter((i) => {
              const q = searchQuery.trim().toLowerCase();
              return !q || i.name.toLowerCase().includes(q);
            })
          : items;
    if (!settings.parentalHideLocked) return base;
    return base.filter((i) => !isItemLocked(i, settings, parentalUnlocked, lockedCatIdSet));
  }, [
    discoveryFilter,
    discoveryResults,
    activeListFilterId,
    localLists,
    mode,
    favoritesOnly,
    favoriteItems,
    searchQuery,
    items,
    settings,
    parentalUnlocked,
    lockedCatIdSet,
  ]);

  const similarItems = useMemo(() => {
    if (!selectedItem) return [];
    const combinedPool = [...items, ...similarPool];
    return findSimilarCatalogItems(selectedItem, combinedPool, {
      targetGenres: richMeta?.genres,
      targetDirector: richMeta?.director,
      targetCast: richMeta?.cast?.map((c) => c.name),
      tmdbSimilarTitles: richMeta?.similarTitles,
      limit: 18,
    });
  }, [selectedItem, items, similarPool, richMeta]);

  const activeSeason = loadedSeasons.find((s) => s.seasonNum === selectedSeasonNum) || loadedSeasons[0];

  const startVodDirect = (item: CatalogItem, resumeSec: number) => {
    setSelectedItem(item);
    setViewState('watch');
    onPlayVod(item, resumeSec, preferredPlayer, item.id === selectedItem?.id ? richMeta : null);
  };

  const handleLaunchVod = (item: CatalogItem, resumeOverride?: number) => {
    setSelectedItem(item);
    const saved = progressByMediaId.get(item.id);
    if (
      resumeOverride === undefined &&
      shouldOfferResumePrompt(saved, settings.resumePromptEnabled !== false)
    ) {
      setResumePrompt({
        target: {
          title: item.name,
          subtitle: item.year || item.categoryName,
          poster: (item.id === selectedItem?.id ? richMeta?.posterUrl : undefined) || item.poster,
          positionSec: saved!.positionSec,
          durationSec: saved!.durationSec,
        },
        onConfirmResume: () => {
          setResumePrompt(null);
          startVodDirect(item, saved!.positionSec);
        },
        onConfirmRestart: () => {
          setResumePrompt(null);
          startVodDirect(item, 0);
        },
      });
      return;
    }
    const resume = resumeOverride ?? (saved && !saved.completed ? saved.positionSec : 0);
    startVodDirect(item, resume);
  };

  const startEpisodeDirect = (series: CatalogItem, ep: SeriesEpisode, resumeSec: number) => {
    setSelectedItem(series);
    setSelectedSeasonNum(ep.seasonNum);
    setSelectedEpisodeId(ep.id);
    setViewState('watch');
    onPlayEpisode(
      series,
      ep,
      resumeSec,
      preferredPlayer,
      series.id === selectedItem?.id ? richMeta : null,
      loadedSeasons
    );
  };

  const handleLaunchEpisode = (series: CatalogItem, ep: SeriesEpisode, skipPrompt = false) => {
    setSelectedItem(series);
    setSelectedSeasonNum(ep.seasonNum);
    setSelectedEpisodeId(ep.id);
    const saved = progressByMediaId.get(ep.id);
    if (
      !skipPrompt &&
      shouldOfferResumePrompt(saved, settings.resumePromptEnabled !== false)
    ) {
      setResumePrompt({
        target: {
          title: `${series.name} · S${ep.seasonNum}E${ep.episodeNum}`,
          subtitle: ep.title,
          poster: (series.id === selectedItem?.id ? richMeta?.posterUrl : undefined) || series.poster,
          positionSec: saved!.positionSec,
          durationSec: saved!.durationSec,
        },
        onConfirmResume: () => {
          setResumePrompt(null);
          startEpisodeDirect(series, ep, saved!.positionSec);
        },
        onConfirmRestart: () => {
          setResumePrompt(null);
          startEpisodeDirect(series, ep, 0);
        },
      });
      return;
    }
    const resume = saved && !saved.completed ? saved.positionSec : 0;
    startEpisodeDirect(series, ep, resume);
  };

  const handleTraktAction = async (kindAction: 'watched' | 'watchlist') => {
    const bridge = getDesktopBridge();
    if (!bridge || !selectedItem) return;
    const req = {
      kind: mode,
      title: richMeta?.title || selectedItem.name,
      year: richMeta?.year || selectedItem.year,
      tmdbId: richMeta?.tmdbId,
      imdbId: richMeta?.imdbId,
    };
    const res =
      kindAction === 'watched'
        ? await bridge.trakt.markWatched(req)
        : await bridge.trakt.addToWatchlist(req);
    onShowToast?.(
      res.ok
        ? kindAction === 'watched'
          ? `Marked "${selectedItem.name}" watched on Trakt.`
          : `Added "${selectedItem.name}" to Trakt Watchlist.`
        : 'Trakt sync failed — check your Trakt connection in Settings.'
    );
  };

  // Watch Theater State — keeps VideoStage mounted so switching episodes keeps fullscreen active
  if (viewState === 'watch') {
    const currentEpisodes = activeSeason?.episodes || [];
    return (
      <div className="flex-1 flex flex-col min-w-0 min-h-0 p-3 gap-3 overflow-hidden">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setViewState(selectedItem ? 'details' : 'browse');
              onExitWatch?.();
            }}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to {selectedItem ? selectedItem.name : mode === 'vod' ? 'Movies' : 'Series'} (Esc)
          </button>

          {/* Player Switcher */}
          <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
            {(['web', 'mpv', 'vlc'] as const).map((eng) => (
              <button
                key={eng}
                type="button"
                onClick={() => {
                  onChangePreferredPlayer(eng);
                  if (selectedItem && mode === 'vod') {
                    onPlayVod(selectedItem, 0, eng);
                  } else if (selectedItem && activeSeason) {
                    const ep =
                      activeSeason.episodes.find((e) => e.id === selectedEpisodeId) ||
                      activeSeason.episodes[0];
                    if (ep) onPlayEpisode(selectedItem, ep, 0, eng);
                  }
                }}
                className={`px-2.5 py-1 rounded-md uppercase text-[11px] font-semibold cursor-pointer ${
                  preferredPlayer === eng ? 'text-white' : 'text-slate-400 hover:text-white'
                }`}
                style={
                  preferredPlayer === eng ? { background: 'var(--accent-primary)' } : undefined
                }
              >
                {eng}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 flex gap-3 min-h-0 overflow-hidden">
          <div className="flex-1 min-w-0 flex">{videoStage}</div>

          {/* Series Episode Switcher Strip inside Theater */}
          {mode === 'series' && selectedItem && currentEpisodes.length > 0 && (
            <aside className="w-72 shrink-0 rounded-xl border vtx-panel flex flex-col overflow-hidden">
              <div className="p-2.5 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto vtx-scroll">
                {loadedSeasons.map((s) => (
                  <button
                    key={s.seasonNum}
                    type="button"
                    onClick={() => setSelectedSeasonNum(s.seasonNum)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 cursor-pointer ${
                      s.seasonNum === selectedSeasonNum
                        ? 'text-white'
                        : 'text-slate-400 hover:bg-white/10'
                    }`}
                    style={
                      s.seasonNum === selectedSeasonNum
                        ? { background: 'var(--accent-primary)' }
                        : undefined
                    }
                  >
                    S{s.seasonNum}
                  </button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto vtx-scroll p-2 space-y-1">
                {currentEpisodes.map((ep) => {
                  const active = activeMedia?.id === ep.id || selectedEpisodeId === ep.id;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => handleLaunchEpisode(selectedItem, ep, true)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                        active ? 'text-white font-semibold' : 'text-slate-300 hover:bg-white/5'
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
                      <div className="truncate">
                        E{ep.episodeNum} · {ep.title}
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>
          )}
        </div>
      </div>
    );
  }

  // Dedicated Full-Screen Cinema VOD & Series Details View (matches VortixTV TV app)
  if (viewState === 'details' && selectedItem) {
    const heroBackdrop = richMeta?.backdropUrl || selectedItem.backdrop || selectedItem.poster;
    const posterImg = richMeta?.posterUrl || selectedItem.poster;
    const displayYear = richMeta?.year || selectedItem.year;
    const displayRating = formatRatingBadge(richMeta?.rating ?? selectedItem.rating);
    const displayCategoryName =
      selectedItem.categoryName ||
      categories.find((c) => c.id === selectedItem.categoryId)?.name ||
      (mode === 'vod' ? 'Movies Catalog' : 'Series Catalog');
    const displayOverview = richMeta?.overview || selectedItem.desc;
    const displayDirector = richMeta?.director || selectedItem.director;
    const displayGenres =
      richMeta?.genres && richMeta.genres.length > 0
        ? richMeta.genres
        : selectedItem.genre
          ? selectedItem.genre.split(/[,/|]/).map((g) => g.trim()).filter(Boolean)
          : [];
    const displayCast: CastMember[] =
      richMeta?.cast && richMeta.cast.length > 0
        ? richMeta.cast
        : selectedItem.cast
          ? selectedItem.cast
              .split(',')
              .map((n) => n.trim())
              .filter(Boolean)
              .slice(0, 8)
              .map((name) => ({ name }))
          : [];
    const trailerId = richMeta?.trailerYoutubeId || null;
    const runtimeText = richMeta?.runtimeMin
      ? richMeta.runtimeMin >= 60
        ? `${Math.floor(richMeta.runtimeMin / 60)}h ${richMeta.runtimeMin % 60}m`
        : `${richMeta.runtimeMin}m`
      : '';
    const savedProgress = progressByMediaId.get(selectedItem.id);
    const savedPct =
      savedProgress && savedProgress.durationSec > 0
        ? Math.min(100, Math.round((savedProgress.positionSec / savedProgress.durationSec) * 100))
        : 0;

    return (
      <div
        data-vod-cinema-details="true"
        className="flex-1 relative flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#050812]"
      >
        {/* Full-Bleed Blurred Cinema Backdrop + Gradient Scrim */}
        {heroBackdrop && (
          <img
            src={heroBackdrop}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover opacity-35 blur-md scale-105 pointer-events-none select-none"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#050812]/95 via-[#050812]/80 to-[#050812]/65 pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#050812] via-transparent to-[#050812]/70 pointer-events-none"
        />

        {/* Top Cinema Bar */}
        <div className="relative z-10 px-6 py-3.5 border-b border-white/10 flex items-center justify-between gap-4 shrink-0 backdrop-blur-md bg-black/25">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span
              className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider text-white"
              style={{ background: 'var(--accent-primary)' }}
            >
              {mode === 'vod' ? 'MOVIE' : 'SERIES'}
            </span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-300 font-medium truncate">
              {displayCategoryName}
            </span>
            {richMeta && (richMeta.source === 'tmdb' || richMeta.source === 'merged') && (
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 border border-emerald-400/40 text-emerald-200">
                TMDB
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-0.5 bg-black/40 p-0.5 rounded-lg border border-white/10 text-[11px]">
              {(['web', 'mpv', 'vlc'] as const).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => onChangePreferredPlayer(eng)}
                  className={`px-2 py-1 rounded-md uppercase font-semibold cursor-pointer ${
                    preferredPlayer === eng ? 'text-white' : 'text-slate-400 hover:text-white'
                  }`}
                  style={
                    preferredPlayer === eng ? { background: 'var(--accent-primary)' } : undefined
                  }
                >
                  {eng}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setViewState('browse')}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Grid (Esc)
            </button>
          </div>
        </div>

        {/* Full-Screen Scrollable Cinema Hero Body */}
        <div className="relative z-10 flex-1 overflow-y-auto vtx-scroll px-6 py-6">
          <div className="max-w-7xl mx-auto space-y-8">
            <div className="flex flex-col md:flex-row gap-7 items-start">
              {/* Left Poster + Resume Progress + Tech Strip */}
              <div className="w-52 lg:w-64 shrink-0 space-y-3">
                <div className="aspect-[2/3] rounded-2xl overflow-hidden border border-white/15 bg-slate-900 shadow-2xl">
                  {posterImg ? (
                    <img
                      src={posterImg}
                      alt={selectedItem.name}
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 p-4 text-center gap-2">
                      {mode === 'vod' ? (
                        <Film className="w-12 h-12 opacity-40" />
                      ) : (
                        <Clapperboard className="w-12 h-12 opacity-40" />
                      )}
                      <span className="text-xs font-medium text-slate-400">{selectedItem.name}</span>
                    </div>
                  )}
                </div>

                {mode === 'vod' && savedProgress && !savedProgress.completed && savedProgress.positionSec > 10 && (
                  <div className="p-3 rounded-xl border border-white/15 bg-black/50 backdrop-blur-md space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                      <span>Resume {formatTimeSec(savedProgress.positionSec)}</span>
                      {savedPct > 0 && <span className="text-blue-300 font-semibold">{savedPct}%</span>}
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${savedPct || 25}%`,
                          background: 'var(--accent-primary)',
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-slate-300">
                  {selectedItem.ext && (
                    <span className="px-2 py-0.5 rounded bg-white/10 uppercase">
                      {selectedItem.ext}
                    </span>
                  )}
                  {runtimeText && (
                    <span className="px-2 py-0.5 rounded bg-white/10">{runtimeText}</span>
                  )}
                  {mode === 'series' && loadedSeasons.length > 0 && (
                    <span className="px-2 py-0.5 rounded bg-white/10">
                      {loadedSeasons.length} {loadedSeasons.length === 1 ? 'Season' : 'Seasons'}
                    </span>
                  )}
                </div>
              </div>

              {/* Right Spacious Hero Metadata, Actions, Synopsis & Discovery Chips */}
              <div className="flex-1 min-w-0 space-y-5">
                <div className="space-y-1.5">
                  <h1 className="text-2xl lg:text-3xl font-bold text-white leading-tight drop-shadow">
                    {selectedItem.name}
                  </h1>
                  {richMeta?.tagline && (
                    <p className="text-sm italic text-slate-300/90">“{richMeta.tagline}”</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-300">
                  {displayYear && (
                    <span className="px-2 py-0.5 rounded-md bg-white/10 font-mono font-semibold">
                      {displayYear}
                    </span>
                  )}
                  {displayRating && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold">
                      <Star className="w-3.5 h-3.5 fill-amber-300" />
                      {displayRating}
                    </span>
                  )}
                  {runtimeText && (
                    <span className="inline-flex items-center gap-1 text-slate-300">
                      <Clock className="w-3.5 h-3.5 text-slate-400" /> {runtimeText}
                    </span>
                  )}
                  {loadingMeta && (
                    <span className="text-[11px] text-slate-400 animate-pulse">
                      Enriching details…
                    </span>
                  )}
                </div>

                {/* Clickable Genre Chips */}
                {displayGenres.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {displayGenres.slice(0, 6).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => {
                          setFavoritesOnly(false);
                          setDiscoveryFilter({ kind: 'genre', value: g });
                          setViewState('browse');
                          onShowToast?.(`Filtering by genre: ${g}`);
                        }}
                        title={`Find more "${g}" titles`}
                        className="px-3 py-1 rounded-full text-xs font-medium bg-white/10 hover:bg-purple-500/30 border border-white/15 hover:border-purple-400/60 text-slate-100 cursor-pointer transition-colors"
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                )}

                {/* Hero Action Toolbar */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {mode === 'vod' && (
                    <button
                      type="button"
                      onClick={() => handleLaunchVod(selectedItem)}
                      className="px-6 py-2.5 rounded-xl text-sm font-bold text-white inline-flex items-center gap-2 cursor-pointer shadow-xl hover:brightness-110 transition-all"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Play className="w-4 h-4 fill-white" />
                      {savedProgress && savedProgress.positionSec >= 15 && !savedProgress.completed
                        ? `Resume (${formatTimeSec(savedProgress.positionSec)})`
                        : preferredPlayer === 'web'
                          ? 'Play'
                          : `Play in ${preferredPlayer.toUpperCase()}`}
                    </button>
                  )}

                  {mode === 'series' && activeSeason?.episodes?.[0] && (
                    <button
                      type="button"
                      onClick={() => handleLaunchEpisode(selectedItem, activeSeason.episodes[0])}
                      className="px-6 py-2.5 rounded-xl text-sm font-bold text-white inline-flex items-center gap-2 cursor-pointer shadow-xl hover:brightness-110 transition-all"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Play className="w-4 h-4 fill-white" />
                      Play S{activeSeason.seasonNum}E{activeSeason.episodes[0].episodeNum}
                    </button>
                  )}

                  {trailerId && (
                    <button
                      type="button"
                      onClick={() => setTrailerOpen(true)}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-white inline-flex items-center gap-2 cursor-pointer"
                    >
                      <PlayCircle className="w-4 h-4 text-red-400" />
                      Watch Trailer
                    </button>
                  )}

                  {mode === 'vod' && onDownloadVod && (
                    <div className="inline-flex items-stretch rounded-xl border border-white/15 bg-white/10 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => onDownloadVod(selectedItem)}
                        className="px-4 py-2.5 text-xs font-semibold hover:bg-white/15 text-slate-100 inline-flex items-center gap-2 cursor-pointer"
                        title={
                          settings?.downloadsDir
                            ? `Download to: ${settings.downloadsDir}`
                            : 'Download to default Downloads\\VortixTV Downloads folder'
                        }
                      >
                        <Download className="w-4 h-4" />
                        Download Offline
                      </button>
                      {onBrowseDownloadsDir && (
                        <button
                          type="button"
                          data-vod-choose-folder-btn="true"
                          onClick={onBrowseDownloadsDir}
                          className="px-2.5 py-2.5 border-l border-white/15 hover:bg-white/15 text-slate-300 hover:text-white inline-flex items-center cursor-pointer"
                          title={
                            settings?.downloadsDir
                              ? `Save folder: ${settings.downloadsDir} — Click to change`
                              : 'Choose where to save VOD downloads…'
                          }
                          aria-label="Choose VOD download folder"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleFavorite(selectedItem)}
                    className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      favoriteIds.has(selectedItem.id)
                        ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                        : 'bg-white/10 hover:bg-white/20 border-white/15 text-slate-100'
                    }`}
                  >
                    <Star
                      className={`w-4 h-4 ${favoriteIds.has(selectedItem.id) ? 'fill-amber-300' : ''}`}
                    />
                    {favoriteIds.has(selectedItem.id) ? 'Favorited' : 'Favorite'}
                  </button>

                  {/* Built-in Offline Watchlist Toggle + Custom Lists Popover */}
                  {onToggleLocalListItem && (
                    <>
                      <button
                        type="button"
                        data-local-watchlist-btn="true"
                        onClick={() => onToggleLocalListItem(WATCHLIST_ID, selectedItem)}
                        className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          isItemInList(localLists, WATCHLIST_ID, selectedItem.id)
                            ? 'bg-blue-500/25 border-blue-400/60 text-blue-200'
                            : 'bg-white/10 hover:bg-white/20 border-white/15 text-slate-100'
                        }`}
                      >
                        <Bookmark
                          className={`w-4 h-4 ${
                            isItemInList(localLists, WATCHLIST_ID, selectedItem.id)
                              ? 'fill-blue-300'
                              : ''
                          }`}
                        />
                        {isItemInList(localLists, WATCHLIST_ID, selectedItem.id)
                          ? 'In Watchlist'
                          : 'Watchlist'}
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          data-custom-lists-btn="true"
                          onClick={() => setListsMenuOpen((v) => !v)}
                          className="px-3.5 py-2.5 rounded-xl text-xs font-semibold border border-white/15 bg-white/10 hover:bg-white/20 text-slate-100 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <ListPlus className="w-4 h-4" />
                          <span>Lists</span>
                        </button>
                        {listsMenuOpen && (
                          <div className="absolute left-0 top-12 z-30 w-64 rounded-2xl border vtx-panel-strong p-3 shadow-2xl space-y-2.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                                Save to List
                              </span>
                              <button
                                type="button"
                                onClick={() => setListsMenuOpen(false)}
                                className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                                aria-label="Close lists menu"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="max-h-40 overflow-y-auto vtx-scroll space-y-1">
                              {localLists.map((lst) => {
                                const inList = lst.items.some((it) => it.id === selectedItem.id);
                                return (
                                  <button
                                    key={lst.id}
                                    type="button"
                                    onClick={() => onToggleLocalListItem(lst.id, selectedItem)}
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                                      inList
                                        ? 'bg-white/15 text-white font-semibold'
                                        : 'bg-white/[0.04] hover:bg-white/10 text-slate-300'
                                    }`}
                                  >
                                    <span className="truncate">{lst.name}</span>
                                    <span className="inline-flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
                                      {lst.items.length}
                                      {inList && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                            {onCreateLocalList && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const clean = newListName.trim();
                                  if (!clean) return;
                                  onCreateLocalList(clean, selectedItem);
                                  setNewListName('');
                                }}
                                className="flex items-center gap-1.5 pt-2 border-t border-white/10"
                              >
                                <input
                                  type="text"
                                  value={newListName}
                                  onChange={(e) => setNewListName(e.target.value)}
                                  placeholder="New list name…"
                                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                                />
                                <button
                                  type="submit"
                                  disabled={!newListName.trim()}
                                  className="p-1.5 rounded-lg text-white disabled:opacity-40 cursor-pointer shrink-0"
                                  style={{ background: 'var(--accent-primary)' }}
                                  aria-label="Create custom list"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </form>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {settings.traktToken && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleTraktAction('watched')}
                        title="Mark Watched on Trakt"
                        className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCheck className="w-4 h-4" /> Watched
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTraktAction('watchlist')}
                        title="Add to Trakt Watchlist"
                        className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-blue-300 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <BookmarkPlus className="w-4 h-4" /> Trakt
                      </button>
                    </>
                  )}

                  {richMeta?.tmdbUrl && (
                    <button
                      type="button"
                      onClick={() => void getDesktopBridge()?.app.openExternal(richMeta.tmdbUrl!)}
                      className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-slate-200 cursor-pointer"
                      title="Open on TMDB"
                      aria-label="Open on TMDB"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Synopsis */}
                {displayOverview && (
                  <div className="space-y-1.5 max-w-3xl">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Synopsis
                    </div>
                    <p className="text-sm text-slate-200 leading-relaxed">{displayOverview}</p>
                  </div>
                )}

                {/* Clickable Director & Cast Discovery Chips */}
                <div className="space-y-3">
                  {displayDirector && (
                    <div className="flex items-center flex-wrap gap-2 text-xs">
                      <span className="text-slate-400 font-semibold uppercase text-[10px] tracking-wider">
                        Director
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setFavoritesOnly(false);
                          setDiscoveryFilter({ kind: 'director', value: displayDirector });
                          setViewState('browse');
                          onShowToast?.(`Filtering by director: ${displayDirector}`);
                        }}
                        title={`Find more titles directed by ${displayDirector}`}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-purple-500/30 border border-white/15 hover:border-purple-400/60 text-slate-100 cursor-pointer transition-colors"
                      >
                        {displayDirector}
                      </button>
                    </div>
                  )}

                  {displayCast.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        <Users className="w-3.5 h-3.5" /> Cast (Click to Discover)
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {displayCast.map((actor) => (
                          <button
                            key={actor.name}
                            type="button"
                            onClick={() => {
                              setFavoritesOnly(false);
                              setDiscoveryFilter({ kind: 'cast', value: actor.name });
                              setViewState('browse');
                              onShowToast?.(`Filtering by cast: ${actor.name}`);
                            }}
                            title={
                              actor.character
                                ? `${actor.name} as ${actor.character} — click to discover`
                                : `Find more titles with ${actor.name}`
                            }
                            className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-purple-500/30 border border-white/15 hover:border-purple-400/60 text-xs text-slate-100 cursor-pointer transition-colors"
                          >
                            {actor.profileUrl && (
                              <img
                                src={actor.profileUrl}
                                alt=""
                                loading="lazy"
                                className="w-5 h-5 rounded-full object-cover shrink-0"
                              />
                            )}
                            <span>{actor.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Inline Full-Width Series Seasons & Episodes Section */}
            {mode === 'series' && (
              <section className="space-y-3 pt-4 border-t border-white/10">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                      Seasons &amp; Episodes
                    </h2>
                    {onDownloadEpisode && onBrowseDownloadsDir && (
                      <button
                        type="button"
                        data-series-choose-folder-btn="true"
                        onClick={onBrowseDownloadsDir}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white cursor-pointer"
                        title={
                          settings?.downloadsDir
                            ? `Episode download folder: ${settings.downloadsDir}`
                            : 'Choose where downloaded episodes are saved'
                        }
                      >
                        <FolderOpen className="w-3 h-3" />
                        <span className="max-w-[200px] truncate">
                          {settings?.downloadsDir ? settings.downloadsDir : 'Save Folder…'}
                        </span>
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto vtx-scroll">
                    {loadingDetail ? (
                      <span className="text-xs text-slate-400">Loading seasons…</span>
                    ) : loadedSeasons.length === 0 ? (
                      <span className="text-xs text-slate-400">No seasons available</span>
                    ) : (
                      loadedSeasons.map((s) => {
                        const prog = getSeasonProgressSummary(s, progressByMediaId);
                        return (
                          <button
                            key={s.seasonNum}
                            type="button"
                            onClick={() => setSelectedSeasonNum(s.seasonNum)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                              s.seasonNum === selectedSeasonNum
                                ? 'text-white shadow'
                                : 'bg-white/5 text-slate-300 hover:bg-white/15'
                            }`}
                            style={
                              s.seasonNum === selectedSeasonNum
                                ? { background: 'var(--accent-primary)' }
                                : undefined
                            }
                          >
                            <span>{s.name}</span>
                            {prog.watched > 0 && (
                              <span
                                className={`text-[10px] px-1 rounded ${
                                  prog.allWatched
                                    ? 'bg-emerald-500/30 text-emerald-200'
                                    : 'bg-black/30 text-slate-200'
                                }`}
                              >
                                {prog.watched}/{prog.total}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {(activeSeason?.episodes || []).map((ep) => {
                    const savedEp = progressByMediaId.get(ep.id);
                    const isLastSelected = selectedEpisodeId === ep.id;
                    return (
                      <div
                        key={ep.id}
                        className={`rounded-xl border transition-colors flex items-center gap-1 ${
                          isLastSelected
                            ? 'text-white'
                            : 'border-white/10 bg-white/5 hover:bg-white/10 text-slate-200'
                        }`}
                        style={
                          isLastSelected
                            ? {
                                background: 'var(--accent-surface)',
                                borderColor: 'var(--accent-border)',
                              }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          onClick={() => handleLaunchEpisode(selectedItem, ep)}
                          className="flex-1 min-w-0 text-left p-3 cursor-pointer space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold truncate">
                              E{ep.episodeNum} · {ep.title}
                            </span>
                            {savedEp?.completed ? (
                              <span className="text-[10px] text-emerald-400 font-semibold shrink-0">
                                Watched
                              </span>
                            ) : savedEp && savedEp.positionSec > 10 ? (
                              <span className="text-[10px] text-blue-300 font-mono shrink-0">
                                {formatTimeSec(savedEp.positionSec)}
                              </span>
                            ) : null}
                          </div>
                          {ep.plot && (
                            <p className="text-[11px] text-slate-400 line-clamp-2">{ep.plot}</p>
                          )}
                        </button>
                        {onDownloadEpisode && (
                          <button
                            type="button"
                            onClick={() => onDownloadEpisode(selectedItem, ep)}
                            title={`Download E${ep.episodeNum} for Offline Playback`}
                            aria-label={`Download episode ${ep.episodeNum}`}
                            className="mr-2 p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Full-Width Horizontal "MORE LIKE THIS" Poster Shelf (6+ large posters visible) */}
            {similarItems.length > 0 && (
              <section className="space-y-3 pt-4 border-t border-white/10">
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-blue-300" /> More Like This
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {similarItems.length} titles
                  </span>
                </div>
                <div className="flex gap-3.5 overflow-x-auto vtx-scroll pb-2">
                  {similarItems.map((sim) => (
                    <button
                      key={sim.id}
                      type="button"
                      onClick={() => setSelectedItem(sim)}
                      className="w-36 lg:w-40 shrink-0 text-left rounded-xl overflow-hidden border border-white/10 hover:border-blue-400/70 bg-white/5 transition-all cursor-pointer group shadow-lg"
                      title={sim.name}
                    >
                      <div className="aspect-[2/3] bg-slate-900 overflow-hidden relative">
                        {sim.poster ? (
                          <img
                            src={sim.poster}
                            alt=""
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-600">
                            {mode === 'vod' ? (
                              <Film className="w-7 h-7" />
                            ) : (
                              <Clapperboard className="w-7 h-7" />
                            )}
                          </div>
                        )}
                        {formatRatingBadge(sim.rating) && (
                          <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-amber-300 inline-flex items-center gap-0.5">
                            <Star className="w-2.5 h-2.5 fill-amber-300" />
                            {formatRatingBadge(sim.rating)}
                          </span>
                        )}
                      </div>
                      <div className="p-2">
                        <div className="text-xs font-medium text-slate-100 truncate">
                          {sim.name}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">
                          {sim.year || sim.categoryName || ''}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>

        <TrailerModal
          open={trailerOpen}
          youtubeId={trailerId}
          title={selectedItem.name}
          onClose={() => setTrailerOpen(false)}
        />

        <ResumePromptModal
          target={resumePrompt?.target || null}
          onResume={() => resumePrompt?.onConfirmResume()}
          onStartOver={() => resumePrompt?.onConfirmRestart()}
          onCancel={() => setResumePrompt(null)}
        />
      </div>
    );
  }

  // Browse State
  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* Top Filter & Player Switcher Bar */}
      <div className="px-4 py-2.5 border-b border-white/10 vtx-panel flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-1 min-w-[260px]">
          <select
            value={selectedCategoryId}
            onChange={(e) => {
              const nextCatId = e.target.value;
              if (nextCatId !== '*' && lockedCatIdSet.has(nextCatId)) {
                onRequestParentalUnlock(() => {
                  setFavoritesOnly(false);
                  onQueryChange({ categoryId: nextCatId, query: searchQuery, sortBy, page: 0 });
                });
                return;
              }
              setFavoritesOnly(false);
              onQueryChange({ categoryId: nextCatId, query: searchQuery, sortBy, page: 0 });
            }}
            aria-label="Category"
            className="max-w-[220px] px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white"
          >
            <option value="*" className="bg-slate-900">
              All {mode === 'vod' ? 'Movies' : 'Series'} ({totalItemCount.toLocaleString()})
            </option>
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
              className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Quick Clean</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveListFilterId('');
              setFavoritesOnly((v) => !v);
            }}
            aria-pressed={favoritesOnly}
            className={`px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
              favoritesOnly
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300 font-semibold'
                : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-amber-300' : ''}`} />
            <span>Favorites{favoriteItems.length > 0 ? ` (${favoriteItems.length})` : ''}</span>
          </button>

          {localLists.length > 0 && (
            <select
              value={activeListFilterId}
              onChange={(e) => {
                setFavoritesOnly(false);
                setActiveListFilterId(e.target.value);
              }}
              aria-label="Filter by Watchlist or Custom List"
              className="max-w-[175px] px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-slate-200 cursor-pointer"
            >
              <option value="" className="bg-slate-900">
                My Lists…
              </option>
              {localLists.map((lst) => {
                const count = lst.items.filter((it) => it.kind === mode).length;
                return (
                  <option key={lst.id} value={lst.id} className="bg-slate-900">
                    {lst.name} ({count})
                  </option>
                );
              })}
            </select>
          )}

          {discoveryFilter && (
            <button
              type="button"
              onClick={() => {
                setDiscoveryFilter(null);
                setDiscoveryResults(null);
              }}
              className="px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer bg-purple-500/20 border-purple-400/50 text-purple-200 font-semibold"
              title="Clear discovery filter"
            >
              <Sparkles className="w-3 h-3" />
              <span className="capitalize">{discoveryFilter.kind}:</span>
              <span className="max-w-[140px] truncate">{discoveryFilter.value}</span>
              <X className="w-3 h-3" />
            </button>
          )}

          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                onQueryChange({
                  categoryId: selectedCategoryId,
                  query: e.target.value,
                  sortBy,
                  page: 0,
                });
              }}
              placeholder={`Search ${totalItemCount.toLocaleString()} ${mode === 'vod' ? 'movies' : 'series'}…`}
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) =>
              onQueryChange({
                categoryId: selectedCategoryId,
                query: searchQuery,
                sortBy: e.target.value as 'default' | 'name' | 'rating',
                page: 0,
              })
            }
            aria-label="Sort order"
            className="px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-slate-200"
          >
            <option value="default" className="bg-slate-900">
              Default Order
            </option>
            <option value="name" className="bg-slate-900">
              A–Z Title
            </option>
            <option value="rating" className="bg-slate-900">
              Highest Rated
            </option>
          </select>
        </div>

        <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
          <span className="px-2 text-[11px] text-slate-400">Player:</span>
          {(['web', 'mpv', 'vlc'] as const).map((eng) => (
            <button
              key={eng}
              type="button"
              onClick={() => onChangePreferredPlayer(eng)}
              className={`px-2 py-0.5 rounded-md uppercase text-[11px] font-semibold cursor-pointer ${
                preferredPlayer === eng ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
              style={preferredPlayer === eng ? { background: 'var(--accent-primary)' } : undefined}
            >
              {eng}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Main Browse Scroll Area */}
        <div className="flex-1 overflow-y-auto vtx-scroll p-4 space-y-5">
          {/* Continue Watching Rail */}
          {continueWatching.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Continue Watching
              </h2>
              <div className="flex gap-3 overflow-x-auto vtx-scroll pb-1">
                {continueWatching.map(({ item, record }) => {
                  const pct =
                    record.durationSec > 0
                      ? Math.min(100, (record.positionSec / record.durationSec) * 100)
                      : 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleLaunchVod(item, record.positionSec)}
                      className="w-48 shrink-0 rounded-xl border border-white/10 vtx-panel-elevated p-2.5 text-left hover:border-white/25 transition-colors cursor-pointer space-y-1.5"
                    >
                      <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-400">
                        Resume at {formatTimeSec(record.positionSec)}
                      </div>
                      <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full"
                          style={{ width: `${pct}%`, background: 'var(--accent-primary)' }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Poster Grid */}
          {pageItems.length === 0 ? (
            <div className="py-20 text-center text-xs text-slate-400 space-y-2">
              {mode === 'vod' ? (
                <Film className="w-10 h-10 mx-auto opacity-30" />
              ) : (
                <Clapperboard className="w-10 h-10 mx-auto opacity-30" />
              )}
              <p>No {mode === 'vod' ? 'movies' : 'series'} found.</p>
            </div>
          ) : (
            <div
              className={
                settings.posterDensity === 'compact'
                  ? 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 xl:grid-cols-8 gap-3'
                  : settings.posterDensity === 'large'
                    ? 'grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4'
                    : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-3.5'
              }
            >
              {pageItems.map((item) => {
                const isSelected = selectedItem?.id === item.id;
                const isFav = favoriteIds.has(item.id);
                const isLocked = isItemLocked(item, settings, parentalUnlocked, lockedCatIdSet);
                const saved = progressByMediaId.get(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      const openDetails = () => {
                        setSelectedItem(item);
                        setViewState('details');
                      };
                      if (isLocked) {
                        onRequestParentalUnlock(openDetails);
                        return;
                      }
                      openDetails();
                    }}
                    onDoubleClick={() => {
                      if (mode === 'vod') {
                        if (isLocked) {
                          onRequestParentalUnlock(() => handleLaunchVod(item));
                        } else {
                          handleLaunchVod(item);
                        }
                      }
                    }}
                    className={`group rounded-xl overflow-hidden border text-left transition-all cursor-pointer vtx-panel ${
                      isSelected ? 'ring-2' : 'border-white/10 hover:border-white/25'
                    }`}
                    style={
                      isSelected
                        ? {
                            borderColor: 'var(--accent-border)',
                            boxShadow: '0 0 0 1px var(--accent-primary)',
                          }
                        : undefined
                    }
                  >
                    <div className="aspect-[2/3] bg-slate-900/90 relative overflow-hidden">
                      {item.poster ? (
                        <img
                          src={item.poster}
                          alt=""
                          loading="lazy"
                          className={`w-full h-full object-cover group-hover:scale-105 transition-transform duration-200 ${
                            isLocked ? 'blur-md opacity-45' : ''
                          }`}
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-600">
                          {mode === 'vod' ? (
                            <Film className="w-8 h-8" />
                          ) : (
                            <Clapperboard className="w-8 h-8" />
                          )}
                        </div>
                      )}
                      {isLocked && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                          <Lock className="w-7 h-7 text-amber-300" />
                        </div>
                      )}
                      {isFav && (
                        <span className="absolute top-1.5 left-1.5 p-1 rounded-md bg-black/75 text-amber-400">
                          <Star className="w-3 h-3 fill-amber-400" />
                        </span>
                      )}
                      {formatRatingBadge(item.rating) && (
                        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-amber-300 inline-flex items-center gap-0.5">
                          <Star className="w-2.5 h-2.5 fill-amber-300" />
                          {formatRatingBadge(item.rating)}
                        </span>
                      )}
                      {saved && !saved.completed && saved.durationSec > 0 && (
                        <div className="absolute bottom-0 inset-x-0 h-1 bg-black/60">
                          <div
                            className="h-full"
                            style={{
                              width: `${Math.min(100, (saved.positionSec / saved.durationSec) * 100)}%`,
                              background: 'var(--accent-primary)',
                            }}
                          />
                        </div>
                      )}
                      {settings.showPosterTitles === false && (
                        <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/95 via-black/75 to-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">
                          <div className="text-xs font-semibold text-white truncate">{item.name}</div>
                          <div className="text-[10px] text-slate-300 truncate mt-0.5">
                            {item.year || item.categoryName || ''}
                          </div>
                        </div>
                      )}
                    </div>
                    {settings.showPosterTitles !== false && (
                      <div className="p-2">
                        <div className="text-xs font-medium text-white truncate">{item.name}</div>
                        <div className="text-[10px] text-slate-400 truncate mt-0.5">
                          {item.year || item.categoryName || ''}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={safePage <= 0}
                onClick={() =>
                  onQueryChange({
                    categoryId: selectedCategoryId,
                    query: searchQuery,
                    sortBy,
                    page: Math.max(0, safePage - 1),
                  })
                }
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs text-slate-300">
                Page {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() =>
                  onQueryChange({
                    categoryId: selectedCategoryId,
                    query: searchQuery,
                    sortBy,
                    page: Math.min(totalPages - 1, safePage + 1),
                  })
                }
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

      </div>

      <ResumePromptModal
        target={resumePrompt?.target || null}
        onResume={() => resumePrompt?.onConfirmResume()}
        onStartOver={() => resumePrompt?.onConfirmRestart()}
        onCancel={() => setResumePrompt(null)}
      />
    </div>
  );
};
