import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  Filter,
  Lock,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type { CatalogCategory, CatalogItem } from '../../shared/types/media';
import type { ExternalPlayerKind, PlaybackProgressRecord } from '../../shared/types/playback';
import type { AppSettings } from '../../shared/types/profile';
import { formatRatingBadge, formatTimeSec, isItemLocked } from '../../core/desktopBridge';
import type { DiscoveryFilter } from '../../core/cinemaHelpers';
import type { LocalMediaList } from '../../core/watchlistStore';
import { ResumePromptModal, type ResumePromptTarget } from '../ResumePromptModal';

interface VodCatalogGridProps {
  mode: 'vod' | 'series';
  settings: AppSettings;
  parentalUnlocked: boolean;
  lockedCatIdSet: Set<string>;
  pinnedCatIdSet: Set<string>;
  visibleCategories: CatalogCategory[];
  selectedCategoryId: string;
  searchQuery: string;
  sortBy: 'default' | 'name' | 'rating';
  totalItemCount: number;
  favoritesOnly: boolean;
  favoriteIds: Set<string>;
  favoriteItemsCount: number;
  localLists: LocalMediaList[];
  activeListFilterId: string;
  discoveryFilter: DiscoveryFilter | null;
  preferredPlayer: 'web' | ExternalPlayerKind;
  continueWatching: Array<{ item: CatalogItem; record: PlaybackProgressRecord }>;
  pageItems: CatalogItem[];
  selectedItemId: string | null;
  progressByMediaId: Map<string, PlaybackProgressRecord>;
  safePage: number;
  totalPages: number;
  resumePrompt: {
    target: ResumePromptTarget;
    onConfirmResume: () => void;
    onConfirmRestart: () => void;
  } | null;
  onDismissResumePrompt: () => void;
  onRequestParentalUnlock: (afterUnlock?: () => void, targetName?: string) => void;
  onQueryChange: (next: {
    categoryId: string;
    query: string;
    sortBy: 'default' | 'name' | 'rating';
    page: number;
  }) => void;
  onSetFavoritesOnly: (next: boolean | ((prev: boolean) => boolean)) => void;
  onSetActiveListFilterId: (id: string) => void;
  onClearDiscoveryFilter: () => void;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onOpenQuickClean?: () => void;
  onOpenItemDetails: (item: CatalogItem) => void;
  onLaunchVod: (item: CatalogItem, resumeSec?: number) => void;
}

export const VodCatalogGrid: React.FC<VodCatalogGridProps> = ({
  mode,
  settings,
  parentalUnlocked,
  lockedCatIdSet,
  pinnedCatIdSet,
  visibleCategories,
  selectedCategoryId,
  searchQuery,
  sortBy,
  totalItemCount,
  favoritesOnly,
  favoriteIds,
  favoriteItemsCount,
  localLists,
  activeListFilterId,
  discoveryFilter,
  preferredPlayer,
  continueWatching,
  pageItems,
  selectedItemId,
  progressByMediaId,
  safePage,
  totalPages,
  resumePrompt,
  onDismissResumePrompt,
  onRequestParentalUnlock,
  onQueryChange,
  onSetFavoritesOnly,
  onSetActiveListFilterId,
  onClearDiscoveryFilter,
  onChangePreferredPlayer,
  onOpenQuickClean,
  onOpenItemDetails,
  onLaunchVod,
}) => (
  <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
    {/* Top Filter & Player Switcher Bar */}
    <div className="px-4 py-2.5 border-b border-white/10 vtx-panel flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center gap-2 flex-1 min-w-[260px]">
        <select
          value={selectedCategoryId}
          onChange={(e) => {
            const nextCatId = e.target.value;
            if (nextCatId !== '*' && lockedCatIdSet.has(nextCatId)) {
              const lockedCat = visibleCategories.find((c) => c.id === nextCatId);
              e.currentTarget.blur();
              setTimeout(() => {
                onRequestParentalUnlock(() => {
                  onSetFavoritesOnly(false);
                  onQueryChange({ categoryId: nextCatId, query: searchQuery, sortBy, page: 0 });
                }, lockedCat?.name);
              }, 25);
              return;
            }
            onSetFavoritesOnly(false);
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
            onSetActiveListFilterId('');
            onSetFavoritesOnly((v) => !v);
          }}
          aria-pressed={favoritesOnly}
          className={`px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
            favoritesOnly
              ? 'bg-amber-500/20 border-amber-400/50 text-amber-300 font-semibold'
              : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-amber-300' : ''}`} />
          <span>Favorites{favoriteItemsCount > 0 ? ` (${favoriteItemsCount})` : ''}</span>
        </button>

        {localLists.length > 0 && (
          <select
            value={activeListFilterId}
            onChange={(e) => {
              onSetFavoritesOnly(false);
              onSetActiveListFilterId(e.target.value);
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
            onClick={onClearDiscoveryFilter}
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
            onChange={(e) =>
              onQueryChange({
                categoryId: selectedCategoryId,
                query: e.target.value,
                sortBy,
                page: 0,
              })
            }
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
      <div className="flex-1 overflow-y-auto vtx-scroll p-4 space-y-5">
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
                    onClick={() => onLaunchVod(item, record.positionSec)}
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
              const isSelected = selectedItemId === item.id;
              const isFav = favoriteIds.has(item.id);
              const isLocked = isItemLocked(item, settings, parentalUnlocked, lockedCatIdSet);
              const saved = progressByMediaId.get(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (isLocked) {
                      onRequestParentalUnlock(() => onOpenItemDetails(item), item.name);
                      return;
                    }
                    onOpenItemDetails(item);
                  }}
                  onDoubleClick={() => {
                    if (mode === 'vod') {
                      if (isLocked) {
                        onRequestParentalUnlock(() => onLaunchVod(item), item.name);
                      } else {
                        onLaunchVod(item);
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
                          contentVisibility: 'auto',
                          containIntrinsicSize: '180px 300px',
                        }
                      : {
                          contentVisibility: 'auto',
                          containIntrinsicSize: '180px 300px',
                        }
                  }
                >
                  <div className="aspect-[2/3] bg-slate-900/90 relative overflow-hidden">
                    {item.poster ? (
                      <img
                        src={item.poster}
                        alt=""
                        loading="lazy"
                        decoding="async"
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
      onCancel={onDismissResumePrompt}
    />
  </div>
);
