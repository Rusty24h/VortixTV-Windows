import type { DrmMeta } from './media';

export type ExternalPlayerKind = 'mpv' | 'vlc';
export type WebPlayerEngine = 'shaka' | 'hls' | 'mpegts' | 'html5';
export type ActivePlayerEngine = WebPlayerEngine | ExternalPlayerKind | 'none';

export type PlayerDetectionSource =
  | 'custom'
  | 'bundled'
  | 'path'
  | 'scoop'
  | 'chocolatey'
  | 'program-files'
  | 'none';

export interface DetectedPlayerInfo {
  player: ExternalPlayerKind;
  found: boolean;
  exePath: string | null;
  source: PlayerDetectionSource;
}

export interface DetectedPlayersResult {
  mpv: DetectedPlayerInfo;
  vlc: DetectedPlayerInfo;
}

export interface PlaybackTrack {
  id: string | number;
  type: 'audio' | 'sub' | 'video';
  title?: string;
  lang?: string;
  codec?: string;
  selected: boolean;
  external?: boolean;
}

export type ExternalPlaybackStatus =
  | 'starting'
  | 'playing'
  | 'paused'
  | 'ended'
  | 'closed'
  | 'error';

export type ExternalEndReason = 'eof' | 'manual' | 'stop' | 'error' | 'unknown';

export interface ExternalLaunchRequest {
  player: ExternalPlayerKind;
  proxyUrl: string;
  mediaId?: string;
  title?: string;
  resumeSec?: number;
  customExePath?: string;
  extraArgs?: string[];
}

export interface ExternalLaunchResult {
  sessionId: string;
  player: ExternalPlayerKind;
  pid: number | null;
  exePath: string;
}

export type ExternalControlCommand =
  | { action: 'pause' }
  | { action: 'resume' }
  | { action: 'togglePause' }
  | { action: 'stop' }
  | { action: 'seek'; positionSec: number }
  | { action: 'seekBy'; deltaSec: number }
  | { action: 'setVolume'; volume: number }
  | { action: 'setAudioTrack'; trackId: string | number }
  | { action: 'setSubtitleTrack'; trackId: string | number | 'no' };

export interface ExternalControlRequest {
  sessionId?: string;
  player?: ExternalPlayerKind;
  command: ExternalControlCommand;
}

export interface ExternalPlaybackStateEvent {
  sessionId: string;
  player: ExternalPlayerKind;
  mediaId?: string;
  state: ExternalPlaybackStatus;
  positionSec: number;
  durationSec: number;
  paused: boolean;
  tracks: PlaybackTrack[];
  eof: boolean;
  endReason?: ExternalEndReason;
  error?: string;
  updatedAt: number;
}

export interface PlaybackProgressRecord {
  mediaId: string;
  positionSec: number;
  durationSec: number;
  completed: boolean;
  player: ActivePlayerEngine;
  updatedAt: number;
}

export interface StreamTelemetrySnapshot {
  engine: ActivePlayerEngine;
  width: number;
  height: number;
  resolutionLabel: string;
  fps: number;
  bitrateKbps: number;
  droppedFrames: number;
  totalFrames: number;
  videoCodec: string;
  audioCodec: string;
  bufferedSec: number;
  positionSec: number;
  durationSec: number;
  paused: boolean;
  playbackRate: number;
  audioTracks: PlaybackTrack[];
  subtitleTracks: PlaybackTrack[];
}

export interface UnsupportedCodecNotice {
  detectedCodecs: string[];
  reason: string;
  message: string;
  suggestedPlayers: ExternalPlayerKind[];
}

export interface PlaybackSourceInput {
  proxyUrl: string;
  originalUrl?: string;
  mediaId?: string;
  title?: string;
  isLive?: boolean;
  resumeSec?: number;
  mimeType?: string;
  drmMeta?: DrmMeta;
  preferredEngine?: WebPlayerEngine | 'auto';
}
