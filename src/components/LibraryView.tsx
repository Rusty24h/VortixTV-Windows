import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Clapperboard,
  Clock,
  Film,
  History,
  ListPlus,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { CatalogItem, CatalogKind } from '../shared/types/media';
import type { PlaybackProgressRecord } from '../shared/types/playback';
import type { FavoriteEntry, WatchHistoryEntry } from '../shared/types/profile';
import { formatRelativeTime, formatTimeSec } from '../core/desktopBridge';
import { WATCHLIST_ID, type LocalMediaList } from '../core/watchlistStore';

interface LibraryViewProps {
  mode: 'favorites' | 'history';
  favorites: FavoriteEntry[];
  history: WatchHistoryEntry[];
  progressRecords: PlaybackProgressRecord[];
  localLists?: LocalMediaList[];
  onCreateList?: (name: string) => void;
  onRenameList?: (listId: string, name: string) => void;
  onDeleteList?: (listId: string) => void;
  onRemoveFromList?: (listId: string, itemId: string) => void;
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
  localLists = [],
  onCreateList,
  onRenameList,
  onDeleteList,
  onRemoveFromList,
  onPlayItem,
  onToggleFavorite,
  onRemoveHistory,
  onClearAll,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | CatalogKind>('all');
  const [query, setQuery] = useState('');
  const [favSubTab, setFavSubTab] = useState<'starred' | 'lists'>('starred');
  const [selectedListId, setSelectedListId] = useState<string>(WATCHLIST_ID);
  const [newListName, setNewListName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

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
          {mode === 'favorites' && (
            <div className="inline-flex items-center bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
              <button
                type="button"
                onClick={() => setFavSubTab('starred')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1 ${
                  favSubTab === 'starred' ? 'text-white' : 'text-slate-400 hover:text-white'
                }`}
                style={favSubTab === 'starred' ? { background: 'var(--accent-primary)' } : undefined}
              >
                <Star className="w-3 h-3" /> Starred ({favorites.length})
              </button>
              <button
                type="button"
                data-library-lists-tab="true"
                onClick={() => setFavSubTab('lists')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors inline-flex items-center gap-1 ${
                  favSubTab === 'lists' ? 'text-white' : 'text-slate-400 hover:text-white'
                }`}
                style={favSubTab === 'lists' ? { background: 'var(--accent-primary)' } : undefined}
              >
                <Bookmark className="w-3 h-3" /> Watchlist &amp; Lists ({localLists.length})
              </button>
            </div>
          )}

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
        {mode === 'favorites' && favSubTab === 'lists' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full">
            {/* Left Collections Rail */}
            <div className="lg:col-span-4 xl:col-span-3 rounded-2xl border border-white/10 vtx-panel p-3 space-y-3 h-fit">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <ListPlus className="w-4 h-4" style={{ color: 'var(--accent-light)' }} />
                <span>My Watchlist &amp; Lists</span>
              </div>

              {onCreateList && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = newListName.trim();
                    if (!clean) return;
                    onCreateList(clean);
                    setNewListName('');
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={newListName}
                    onChange={(e) => setNewListName(e.target.value)}
                    placeholder="Create custom list…"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                  />
                  <button
                    type="submit"
                    disabled={!newListName.trim()}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </form>
              )}

              <div className="space-y-1">
                {localLists.map((lst) => {
                  const active = selectedListId === lst.id;
                  return (
                    <div
                      key={lst.id}
                      className={`rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                        active ? 'text-white' : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
                      }`}
                      style={
                        active
                          ? { background: 'var(--accent-surface)', borderColor: 'var(--accent-border)' }
                          : undefined
                      }
                    >
                      {renamingId === lst.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (renameDraft.trim()) {
                              onRenameList?.(lst.id, renameDraft.trim());
                            }
                            setRenamingId(null);
                          }}
                          className="flex-1 flex gap-1 min-w-0"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => setRenamingId(null)}
                            className="flex-1 min-w-0 px-2 py-0.5 rounded bg-black/50 border border-white/25 text-xs text-white"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSelectedListId(lst.id)}
                          className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                        >
                          <Bookmark className="w-3.5 h-3.5 shrink-0 opacity-80" />
                          <span className="text-xs font-semibold truncate">{lst.name}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-slate-300 ml-auto shrink-0">
                            {lst.items.length}
                          </span>
                        </button>
                      )}
                      {!lst.isSystem && renamingId !== lst.id && (
                        <div className="flex items-center gap-0.5 shrink-0">
                          {onRenameList && (
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(lst.id);
                                setRenameDraft(lst.name);
                              }}
                              className="p-1 rounded hover:bg-white/15 text-slate-400 hover:text-white cursor-pointer"
                              aria-label={`Rename list ${lst.name}`}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          {onDeleteList && (
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteList(lst.id);
                                if (selectedListId === lst.id) setSelectedListId(WATCHLIST_ID);
                              }}
                              className="p-1 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-300 cursor-pointer"
                              aria-label={`Delete list ${lst.name}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Selected List Items */}
            <div className="lg:col-span-8 xl:col-span-9">
              {(() => {
                const curList =
                  localLists.find((l) => l.id === selectedListId) || localLists[0] || null;
                const q = query.trim().toLowerCase();
                const listItems = (curList?.items || []).filter((it) => {
                  if (kindFilter !== 'all' && it.kind !== kindFilter) return false;
                  if (q && !it.name.toLowerCase().includes(q)) return false;
                  return true;
                });
                if (!curList || listItems.length === 0) {
                  return (
                    <div className="py-20 text-center text-xs text-slate-400 space-y-2 rounded-2xl border border-white/10 vtx-panel">
                      <Bookmark className="w-10 h-10 mx-auto opacity-25" />
                      <p className="text-sm font-medium text-slate-300">
                        {curList ? `"${curList.name}" is empty` : 'No lists yet'}
                      </p>
                      <p className="text-slate-500">
                        Open any Movie or Series and click Watchlist or Lists to save titles offline.
                      </p>
                    </div>
                  );
                }
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    {listItems.map((it) => {
                      const imgSrc = it.poster || it.logo;
                      return (
                        <div
                          key={`${curList.id}:${it.id}`}
                          className="rounded-xl border border-white/10 vtx-panel hover:border-white/25 transition-colors p-3 flex items-center gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => onPlayItem(it)}
                            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer"
                          >
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt=""
                                loading="lazy"
                                className="w-11 h-14 rounded-lg object-cover bg-black/50 shrink-0"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                }}
                              />
                            ) : (
                              <div className="w-11 h-14 rounded-lg bg-white/5 flex items-center justify-center text-slate-400 shrink-0">
                                <Play className="w-4 h-4" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="text-xs font-semibold text-white truncate">
                                {it.name}
                              </div>
                              <div className="flex items-center gap-1.5">
                                {renderKindBadge(it.kind)}
                                {it.year && <span className="text-[10px] text-slate-400">{it.year}</span>}
                              </div>
                            </div>
                          </button>
                          {onRemoveFromList && (
                            <button
                              type="button"
                              onClick={() => onRemoveFromList(curList.id, it.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-white/10 shrink-0 cursor-pointer"
                              aria-label={`Remove ${it.name} from ${curList.name}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </div>
        ) : mode === 'favorites' ? (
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
