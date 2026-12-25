import React from 'react';
import { ArrowLeft } from 'lucide-react';
import type { CatalogItem, SeriesEpisode, SeriesSeason } from '../../shared/types/media';
import type { ExternalPlayerKind } from '../../shared/types/playback';
import type { ActivePlaybackMedia } from '../../core/desktopBridge';

interface VodWatchTheaterProps {
  mode: 'vod' | 'series';
  selectedItem: CatalogItem | null;
  loadedSeasons: SeriesSeason[];
  activeSeason: SeriesSeason | undefined;
  selectedSeasonNum: number;
  selectedEpisodeId: string;
  activeMedia: ActivePlaybackMedia | null;
  preferredPlayer: 'web' | ExternalPlayerKind;
  videoStage: React.ReactNode;
  onBack: () => void;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onSelectSeasonNum: (seasonNum: number) => void;
  onPlayVod: (item: CatalogItem, resumeSec: number, playerOverride: 'web' | ExternalPlayerKind) => void;
  onPlayEpisode: (
    series: CatalogItem,
    ep: SeriesEpisode,
    resumeSec: number,
    playerOverride: 'web' | ExternalPlayerKind
  ) => void;
  onLaunchEpisode: (series: CatalogItem, ep: SeriesEpisode) => void;
}

export const VodWatchTheater: React.FC<VodWatchTheaterProps> = ({
  mode,
  selectedItem,
  loadedSeasons,
  activeSeason,
  selectedSeasonNum,
  selectedEpisodeId,
  activeMedia,
  preferredPlayer,
  videoStage,
  onBack,
  onChangePreferredPlayer,
  onSelectSeasonNum,
  onPlayVod,
  onPlayEpisode,
  onLaunchEpisode,
}) => {
  const currentEpisodes = activeSeason?.episodes || [];

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 p-3 gap-3 overflow-hidden">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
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
              style={preferredPlayer === eng ? { background: 'var(--accent-primary)' } : undefined}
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
                  onClick={() => onSelectSeasonNum(s.seasonNum)}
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
                    onClick={() => onLaunchEpisode(selectedItem, ep)}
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
};
