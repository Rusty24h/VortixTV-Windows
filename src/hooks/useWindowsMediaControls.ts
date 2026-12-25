import { useEffect, useRef } from 'react';
import type { CatalogItem, RichMediaMetadata, SeriesEpisode, SeriesSeason } from '../shared/types/media';
import type { EpgNowNextEntry, WindowMediaControlAction } from '../shared/types/ipc';
import type { StreamTelemetrySnapshot } from '../shared/types/playback';
import type { PortalProfile } from '../shared/types/profile';
import type { ActivePlaybackMedia } from '../core/desktopBridge';
import { getDesktopBridge } from '../core/desktopBridge';
import type { PlayerController } from '../core/playerController';
import {
  buildMediaSessionPayload,
  findAdjacentSeriesEpisode,
  SilentMediaSessionKeepalive,
} from '../core/mediaSessionBridge';
import vortixIconUrl from '../../build/icon.png';

interface UseWindowsMediaControlsOptions {
  activeMedia: ActivePlaybackMedia | null;
  activeMediaRef: React.MutableRefObject<ActivePlaybackMedia | null>;
  activeProfile: PortalProfile | null | undefined;
  telemetryRef: React.MutableRefObject<StreamTelemetrySnapshot>;
  subscribeTelemetry: (fn: (snap: StreamTelemetrySnapshot) => void) => () => void;
  nowNextByChannel: Record<string, EpgNowNextEntry>;
  liveChannelsRef: React.MutableRefObject<CatalogItem[]>;
  handlePlayChannelRef: React.MutableRefObject<
    ((ch: CatalogItem, playerOverride?: 'web' | 'mpv' | 'vlc') => Promise<void>) | null
  >;
  handlePlayEpisodeRef: React.MutableRefObject<
    | ((
        series: CatalogItem,
        ep: SeriesEpisode,
        resumeSec?: number,
        playerOverride?: 'web' | 'mpv' | 'vlc',
        meta?: RichMediaMetadata | null,
        seasons?: SeriesSeason[]
      ) => Promise<void>)
    | null
  >;
  controller: PlayerController;
  onStopPlayback: () => void;
}

/**
 * Integrates VortixTV cleanly with Windows 10/11 System Media Transport Controls (SMTC),
 * lock-screen & volume-flyout artwork, hardware media keys (Play/Pause/Next/Prev/Seek),
 * and Windows Taskbar thumbnail toolbar buttons — with zero root React re-renders.
 */
export function useWindowsMediaControls({
  activeMedia,
  activeMediaRef,
  activeProfile,
  telemetryRef,
  subscribeTelemetry,
  nowNextByChannel,
  liveChannelsRef,
  handlePlayChannelRef,
  handlePlayEpisodeRef,
  controller,
  onStopPlayback,
}: UseWindowsMediaControlsOptions) {
  const keepaliveRef = useRef<SilentMediaSessionKeepalive | null>(null);
  const lastPosSyncAtRef = useRef(0);
  const lastThumbarKeyRef = useRef('');

  const liveChannelId = activeMedia?.sourceChannel?.id;
  const nowProgramTitle = liveChannelId ? nowNextByChannel[liveChannelId]?.now?.title : undefined;

  const stepTrackRef = useRef<(delta: -1 | 1) => void>(() => undefined);
  stepTrackRef.current = (delta: -1 | 1) => {
    const curMedia = activeMediaRef.current;
    if (!curMedia) return;

    if (curMedia.sourceChannel) {
      const list = liveChannelsRef.current;
      if (list.length < 2) return;
      const idx = list.findIndex((c) => c.id === curMedia.sourceChannel!.id);
      if (idx < 0) return;
      const nextCh = list[(idx + delta + list.length) % list.length];
      if (nextCh && handlePlayChannelRef.current) {
        void handlePlayChannelRef.current(nextCh);
      }
      return;
    }

    if (curMedia.kind === 'series' && curMedia.sourceSeries && curMedia.currentEpisode) {
      const adjEp = findAdjacentSeriesEpisode(
        curMedia.seriesSeasons,
        curMedia.currentEpisode,
        delta
      );
      if (adjEp && handlePlayEpisodeRef.current) {
        const epPlayer =
          controller.getActiveEngine() === 'mpv-embedded' ? 'mpv' : undefined;
        void handlePlayEpisodeRef.current(
          curMedia.sourceSeries,
          adjEp,
          0,
          epPlayer,
          null,
          curMedia.seriesSeasons
        );
      }
    }
  };

  const onStopRef = useRef(onStopPlayback);
  onStopRef.current = onStopPlayback;

  const syncTaskbarAndKeepalive = (snap: StreamTelemetrySnapshot, media: ActivePlaybackMedia | null) => {
    const isExtOrMpv =
      snap.engine === 'mpv-embedded' || snap.engine === 'mpv' || snap.engine === 'vlc';

    if (!keepaliveRef.current) {
      keepaliveRef.current = new SilentMediaSessionKeepalive();
    }
    keepaliveRef.current.sync(Boolean(media && isExtOrMpv), snap.paused);

    // Sync Windows SMTC playbackState + VOD/Series timeline progress bar
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      const ms = navigator.mediaSession;
      try {
        if (!media) {
          ms.playbackState = 'none';
        } else {
          ms.playbackState = snap.paused ? 'paused' : 'playing';
          const now = Date.now();
          if (
            typeof ms.setPositionState === 'function' &&
            media.kind !== 'live' &&
            Number.isFinite(snap.durationSec) &&
            snap.durationSec > 0 &&
            now - lastPosSyncAtRef.current >= 1000
          ) {
            lastPosSyncAtRef.current = now;
            const pos = Math.max(0, Math.min(snap.durationSec, snap.positionSec || 0));
            ms.setPositionState({
              duration: snap.durationSec,
              playbackRate: snap.playbackRate || 1,
              position: pos,
            });
          }
        }
      } catch {
        // ignore invalid position state
      }
    }

    // Sync Windows Taskbar hover-preview thumbnail toolbar buttons (only on state transitions)
    const bridge = getDesktopBridge();
    if (!bridge?.window?.setMediaControls) return;
    const canStepPrev = Boolean(
      media &&
        ((media.sourceChannel && liveChannelsRef.current.length >= 2) ||
          findAdjacentSeriesEpisode(media.seriesSeasons, media.currentEpisode, -1))
    );
    const canStepNext = Boolean(
      media &&
        ((media.sourceChannel && liveChannelsRef.current.length >= 2) ||
          findAdjacentSeriesEpisode(media.seriesSeasons, media.currentEpisode, 1))
    );
    const isSeries = media?.kind === 'series';
    const nextKey = `${Boolean(media)}:${snap.paused}:${canStepPrev}:${canStepNext}:${isSeries}`;
    if (nextKey !== lastThumbarKeyRef.current) {
      lastThumbarKeyRef.current = nextKey;
      void bridge.window
        .setMediaControls({
          active: Boolean(media),
          paused: snap.paused,
          canStepPrev,
          canStepNext,
          prevTooltip: isSeries ? 'Previous Episode' : 'Previous Channel',
          nextTooltip: isSeries ? 'Next Episode' : 'Next Channel',
        })
        .catch(() => undefined);
    }
  };

  // Dispose silent keepalive audio element on unmount
  useEffect(() => {
    return () => {
      keepaliveRef.current?.dispose();
      keepaliveRef.current = null;
    };
  }, []);

  // 1. Windows SMTC Metadata + Hardware Media Key Action Handlers
  useEffect(() => {
    syncTaskbarAndKeepalive(telemetryRef.current, activeMedia);

    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!activeMedia) {
      try {
        ms.metadata = null;
        ms.playbackState = 'none';
        if (typeof ms.setPositionState === 'function') {
          ms.setPositionState();
        }
      } catch {
        // ignore
      }
      return;
    }

    try {
      const payload = buildMediaSessionPayload({
        media: activeMedia,
        nowProgramTitle,
        profileName: activeProfile?.name,
        fallbackArtworkUrl: vortixIconUrl,
      });
      ms.metadata = new MediaMetadata({
        title: payload.title,
        artist: payload.artist,
        album: payload.album,
        artwork: payload.artwork,
      });
      ms.playbackState = telemetryRef.current.paused ? 'paused' : 'playing';
    } catch {
      // ignore unsupported metadata/artwork errors
    }

    const safeSetHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // ignore unsupported action on older Chromium builds
      }
    };

    safeSetHandler('play', () => {
      void controller.play();
      try {
        ms.playbackState = 'playing';
      } catch {
        // ignore
      }
    });
    safeSetHandler('pause', () => {
      void controller.pause();
      try {
        ms.playbackState = 'paused';
      } catch {
        // ignore
      }
    });
    safeSetHandler('stop', () => {
      onStopRef.current();
    });
    safeSetHandler('seekbackward', (details) => {
      const offset = details?.seekOffset || 10;
      void controller.seek(Math.max(0, telemetryRef.current.positionSec - offset));
    });
    safeSetHandler('seekforward', (details) => {
      const offset = details?.seekOffset || 10;
      void controller.seek(telemetryRef.current.positionSec + offset);
    });
    safeSetHandler('seekto', (details) => {
      if (typeof details?.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        void controller.seek(Math.max(0, details.seekTime));
      }
    });
    safeSetHandler('previoustrack', () => stepTrackRef.current(-1));
    safeSetHandler('nexttrack', () => stepTrackRef.current(1));

    return () => {
      safeSetHandler('play', null);
      safeSetHandler('pause', null);
      safeSetHandler('stop', null);
      safeSetHandler('seekbackward', null);
      safeSetHandler('seekforward', null);
      safeSetHandler('seekto', null);
      safeSetHandler('previoustrack', null);
      safeSetHandler('nexttrack', null);
    };
  }, [activeMedia, activeProfile?.name, nowProgramTitle, controller, telemetryRef]);

  // 2. Subscribe to player telemetry without triggering React re-renders in App.tsx
  useEffect(() => {
    return subscribeTelemetry((snap) => {
      syncTaskbarAndKeepalive(snap, activeMediaRef.current);
    });
  }, [subscribeTelemetry, activeMediaRef]);

  // 3. Listen to Windows Taskbar Thumbnail Toolbar button clicks
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.window?.onMediaControlAction) return;
    return bridge.window.onMediaControlAction((action: WindowMediaControlAction) => {
      if (action === 'play-pause') {
        if (telemetryRef.current.paused) void controller.play();
        else void controller.pause();
      } else if (action === 'prev') {
        stepTrackRef.current(-1);
      } else if (action === 'next') {
        stepTrackRef.current(1);
      } else if (action === 'stop') {
        onStopRef.current();
      }
    });
  }, [controller, telemetryRef]);
}
