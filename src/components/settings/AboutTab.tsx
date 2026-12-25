import React, { useMemo } from 'react';
import { ArrowDownToLine, Coffee, Copy, ExternalLink, Heart } from 'lucide-react';
import { getDesktopBridge } from '../../core/desktopBridge';
import { buildQrCodeSvg } from '../../core/qrSvg';
import { BrandMark } from '../BrandMark';
import { SettingsGroup, SettingsPageHeader } from './SettingsPrimitives';

export const KOFI_URL = 'https://ko-fi.com/rusty24h';
export const GITHUB_REPO_URL = 'https://github.com/Rusty24h/VortixTV-Windows';
export const GITHUB_RELEASES_URL = 'https://github.com/Rusty24h/VortixTV-Windows/releases';

interface AboutTabProps {
  appVersion: string;
  onOpenUpdates: () => void;
  onStatusMessage: (msg: string) => void;
}

export const AboutTab: React.FC<AboutTabProps> = ({
  appVersion,
  onOpenUpdates,
  onStatusMessage,
}) => {
  const kofiQr = useMemo(() => buildQrCodeSvg(KOFI_URL), []);

  const openExternalLink = (url: string) => {
    const bridge = getDesktopBridge();
    if (bridge?.app?.openExternal) {
      void bridge.app.openExternal(url);
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <>
      <SettingsPageHeader
        title="About VortixTV"
        subtitle="Standalone Windows x64 desktop IPTV player for Stalker MAG, Xtream Codes, M3U/M3U8, MPEG-DASH & ClearKey DRM."
      />

      <SettingsGroup title="Application">
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <BrandMark size={38} showWordmark={false} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-white">VortixTV for Windows</h3>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-white/10 text-slate-200">
                    v{appVersion}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Windows x64 · Electron + React + TypeScript · Built-in Dolby E-AC-3 &amp; Bundled MPV · MIT License
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenUpdates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" /> Check for Updates
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => openExternalLink(GITHUB_REPO_URL)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/15 text-slate-200 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" /> GitHub Repository
            </button>
            <button
              type="button"
              onClick={() => openExternalLink(GITHUB_RELEASES_URL)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/15 text-slate-200 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Release Notes
            </button>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Support Development">
        <div className="p-4">
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
            {kofiQr.ok && kofiQr.size && kofiQr.pathData && (
              <div className="flex flex-col items-center gap-2 p-3 rounded-2xl bg-black/35 border border-white/10 shrink-0">
                <div
                  className="w-40 h-40 rounded-xl bg-white p-2 shadow-lg flex items-center justify-center"
                  aria-label="Scan to support VortixTV on Ko-fi"
                >
                  <svg
                    viewBox={`0 0 ${kofiQr.size} ${kofiQr.size}`}
                    className="w-full h-full"
                    shapeRendering="crispEdges"
                    role="img"
                    aria-label="Ko-fi QR Code for https://ko-fi.com/rusty24h"
                  >
                    <rect width={kofiQr.size} height={kofiQr.size} fill="#ffffff" />
                    <path d={kofiQr.pathData} fill="#0a0f1d" />
                  </svg>
                </div>
                <span className="text-[11px] font-medium text-slate-300">Scan with phone camera</span>
              </div>
            )}

            <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FF5E5B]/15 text-[#ff8a88] border border-[#FF5E5B]/30">
                <Heart className="w-3 h-3" /> Free &amp; Open-Source
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-white">Support VortixTV on Ko-fi</h4>
                <p className="text-xs text-slate-400 leading-relaxed">
                  VortixTV for Windows is completely free and open-source with no ads or tracking. If
                  you find it useful, you can buy the developer a coffee on Ko-fi!
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openExternalLink(KOFI_URL)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer shadow-lg transition-opacity hover:opacity-90"
                  style={{ background: '#FF5E5B' }}
                >
                  <Coffee className="w-4 h-4" /> Support on Ko-fi
                  <ExternalLink className="w-3.5 h-3.5 opacity-85" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(KOFI_URL);
                    onStatusMessage('Copied Ko-fi link to clipboard.');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Link
                </button>
              </div>

              <div className="pt-1">
                <a
                  href={KOFI_URL}
                  onClick={(e) => {
                    e.preventDefault();
                    openExternalLink(KOFI_URL);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-mono text-blue-300 hover:text-blue-200 underline underline-offset-2"
                >
                  {KOFI_URL}
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="Disclaimer">
        <div className="p-4 text-xs text-slate-400 leading-relaxed">
          VortixTV for Windows is strictly a media player application. It does not include, host,
          sell, or provide any IPTV playlists, channels, streams, or media content. Users are
          responsible for supplying their own legally obtained playlists or portal subscriptions.
        </div>
      </SettingsGroup>
    </>
  );
};
