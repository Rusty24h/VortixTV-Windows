import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Eye,
  EyeOff,
  Filter,
  Pin,
  Search,
  Square,
  X,
} from 'lucide-react';
import type { CatalogCategory, CatalogKind } from '../shared/types/media';
import type { AppSettings } from '../shared/types/profile';
import {
  getCategoryPrefs,
  groupCategoriesByPrefix,
  saveCategoryPrefs,
  type CategoryCurationPrefs,
} from '../core/catalogManager';

interface QuickCleanModalProps {
  open: boolean;
  onClose: () => void;
  profileId: string;
  initialKind: CatalogKind;
  categoriesByKind: Record<CatalogKind, CatalogCategory[]>;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPrefsChanged: () => void;
}

export const QuickCleanModal: React.FC<QuickCleanModalProps> = ({
  open,
  onClose,
  profileId,
  initialKind,
  categoriesByKind,
  settings,
  onUpdateSettings,
  onPrefsChanged,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [kind, setKind] = useState<CatalogKind>(initialKind);
  const [subTab, setSubTab] = useState<'prefixes' | 'categories'>('prefixes');
  const [prefs, setPrefs] = useState<CategoryCurationPrefs>({
    hiddenCategoryIds: [],
    pinnedCategoryIds: [],
    categoryOrder: [],
  });
  const [catQuery, setCatQuery] = useState('');

  useEffect(() => {
    setKind(initialKind);
  }, [initialKind, open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setPrefs(getCategoryPrefs(profileId, kind));
  }, [open, profileId, kind]);

  const categories = categoriesByKind[kind] || [];
  const prefixBuckets = useMemo(() => groupCategoriesByPrefix(categories), [categories]);
  const hiddenSet = useMemo(() => new Set(prefs.hiddenCategoryIds), [prefs.hiddenCategoryIds]);
  const pinnedSet = useMemo(() => new Set(prefs.pinnedCategoryIds), [prefs.pinnedCategoryIds]);

  const visibleCount = categories.filter((c) => !hiddenSet.has(c.id)).length;

  const commitPrefs = (next: CategoryCurationPrefs) => {
    const saved = saveCategoryPrefs(profileId, kind, next);
    setPrefs(saved);
    onPrefsChanged();
  };

  const togglePrefix = (catIds: string[], currentlyVisible: boolean) => {
    const nextHidden = new Set(prefs.hiddenCategoryIds);
    for (const id of catIds) {
      if (currentlyVisible) nextHidden.add(id);
      else nextHidden.delete(id);
    }
    commitPrefs({ ...prefs, hiddenCategoryIds: Array.from(nextHidden) });
  };

  const orderedCategories = useMemo(() => {
    const orderIdx = new Map<string, number>();
    prefs.categoryOrder.forEach((id, i) => orderIdx.set(id, i));
    const sorted = categories.slice().sort((a, b) => {
      const ap = pinnedSet.has(a.id) ? 0 : 1;
      const bp = pinnedSet.has(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const ao = orderIdx.has(a.id) ? orderIdx.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const bo = orderIdx.has(b.id) ? orderIdx.get(b.id)! : Number.MAX_SAFE_INTEGER;
      return ao - bo;
    });
    const q = catQuery.trim().toLowerCase();
    return q ? sorted.filter((c) => c.name.toLowerCase().includes(q)) : sorted;
  }, [categories, prefs.categoryOrder, pinnedSet, catQuery]);

  const moveCategory = (catId: string, direction: -1 | 1) => {
    const currentIds = orderedCategories.map((c) => c.id);
    const idx = currentIds.indexOf(catId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= currentIds.length) return;
    const nextOrder = currentIds.slice();
    const [moved] = nextOrder.splice(idx, 1);
    nextOrder.splice(target, 0, moved);
    commitPrefs({ ...prefs, categoryOrder: nextOrder });
  };

  if (!open) {
    return <dialog ref={dialogRef} className="hidden" aria-labelledby={titleId} />;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="vtx-dialog w-[760px] h-[600px]"
    >
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
          <div>
            <h1 id={titleId} className="text-sm font-bold text-white flex items-center gap-2">
              <Filter className="w-4 h-4 text-blue-400" />
              Quick Clean &amp; Category Manager
            </h1>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Bulk filter country/language prefixes, pin favorites to top, or reorder categories.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-200">
              {visibleCount} / {categories.length} visible
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close Quick Clean"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode & Sub-tab Switcher */}
        <div className="px-5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-black/20">
          <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
            {(['live', 'vod', 'series'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                  kind === k ? 'text-white' : 'text-slate-400 hover:text-white'
                }`}
                style={kind === k ? { background: 'var(--accent-primary)' } : undefined}
              >
                {k === 'live' ? 'Live TV' : k === 'vod' ? 'Movies' : 'Series'} (
                {(categoriesByKind[k] || []).length})
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
            <button
              type="button"
              onClick={() => setSubTab('prefixes')}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                subTab === 'prefixes' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              By Prefix ({prefixBuckets.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('categories')}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                subTab === 'categories' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Pin &amp; Order
            </button>
          </div>
        </div>

        {/* Global Clean Toggles */}
        <div className="px-5 py-2 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs bg-white/[0.02]">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.hideEmptyCategories)}
                onChange={(e) => onUpdateSettings({ hideEmptyCategories: e.target.checked })}
                className="accent-blue-500 cursor-pointer"
              />
              Hide Empty Categories
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.hideAdultCategories)}
                onChange={(e) => onUpdateSettings({ hideAdultCategories: e.target.checked })}
                className="accent-blue-500 cursor-pointer"
              />
              Hide Adult Categories
            </label>
            {kind === 'live' && (
              <>
                <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.hideDividerChannels)}
                    onChange={(e) => onUpdateSettings({ hideDividerChannels: e.target.checked })}
                    className="accent-blue-500 cursor-pointer"
                  />
                  Hide Divider Channels (###)
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.dedupChannelsEnabled)}
                    onChange={(e) => onUpdateSettings({ dedupChannelsEnabled: e.target.checked })}
                    className="accent-blue-500 cursor-pointer"
                  />
                  Merge Duplicate Quality Channels
                </label>
              </>
            )}
          </div>

          {subTab === 'prefixes' && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => commitPrefs({ ...prefs, hiddenCategoryIds: [] })}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-medium cursor-pointer"
              >
                Show All
              </button>
              <button
                type="button"
                onClick={() =>
                  commitPrefs({
                    ...prefs,
                    hiddenCategoryIds: categories.map((c) => c.id),
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 font-medium cursor-pointer"
              >
                Hide All
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto vtx-scroll p-4">
          {subTab === 'prefixes' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {prefixBuckets.map((b) => {
                const visibleInBucket = b.categoryIds.filter((id) => !hiddenSet.has(id)).length;
                const active = visibleInBucket > 0;
                return (
                  <button
                    key={b.prefix}
                    type="button"
                    onClick={() => togglePrefix(b.categoryIds, active)}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
                      active
                        ? 'text-white'
                        : 'border-white/10 bg-white/[0.02] text-slate-500 hover:text-slate-300'
                    }`}
                    style={
                      active
                        ? {
                            background: 'var(--accent-surface)',
                            borderColor: 'var(--accent-border)',
                          }
                        : undefined
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      {active ? (
                        <CheckSquare className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className="font-bold">{b.prefix}</span>
                    </span>
                    <span className="text-[10px] font-mono opacity-80 shrink-0">
                      {visibleInBucket}/{b.count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={catQuery}
                  onChange={(e) => setCatQuery(e.target.value)}
                  placeholder="Filter categories…"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white"
                />
              </div>

              <div className="space-y-1">
                {orderedCategories.slice(0, 200).map((cat, idx) => {
                  const isHidden = hiddenSet.has(cat.id);
                  const isPinned = pinnedSet.has(cat.id);
                  return (
                    <div
                      key={cat.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                        isHidden
                          ? 'border-white/5 bg-white/[0.02] text-slate-500'
                          : 'border-white/10 bg-white/5 text-slate-200'
                      }`}
                    >
                      <span className="truncate flex-1 font-medium">
                        {isPinned && <span className="mr-1.5 text-amber-300">📌</span>}
                        {cat.name}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveCategory(cat.id, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded hover:bg-white/15 disabled:opacity-30 cursor-pointer"
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveCategory(cat.id, 1)}
                          disabled={idx === orderedCategories.length - 1}
                          className="p-1 rounded hover:bg-white/15 disabled:opacity-30 cursor-pointer"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextPinned = isPinned
                              ? prefs.pinnedCategoryIds.filter((id) => id !== cat.id)
                              : [...prefs.pinnedCategoryIds, cat.id];
                            commitPrefs({ ...prefs, pinnedCategoryIds: nextPinned });
                          }}
                          className={`p-1 rounded cursor-pointer ${
                            isPinned
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'hover:bg-white/15 text-slate-400'
                          }`}
                          title={isPinned ? 'Unpin category' : 'Pin category to top'}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextHidden = isHidden
                              ? prefs.hiddenCategoryIds.filter((id) => id !== cat.id)
                              : [...prefs.hiddenCategoryIds, cat.id];
                            commitPrefs({ ...prefs, hiddenCategoryIds: nextHidden });
                          }}
                          className={`p-1 rounded cursor-pointer ${
                            isHidden
                              ? 'bg-red-500/20 text-red-300'
                              : 'hover:bg-white/15 text-slate-300'
                          }`}
                          title={isHidden ? 'Show category' : 'Hide category'}
                        >
                          {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
};
