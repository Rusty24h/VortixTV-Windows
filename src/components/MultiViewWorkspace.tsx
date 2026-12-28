import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CircleDot,
  Columns2,
  Expand,
  LayoutGrid,
  Maximize,
  Minimize,
  Plus,
  Search,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CatalogItem, DvrRecordingRecord } from '../shared/types/media';
import type { PortalAccountStatus, PortalProfile } from '../shared/types/profile';
import { isSeparatorChannelName } from '../core/cinemaHelpers';
import { getDesktopBridge } from '../core/desktopBridge';
import { PlayerController } from '../core/playerController';

interface MultiViewTileProps {
  slotIndex: number;
  channel: CatalogItem | null;
  isAudioFocused: boolean;
  isMutedAll: boolean;
  isRecording: boolean;
  resolveStream: (
    channel: CatalogItem
  ) => Promise<{ proxyUrl: string; originalUrl: string }>;
  onFocusAudio: () => void;
  onOpenPicker: () => void;
  onClear: () => void;
  onExpandToLive: (channel: CatalogItem) => void;
  onToggleRecord: (channel: CatalogItem) => void;
}

const MultiViewTile: React.FC<MultiViewTileProps> = ({
  slotIndex,
  channel,
  isAudioFocused,
  isMutedAll,
  isRecording,
  resolveStream,
  onFocusAudio,
  onOpenPicker,
  onClear,
  onExpandToLive,
  onToggleRecord,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controllerRef = useRef<PlayerController | null>(null);
  const [resLabel, setResLabel] = useState('');
  const [statusText, setStatusText] = useState('');

  useEffect(() => {
    const ctrl = new PlayerController({
      callbacks: {
        onTelemetry: (snap) => {
          if (snap.resolutionLabel) {
            setResLabel(`${snap.resolutionLabel}${snap.fps > 0 ? ` · ${snap.fps}fps` : ''}`);
          }
        },
        onError: (err) => setStatusText(err.message),
      },
    });
    controllerRef.current = ctrl;
    if (videoRef.current) ctrl.attachVideoElement(videoRef.current);
    return () => {
      void ctrl.destroy();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (!channel) {
      setResLabel('');
      setStatusText('');
      void ctrl.stop();
      return;
    }

    let cancelled = false;
    setResLabel('');
    setStatusText('Connecting…');

    void resolveStream(channel)
      .then(async ({ proxyUrl, originalUrl }) => {
        if (cancelled || !controllerRef.current) return;
        if (videoRef.current) controllerRef.current.attachVideoElement(videoRef.current);
        await controllerRef.current.load({
          proxyUrl,
          originalUrl,
          mediaId: `mv_${slotIndex}_${channel.id}`,
          title: channel.name,
          isLive: true,
          drmMeta: channel.drmMeta,
        });
        if (!cancelled) setStatusText('');
      })
      .catch((err) => {
        if (!cancelled) setStatusText(err instanceof Error ? err.message : 'Stream failed');
      });

    return () => {
      cancelled = true;
    };
  }, [channel, resolveStream, slotIndex]);

  // Apply single-audio focus
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const audible = Boolean(channel && isAudioFocused && !isMutedAll);
    v.muted = !audible;
    v.volume = audible ? 1 : 0;
  }, [channel, isAudioFocused, isMutedAll]);

  return (
    <div
      onClick={() => {
        if (channel) onFocusAudio();
      }}
      className={`relative bg-black rounded-xl overflow-hidden border transition-all group flex flex-col justify-between ${
        channel && isAudioFocused && !isMutedAll
          ? 'border-blue-400/80 ring-1 ring-blue-400/50'
          : 'border-white/10 hover:border-white/25'
      }`}
    >
      <video
        ref={videoRef}
        playsInline
        muted={!isAudioFocused || isMutedAll}
        className="w-full h-full object-contain bg-black"
      />

      {!channel ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-slate-950/75 p-4 text-center">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500">
            Tile {slotIndex + 1}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenPicker();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/15 text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Live Channel
          </button>
        </div>
      ) : (
        <>
          {/* Top HUD */}
          <div className="absolute top-0 inset-x-0 p-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0 ${
                  isAudioFocused && !isMutedAll
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-white/15 text-slate-300'
                }`}
              >
                {isAudioFocused && !isMutedAll ? 'AUDIO' : `T${slotIndex + 1}`}
              </span>
              <span className="text-xs font-semibold text-white truncate drop-shadow">
                {channel.name}
              </span>
              {resLabel && (
                <span className="hidden xl:inline text-[10px] font-mono text-slate-300 px-1.5 py-0.5 rounded bg-black/60 shrink-0">
                  {resLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0 opacity-90 group-hover:opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onFocusAudio();
                }}
                title={isAudioFocused && !isMutedAll ? 'Audio Active' : 'Switch Audio to This Tile'}
                className={`p-1 rounded-md cursor-pointer ${
                  isAudioFocused && !isMutedAll
                    ? 'bg-emerald-500/25 text-emerald-300'
                    : 'bg-black/60 hover:bg-black/80 text-slate-300'
                }`}
              >
                {isAudioFocused && !isMutedAll ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleRecord(channel);
                }}
                title={isRecording ? 'Stop Recording' : 'Record Channel (.ts)'}
                className={`p-1 rounded-md cursor-pointer ${
                  isRecording
                    ? 'bg-red-600 text-white animate-pulse'
                    : 'bg-black/60 hover:bg-black/80 text-slate-200'
                }`}
              >
                <CircleDot className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenPicker();
                }}
                title="Swap Channel"
                className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-black/60 hover:bg-black/80 text-slate-200 cursor-pointer"
              >
                Swap
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExpandToLive(channel);
                }}
                title="Expand to Single Live TV View"
                className="p-1 rounded-md bg-black/60 hover:bg-black/80 text-slate-200 cursor-pointer"
              >
                <Expand className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClear();
                }}
                title="Close Tile"
                className="p-1 rounded-md bg-black/60 hover:bg-red-500/80 text-slate-200 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {statusText && (
            <div className="absolute bottom-2 left-2 right-2 px-2.5 py-1 rounded-lg bg-black/75 border border-white/10 text-[11px] text-slate-300 truncate pointer-events-none">
              {statusText}
            </div>
          )}
        </>
      )}
    </div>
  );
};

interface MultiViewWorkspaceProps {
  profile: PortalProfile | null;
  accountStatus?: PortalAccountStatus | null;
  channels: CatalogItem[];
  favoriteLiveItems: CatalogItem[];
  hideDividerChannels?: boolean;
  initialChannel?: CatalogItem | null;
  activeRecordings: DvrRecordingRecord[];
  resolveMultiViewStream: (
    channel: CatalogItem
  ) => Promise<{ proxyUrl: string; originalUrl: string }>;
  onExpandToLive: (channel: CatalogItem) => void;
  onToggleRecordChannel: (channel: CatalogItem) => void;
}

export const MultiViewWorkspace: React.FC<MultiViewWorkspaceProps> = ({
  profile,
  accountStatus,
  channels,
  favoriteLiveItems,
  hideDividerChannels = false,
  initialChannel,
  activeRecordings,
  resolveMultiViewStream,
  onExpandToLive,
  onToggleRecordChannel,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<'2x2' | '1x2'>('2x2');
  const [slots, setSlots] = useState<Array<CatalogItem | null>>(() => [
    initialChannel || null,
    null,
    null,
    null,
  ]);
  const [audioSlot, setAudioSlot] = useState<number>(0);
  const [mutedAll, setMutedAll] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerHits, setPickerHits] = useState<CatalogItem[]>([]);
  const [pickerTab, setPickerTab] = useState<'all' | 'favorites'>('all');

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Search full catalog worker when typing in the tile channel picker
  useEffect(() => {
    if (pickerSlot === null || pickerTab === 'favorites') {
      setPickerHits([]);
      return;
    }
    const q = pickerQuery.trim();
    const bridge = getDesktopBridge();
    if (!q || !profile || !bridge) {
      setPickerHits([]);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      void bridge.catalog
        .search({ profileId: profile.id, query: q, kinds: ['live'], limit: 80 })
        .then((res) => {
          if (!cancelled) {
            const raw = res.items || [];
            setPickerHits(
              hideDividerChannels ? raw.filter((c) => !isSeparatorChannelName(c.name)) : raw
            );
          }
        })
        .catch(() => undefined);
    }, 80);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [pickerSlot, pickerQuery, pickerTab, profile, hideDividerChannels]);

  const pickerList = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const clean = (arr: CatalogItem[]) =>
      hideDividerChannels ? arr.filter((c) => !isSeparatorChannelName(c.name)) : arr;
    if (pickerTab === 'favorites') {
      return clean(favoriteLiveItems)
        .filter((c) => !q || c.name.toLowerCase().includes(q))
        .slice(0, 100);
    }
    if (q && pickerHits.length > 0) return clean(pickerHits);
    return clean(channels)
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .slice(0, 120);
  }, [pickerTab, favoriteLiveItems, pickerQuery, pickerHits, channels, hideDividerChannels]);

  const recordingChannelIds = useMemo(
    () => new Set(activeRecordings.filter((r) => r.status === 'recording').map((r) => r.channelId)),
    [activeRecordings]
  );

  const visibleCount = layout === '2x2' ? 4 : 2;
  const activeTileCount = slots.slice(0, visibleCount).filter(Boolean).length;
  const maxConnections =
    typeof accountStatus?.maxConnections === 'number' && accountStatus.maxConnections > 0
      ? accountStatus.maxConnections
      : null;
  const [connWarning, setConnWarning] = useState<string>('');

  const assignChannel = useCallback(
    (slotIdx: number, ch: CatalogItem) => {
      const currentAssigned = slots.slice(0, visibleCount).filter(Boolean).length;
      const isNewSlot = !slots[slotIdx];
      if (maxConnections !== null && isNewSlot && currentAssigned + 1 > maxConnections) {
        setConnWarning(
          `Portal connection limit warning: your account allows ${maxConnections} simultaneous connection${
            maxConnections === 1 ? '' : 's'
          } (${currentAssigned + 1} requested). Extra streams may disconnect on single-connection plans.`
        );
      } else {
        setConnWarning('');
      }
      setSlots((prev) => {
        const next = prev.slice();
        next[slotIdx] = ch;
        return next;
      });
      setAudioSlot(slotIdx);
      setMutedAll(false);
      setPickerSlot(null);
      setPickerQuery('');
    },
    [slots, visibleCount, maxConnections]
  );

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    } else {
      await containerRef.current.requestFullscreen().catch(() => undefined);
    }
  };

  return (
    <div ref={containerRef} className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-[#050814]">
      {/* Multi-View Control Bar */}
      <div className="px-4 py-2.5 border-b border-white/10 vtx-panel flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5">
          <LayoutGrid className="w-4 h-4" style={{ color: 'var(--accent-light)' }} />
          <div>
            <h1 className="text-xs font-bold text-white flex items-center gap-2">
              <span>Multi-View Live Grid ({activeTileCount}/{visibleCount} active)</span>
              {maxConnections !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                    activeTileCount > maxConnections
                      ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                      : 'bg-white/10 text-slate-300'
                  }`}
                >
                  Plan Max: {maxConnections} conn
                </span>
              )}
            </h1>
            <p className="text-[10px] text-slate-400">
              Click any tile to focus its audio · Concurrent tiles from one portal require a multi-connection plan
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
            <button
              type="button"
              onClick={() => setLayout('2x2')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                layout === '2x2' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
              style={layout === '2x2' ? { background: 'var(--accent-primary)' } : undefined}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> 2×2
            </button>
            <button
              type="button"
              onClick={() => setLayout('1x2')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                layout === '1x2' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
              style={layout === '1x2' ? { background: 'var(--accent-primary)' } : undefined}
            >
              <Columns2 className="w-3.5 h-3.5" /> 1×2
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMutedAll((m) => !m)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 cursor-pointer ${
              mutedAll
                ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
            }`}
          >
            {mutedAll ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{mutedAll ? 'Unmute' : 'Mute All'}</span>
          </button>

          {activeTileCount > 0 && (
            <button
              type="button"
              onClick={() => setSlots([null, null, null, null])}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 cursor-pointer"
            >
              Clear All
            </button>
          )}

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            title={isFullscreen ? 'Exit Multi-View Fullscreen' : 'Fullscreen Multi-View'}
            aria-label="Toggle Multi-View fullscreen"
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {connWarning && (
        <div className="px-4 py-2 bg-amber-950/75 border-b border-amber-400/35 text-xs text-amber-200 flex items-center justify-between gap-2 shrink-0">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            {connWarning}
          </span>
          <button
            type="button"
            onClick={() => setConnWarning('')}
            className="p-1 rounded hover:bg-white/10 text-amber-200 cursor-pointer"
            aria-label="Dismiss connection warning"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Grid Canvas + Slide-over Channel Picker */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden p-2.5">
        <div
          className={`flex-1 grid gap-2.5 min-h-0 ${
            layout === '2x2' ? 'grid-cols-2 grid-rows-2' : 'grid-cols-2 grid-rows-1'
          }`}
        >
          {Array.from({ length: visibleCount }, (_, idx) => (
            <MultiViewTile
              key={idx}
              slotIndex={idx}
              channel={slots[idx]}
              isAudioFocused={audioSlot === idx}
              isMutedAll={mutedAll}
              isRecording={Boolean(slots[idx] && recordingChannelIds.has(slots[idx]!.id))}
              resolveStream={resolveMultiViewStream}
              onFocusAudio={() => {
                setAudioSlot(idx);
                setMutedAll(false);
              }}
              onOpenPicker={() => {
                setPickerSlot(idx);
                setPickerQuery('');
              }}
              onClear={() =>
                setSlots((prev) => {
                  const next = prev.slice();
                  next[idx] = null;
                  return next;
                })
              }
              onExpandToLive={onExpandToLive}
              onToggleRecord={onToggleRecordChannel}
            />
          ))}
        </div>

        {/* Slide-Over Channel Picker */}
        {pickerSlot !== null && (
          <aside className="absolute inset-y-2.5 right-2.5 w-80 z-30 rounded-xl border vtx-panel-strong shadow-2xl flex flex-col overflow-hidden">
            <div className="p-3 border-b border-white/10 flex items-center justify-between">
              <span className="text-xs font-bold text-white">
                Assign Channel to Tile {pickerSlot + 1}
              </span>
              <button
                type="button"
                onClick={() => setPickerSlot(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close channel picker"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 border-b border-white/10 space-y-2">
              <div className="flex gap-1 bg-white/5 p-0.5 rounded-lg border border-white/10 text-xs">
                <button
                  type="button"
                  onClick={() => setPickerTab('all')}
                  className={`flex-1 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                    pickerTab === 'all' ? 'bg-white/15 text-white' : 'text-slate-400'
                  }`}
                >
                  All Channels
                </button>
                <button
                  type="button"
                  onClick={() => setPickerTab('favorites')}
                  className={`flex-1 py-1 rounded-md text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                    pickerTab === 'favorites' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                  }`}
                >
                  <Star className="w-3 h-3" /> Favorites ({favoriteLiveItems.length})
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  autoFocus
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  placeholder="Search live channels…"
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto vtx-scroll p-1.5 space-y-0.5">
              {pickerList.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No matching live channels found.
                </div>
              ) : (
                pickerList.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => assignChannel(pickerSlot, ch)}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-slate-200 hover:bg-white/10 text-left cursor-pointer"
                  >
                    {ch.logo && (
                      <img
                        src={ch.logo}
                        alt=""
                        loading="lazy"
                        className="w-6 h-6 rounded object-contain bg-black/40 shrink-0"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                    <span className="truncate flex-1">{ch.name}</span>
                  </button>
                ))
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
