import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, QrCode, Smartphone } from 'lucide-react';
import { getDesktopBridge } from '../../core/desktopBridge';
import { buildQrCodeSvg } from '../../core/qrSvg';
import { SettingsGroup, SettingsPageHeader } from './SettingsPrimitives';

interface SyncTabProps {
  onVtxImported: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

export const SyncTab: React.FC<SyncTabProps> = ({ onVtxImported, onStatusMessage }) => {
  const [exportedCode, setExportedCode] = useState('');
  const [exportMode, setExportMode] = useState<'full' | 'compact'>('full');
  const [importCode, setImportCode] = useState('');

  const qrResult = useMemo(
    () => (exportedCode ? buildQrCodeSvg(exportedCode) : null),
    [exportedCode]
  );

  const handleExportVtx = async (mode: 'full' | 'compact') => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const code = await bridge.sync.exportVtxCode(mode === 'compact' ? { compactQr: true } : undefined);
    setExportMode(mode);
    setExportedCode(code);
    onStatusMessage(
      mode === 'compact'
        ? 'Generated compact VTX1: QR code (profiles & theme).'
        : 'Generated Tizen-compatible VTX1: sync code & QR.'
    );
  };

  const handleDownloadQrSvg = () => {
    if (!qrResult?.ok || !qrResult.svgMarkup) return;
    const blob = new Blob([qrResult.svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vortixtv-vtx1-${exportMode}-qr.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatusMessage('Saved scannable VTX1: QR code SVG.');
  };

  const handleImportVtx = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !importCode.trim()) return;
    const res = await bridge.sync.importVtxCode(importCode.trim());
    if (res.ok) {
      await onVtxImported();
      setImportCode('');
      onStatusMessage(
        `Imported VTX1: sync (${res.restoredProfiles} profiles, ${res.restoredKeys} settings).`
      );
    } else {
      onStatusMessage(res.error || 'Failed to parse VTX1: code.');
    }
  };

  return (
    <>
      <SettingsPageHeader
        title="VTX1: Portable Sync & QR Code"
        subtitle="100% compatible with VortixTV on Samsung Tizen TVs. Transfer portal profiles, favorites, and theme settings via scannable QR code or one-click paste."
      />

      <SettingsGroup title="Export sync code & scannable QR">
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-400">
              Generate a portable string and scannable QR code to move your setup to another device.
            </span>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleExportVtx('full')}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ background: 'var(--accent-primary)' }}
              >
                <QrCode className="w-3.5 h-3.5" /> Generate Code &amp; QR
              </button>
              <button
                type="button"
                onClick={() => void handleExportVtx('compact')}
                className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                title="Profiles & Theme only — smallest, easiest-to-scan QR code"
              >
                <Smartphone className="w-3.5 h-3.5" /> Compact QR
              </button>
              {exportedCode && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(exportedCode);
                    onStatusMessage('Copied VTX1: code to clipboard.');
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <Copy className="w-3 h-3" /> Copy
                </button>
              )}
            </div>
          </div>

          {exportedCode && (
            <div className="grid grid-cols-1 md:grid-cols-[232px_1fr] gap-4 items-start">
              <div className="flex flex-col items-center gap-2.5 p-3.5 rounded-2xl bg-black/35 border border-white/10">
                {qrResult?.ok && qrResult.size && qrResult.pathData ? (
                  <>
                    <div
                      className="w-48 h-48 rounded-xl bg-white p-2 shadow-lg flex items-center justify-center"
                      aria-label="Scannable VTX1 Sync QR Code"
                    >
                      <svg
                        viewBox={`0 0 ${qrResult.size} ${qrResult.size}`}
                        className="w-full h-full"
                        shapeRendering="crispEdges"
                        role="img"
                        aria-label="VTX1 Sync QR Code"
                      >
                        <rect width={qrResult.size} height={qrResult.size} fill="#ffffff" />
                        <path d={qrResult.pathData} fill="#0a0f1d" />
                      </svg>
                    </div>
                    <div className="text-[11px] text-slate-300 text-center">
                      <span className="font-semibold text-white">
                        {exportMode === 'compact' ? 'Compact QR' : 'Full Sync QR'}
                      </span>{' '}
                      · v{qrResult.version} · {qrResult.byteLength.toLocaleString()} B
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadQrSvg}
                      className="w-full px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Save QR (.svg)
                    </button>
                  </>
                ) : (
                  <div className="text-center space-y-2.5 py-4 px-2">
                    <QrCode className="w-8 h-8 text-amber-300 mx-auto opacity-80" />
                    <p className="text-xs text-amber-200 leading-relaxed">
                      {qrResult?.error || 'Sync code is too large for a single QR code.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleExportVtx('compact')}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      Generate Compact QR
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2 min-w-0">
                <div className="text-[11px] text-slate-400">
                  Scan this QR code with your phone camera to copy the <code className="text-slate-200">VTX1:</code>{' '}
                  string, or paste it directly into VortixTV on Samsung Tizen TV or another PC.
                </div>
                <textarea
                  readOnly
                  rows={7}
                  value={exportedCode}
                  className="w-full p-3 rounded-xl text-[11px] font-mono bg-black/45 border border-white/10 text-slate-300"
                />
              </div>
            </div>
          )}

          {!exportedCode && (
            <textarea
              readOnly
              rows={3}
              value=""
              placeholder="Click Generate Code & QR to produce a scannable QR code and VTX1: string…"
              className="w-full p-3 rounded-xl text-[11px] font-mono bg-black/45 border border-white/10 text-slate-300"
            />
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup title="Import sync code">
        <div className="p-4 space-y-3">
          <textarea
            rows={4}
            value={importCode}
            onChange={(e) => setImportCode(e.target.value)}
            placeholder="Paste a VTX1:... sync code from VortixTV Tizen, phone QR scan, or another PC"
            className="w-full p-3 rounded-xl text-[11px] font-mono bg-black/45 border border-white/15 text-white focus:outline-none focus:border-white/35"
          />
          <button
            type="button"
            onClick={() => void handleImportVtx()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
            style={{ background: 'var(--accent-primary)' }}
          >
            <Check className="w-3.5 h-3.5" /> Apply VTX1: Sync Code
          </button>
        </div>
      </SettingsGroup>
    </>
  );
};
