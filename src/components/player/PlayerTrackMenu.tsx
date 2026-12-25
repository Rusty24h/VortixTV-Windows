import React from 'react';
import { FileText, RotateCcw, Search } from 'lucide-react';
import type { OpenSubtitleSearchResult } from '../../shared/types/media';
import type {
  HdrToneMappingMode,
  PlaybackTrack,
  VideoPictureSettings,
} from '../../shared/types/playback';
import type {
  AmbientGlowMode,
  AppSettings,
  SubtitleEdgeKind,
  SubtitleFontKind,
  SubtitlePositionKind,
  SubtitleSizeKind,
} from '../../shared/types/profile';
import type { LoadedExternalSubtitle } from '../../core/subtitleEngine';
import { isDefaultPictureSettings } from '../../core/subtitleEngine';

export type PlayerTrackMenuTab = 'subtitles' | 'style' | 'picture' | 'audio';

interface PlayerTrackMenuProps {
  activeTab: PlayerTrackMenuTab;
  onChangeTab: (tab: PlayerTrackMenuTab) => void;
  settings?: AppSettings;
  subtitleTracks: PlaybackTrack[];
  audioTracks: PlaybackTrack[];
  primarySub: LoadedExternalSubtitle | null;
  secondarySub: LoadedExternalSubtitle | null;
  subOffsetSec: number;
  subtitleCueStyle: React.CSSProperties;
  pictureSettings: VideoPictureSettings;
  isEmbeddedMpv: boolean;
  onlineSubQuery: string;
  onlineSubLang: string;
  onlineSubProvider: 'free' | 'opensubtitles';
  onlineSubLoading: boolean;
  onlineSubErr: string;
  onlineSubResults: OpenSubtitleSearchResult[];
  onSetOnlineSubQuery: (q: string) => void;
  onSetOnlineSubLang: (lang: string) => void;
  onSetOnlineSubProvider: (p: 'free' | 'opensubtitles') => void;
  onSearchOnlineSubtitles: () => Promise<void>;
  onApplyOnlineSubtitle: (hit: OpenSubtitleSearchResult, slot: 'primary' | 'secondary') => Promise<void>;
  onLoadLocalSubtitle: (slot: 'primary' | 'secondary') => Promise<void>;
  onClearExternalSubtitles: () => void;
  onChangeSubOffset: (nextOffset: number) => void;
  onSelectEmbeddedSubTrack: (trackId: string | number | 'no', track?: PlaybackTrack) => void;
  onSelectAudioTrack: (trackId: string | number, track?: PlaybackTrack) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onQuickFeedback: (msg: string) => void;
}

export const PlayerTrackMenu: React.FC<PlayerTrackMenuProps> = ({
  activeTab,
  onChangeTab,
  settings,
  subtitleTracks,
  audioTracks,
  primarySub,
  secondarySub,
  subOffsetSec,
  subtitleCueStyle,
  pictureSettings,
  isEmbeddedMpv,
  onlineSubQuery,
  onlineSubLang,
  onlineSubProvider,
  onlineSubLoading,
  onlineSubErr,
  onlineSubResults,
  onSetOnlineSubQuery,
  onSetOnlineSubLang,
  onSetOnlineSubProvider,
  onSearchOnlineSubtitles,
  onApplyOnlineSubtitle,
  onLoadLocalSubtitle,
  onClearExternalSubtitles,
  onChangeSubOffset,
  onSelectEmbeddedSubTrack,
  onSelectAudioTrack,
  onUpdateSettings,
  onQuickFeedback,
}) => {
  const tabs: Array<{ id: PlayerTrackMenuTab; label: string }> = [
    { id: 'subtitles', label: 'Subtitles' },
    { id: 'style', label: 'Style' },
    { id: 'picture', label: 'Picture' },
    { id: 'audio', label: 'Audio' },
  ];

  const pictureModified = !isDefaultPictureSettings(pictureSettings);

  return (
    <div
      data-player-subtitles-menu="true"
      data-mpv-overlay="true"
      className="absolute right-0 bottom-10 w-[370px] max-w-[92vw] rounded-xl border vtx-panel-strong shadow-2xl text-xs z-30 overflow-hidden"
    >
      {/* Accessible 4-Tab Header: Subtitles | Style | Picture | Audio */}
      <div
        role="tablist"
        aria-label="Player subtitle, picture, and audio controls"
        className="vtx-tablist bg-black/35 px-1"
      >
        {tabs.map((tab, idx, arr) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`vtx-player-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChangeTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const nextIdx =
                    (idx + (e.key === 'ArrowRight' ? 1 : -1) + arr.length) % arr.length;
                  onChangeTab(arr[nextIdx].id);
                  document.getElementById(`vtx-player-tab-${arr[nextIdx].id}`)?.focus();
                }
              }}
              className="vtx-tab text-[11px] font-semibold text-center"
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="max-h-[420px] overflow-y-auto vtx-scroll p-3">
        {/* TAB 1: SUBTITLES */}
        <div
          role="tabpanel"
          aria-labelledby="vtx-player-tab-subtitles"
          hidden={activeTab !== 'subtitles'}
        >
          <div className="space-y-3">
            {subtitleTracks.length > 0 && (
              <div className="space-y-1 pb-2.5 border-b border-white/10">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Embedded Subtitles
                </div>
                <div className="max-h-28 overflow-y-auto vtx-scroll space-y-0.5">
                  <button
                    type="button"
                    onClick={() => onSelectEmbeddedSubTrack('no')}
                    className="w-full text-left px-2 py-1 rounded-md text-slate-300 hover:bg-white/10 cursor-pointer"
                  >
                    Off
                  </button>
                  {subtitleTracks.map((tr) => (
                    <button
                      key={`s_${tr.id}`}
                      type="button"
                      onClick={() => onSelectEmbeddedSubTrack(tr.id, tr)}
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
              </div>
            )}

            <div className="space-y-2 pb-2.5 border-b border-white/10">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  External Subtitles (.SRT / .VTT / .ASS)
                </span>
                {(primarySub || secondarySub) && (
                  <button
                    type="button"
                    onClick={onClearExternalSubtitles}
                    className="text-[10px] text-red-300 hover:underline cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void onLoadLocalSubtitle('primary')}
                  className="flex-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3 h-3" /> Load Primary
                </button>
                <button
                  type="button"
                  onClick={() => void onLoadLocalSubtitle('secondary')}
                  className="flex-1 px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3 h-3" /> Dual 2nd
                </button>
              </div>

              {primarySub && (
                <div className="text-[11px] text-emerald-300 truncate">
                  Primary: {primarySub.label} ({primarySub.cues.length} cues)
                </div>
              )}
              {secondarySub && (
                <div className="text-[11px] text-cyan-300 truncate">
                  Secondary: {secondarySub.label} ({secondarySub.cues.length} cues)
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-300">Sub Offset</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSubOffset(Math.max(-5, Math.round((subOffsetSec - 0.25) * 100) / 100))
                    }
                    className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                  >
                    -0.25s
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeSubOffset(0)}
                    title="Click to reset offset to 0s"
                    className="w-12 text-center font-mono text-[11px] text-slate-200 hover:text-white cursor-pointer"
                  >
                    {subOffsetSec > 0 ? '+' : ''}
                    {subOffsetSec.toFixed(2)}s
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSubOffset(Math.min(5, Math.round((subOffsetSec + 0.25) * 100) / 100))
                    }
                    className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                  >
                    +0.25s
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  OpenSubtitles Online Search
                </span>
                <div className="inline-flex rounded-md border border-white/10 bg-black/40 p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => onSetOnlineSubProvider('free')}
                    className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                      onlineSubProvider === 'free'
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Free (No Key)
                  </button>
                  {settings?.openSubtitlesApiKey && (
                    <button
                      type="button"
                      onClick={() => onSetOnlineSubProvider('opensubtitles')}
                      className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                        onlineSubProvider === 'opensubtitles'
                          ? 'bg-blue-500/25 text-blue-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      API Key
                    </button>
                  )}
                </div>
              </div>

              <div className="flex gap-1">
                <input
                  type="text"
                  data-online-sub-input="true"
                  value={onlineSubQuery}
                  onChange={(e) => onSetOnlineSubQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void onSearchOnlineSubtitles();
                  }}
                  placeholder="Movie or episode title…"
                  className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-black/40 border border-white/15 text-[11px] text-white"
                />
                <select
                  value={onlineSubLang}
                  onChange={(e) => onSetOnlineSubLang(e.target.value)}
                  aria-label="Online subtitle language"
                  className="px-1.5 py-1.5 rounded-lg bg-black/45 border border-white/15 text-[11px] text-slate-200 cursor-pointer"
                >
                  <option value="all" className="bg-slate-900">All</option>
                  <option value="en" className="bg-slate-900">EN</option>
                  <option value="ar" className="bg-slate-900">AR</option>
                  <option value="fr" className="bg-slate-900">FR</option>
                  <option value="es" className="bg-slate-900">ES</option>
                  <option value="de" className="bg-slate-900">DE</option>
                  <option value="it" className="bg-slate-900">IT</option>
                  <option value="pt" className="bg-slate-900">PT</option>
                  <option value="tr" className="bg-slate-900">TR</option>
                  <option value="ru" className="bg-slate-900">RU</option>
                  <option value="nl" className="bg-slate-900">NL</option>
                  <option value="pl" className="bg-slate-900">PL</option>
                </select>
                <button
                  type="button"
                  data-online-sub-search-btn="true"
                  disabled={onlineSubLoading}
                  onClick={() => void onSearchOnlineSubtitles()}
                  className="px-2.5 py-1.5 rounded-lg text-white cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--accent-primary)' }}
                  aria-label="Search OpenSubtitles"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>

              {onlineSubLoading && (
                <div className="text-[11px] text-slate-400">Searching free subtitles…</div>
              )}
              {onlineSubErr && <div className="text-[10px] text-amber-300">{onlineSubErr}</div>}
              {onlineSubResults.length > 0 && (
                <div className="max-h-36 overflow-y-auto vtx-scroll space-y-1 pt-0.5">
                  {onlineSubResults.slice(0, 12).map((hit) => (
                    <div
                      key={`${hit.fileId}_${hit.downloadUrl || ''}`}
                      className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 flex items-center justify-between gap-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => void onApplyOnlineSubtitle(hit, 'primary')}
                        className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
                        title="Load as primary subtitle"
                      >
                        <span className="truncate text-[11px] text-slate-200">
                          {hit.release || hit.fileName}
                        </span>
                        <span className="text-[10px] font-mono uppercase text-blue-300 shrink-0">
                          {hit.language}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onApplyOnlineSubtitle(hit, 'secondary')}
                        className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9px] font-semibold text-cyan-200 shrink-0 cursor-pointer"
                        title="Load as secondary dual subtitle"
                      >
                        +2nd
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* TAB 2: LIVE IN-PLAYER SUBTITLE STYLING */}
        <div role="tabpanel" aria-labelledby="vtx-player-tab-style" hidden={activeTab !== 'style'}>
          <div className="space-y-3" data-player-subtitle-style-panel="true">
            <div className="h-14 rounded-lg border border-white/10 bg-gradient-to-br from-slate-900 to-black flex items-center justify-center px-2 overflow-hidden">
              <span
                dir="auto"
                className="px-2.5 py-0.5 rounded text-center leading-tight truncate max-w-full"
                style={subtitleCueStyle}
              >
                Subtitle Preview
              </span>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Text Size
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'small' as SubtitleSizeKind, label: 'Small' },
                    { id: 'medium' as SubtitleSizeKind, label: 'Medium' },
                    { id: 'large' as SubtitleSizeKind, label: 'Large' },
                    { id: 'xlarge' as SubtitleSizeKind, label: 'X-Large' },
                  ] as const
                ).map((sz) => {
                  const active = (settings?.subtitleSize || 'medium') === sz.id;
                  return (
                    <button
                      key={sz.id}
                      type="button"
                      data-player-sub-size={sz.id}
                      onClick={() => {
                        onUpdateSettings?.({ subtitleSize: sz.id });
                        onQuickFeedback(`Subtitle Size: ${sz.label}`);
                      }}
                      className={`py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                        active ? 'text-white shadow' : 'bg-white/5 hover:bg-white/15 text-slate-300'
                      }`}
                      style={active ? { background: 'var(--accent-primary)' } : undefined}
                    >
                      {sz.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Font
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'sans' as SubtitleFontKind, label: 'Sans' },
                    { id: 'serif' as SubtitleFontKind, label: 'Serif' },
                    { id: 'mono' as SubtitleFontKind, label: 'Mono' },
                    { id: 'rounded' as SubtitleFontKind, label: 'Round' },
                  ] as const
                ).map((f) => {
                  const active = (settings?.subtitleFont || 'sans') === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onUpdateSettings?.({ subtitleFont: f.id })}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-white/20 text-white font-semibold'
                          : 'bg-white/5 hover:bg-white/15 text-slate-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Color
              </span>
              <div className="flex items-center gap-1.5">
                {['#ffffff', '#fde047', '#67e8f9', '#86efac', '#fdba74', '#cbd5e1'].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => onUpdateSettings?.({ subtitleColor: hex })}
                    className={`w-5 h-5 rounded-full border-2 cursor-pointer transition-transform ${
                      (settings?.subtitleColor || '#ffffff') === hex
                        ? 'border-blue-400 scale-110'
                        : 'border-white/25'
                    }`}
                    style={{ background: hex }}
                    aria-label={`Subtitle color ${hex}`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Edge / Shadow
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'outline' as SubtitleEdgeKind, label: 'Outline' },
                    { id: 'shadow' as SubtitleEdgeKind, label: 'Shadow' },
                    { id: 'raised' as SubtitleEdgeKind, label: 'Raised' },
                    { id: 'none' as SubtitleEdgeKind, label: 'None' },
                  ] as const
                ).map((ed) => {
                  const active = (settings?.subtitleEdge || 'outline') === ed.id;
                  return (
                    <button
                      key={ed.id}
                      type="button"
                      onClick={() => onUpdateSettings?.({ subtitleEdge: ed.id })}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-white/20 text-white font-semibold'
                          : 'bg-white/5 hover:bg-white/15 text-slate-300'
                      }`}
                    >
                      {ed.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Position
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'bottom' as SubtitlePositionKind, label: 'Bottom' },
                    { id: 'raised' as SubtitlePositionKind, label: 'Raised' },
                    { id: 'top' as SubtitlePositionKind, label: 'Top' },
                  ] as const
                ).map((pos) => {
                  const active = (settings?.subtitlePosition || 'bottom') === pos.id;
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => onUpdateSettings?.({ subtitlePosition: pos.id })}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-white/20 text-white font-semibold'
                          : 'bg-white/5 hover:bg-white/15 text-slate-300'
                      }`}
                    >
                      {pos.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Background Box
                </span>
                <span className="font-mono text-slate-300">{settings?.subtitleBgOpacity ?? 68}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={95}
                step={5}
                value={settings?.subtitleBgOpacity ?? 68}
                onChange={(e) => onUpdateSettings?.({ subtitleBgOpacity: Number(e.target.value) })}
                aria-label="Subtitle background opacity"
                className="w-full cursor-pointer"
              />
            </div>

            <label className="flex items-center justify-between gap-2 pt-1 border-t border-white/10 cursor-pointer">
              <span className="text-slate-200 text-[11px]">Dual Subtitles</span>
              <input
                type="checkbox"
                checked={Boolean(settings?.dualSubtitlesEnabled)}
                onChange={(e) => onUpdateSettings?.({ dualSubtitlesEnabled: e.target.checked })}
                className="w-3.5 h-3.5 accent-blue-500 cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* TAB 3: LIVE PICTURE CONTROLS (Deinterlace, HDR Tone-Mapping, Color Sliders) */}
        <div
          role="tabpanel"
          aria-labelledby="vtx-player-tab-picture"
          hidden={activeTab !== 'picture'}
        >
          <div className="space-y-3" data-player-picture-panel="true">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Picture &amp; Broadcast Filters
              </span>
              {pictureModified && (
                <button
                  type="button"
                  data-player-picture-reset="true"
                  onClick={() => {
                    onUpdateSettings?.({
                      videoDeinterlace: false,
                      videoHdrToneMapping: 'auto',
                      videoBrightness: 0,
                      videoContrast: 0,
                      videoSaturation: 0,
                    });
                    onQuickFeedback('Picture settings reset');
                  }}
                  className="inline-flex items-center gap-1 text-[10px] text-blue-300 hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-2.5 h-2.5" /> Reset
                </button>
              )}
            </div>

            <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white/5 border border-white/10 cursor-pointer">
              <div>
                <div className="text-[11px] font-semibold text-white">
                  Deinterlace (1080i Sports)
                </div>
                <div className="text-[10px] text-slate-400">
                  {isEmbeddedMpv
                    ? 'Active in MPV'
                    : 'Applies in MPV'}
                </div>
              </div>
              <input
                type="checkbox"
                data-player-deinterlace-toggle="true"
                checked={pictureSettings.deinterlace}
                onChange={(e) => {
                  onUpdateSettings?.({ videoDeinterlace: e.target.checked });
                  onQuickFeedback(e.target.checked ? 'Deinterlace: ON' : 'Deinterlace: OFF');
                }}
                className="w-3.5 h-3.5 accent-blue-500 cursor-pointer"
              />
            </label>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Ambient Cinema Glow
                </span>
                <span className="text-[10px] text-slate-400">
                  {isEmbeddedMpv ? 'Stage glow' : 'Dynamic backlight'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'off' as AmbientGlowMode, label: 'Off' },
                    { id: 'subtle' as AmbientGlowMode, label: 'Subtle' },
                    { id: 'vivid' as AmbientGlowMode, label: 'Vivid' },
                  ] as const
                ).map((mode) => {
                  const active = (settings?.ambientGlow || 'subtle') === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      data-player-ambient-glow={mode.id}
                      onClick={() => {
                        onUpdateSettings?.({ ambientGlow: mode.id });
                        onQuickFeedback(`Ambient Glow: ${mode.label}`);
                      }}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'text-white font-semibold'
                          : 'bg-white/5 hover:bg-white/15 text-slate-300'
                      }`}
                      style={active ? { background: 'var(--accent-primary)' } : undefined}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                HDR Tone-Mapping (MPV)
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'auto' as HdrToneMappingMode, label: 'Auto' },
                    { id: 'bt.2446a' as HdrToneMappingMode, label: 'BT.2446' },
                    { id: 'hable' as HdrToneMappingMode, label: 'Hable' },
                    { id: 'clip' as HdrToneMappingMode, label: 'Clip' },
                  ] as const
                ).map((tm) => {
                  const active = pictureSettings.hdrToneMapping === tm.id;
                  return (
                    <button
                      key={tm.id}
                      type="button"
                      onClick={() => {
                        onUpdateSettings?.({ videoHdrToneMapping: tm.id });
                        onQuickFeedback(`HDR Tone-Map: ${tm.label}`);
                      }}
                      className={`py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'text-white font-semibold'
                          : 'bg-white/5 hover:bg-white/15 text-slate-300'
                      }`}
                      style={active ? { background: 'var(--accent-primary)' } : undefined}
                    >
                      {tm.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {(
              [
                {
                  key: 'videoBrightness' as const,
                  label: 'Brightness',
                  val: pictureSettings.brightness,
                },
                {
                  key: 'videoContrast' as const,
                  label: 'Contrast',
                  val: pictureSettings.contrast,
                },
                {
                  key: 'videoSaturation' as const,
                  label: 'Saturation',
                  val: pictureSettings.saturation,
                },
              ] as const
            ).map((sl) => (
              <div key={sl.key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {sl.label}
                  </span>
                  <span className="font-mono text-slate-300">
                    {sl.val > 0 ? `+${sl.val}` : sl.val}
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={2}
                  value={sl.val}
                  onChange={(e) => onUpdateSettings?.({ [sl.key]: Number(e.target.value) })}
                  aria-label={`Picture ${sl.label}`}
                  className="w-full cursor-pointer"
                />
              </div>
            ))}
          </div>
        </div>

        {/* TAB 4: AUDIO */}
        <div role="tabpanel" aria-labelledby="vtx-player-tab-audio" hidden={activeTab !== 'audio'}>
          <div className="space-y-3">
            {audioTracks.length > 0 && (
              <div className="space-y-1 pb-2.5 border-b border-white/10">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Stream Audio Tracks
                </div>
                {audioTracks.map((tr) => (
                  <button
                    key={`a_${tr.id}`}
                    type="button"
                    onClick={() => onSelectAudioTrack(tr.id, tr)}
                    className={`w-full text-left px-2 py-1 rounded-md cursor-pointer ${
                      tr.selected
                        ? 'bg-white/20 text-white font-semibold'
                        : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {tr.title || tr.lang || `Audio ${tr.id}`} {tr.codec ? `(${tr.codec})` : ''}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Audio Tuning
              </div>
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-slate-200">Night Mode (Compressor)</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings?.audioNightMode)}
                  onChange={(e) => {
                    onUpdateSettings?.({ audioNightMode: e.target.checked });
                    onQuickFeedback(
                      e.target.checked ? 'Audio Night Mode: ON' : 'Audio Night Mode: OFF'
                    );
                  }}
                  className="w-3.5 h-3.5 accent-purple-500 cursor-pointer"
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-300">Audio Sync</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings?.({
                        audioDelayMs: Math.max(-500, (settings?.audioDelayMs || 0) - 50),
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                  >
                    -50ms
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings?.({ audioDelayMs: 0 })}
                    title="Click to reset audio sync"
                    className="w-14 text-center font-mono text-[11px] text-slate-200 hover:text-white cursor-pointer"
                  >
                    {(settings?.audioDelayMs || 0) > 0 ? '+' : ''}
                    {settings?.audioDelayMs || 0}ms
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateSettings?.({
                        audioDelayMs: Math.min(2000, (settings?.audioDelayMs || 0) + 50),
                      })
                    }
                    className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[11px] cursor-pointer"
                  >
                    +50ms
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
