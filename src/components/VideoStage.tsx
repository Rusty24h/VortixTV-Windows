import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CircleDot,
  ExternalLink,
  List,
  Maximize,
  Minimize,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Square,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { CatalogItem } from '../shared/types/media';
import type {
  DetectedPlayersResult,
  ExternalPlayerKind,
  StreamTelemetrySnapshot,
  UnsupportedCodecNotice,
} from '../shared/types/playback';
import { formatTimeSec, type ActivePlaybackMedia } from '../core/desktopBridge';
import type { PlayerController } from '../core/playerController';

interface VideoStageProps {
  controller: PlayerController;
  media: ActivePlaybackMedia | null;
  telemetry: StreamTelemetrySnapshot;
  unsupportedCodec: UnsupportedCodecNotice | null;
  onDismissUnsupportedCodec?: () => void;
  detectedPlayers: DetectedPlayersResult | null;
  onFallbackToExternal: (player?: ExternalPlayerKind) => void;
  onStop: () => void;
  onReturnToLive?: () => void;
  isRecording?: boolean;
  onToggleRecord?: () => void;
  channelsForDrawer?: CatalogItem[];
  onSelectChannel?: (channel: CatalogItem) => void;
  drawerOpen: boolean;
  onToggleDrawer: (open?: boolean) => void;
  compact?: boolean;
  className?: string;
}

export const VideoStage: React.FC<VideoStageProps> = ({
  controller,
  media,
  telemetry,
  unsupportedCodec,
  onDismissUnsupportedCodec,
  detectedPlayers,
  onFallbackToExternal,
  onStop,
  onReturnToLive,
  isRecording = false,
  onToggleRecord,
  channelsForDrawer = [],
  onSelectChannel,
  drawerOpen,
  onToggleDrawer,
  compact = false,
  className = '',
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [showTracksMenu, setShowTracksMenu] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [osdVisible, setOsdVisible] = useState(true);
  const [wakeNonce, setWakeNonce] = useState(0);
  const [drawerQuery, setDrawerQuery] = useState('');
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    controller.attachVideoElement(videoRef.current);
  }, [controller]);

  useEffect(() => {
    const onFsChange = () => {
      const fsNow = Boolean(document.fullscreenElement);
      setIsFullscreen(fsNow);
      if (fsNow) {
        setOsdVisible(true);
        setWakeNonce((n) => n + 1);
      } else {
        setOsdVisible(true);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Briefly wake OSD for 3s when zapping channels while staying in fullscreen
  useEffect(() => {
    if (isFullscreen && media?.id) {
      setWakeNonce((n) => n + 1);
    }
  }, [isFullscreen, media?.id]);

  // Silently auto-hide ALL controls, overlays, and cursor after 3 seconds in fullscreen
  useEffect(() => {
    if (!isFullscreen || drawerOpen || showTracksMenu) {
      setOsdVisible(true);
      return;
    }

    setOsdVisible(true);
    const tHide = setTimeout(() => {
      setOsdVisible(false);
    }, 3000);

    return () => {
      clearTimeout(tHide);
    };
  }, [isFullscreen, drawerOpen, showTracksMenu, wakeNonce]);

  // Wake OSD on keyboard activity while in fullscreen
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = () => setWakeNonce((n) => n + 1);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const handleStageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isFullscreen) return;
    const prev = lastPointerRef.current;
    if (prev && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6) {
      return;
    }
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    setWakeNonce((n) => n + 1);
  };

  const toggleFullscreen = async () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    } else {
      await el.requestFullscreen().catch(() => undefined);
    }
  };

  const isExternal = telemetry.engine === 'mpv' || telemetry.engine === 'vlc';
  const isLive = media?.kind === 'live' && !media?.isArchive;
  const isArchive = Boolean(media?.isArchive);
  const showChrome = !isFullscreen || osdVisible || drawerOpen || showTracksMenu || isExternal;

  const filteredDrawerChannels = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    const list = q
      ? channelsForDrawer.filter((c) => c.name.toLowerCase().includes(q))
      : channelsForDrawer;
    return list.slice(0, 120);
  }, [channelsForDrawer, drawerQuery]);

  return (
    <div
      ref={stageRef}
      data-fullscreen={isFullscreen ? 'true' : 'false'}
      data-osd-visible={showChrome ? 'true' : 'false'}
      onMouseMove={handleStageMouseMove}
      onMouseDown={() => {
        if (isFullscreen) setWakeNonce((n) => n + 1);
      }}
      className={`relative w-full bg-black overflow-hidden flex flex-col justify-between group ${
        isFullscreen
          ? showChrome
            ? 'h-full rounded-none border-0'
            : 'h-full rounded-none border-0 cursor-none'
          : compact
            ? 'h-full rounded-xl border border-white/10'
            : 'h-full rounded-xl border border-white/10'
      } ${className}`}
    >
      {/* Persistent HTML5 <video> element so fullscreen survives channel/episode switches */}
      <video
        ref={videoRef}
        className={`w-full h-full object-contain bg-black ${isExternal ? 'opacity-15' : 'opacity-100'}`}
        playsInline
        onDoubleClick={() => void toggleFullscreen()}
      />

      {/* Idle placeholder */}
      {!media && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2 pointer-events-none">
          <Play className="w-10 h-10 opacity-35" />
          <p className="text-sm font-medium text-slate-300">Select a channel, movie, or episode</p>
          <p className="text-xs text-slate-500">
            Shortcuts: Ctrl+K Search · G EPG Grid · C Channel Drawer · Esc Back
          </p>
        </div>
      )}

      {/* External Player Active Overlay (MPV / VLC) */}
      {media && isExternal && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 backdrop-blur-md p-6 text-center gap-3">
          <div
            className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider"
            style={{
              background: 'var(--accent-surface)',
              border: '1px solid var(--accent-border)',
              color: 'var(--accent-bright)',
            }}
          >
            Playing in External {telemetry.engine.toUpperCase()}
          </div>
          <h3 className="text-base font-semibold text-white max-w-md truncate">{media.title}</h3>
          <p className="text-xs text-slate-400">
            Progress sync & remote controls active via{' '}
            {telemetry.engine === 'mpv' ? 'Windows Named Pipe IPC' : 'VLC HTTP Status Polling'}
          </p>
        </div>
      )}

      {/* Top Overlay: Title + Stream Telemetry HUD + Fullscreen 3s Countdown */}
      {media && (
        <div
          className={`absolute top-0 inset-x-0 p-3 flex items-start justify-between gap-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent transition-opacity duration-300 ${
            showChrome ? 'opacity-100 pointer-events-none' : 'opacity-0 invisible pointer-events-none'
          }`}
        >
          <div className="min-w-0 pointer-events-auto">
            <div className="flex items-center gap-2">
              {isArchive ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500 text-slate-950 uppercase tracking-wide shrink-0">
                  <RotateCcw className="w-2.5 h-2.5" /> CATCH-UP
                </span>
              ) : isLive ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white uppercase tracking-wide shrink-0">
                  LIVE
                </span>
              ) : null}
              <h2 className="text-sm font-semibold text-white truncate drop-shadow">
                {media.title}
              </h2>
              {isArchive && onReturnToLive && (
                <button
                  type="button"
                  onClick={onReturnToLive}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-600/90 hover:bg-red-500 text-white cursor-pointer shrink-0"
                >
                  <Radio className="w-2.5 h-2.5" /> Back to Live
                </button>
              )}
            </div>
            {media.subtitle && (
              <p className="text-xs text-slate-300 truncate mt-0.5">{media.subtitle}</p>
            )}
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
            {showTelemetry && telemetry.engine !== 'none' && (
              <div className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/65 border border-white/15 backdrop-blur-md text-[11px] font-mono text-slate-200">
                <span className="uppercase font-bold" style={{ color: 'var(--accent-light)' }}>
                  {telemetry.engine}
                </span>
                {telemetry.resolutionLabel && <span>{telemetry.resolutionLabel}</span>}
                {telemetry.fps > 0 && <span>{telemetry.fps}fps</span>}
                {telemetry.bitrateKbps > 0 && (
                  <span>
                    {telemetry.bitrateKbps >= 1000
                      ? `${(telemetry.bitrateKbps / 1000).toFixed(1)} Mbps`
                      : `${telemetry.bitrateKbps} kbps`}
                  </span>
                )}
                {telemetry.videoCodec && (
                  <span className="text-slate-400 truncate max-w-[90px]">
                    {telemetry.videoCodec}
                  </span>
                )}
                {telemetry.audioCodec && (
                  <span className="text-slate-400 truncate max-w-[70px]">
                    {telemetry.audioCodec}
                  </span>
                )}
                {telemetry.droppedFrames > 0 && (
                  <span className="text-amber-400">drop:{telemetry.droppedFrames}</span>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowTelemetry((v) => !v)}
              className="p-1.5 rounded-lg bg-black/55 hover:bg-black/80 border border-white/15 text-slate-200 cursor-pointer"
              title="Toggle Stream Telemetry HUD"
              aria-label="Toggle Stream Telemetry"
            >
              <Activity className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Unsupported Codec (HEVC / AC3 / EAC3) One-Click MPV/VLC Fallback Banner */}
      {media && unsupportedCodec && !isExternal && showChrome && (
        <div className="absolute top-14 inset-x-3 z-20 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-950/90 border border-amber-400/40 backdrop-blur-md text-xs text-amber-100 shadow-lg">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">{unsupportedCodec.message}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onFallbackToExternal('mpv')}
              className="px-2.5 py-1 rounded-lg font-semibold bg-amber-400 text-slate-950 hover:bg-amber-300 transition-colors cursor-pointer"
            >
              Open in MPV{detectedPlayers?.mpv.found ? '' : ' *'}
            </button>
            <button
              type="button"
              onClick={() => onFallbackToExternal('vlc')}
              className="px-2.5 py-1 rounded-lg font-semibold bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
            >
              Open in VLC
            </button>
            {onDismissUnsupportedCodec && (
              <button
                type="button"
                onClick={onDismissUnsupportedCodec}
                className="p-1 rounded-lg hover:bg-white/15 text-amber-200 hover:text-white cursor-pointer"
                aria-label="Dismiss codec notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bottom Transport Controls */}
      {media && (
        <div
          className={`absolute bottom-0 inset-x-0 p-2.5 bg-gradient-to-t from-black/90 via-black/60 to-transparent space-y-1.5 transition-opacity duration-300 ${
            showChrome ? 'opacity-100 pointer-events-auto' : 'opacity-0 invisible pointer-events-none'
          }`}
        >
          {!isLive && telemetry.durationSec > 0 && (
            <div className="flex items-center gap-2 text-[11px] font-mono text-slate-300">
              <span>{formatTimeSec(telemetry.positionSec)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, Math.floor(telemetry.durationSec))}
                value={Math.floor(telemetry.positionSec)}
                onChange={(e) => void controller.seek(Number(e.target.value))}
                className="flex-1 h-1.5 cursor-pointer"
                aria-label="Seek timeline"
              />
              <span>{formatTimeSec(telemetry.durationSec)}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => (telemetry.paused ? void controller.play() : void controller.pause())}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                aria-label={telemetry.paused ? 'Play' : 'Pause'}
              >
                {telemetry.paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={onStop}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer"
                aria-label="Stop"
              >
                <Square className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  const nextMuted = !muted;
                  setMuted(nextMuted);
                  void controller.setVolume(nextMuted ? 0 : volume);
                }}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 transition-colors cursor-pointer"
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted || volume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setMuted(v === 0);
                  void controller.setVolume(v);
                }}
                className="w-20 h-1 cursor-pointer hidden sm:block"
                aria-label="Volume"
              />
            </div>

            <div className="flex items-center gap-1.5 relative">
              {/* Tracks Selector */}
              {(telemetry.audioTracks.length > 0 || telemetry.subtitleTracks.length > 0) && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowTracksMenu((v) => !v)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                    title="Audio & Subtitle Tracks"
                    aria-label="Audio and subtitle tracks"
                  >
                    <Subtitles className="w-4 h-4" />
                  </button>
                  {showTracksMenu && (
                    <div className="absolute right-0 bottom-10 w-60 rounded-xl border vtx-panel-strong p-2 shadow-2xl text-xs space-y-2 z-30">
                      {telemetry.audioTracks.length > 0 && (
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-slate-400 px-1 mb-1">
                            Audio Tracks
                          </div>
                          {telemetry.audioTracks.map((tr) => (
                            <button
                              key={`a_${tr.id}`}
                              type="button"
                              onClick={() => {
                                void controller.setAudioTrack(tr.id);
                                setShowTracksMenu(false);
                              }}
                              className={`w-full text-left px-2 py-1 rounded-md cursor-pointer ${
                                tr.selected
                                  ? 'bg-white/20 text-white font-semibold'
                                  : 'text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {tr.title || tr.lang || `Audio ${tr.id}`}{' '}
                              {tr.codec ? `(${tr.codec})` : ''}
                            </button>
                          ))}
                        </div>
                      )}
                      {telemetry.subtitleTracks.length > 0 && (
                        <div>
                          <div className="text-[10px] font-semibold uppercase text-slate-400 px-1 mb-1">
                            Subtitles
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void controller.setSubtitleTrack('no');
                              setShowTracksMenu(false);
                            }}
                            className="w-full text-left px-2 py-1 rounded-md text-slate-300 hover:bg-white/10 cursor-pointer"
                          >
                            Off
                          </button>
                          {telemetry.subtitleTracks.map((tr) => (
                            <button
                              key={`s_${tr.id}`}
                              type="button"
                              onClick={() => {
                                void controller.setSubtitleTrack(tr.id);
                                setShowTracksMenu(false);
                              }}
                              className={`w-full text-left px-2 py-1 rounded-md cursor-pointer ${
                                tr.selected
                                  ? 'bg-white/20 text-white font-semibold'
                                  : 'text-slate-300 hover:bg-white/10'
                              }`}
                            >
                              {tr.title || tr.lang || `Subtitle ${tr.id}`}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Live DVR Record Toggle (.ts) */}
              {isLive && onToggleRecord && (
                <button
                  type="button"
                  onClick={onToggleRecord}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    isRecording
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'bg-white/10 hover:bg-white/20 text-slate-200'
                  }`}
                  title={isRecording ? 'Stop DVR Recording' : 'Record Live Channel (.ts)'}
                  aria-label={isRecording ? 'Stop DVR recording' : 'Record live channel'}
                >
                  <CircleDot className="w-3 h-3" />
                  <span>{isRecording ? 'REC' : 'Rec'}</span>
                </button>
              )}

              {/* One-Click External Player Switchers */}
              <button
                type="button"
                onClick={() => onFallbackToExternal('mpv')}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                title="Open current stream in MPV"
              >
                <ExternalLink className="w-3 h-3" />
                MPV
              </button>
              <button
                type="button"
                onClick={() => onFallbackToExternal('vlc')}
                className="px-2 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                title="Open current stream in VLC"
              >
                <ExternalLink className="w-3 h-3" />
                VLC
              </button>

              {/* Fullscreen Channel Drawer Button (C key) */}
              {channelsForDrawer.length > 0 && onSelectChannel && (
                <button
                  type="button"
                  onClick={() => onToggleDrawer()}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                  title="Channel Drawer (C)"
                  aria-label="Channel drawer"
                >
                  <List className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                aria-label="Toggle fullscreen"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen / Overlay Channel Drawer (C key) — stays inside fullscreen element */}
      {drawerOpen && channelsForDrawer.length > 0 && onSelectChannel && (
        <div className="absolute inset-y-0 right-0 w-72 z-30 border-l vtx-panel-strong flex flex-col shadow-2xl">
          <div className="p-2.5 border-b border-white/10 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">Channels (C)</span>
            <button
              type="button"
              onClick={() => onToggleDrawer(false)}
              className="p-1 rounded hover:bg-white/10 text-slate-300 cursor-pointer"
              aria-label="Close channel drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-2 border-b border-white/10">
            <input
              type="search"
              value={drawerQuery}
              onChange={(e) => setDrawerQuery(e.target.value)}
              placeholder="Filter channels…"
              className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
            />
          </div>
          <div className="flex-1 overflow-y-auto vtx-scroll p-1.5 space-y-0.5">
            {filteredDrawerChannels.map((ch) => {
              const active = media?.id === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onSelectChannel(ch)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                    active ? 'text-white font-semibold' : 'text-slate-300 hover:bg-white/10'
                  }`}
                  style={
                    active
                      ? { background: 'var(--accent-surface)', border: '1px solid var(--accent-border)' }
                      : undefined
                  }
                >
                  {ch.num !== undefined && (
                    <span className="text-[10px] font-mono text-slate-400 w-7 shrink-0">
                      {ch.num}
                    </span>
                  )}
                  <span className="truncate flex-1">{ch.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
