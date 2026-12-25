import type { CatalogItem } from '../shared/types/media';

export const WATCHLIST_ID = 'watchlist';

export interface LocalMediaList {
  id: string;
  name: string;
  isSystem?: boolean;
  items: CatalogItem[];
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'vtx_local_lists_v1';

type StoredListsMap = Record<string, LocalMediaList[]>;

function readAll(): StoredListsMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredListsMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(map: StoredListsMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function createDefaultWatchlist(): LocalMediaList {
  const now = Date.now();
  return {
    id: WATCHLIST_ID,
    name: 'My Watchlist',
    isSystem: true,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
}

function ensureProfileLists(profileId: string, all: StoredListsMap): LocalMediaList[] {
  const pid = profileId || 'default';
  const existing = Array.isArray(all[pid]) ? all[pid].slice() : [];
  const hasWatchlist = existing.some((l) => l.id === WATCHLIST_ID);
  if (!hasWatchlist) {
    existing.unshift(createDefaultWatchlist());
  }
  return existing.map((list) => ({
    ...list,
    isSystem: list.id === WATCHLIST_ID ? true : Boolean(list.isSystem),
    items: Array.isArray(list.items) ? list.items : [],
  }));
}

export function getProfileLists(profileId: string): LocalMediaList[] {
  const all = readAll();
  return ensureProfileLists(profileId, all);
}

export function getWatchlistItems(profileId: string): CatalogItem[] {
  const lists = getProfileLists(profileId);
  return lists.find((l) => l.id === WATCHLIST_ID)?.items || [];
}

export function createCustomList(profileId: string, rawName: string): {
  lists: LocalMediaList[];
  created: LocalMediaList | null;
} {
  const cleanName = String(rawName || '').trim().slice(0, 48);
  if (!cleanName) {
    return { lists: getProfileLists(profileId), created: null };
  }
  const pid = profileId || 'default';
  const all = readAll();
  const lists = ensureProfileLists(pid, all);
  const now = Date.now();
  const created: LocalMediaList = {
    id: `list_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    isSystem: false,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  const next = [...lists, created];
  all[pid] = next;
  writeAll(all);
  return { lists: next, created };
}

export function renameCustomList(
  profileId: string,
  listId: string,
  rawName: string
): LocalMediaList[] {
  const cleanName = String(rawName || '').trim().slice(0, 48);
  if (!cleanName || listId === WATCHLIST_ID) {
    return getProfileLists(profileId);
  }
  const pid = profileId || 'default';
  const all = readAll();
  const lists = ensureProfileLists(pid, all).map((l) =>
    l.id === listId ? { ...l, name: cleanName, updatedAt: Date.now() } : l
  );
  all[pid] = lists;
  writeAll(all);
  return lists;
}

export function deleteCustomList(profileId: string, listId: string): LocalMediaList[] {
  if (listId === WATCHLIST_ID) {
    return getProfileLists(profileId);
  }
  const pid = profileId || 'default';
  const all = readAll();
  const lists = ensureProfileLists(pid, all).filter((l) => l.id !== listId);
  all[pid] = lists;
  writeAll(all);
  return lists;
}

export function toggleItemInList(
  profileId: string,
  listId: string,
  item: CatalogItem
): { lists: LocalMediaList[]; added: boolean } {
  const pid = profileId || 'default';
  const all = readAll();
  const lists = ensureProfileLists(pid, all);
  let added = false;

  const next = lists.map((list) => {
    if (list.id !== listId) return list;
    const exists = list.items.some((it) => it.id === item.id);
    if (exists) {
      added = false;
      return {
        ...list,
        items: list.items.filter((it) => it.id !== item.id),
        updatedAt: Date.now(),
      };
    }
    added = true;
    return {
      ...list,
      items: [item, ...list.items].slice(0, 250),
      updatedAt: Date.now(),
    };
  });

  all[pid] = next;
  writeAll(all);
  return { lists: next, added };
}

export function removeItemFromList(
  profileId: string,
  listId: string,
  itemId: string
): LocalMediaList[] {
  const pid = profileId || 'default';
  const all = readAll();
  const next = ensureProfileLists(pid, all).map((list) =>
    list.id === listId
      ? {
          ...list,
          items: list.items.filter((it) => it.id !== itemId),
          updatedAt: Date.now(),
        }
      : list
  );
  all[pid] = next;
  writeAll(all);
  return next;
}

export function isItemInList(
  lists: LocalMediaList[],
  listId: string,
  itemId: string
): boolean {
  const list = lists.find((l) => l.id === listId);
  return Boolean(list?.items.some((it) => it.id === itemId));
}

export function getListIdsForItem(lists: LocalMediaList[], itemId: string): string[] {
  return lists.filter((l) => l.items.some((it) => it.id === itemId)).map((l) => l.id);
}
