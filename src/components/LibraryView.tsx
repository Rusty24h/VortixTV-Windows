import React, { useMemo, useState } from 'react';
import { Clapperboard, Clock, Film, History, Play, Radio, Search, Star, Trash2, X } from 'lucide-react';
import type { CatalogItem, CatalogKind } from '../shared/types/media';
import type { PlaybackProgressRecord } from '../shared/types/playback';
import type { FavoriteEntry, WatchHistoryEntry } from '../shared/types/profile';
import { formatRelativeTime, formatTimeSec } from '../core/desktopBridge';

interface LibraryViewProps {
  mode: 'favorites' | 'history';
  favorites: FavoriteEntry[];
  history: WatchHistoryEntry[];
  progressRecords: PlaybackProgressRecord[];
  onPlayItem: (item: CatalogItem, resumeSec?: number) => void;
  onToggleFavorite: (item: CatalogItem) => void;
  onRemoveHistory: (id: string) => void;
  onClearAll: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  mode,
  favorites,
  history,
  progressRecords,
  onPlayItem,
  onToggleFavorite,
  onRemoveHistory,
  onClearAll,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | CatalogKind>('all');
  const [query, setQuery] = useState('');

  const progressMap = useMemo(() => {
    const m = new Map<string, PlaybackProgressRecord>();
    for (const r of progressRecords) m.set(r.mediaId, r);
    return m;
  }, [progressRecords]);

  const filteredFavorites = useMemo(() => {
    const q = query.trim().toLowerCase();
    return favorites.filter((f) => {
      if (kindFilter !== 'all' && f.kind !== kindFilter) return false;
      if (q && !f.item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [favorites, kindFilter, query]);

  const filteredHistory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((h) => {
      if (kindFilter !== 'all' && h.kind !== kindFilter) return false;
      if (
        q &&
        !h.title.toLowerCase().includes(q) &&
        !(h.subtitle || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [history, kindFilter, query]);

  const activeCount = mode === 'favorites' ? filteredFavorites.length : filteredHistory.length;
  const totalCount = mode === 'favorites' ? favorites.length : history.length;

  const renderKindBadge = (kind: CatalogKind) => {
    if (kind === 'live') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
          <Radio className="w-2.5 h-2.5" /> Live
        </span>
      );
    }
    if (kind === 'vod') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300">
          <Film className="w-2.5 h-2.5" /> Movie
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300">
        <Clapperboard className="w-2.5 h-2.5" /> Series
      </span>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
      {/* Header Toolbar */}
      <div className="px-4 py-3 border-b border-white/10 vtx-panel flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {mode === 'favorites' ? (
            <Star className="w-5 h-5 text-amber-400 fill-amber-400" />
          ) : (
            <History className="w-5 h-5" style={{ color: 'var(--accent-light)' }} />
          )}
          <div>
            <h1 className="text-sm font-bold text-white">
              {mode === 'favorites' ? 'Favorites' : 'Watch History'} ({activeCount})
            </h1>
            <p className="text-[11px] text-slate-400">
              {mode === 'favorites'
                ? 'Starred live channels, movies, and series — synced with VTX1 codes'
                : 'Recently watched live channels, catch-up archives, movies, and episodes'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'live', label: 'Live TV' },
                { id: 'vod', label: 'Movies' },
                { id: 'series', label: 'Series' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setKindFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                  kindFilter === tab.id ? 'text-white' : 'text-slate-400 hover:text-white'
                }`}
                style={kindFilter === tab.id ? { background: 'var(--accent-primary)' } : undefined}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Filter ${mode}…`}
              className="w-48 pl-8 pr-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>

          {totalCount > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-red-300 bg-red-500/10 hover:bg-red-500/20 border border-red-400/20 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear {mode === 'favorites' ? 'Favorites' : 'History'}
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto vtx-scroll p-4">
        {mode === 'favorites' ? (
          filteredFavorites.length === 0 ? (
            <div className="py-24 text-center text-xs text-slate-400 space-y-2">
              <Star className="w-10 h-10 mx-auto opacity-25" />
              <p className="text-sm font-medium text-slate-300">No favorites yet</p>
              <p className="text-slate-500">
                Click the star icon on any Live TV channel, movie, or series to pin it here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {filteredFavorites.map((fav) => {
                const prog = progressMap.get(fav.id);
                const imgSrc = fav.item.poster || fav.item.logo;
                return (
                  <div
                    key={`${fav.profileId}:${fav.id}`}
                    className="group rounded-xl border border-white/10 vtx-panel hover:border-white/25 transition-colors p-3 flex items-center gap-3"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onPlayItem(fav.item, prog && !prog.completed ? prog.positionSec : 0)
                      }
                      className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                    >
                      {imgSrc ? (
                        <img
                          src={imgSrc}
                          alt=""
                          loading="lazy"
                          className="w-12 h-12 rounded-lg object-contain bg-black/50 p-0.5 shrink-0"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-lg bg-white/5 flex items-center justify-center shrink-0 text-slate-400">
                          <Play className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-semibold text-white truncate">
                          {fav.item.name}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {renderKindBadge(fav.kind)}
                          {fav.item.year && (
                            <span className="text-[10px] text-slate-400">{fav.item.year}</span>
                          )}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFavorite(fav.item)}
                      className="p-1.5 rounded-lg text-amber-400 hover:bg-white/10 shrink-0 cursor-pointer"
                      title="Remove from Favorites"
                      aria-label={`Remove ${fav.item.name} from favorites`}
                    >
                      <Star className="w-4 h-4 fill-amber-400" />
                    </button>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredHistory.length === 0 ? (
          <div className="py-24 text-center text-xs text-slate-400 space-y-2">
            <History className="w-10 h-10 mx-auto opacity-25" />
            <p className="text-sm font-medium text-slate-300">No watch history yet</p>
            <p className="text-slate-500">
              Channels, catch-up archives, movies, and episodes you watch will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-w-5xl">
            {filteredHistory.map((entry) => {
              const saved = progressMap.get(entry.id);
              const pos = saved?.positionSec ?? entry.positionSec ?? 0;
              const dur = saved?.durationSec ?? entry.durationSec ?? 0;
              const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
              const imgSrc = entry.poster || entry.logo;

              return (
                <div
                  key={`${entry.profileId}:${entry.id}`}
                  className="rounded-xl border border-white/10 vtx-panel hover:border-white/25 transition-colors px-3 py-2.5 flex items-center gap-3"
                >
                  <button
                    type="button"
                    disabled={!entry.item}
                    onClick={() => {
                      if (entry.item) {
                        onPlayItem(entry.item, saved && !saved.completed ? pos : 0);
                      }
                    }}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer disabled:cursor-default"
                  >
                    {imgSrc ? (
                      <img
                        src={imgSrc}
                        alt=""
                        loading="lazy"
                        className="w-11 h-11 rounded-lg object-contain bg-black/50 p-0.5 shrink-0"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-white/5 flex items-center justify-center text-slate-400 shrink-0">
                        <Play className="w-4 h-4" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white truncate">
                          {entry.title}
                        </span>
                        {renderKindBadge(entry.kind)}
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-400">
                        {entry.subtitle && <span className="truncate">{entry.subtitle}</span>}
                        <span className="inline-flex items-center gap-1 shrink-0 text-slate-500">
                          <Clock className="w-3 h-3" />
                          {formatRelativeTime(entry.watchedAt)}
                        </span>
                        {pos > 10 && dur > 0 && (
                          <span className="font-mono text-blue-300 shrink-0">
                            Resume {formatTimeSec(pos)} / {formatTimeSec(dur)}
                          </span>
                        )}
                      </div>
                      {pct > 1 && (
                        <div className="w-full max-w-md h-1 bg-white/10 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, background: 'var(--accent-primary)' }}
                          />
                        </div>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveHistory(entry.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
                    aria-label={`Remove ${entry.title} from history`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
