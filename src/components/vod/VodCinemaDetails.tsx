import React, { useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkPlus,
  Check,
  CheckCheck,
  Clapperboard,
  Clock,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  ListPlus,
  Play,
  PlayCircle,
  Plus,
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
} from '../../shared/types/media';
import type { ExternalPlayerKind, PlaybackProgressRecord } from '../../shared/types/playback';
import type { AppSettings } from '../../shared/types/profile';
import { formatRatingBadge, formatTimeSec, getDesktopBridge } from '../../core/desktopBridge';
import { getSeasonProgressSummary, type DiscoveryFilter } from '../../core/cinemaHelpers';
import { isItemInList, WATCHLIST_ID, type LocalMediaList } from '../../core/watchlistStore';
import { ResumePromptModal, type ResumePromptTarget } from '../ResumePromptModal';
import { TrailerModal } from '../TrailerModal';

interface VodCinemaDetailsProps {
  mode: 'vod' | 'series';
  selectedItem: CatalogItem;
  categories: CatalogCategory[];
  richMeta: RichMediaMetadata | null;
  loadingMeta: boolean;
  loadingDetail: boolean;
  loadedSeasons: SeriesSeason[];
  activeSeason: SeriesSeason | undefined;
  selectedSeasonNum: number;
  selectedEpisodeId: string;
  similarItems: CatalogItem[];
  progressByMediaId: Map<string, PlaybackProgressRecord>;
  settings: AppSettings;
  preferredPlayer: 'web' | ExternalPlayerKind;
  favoriteIds: Set<string>;
  localLists: LocalMediaList[];
  resumePrompt: {
    target: ResumePromptTarget;
    onConfirmResume: () => void;
    onConfirmRestart: () => void;
  } | null;
  onDismissResumePrompt: () => void;
  onBackToGrid: () => void;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onSelectSimilar: (item: CatalogItem) => void;
  onSelectSeasonNum: (num: number) => void;
  onLaunchVod: (item: CatalogItem) => void;
  onLaunchEpisode: (series: CatalogItem, ep: SeriesEpisode) => void;
  onToggleFavorite: (item: CatalogItem) => void;
  onToggleLocalListItem?: (listId: string, item: CatalogItem) => void;
  onCreateLocalList?: (name: string, initialItem?: CatalogItem) => void;
  onTraktAction: (kind: 'watched' | 'watchlist') => Promise<void>;
  onApplyDiscoveryFilter: (filter: DiscoveryFilter, toastMsg: string) => void;
  onDownloadVod?: (item: CatalogItem) => void;
  onDownloadEpisode?: (series: CatalogItem, ep: SeriesEpisode) => void;
  onDownloadSeason?: (series: CatalogItem, season: SeriesSeason) => void;
  onBrowseDownloadsDir?: () => void;
}

export const VodCinemaDetails: React.FC<VodCinemaDetailsProps> = ({
  mode,
  selectedItem,
  categories,
  richMeta,
  loadingMeta,
  loadingDetail,
  loadedSeasons,
  activeSeason,
  selectedSeasonNum,
  selectedEpisodeId,
  similarItems,
  progressByMediaId,
  settings,
  preferredPlayer,
  favoriteIds,
  localLists,
  resumePrompt,
  onDismissResumePrompt,
  onBackToGrid,
  onChangePreferredPlayer,
  onSelectSimilar,
  onSelectSeasonNum,
  onLaunchVod,
  onLaunchEpisode,
  onToggleFavorite,
  onToggleLocalListItem,
  onCreateLocalList,
  onTraktAction,
  onApplyDiscoveryFilter,
  onDownloadVod,
  onDownloadEpisode,
  onDownloadSeason,
  onBrowseDownloadsDir,
}) => {
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [listsMenuOpen, setListsMenuOpen] = useState(false);
  const [newListName, setNewListName] = useState('');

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
          <span className="text-slate-300 font-medium truncate">{displayCategoryName}</span>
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
                style={preferredPlayer === eng ? { background: 'var(--accent-primary)' } : undefined}
              >
                {eng}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onBackToGrid}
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

              {mode === 'vod' &&
                savedProgress &&
                !savedProgress.completed &&
                savedProgress.positionSec > 10 && (
                  <div className="p-3 rounded-xl border border-white/15 bg-black/50 backdrop-blur-md space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                      <span>Resume {formatTimeSec(savedProgress.positionSec)}</span>
                      {savedPct > 0 && (
                        <span className="text-blue-300 font-semibold">{savedPct}%</span>
                      )}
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

            {/* Right Hero Metadata, Actions, Synopsis & Discovery Chips */}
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

              {displayGenres.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {displayGenres.slice(0, 6).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() =>
                        onApplyDiscoveryFilter({ kind: 'genre', value: g }, `Filtering by genre: ${g}`)
                      }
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
                    onClick={() => onLaunchVod(selectedItem)}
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
                    onClick={() => onLaunchEpisode(selectedItem, activeSeason.episodes[0])}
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
                      onClick={() => void onTraktAction('watched')}
                      title="Mark Watched on Trakt"
                      className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCheck className="w-4 h-4" /> Watched
                    </button>
                    <button
                      type="button"
                      onClick={() => void onTraktAction('watchlist')}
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

              {displayOverview && (
                <div className="space-y-1.5 max-w-3xl">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Synopsis
                  </div>
                  <p className="text-sm text-slate-200 leading-relaxed">{displayOverview}</p>
                </div>
              )}

              <div className="space-y-3">
                {displayDirector && (
                  <div className="flex items-center flex-wrap gap-2 text-xs">
                    <span className="text-slate-400 font-semibold uppercase text-[10px] tracking-wider">
                      Director
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onApplyDiscoveryFilter(
                          { kind: 'director', value: displayDirector },
                          `Filtering by director: ${displayDirector}`
                        )
                      }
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
                          onClick={() =>
                            onApplyDiscoveryFilter(
                              { kind: 'cast', value: actor.name },
                              `Filtering by cast: ${actor.name}`
                            )
                          }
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
                  {activeSeason && activeSeason.episodes.length > 0 && (onDownloadSeason || onDownloadEpisode) && (
                    <button
                      type="button"
                      data-download-full-season-btn="true"
                      onClick={() => {
                        if (onDownloadSeason) {
                          onDownloadSeason(selectedItem, activeSeason);
                        } else if (onDownloadEpisode) {
                          for (const ep of activeSeason.episodes) {
                            onDownloadEpisode(selectedItem, ep);
                          }
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-white cursor-pointer"
                      title={`Queue all ${activeSeason.episodes.length} episodes in ${activeSeason.name} for offline download`}
                    >
                      <Download className="w-3 h-3" />
                      Download Full {activeSeason.name} ({activeSeason.episodes.length})
                    </button>
                  )}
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
                          onClick={() => onSelectSeasonNum(s.seasonNum)}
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
                        onClick={() => onLaunchEpisode(selectedItem, ep)}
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

          {/* Horizontal "More Like This" Shelf */}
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
                    onClick={() => onSelectSimilar(sim)}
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
                      <div className="text-xs font-medium text-slate-100 truncate">{sim.name}</div>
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
        onCancel={onDismissResumePrompt}
      />
    </div>
  );
};
