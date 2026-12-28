import React, { useMemo, useRef } from 'react';
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Film,
  FolderOpen,
  LayoutGrid,
  Play,
  Plus,
  Search,
  Share2,
  Sparkles,
  Tv,
  Users,
} from 'lucide-react';
import type { CatalogItem } from '../shared/types/media';
import type { EpgNowNextEntry } from '../shared/types/ipc';
import type { PlaybackProgressRecord } from '../shared/types/playback';
import type {
  AppSettings,
  FavoriteEntry,
  PortalProfile,
  WatchHistoryEntry,
} from '../shared/types/profile';
import { getProfileAvatar, resolveProfileAvatarIndex } from '../assets/profileAvatars';
import {
  formatLiveChannelDisplayName,
  formatRatingBadge,
  formatTimeSec,
  isItemLocked,
  type AppNavTab,
  type SettingsTabId,
} from '../core/desktopBridge';

interface HomeHubViewProps {
  profile: PortalProfile | null;
  profileIndex: number;
  profileCount: number;
  settings: AppSettings;
  parentalUnlocked: boolean;
  progressRecords: PlaybackProgressRecord[];
  favorites: FavoriteEntry[];
  watchlistItems?: CatalogItem[];
  history: WatchHistoryEntry[];
  liveChannels: CatalogItem[];
  vodItems: CatalogItem[];
  seriesItems: CatalogItem[];
  nowNextByChannel: Record<string, EpgNowNextEntry>;
  counts: {
    live: number;
    vod: number;
    series: number;
  };
  onPlayMedia: (item: CatalogItem, opts?: { resumeSec?: number; openDetails?: boolean }) => void;
  onSelectTab: (tab: AppNavTab) => void;
  onOpenSearch: () => void;
  onOpenEpgGrid: () => void;
  onOpenProfilePicker: () => void;
  onOpenAddSource?: () => void;
  onOpenSettings: (tab: SettingsTabId) => void;
  onOpenLocalM3u: () => Promise<void>;
  t: (key: string, fallback?: string) => string;
}

interface HomeMediaCard {
  id: string;
  item: CatalogItem;
  title: string;
  sub: string;
  badge: string;
  poster?: string;
  isLogo: boolean;
  progressPct: number;
  resumeSec?: number;
  openDetails?: boolean;
}

const ShelfCarousel: React.FC<{
  title: string;
  countLabel?: string;
  children: React.ReactNode;
}> = ({ title, countLabel, children }) => {
  const rowRef = useRef<HTMLDivElement>(null);

  const scrollRow = (dir: -1 | 1) => {
    const el = rowRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.72), behavior: 'smooth' });
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-0.5">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h3 className="text-base font-bold text-slate-100 tracking-tight truncate">{title}</h3>
          {countLabel && (
            <span className="text-xs font-semibold text-slate-500 shrink-0">{countLabel}</span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => scrollRow(-1)}
            aria-label={`Scroll ${title} left`}
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/12 border border-white/10 text-slate-300 hover:text-white cursor-pointer transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => scrollRow(1)}
            aria-label={`Scroll ${title} right`}
            className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/12 border border-white/10 text-slate-300 hover:text-white cursor-pointer transition-colors"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div
        ref={rowRef}
        className="flex flex-row flex-nowrap gap-3.5 overflow-x-auto overflow-y-hidden pb-2 vtx-scroll vtx-carousel-fade"
      >
        {children}
      </div>
    </section>
  );
};

export const HomeHubView: React.FC<HomeHubViewProps> = ({
  profile,
  profileIndex,
  profileCount,
  settings,
  parentalUnlocked,
  progressRecords,
  favorites,
  watchlistItems = [],
  history,
  liveChannels,
  vodItems,
  seriesItems,
  nowNextByChannel,
  counts,
  onPlayMedia,
  onSelectTab,
  onOpenSearch,
  onOpenEpgGrid,
  onOpenProfilePicker,
  onOpenAddSource,
  onOpenSettings,
  onOpenLocalM3u,
  t,
}) => {
  const stripPrefixes = Boolean(settings.stripChannelPrefixes);

  const continueCards = useMemo<HomeMediaCard[]>(() => {
    const byId = new Map<string, CatalogItem>();
    for (const h of history) {
      if (h.item && h.kind !== 'live') byId.set(h.id, h.item);
    }
    for (const v of vodItems) byId.set(v.id, v);
    for (const s of seriesItems) byId.set(s.id, s);

    const out: HomeMediaCard[] = [];
    const seen = new Set<string>();
    const sorted = progressRecords
      .filter((r) => !r.completed && r.positionSec > 15)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    for (const rec of sorted) {
      if (out.length >= 12) break;
      const item = byId.get(rec.mediaId);
      if (!item || seen.has(item.id)) continue;
      if (isItemLocked(item, settings, parentalUnlocked)) continue;
      seen.add(item.id);
      const pct =
        rec.durationSec > 0
          ? Math.max(4, Math.min(98, Math.round((rec.positionSec / rec.durationSec) * 100)))
          : 15;
      out.push({
        id: `cont_${item.id}`,
        item,
        title: item.name,
        sub: `Resume at ${formatTimeSec(rec.positionSec)}`,
        badge: item.kind === 'series' ? 'SERIES' : 'RESUME',
        poster: item.poster || item.logo,
        isLogo: false,
        progressPct: pct,
        resumeSec: rec.positionSec,
        openDetails: item.kind === 'series',
      });
    }
    return out;
  }, [progressRecords, history, vodItems, seriesItems, settings, parentalUnlocked]);

  const watchlistCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    for (const item of watchlistItems) {
      if (out.length >= 14) break;
      if (isItemLocked(item, settings, parentalUnlocked)) continue;
      const ratingLabel = formatRatingBadge(item.rating);
      out.push({
        id: `wl_${item.id}`,
        item,
        title: item.name,
        sub: item.year || (item.kind === 'series' ? 'Watchlist · Series' : 'Watchlist · Movie'),
        badge: ratingLabel ? `★ ${ratingLabel}` : item.kind === 'series' ? 'SERIES' : 'MOVIE',
        poster: item.poster || item.logo,
        isLogo: false,
        progressPct: 0,
        openDetails: true,
      });
    }
    return out;
  }, [watchlistItems, settings, parentalUnlocked]);

  const favLiveCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    for (const fav of favorites) {
      if (fav.kind !== 'live' || !fav.item) continue;
      if (out.length >= 12) break;
      if (isItemLocked(fav.item, settings, parentalUnlocked)) continue;
      const epgNow = nowNextByChannel[fav.item.id]?.now?.title;
      out.push({
        id: `fav_live_${fav.item.id}`,
        item: fav.item,
        title: formatLiveChannelDisplayName(fav.item.name, stripPrefixes),
        sub: epgNow || fav.item.categoryName || 'Live TV Favorite',
        badge: 'LIVE ★',
        poster: fav.item.logo,
        isLogo: true,
        progressPct: 0,
      });
    }
    return out;
  }, [favorites, nowNextByChannel, stripPrefixes, settings, parentalUnlocked]);

  const favMediaCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    for (const fav of favorites) {
      if ((fav.kind !== 'vod' && fav.kind !== 'series') || !fav.item) continue;
      if (out.length >= 12) break;
      if (isItemLocked(fav.item, settings, parentalUnlocked)) continue;
      out.push({
        id: `fav_media_${fav.item.id}`,
        item: fav.item,
        title: fav.item.name,
        sub:
          fav.item.year ||
          (fav.kind === 'series' ? 'Favorite Series' : 'Favorite Movie'),
        badge: fav.kind === 'series' ? 'SERIES ★' : 'MOVIE ★',
        poster: fav.item.poster || fav.item.logo,
        isLogo: false,
        progressPct: 0,
        openDetails: true,
      });
    }
    return out;
  }, [favorites, settings, parentalUnlocked]);

  const recentCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    const seen = new Set<string>();
    for (const entry of history) {
      if (out.length >= 12 || !entry.item) continue;
      const key = `${entry.kind}:${entry.id}`;
      if (seen.has(key)) continue;
      if (isItemLocked(entry.item, settings, parentalUnlocked)) continue;
      seen.add(key);
      const isLive = entry.kind === 'live';
      const epgNow = isLive ? nowNextByChannel[entry.item.id]?.now?.title : undefined;
      out.push({
        id: `rec_${key}`,
        item: entry.item,
        title: isLive
          ? formatLiveChannelDisplayName(entry.item.name, stripPrefixes)
          : entry.item.name,
        sub: epgNow || entry.subtitle || (isLive ? 'Live TV' : entry.kind === 'series' ? 'Series' : 'Movie'),
        badge: entry.kind === 'series' ? 'SERIES' : isLive ? 'LIVE' : 'VOD',
        poster: isLive ? entry.logo || entry.item.logo : entry.poster || entry.item.poster || entry.item.logo,
        isLogo: isLive,
        progressPct: 0,
        openDetails: !isLive,
      });
    }
    return out;
  }, [history, nowNextByChannel, stripPrefixes, settings, parentalUnlocked]);

  const featuredLiveCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    for (const ch of liveChannels) {
      if (out.length >= 14) break;
      if (isItemLocked(ch, settings, parentalUnlocked)) continue;
      if (/^#{2,}|^={2,}|^-{3,}/.test(ch.name.trim())) continue;
      const epgNow = nowNextByChannel[ch.id]?.now?.title;
      out.push({
        id: `feat_live_${ch.id}`,
        item: ch,
        title: formatLiveChannelDisplayName(ch.name, stripPrefixes),
        sub: epgNow || ch.categoryName || 'Live TV',
        badge: 'LIVE',
        poster: ch.logo,
        isLogo: true,
        progressPct: 0,
      });
    }
    return out;
  }, [liveChannels, nowNextByChannel, stripPrefixes, settings, parentalUnlocked]);

  const featuredVodCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    for (const m of vodItems) {
      if (out.length >= 14) break;
      if (isItemLocked(m, settings, parentalUnlocked)) continue;
      const ratingLabel = formatRatingBadge(m.rating);
      out.push({
        id: `feat_vod_${m.id}`,
        item: m,
        title: m.name,
        sub: m.year || m.categoryName || 'Movie',
        badge: ratingLabel ? `★ ${ratingLabel}` : 'MOVIE',
        poster: m.poster || m.logo,
        isLogo: false,
        progressPct: 0,
        openDetails: true,
      });
    }
    return out;
  }, [vodItems, settings, parentalUnlocked]);

  const featuredSeriesCards = useMemo<HomeMediaCard[]>(() => {
    const out: HomeMediaCard[] = [];
    for (const s of seriesItems) {
      if (out.length >= 14) break;
      if (isItemLocked(s, settings, parentalUnlocked)) continue;
      const ratingLabel = formatRatingBadge(s.rating);
      out.push({
        id: `feat_series_${s.id}`,
        item: s,
        title: s.name,
        sub: s.year || s.categoryName || 'Series',
        badge: ratingLabel ? `★ ${ratingLabel}` : 'SERIES',
        poster: s.poster || s.logo,
        isLogo: false,
        progressPct: 0,
        openDetails: true,
      });
    }
    return out;
  }, [seriesItems, settings, parentalUnlocked]);

  const activeAvatar = getProfileAvatar(
    profile ? resolveProfileAvatarIndex(profile, profileIndex) : profileIndex
  );

  const renderMediaCard = (card: HomeMediaCard) => (
    <button
      key={card.id}
      type="button"
      onClick={() =>
        onPlayMedia(card.item, {
          resumeSec: card.resumeSec,
          openDetails: card.openDetails,
        })
      }
      className="group relative flex-none w-56 rounded-2xl border border-white/10 bg-white/[0.035] hover:bg-white/[0.08] hover:border-white/35 overflow-hidden text-left cursor-pointer transition-all focus-visible:outline-2 focus-visible:outline-white"
    >
      <div
        className={`relative w-full h-32 flex items-center justify-center overflow-hidden ${
          card.isLogo
            ? 'bg-gradient-to-br from-slate-900/95 via-slate-900/80 to-black/90 p-3'
            : 'bg-slate-950'
        }`}
      >
        {card.poster && /^https?:\/\//i.test(card.poster) ? (
          <img
            src={card.poster}
            alt={card.title}
            loading="lazy"
            className={
              card.isLogo
                ? 'max-w-[78%] max-h-[76%] object-contain transition-transform duration-200 group-hover:scale-105'
                : 'w-full h-full object-cover transition-transform duration-200 group-hover:scale-105'
            }
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
        ) : (
          <div className="text-slate-600">
            {card.isLogo ? <Tv className="w-9 h-9" /> : <Film className="w-9 h-9" />}
          </div>
        )}

        {/* Top-left badge */}
        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-black/80 border border-white/15 text-slate-100 backdrop-blur-sm">
          {card.badge}
        </span>

        {/* Hover play pill */}
        <span
          className="absolute bottom-2.5 right-2.5 w-8 h-8 rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity shadow-lg"
          style={{ background: 'var(--accent-primary)' }}
        >
          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
        </span>

        {/* Continue watching progress bar */}
        {card.progressPct > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/70">
            <div
              className="h-full"
              style={{
                width: `${card.progressPct}%`,
                background: 'var(--accent-primary)',
              }}
            />
          </div>
        )}
      </div>

      <div className="px-3 py-2.5">
        <div className="text-[13px] font-semibold text-white truncate">{card.title}</div>
        <div className="text-[11px] text-slate-400 group-hover:text-slate-300 truncate mt-0.5">
          {card.sub}
        </div>
      </div>
    </button>
  );

  const quickJumpCards: Array<{
    id: string;
    title: string;
    sub: string;
    badge?: string;
    icon: React.FC<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      id: 'quick-live',
      title: t('mode_live', 'Live TV'),
      sub: 'Browse channels & EPG',
      badge: counts.live > 0 ? counts.live.toLocaleString() : undefined,
      icon: Tv,
      onClick: () => onSelectTab('live'),
    },
    {
      id: 'quick-vod',
      title: t('mode_vod', 'Movies'),
      sub: 'Full-screen cinema poster wall',
      badge: counts.vod > 0 ? counts.vod.toLocaleString() : undefined,
      icon: Film,
      onClick: () => onSelectTab('vod'),
    },
    {
      id: 'quick-series',
      title: t('mode_series', 'Series'),
      sub: 'Seasons & episode bingeing',
      badge: counts.series > 0 ? counts.series.toLocaleString() : undefined,
      icon: Clapperboard,
      onClick: () => onSelectTab('series'),
    },
    {
      id: 'quick-search',
      title: t('mode_search', 'Global Search'),
      sub: 'Channels, movies & shows · Ctrl+K',
      icon: Search,
      onClick: onOpenSearch,
    },
    {
      id: 'quick-epg',
      title: t('qa_epg', 'TV Guide'),
      sub: '2D schedule & catch-up · G',
      icon: CalendarRange,
      onClick: onOpenEpgGrid,
    },
    {
      id: 'quick-multiview',
      title: t('qa_multiview', 'Multi-View'),
      sub: 'Watch up to 4 streams · M',
      icon: LayoutGrid,
      onClick: () => onSelectTab('multiview'),
    },
  ];

  return (
    <div
      data-home-hub="true"
      className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden"
    >
      {/* VortixTV Home Hub Header */}
      <div className="px-7 py-4 border-b border-white/10 vtx-panel flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              {t('mode_home', 'Home')}
            </h1>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
              style={{
                background: 'var(--accent-surface)',
                border: '1px solid var(--accent-border)',
                color: 'var(--accent-bright)',
              }}
            >
              <Sparkles className="w-3 h-3" /> VortixTV Hub
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Continue watching, favorite live channels &amp; quick shortcuts
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenProfilePicker}
            title={t('whos_watching', "Who's watching?")}
            className="inline-flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-xl border cursor-pointer transition-colors hover:brightness-110"
            style={{
              background: 'var(--accent-surface)',
              borderColor: 'var(--accent-border)',
            }}
          >
            <img
              src={activeAvatar.url}
              alt={activeAvatar.label}
              className="w-7 h-7 rounded-lg object-cover border border-white/25"
            />
            <div className="text-left leading-tight">
              <div className="text-xs font-bold text-white max-w-[160px] truncate">
                {profile?.name || 'VortixTV'}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-slate-300 flex items-center gap-1">
                <Users className="w-2.5 h-2.5" />
                {profile?.type || t('mode_profiles', 'Profiles')}
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* Scrollable Shelves Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden vtx-scroll px-7 py-6 space-y-7">
        {/* First-Run Onboarding Card (shown when 0 profiles exist) */}
        {profileCount === 0 && (
          <section
            data-home-onboarding="true"
            className="rounded-2xl border border-white/15 bg-gradient-to-br from-white/[0.07] via-white/[0.03] to-transparent p-6 space-y-4"
          >
            <div className="space-y-1.5 max-w-2xl">
              <div
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
                style={{
                  background: 'var(--accent-surface)',
                  border: '1px solid var(--accent-border)',
                  color: 'var(--accent-bright)',
                }}
              >
                <Sparkles className="w-3 h-3" /> Welcome to VortixTV
              </div>
              <h2 className="text-xl font-bold text-white tracking-tight">
                Connect your first IPTV portal or playlist
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Add a Stalker / Ministra MAG portal, Xtream Codes account, or M3U/M3U8 playlist —
                or paste a portable <code className="font-mono text-white">VTX1:</code> sync code
                from VortixTV on Samsung Tizen TV to bring over your entire setup in seconds.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => (onOpenAddSource ? onOpenAddSource() : onOpenSettings('profiles'))}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ background: 'var(--accent-primary)' }}
              >
                <Plus className="w-4 h-4" /> {t('add_source_title', 'Add IPTV Source')}
              </button>
              <button
                type="button"
                onClick={() => onOpenSettings('sync')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 border border-white/15 text-white cursor-pointer"
              >
                <Share2 className="w-4 h-4" /> {t('btn_sync_import', 'Import VTX1: Sync Code')}
              </button>
              <button
                type="button"
                onClick={() => void onOpenLocalM3u()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/[0.05] hover:bg-white/12 border border-white/15 text-slate-200 hover:text-white cursor-pointer"
              >
                <FolderOpen className="w-4 h-4" /> {t('upload_m3u', 'Open Local .m3u File')}
              </button>
            </div>
          </section>
        )}

        {/* 1. Continue Watching */}
        {continueCards.length > 0 && (
          <ShelfCarousel
            title={t('vcat_continue_watching', 'Continue Watching')}
            countLabel={`${continueCards.length} ${continueCards.length === 1 ? 'item' : 'items'}`}
          >
            {continueCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 1b. My Watchlist (Offline Local Watchlist) */}
        {watchlistCards.length > 0 && (
          <ShelfCarousel
            title="My Watchlist"
            countLabel={`${watchlistCards.length} ${watchlistCards.length === 1 ? 'title' : 'titles'}`}
          >
            {watchlistCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 2. Favorite Live Channels */}
        {favLiveCards.length > 0 && (
          <ShelfCarousel
            title="Favorite Live Channels"
            countLabel={`${favLiveCards.length} ${favLiveCards.length === 1 ? 'channel' : 'channels'}`}
          >
            {favLiveCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 3. Favorite Movies & Series */}
        {favMediaCards.length > 0 && (
          <ShelfCarousel
            title="Favorite Movies & Series"
            countLabel={`${favMediaCards.length} ${favMediaCards.length === 1 ? 'item' : 'items'}`}
          >
            {favMediaCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 4. Recently Watched */}
        {recentCards.length > 0 && (
          <ShelfCarousel
            title="Recently Watched"
            countLabel={`${recentCards.length} ${recentCards.length === 1 ? 'item' : 'items'}`}
          >
            {recentCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 5. Quick Jump (responsive 6-column grid — fits cleanly with zero horizontal clipping) */}
        <section className="space-y-3">
          <div className="flex items-baseline gap-2.5 px-0.5">
            <h3 className="text-base font-bold text-slate-100 tracking-tight">Quick Jump</h3>
            <span className="text-xs font-semibold text-slate-500">
              {quickJumpCards.length} shortcuts
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            {quickJumpCards.map((q) => {
              const Icon = q.icon;
              return (
                <button
                  key={q.id}
                  type="button"
                  data-home-quick={q.id}
                  onClick={q.onClick}
                  className="group p-3.5 rounded-2xl border border-white/12 bg-gradient-to-br from-white/[0.06] to-white/[0.02] hover:border-white/40 text-left cursor-pointer transition-all flex flex-col justify-between min-h-[112px] min-w-0 focus-visible:outline-2 focus-visible:outline-white"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white transition-transform group-hover:scale-105 shrink-0"
                      style={{
                        background: 'var(--accent-surface)',
                        border: '1px solid var(--accent-border)',
                      }}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    {q.badge && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/10 text-slate-200 tabular-nums truncate">
                        {q.badge}
                      </span>
                    )}
                  </div>
                  <div className="mt-3 min-w-0">
                    <div className="text-sm font-bold text-white truncate">{q.title}</div>
                    <div className="text-[11px] text-slate-400 group-hover:text-slate-300 mt-0.5 truncate">
                      {q.sub}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* 6. Featured Live Channels (Discovery shelf when catalog is ready) */}
        {featuredLiveCards.length > 0 && (
          <ShelfCarousel
            title="Live TV Spotlight"
            countLabel={`${counts.live.toLocaleString()} total`}
          >
            {featuredLiveCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 7. Featured Movies (Discovery shelf when catalog is ready) */}
        {featuredVodCards.length > 0 && (
          <ShelfCarousel
            title="Movies Spotlight"
            countLabel={`${counts.vod.toLocaleString()} total`}
          >
            {featuredVodCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}

        {/* 8. Featured Series (Discovery shelf when catalog is ready) */}
        {featuredSeriesCards.length > 0 && (
          <ShelfCarousel
            title="Series Spotlight"
            countLabel={`${counts.series.toLocaleString()} total`}
          >
            {featuredSeriesCards.map(renderMediaCard)}
          </ShelfCarousel>
        )}
      </div>
    </div>
  );
};
