import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { getDesktopBridge } from '../../core/desktopBridge';
import { SettingsGroup, SettingsPageHeader } from './SettingsPrimitives';

interface SyncTabProps {
  onVtxImported: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
}

export const SyncTab: React.FC<SyncTabProps> = ({ onVtxImported, onStatusMessage }) => {
  const [exportedCode, setExportedCode] = useState('');
  const [importCode, setImportCode] = useState('');

  const handleExportVtx = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const code = await bridge.sync.exportVtxCode();
    setExportedCode(code);
    onStatusMessage('Generated Tizen-compatible VTX1: sync code.');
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
        title="VTX1: Portable Sync Codes"
        subtitle="100% compatible with VortixTV on Samsung Tizen TVs. Transfer portal profiles, favorites, and theme settings in one paste."
      />

      <SettingsGroup title="Export sync code">
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">
              Generate a portable string to move your setup to another device.
            </span>
            <div className="flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleExportVtx()}
                className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ background: 'var(--accent-primary)' }}
              >
                Generate Code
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
          <textarea
            readOnly
            rows={4}
            value={exportedCode}
            placeholder="Click Generate Code to produce a VTX1: string…"
            className="w-full p-3 rounded-xl text-[11px] font-mono bg-black/45 border border-white/10 text-slate-300"
          />
        </div>
      </SettingsGroup>

      <SettingsGroup title="Import sync code">
        <div className="p-4 space-y-3">
          <textarea
            rows={4}
            value={importCode}
            onChange={(e) => setImportCode(e.target.value)}
            placeholder="Paste a VTX1:... sync code from VortixTV Tizen or another PC"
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
