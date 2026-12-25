import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  CatalogItem,
  DvrRecordingRecord,
  SeriesEpisode,
  SeriesSeason,
  VodDownloadRecord,
} from '../shared/types/media';
import type { AppSettings } from '../shared/types/profile';
import { getDesktopBridge } from '../core/desktopBridge';
import { cleanSubtitleTitle } from '../core/subtitleEngine';

interface UseDownloadsAndDvrOptions {
  activeProfileId: string;
  settingsRef: React.MutableRefObject<AppSettings>;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  resolveStreamToProxy: (
    rawUrl: string,
    opts: {
      drmMeta?: CatalogItem['drmMeta'];
      isLive?: boolean;
      cmd?: string;
      streamType?: 'itv' | 'vod' | 'series';
      seriesNum?: number;
      multiView?: boolean;
    }
  ) => Promise<{ proxyUrl: string; originalUrl: string }>;
  showToast: (msg: string) => void;
}

export function useDownloadsAndDvr({
  activeProfileId,
  settingsRef,
  setSettings,
  resolveStreamToProxy,
  showToast,
}: UseDownloadsAndDvrOptions) {
  const [dvrRecordings, setDvrRecordings] = useState<DvrRecordingRecord[]>([]);
  const [vodDownloads, setVodDownloads] = useState<VodDownloadRecord[]>([]);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    void bridge.dvr.list().then(setDvrRecordings).catch(() => undefined);
    void bridge.downloads.list().then(setVodDownloads).catch(() => undefined);
    const unsubDvr = bridge.dvr.onStateChanged(setDvrRecordings);
    const unsubDl = bridge.downloads.onStateChanged(setVodDownloads);
    return () => {
      unsubDvr();
      unsubDl();
    };
  }, []);

  const recordingChannelIdSet = useMemo(
    () => new Set(dvrRecordings.filter((r) => r.status === 'recording').map((r) => r.channelId)),
    [dvrRecordings]
  );

  const handleToggleRecordChannel = useCallback(
    async (channel: CatalogItem) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const activeRec = dvrRecordings.find(
        (r) => r.status === 'recording' && r.channelId === channel.id
      );
      if (activeRec) {
        await bridge.dvr.stop(activeRec.id);
        showToast(`Stopped recording "${channel.name}".`);
        return;
      }
      try {
        const { proxyUrl } = await resolveStreamToProxy(channel.cmd, {
          drmMeta: channel.drmMeta,
          isLive: false,
          cmd: channel.cmd,
          streamType: 'itv',
          multiView: true,
        });
        await bridge.dvr.start({
          channelId: channel.id,
          channelName: channel.name,
          profileId: activeProfileId || undefined,
          proxyUrl,
        });
        showToast(`Recording "${channel.name}" (.ts) started.`);
      } catch (err) {
        showToast(`Recording error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, dvrRecordings, resolveStreamToProxy, showToast]
  );

  const handleBrowseDownloadsDir = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return null;
    const dir = await bridge.downloads.browseDir();
    if (dir) {
      setSettings((s) => ({ ...s, downloadsDir: dir }));
      showToast(`VOD download folder set to: ${dir}`);
    }
    return dir;
  }, [setSettings, showToast]);

  const pickOutputDirIfNeeded = useCallback(async (): Promise<string | undefined | null> => {
    const bridge = getDesktopBridge();
    if (!bridge) return null;
    let outputDir = settingsRef.current.downloadsDir || undefined;
    if (settingsRef.current.askDownloadFolder) {
      const picked = await bridge.downloads.browseDir();
      if (!picked) return null; // user cancelled picker
      outputDir = picked;
      setSettings((s) => ({ ...s, downloadsDir: picked }));
    }
    return outputDir;
  }, [settingsRef, setSettings]);

  const handleDownloadVod = useCallback(
    async (item: CatalogItem) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      try {
        const outputDir = await pickOutputDirIfNeeded();
        if (outputDir === null) return;
        const { proxyUrl, originalUrl } = await resolveStreamToProxy(item.cmd, {
          drmMeta: item.drmMeta,
          isLive: false,
          cmd: item.cmd,
          streamType: 'vod',
        });
        const extMatch = originalUrl.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i);
        await bridge.downloads.start({
          mediaId: item.id,
          title: item.name,
          kind: 'vod',
          profileId: activeProfileId || undefined,
          poster: item.poster,
          proxyUrl,
          ext: item.ext || extMatch?.[1] || 'mp4',
          outputDir,
          downloadSidecarSub: settingsRef.current.downloadSidecarSubtitles !== false,
          subtitleQuery: cleanSubtitleTitle(item.name),
        });
        showToast(
          outputDir
            ? `Queued offline download: "${item.name}" → ${outputDir}`
            : `Queued offline download: "${item.name}"`
        );
      } catch (err) {
        showToast(`Download error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, pickOutputDirIfNeeded, resolveStreamToProxy, settingsRef, showToast]
  );

  const handleDownloadEpisode = useCallback(
    async (series: CatalogItem, ep: SeriesEpisode) => {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      try {
        const outputDir = await pickOutputDirIfNeeded();
        if (outputDir === null) return;
        const { proxyUrl, originalUrl } = await resolveStreamToProxy(ep.cmd, {
          drmMeta: ep.drmMeta || series.drmMeta,
          isLive: false,
          cmd: ep.cmd,
          streamType: 'series',
          seriesNum: ep.seriesNum,
        });
        const extMatch = originalUrl.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i);
        const dlTitle = `${series.name} - S${ep.seasonNum}E${ep.episodeNum} - ${ep.title}`;
        await bridge.downloads.start({
          mediaId: ep.id,
          title: dlTitle,
          kind: 'series',
          profileId: activeProfileId || undefined,
          poster: series.poster,
          proxyUrl,
          ext: ep.ext || extMatch?.[1] || 'mp4',
          outputDir,
          downloadSidecarSub: settingsRef.current.downloadSidecarSubtitles !== false,
          subtitleQuery: cleanSubtitleTitle(series.name),
          seasonNum: ep.seasonNum,
          episodeNum: ep.episodeNum,
        });
        showToast(
          outputDir
            ? `Queued episode download: S${ep.seasonNum}E${ep.episodeNum} → ${outputDir}`
            : `Queued episode download: S${ep.seasonNum}E${ep.episodeNum}`
        );
      } catch (err) {
        showToast(`Download error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, pickOutputDirIfNeeded, resolveStreamToProxy, settingsRef, showToast]
  );

  const handleDownloadSeason = useCallback(
    async (series: CatalogItem, season: SeriesSeason) => {
      const bridge = getDesktopBridge();
      if (!bridge || !season.episodes.length) return;
      try {
        const outputDir = await pickOutputDirIfNeeded();
        if (outputDir === null) return;
        let queued = 0;
        const wantSubs = settingsRef.current.downloadSidecarSubtitles !== false;
        const cleanQuery = cleanSubtitleTitle(series.name);
        for (const ep of season.episodes) {
          try {
            const { proxyUrl, originalUrl } = await resolveStreamToProxy(ep.cmd, {
              drmMeta: ep.drmMeta || series.drmMeta,
              isLive: false,
              cmd: ep.cmd,
              streamType: 'series',
              seriesNum: ep.seriesNum,
            });
            const extMatch = originalUrl.match(/\.([a-z0-9]{2,4})(?:[?#]|$)/i);
            const dlTitle = `${series.name} - S${ep.seasonNum}E${ep.episodeNum} - ${ep.title}`;
            await bridge.downloads.start({
              mediaId: ep.id,
              title: dlTitle,
              kind: 'series',
              profileId: activeProfileId || undefined,
              poster: series.poster,
              proxyUrl,
              ext: ep.ext || extMatch?.[1] || 'mp4',
              outputDir,
              downloadSidecarSub: wantSubs,
              subtitleQuery: cleanQuery,
              seasonNum: ep.seasonNum,
              episodeNum: ep.episodeNum,
            });
            queued += 1;
          } catch {
            // continue queueing remaining episodes in season
          }
        }
        showToast(
          queued > 0
            ? `Queued ${queued} episode${queued > 1 ? 's' : ''} from ${season.name}${wantSubs ? ' (with .srt subs)' : ''}.`
            : `Could not queue episodes from ${season.name}.`
        );
      } catch (err) {
        showToast(`Season download error: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeProfileId, pickOutputDirIfNeeded, resolveStreamToProxy, settingsRef, showToast]
  );

  return {
    dvrRecordings,
    vodDownloads,
    recordingChannelIdSet,
    handleToggleRecordChannel,
    handleBrowseDownloadsDir,
    handleDownloadVod,
    handleDownloadEpisode,
    handleDownloadSeason,
  };
}
