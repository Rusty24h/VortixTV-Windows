import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CatalogCategory,
  CatalogItem,
  RichMediaMetadata,
  SeriesEpisode,
  SeriesSeason,
} from '../shared/types/media';
import type { ExternalPlayerKind, PlaybackProgressRecord } from '../shared/types/playback';
import type { AppSettings, PortalProfile, WatchHistoryEntry } from '../shared/types/profile';
import {
  getDesktopBridge,
  isCategoryLocked,
  isItemLocked,
  type ActivePlaybackMedia,
} from '../core/desktopBridge';
import { applyCategoryCuration, getCategoryPrefs } from '../core/catalogManager';
import type { LocalMediaList } from '../core/watchlistStore';
import {
  findSimilarCatalogItems,
  matchesDiscoveryFilter,
  shouldOfferResumePrompt,
  type DiscoveryFilter,
} from '../core/cinemaHelpers';
import type { ResumePromptTarget } from './ResumePromptModal';
import { VodCatalogGrid } from './vod/VodCatalogGrid';
import { VodCinemaDetails } from './vod/VodCinemaDetails';
import { VodWatchTheater } from './vod/VodWatchTheater';

export interface VodSeriesBrowserProps {
  mode: 'vod' | 'series';
  profile: PortalProfile | null;
  settings: AppSettings;
  parentalUnlocked: boolean;
  onRequestParentalUnlock: (afterUnlock?: () => void, targetName?: string) => void;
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
  onDownloadSeason?: (series: CatalogItem, season: SeriesSeason) => void;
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
  onDownloadSeason,
  onBrowseDownloadsDir,
  catalogPrefsRev = 0,
  onOpenQuickClean,
}) => {
  const [viewState, setViewState] = useState<'browse' | 'details' | 'watch'>('browse');
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(1);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string>('');
  const [loadedSeasons, setLoadedSeasons] = useState<SeriesSeason[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [richMeta, setRichMeta] = useState<RichMediaMetadata | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [activeListFilterId, setActiveListFilterId] = useState<string>('');
  const [discoveryFilter, setDiscoveryFilter] = useState<DiscoveryFilter | null>(null);
  const [discoveryResults, setDiscoveryResults] = useState<CatalogItem[] | null>(null);
  const [similarPool, setSimilarPool] = useState<CatalogItem[]>([]);
  const [resumePrompt, setResumePrompt] = useState<{
    target: ResumePromptTarget;
    onConfirmResume: () => void;
    onConfirmRestart: () => void;
  } | null>(null);
  const lastConsumedNonceRef = useRef<number>(0);

  useEffect(() => {
    setViewState('browse');
    setSelectedItem(null);
    setLoadedSeasons([]);
    setRichMeta(null);
    setActiveListFilterId('');
    setDiscoveryFilter(null);
    setDiscoveryResults(null);
    setResumePrompt(null);
  }, [mode, profile?.id]);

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

  const lastExitNonceRef = useRef(exitWatchNonce);
  useEffect(() => {
    if (exitWatchNonce !== lastExitNonceRef.current) {
      lastExitNonceRef.current = exitWatchNonce;
      if (viewState === 'watch') {
        setViewState(selectedItem ? 'details' : 'browse');
      }
    }
  }, [exitWatchNonce, viewState, selectedItem]);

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
  const pinnedCatIdSet = useMemo(() => new Set(catPrefs.pinnedCategoryIds), [catPrefs.pinnedCategoryIds]);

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

  const activeSeason =
    loadedSeasons.find((s) => s.seasonNum === selectedSeasonNum) || loadedSeasons[0];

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
          poster:
            (series.id === selectedItem?.id ? richMeta?.posterUrl : undefined) || series.poster,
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

  if (viewState === 'watch') {
    return (
      <VodWatchTheater
        mode={mode}
        selectedItem={selectedItem}
        loadedSeasons={loadedSeasons}
        activeSeason={activeSeason}
        selectedSeasonNum={selectedSeasonNum}
        selectedEpisodeId={selectedEpisodeId}
        activeMedia={activeMedia}
        preferredPlayer={preferredPlayer}
        videoStage={videoStage}
        onBack={() => {
          setViewState(selectedItem ? 'details' : 'browse');
          onExitWatch?.();
        }}
        onChangePreferredPlayer={onChangePreferredPlayer}
        onSelectSeasonNum={setSelectedSeasonNum}
        onPlayVod={(item, resumeSec, eng) => onPlayVod(item, resumeSec, eng)}
        onPlayEpisode={(series, ep, resumeSec, eng) => onPlayEpisode(series, ep, resumeSec, eng)}
        onLaunchEpisode={(series, ep) => handleLaunchEpisode(series, ep, true)}
      />
    );
  }

  if (viewState === 'details' && selectedItem) {
    return (
      <VodCinemaDetails
        mode={mode}
        selectedItem={selectedItem}
        categories={categories}
        richMeta={richMeta}
        loadingMeta={loadingMeta}
        loadingDetail={loadingDetail}
        loadedSeasons={loadedSeasons}
        activeSeason={activeSeason}
        selectedSeasonNum={selectedSeasonNum}
        selectedEpisodeId={selectedEpisodeId}
        similarItems={similarItems}
        progressByMediaId={progressByMediaId}
        settings={settings}
        preferredPlayer={preferredPlayer}
        favoriteIds={favoriteIds}
        localLists={localLists}
        resumePrompt={resumePrompt}
        onDismissResumePrompt={() => setResumePrompt(null)}
        onBackToGrid={() => setViewState('browse')}
        onChangePreferredPlayer={onChangePreferredPlayer}
        onSelectSimilar={(sim) => setSelectedItem(sim)}
        onSelectSeasonNum={setSelectedSeasonNum}
        onLaunchVod={(item) => handleLaunchVod(item)}
        onLaunchEpisode={(series, ep) => handleLaunchEpisode(series, ep)}
        onToggleFavorite={onToggleFavorite}
        onToggleLocalListItem={onToggleLocalListItem}
        onCreateLocalList={onCreateLocalList}
        onTraktAction={handleTraktAction}
        onApplyDiscoveryFilter={(filter, toastMsg) => {
          setFavoritesOnly(false);
          setDiscoveryFilter(filter);
          setViewState('browse');
          onShowToast?.(toastMsg);
        }}
        onDownloadVod={onDownloadVod}
        onDownloadEpisode={onDownloadEpisode}
        onDownloadSeason={onDownloadSeason}
        onBrowseDownloadsDir={onBrowseDownloadsDir}
      />
    );
  }

  return (
    <VodCatalogGrid
      mode={mode}
      settings={settings}
      parentalUnlocked={parentalUnlocked}
      lockedCatIdSet={lockedCatIdSet}
      pinnedCatIdSet={pinnedCatIdSet}
      visibleCategories={visibleCategories}
      selectedCategoryId={selectedCategoryId}
      searchQuery={searchQuery}
      sortBy={sortBy}
      totalItemCount={totalItemCount}
      favoritesOnly={favoritesOnly}
      favoriteIds={favoriteIds}
      favoriteItemsCount={favoriteItems.length}
      localLists={localLists}
      activeListFilterId={activeListFilterId}
      discoveryFilter={discoveryFilter}
      preferredPlayer={preferredPlayer}
      continueWatching={continueWatching}
      pageItems={pageItems}
      selectedItemId={selectedItem?.id || null}
      progressByMediaId={progressByMediaId}
      safePage={safePage}
      totalPages={totalPages}
      resumePrompt={resumePrompt}
      onDismissResumePrompt={() => setResumePrompt(null)}
      onRequestParentalUnlock={onRequestParentalUnlock}
      onQueryChange={onQueryChange}
      onSetFavoritesOnly={setFavoritesOnly}
      onSetActiveListFilterId={setActiveListFilterId}
      onClearDiscoveryFilter={() => {
        setDiscoveryFilter(null);
        setDiscoveryResults(null);
      }}
      onChangePreferredPlayer={onChangePreferredPlayer}
      onOpenQuickClean={onOpenQuickClean}
      onOpenItemDetails={(item) => {
        setSelectedItem(item);
        setViewState('details');
      }}
      onLaunchVod={handleLaunchVod}
    />
  );
};

export default VodSeriesBrowser;
