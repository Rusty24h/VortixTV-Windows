import React, { useEffect, useId, useRef, useState } from 'react';
import { FolderPlus, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type { CatalogItem } from '../shared/types/media';
import {
  clearChannelOverride,
  deleteCustomGroup,
  getChannelOverrides,
  listCustomGroups,
  saveChannelOverride,
  saveCustomGroup,
  toggleChannelInCustomGroup,
  type CustomChannelGroup,
} from '../core/catalogManager';

interface ChannelEditorModalProps {
  open: boolean;
  onClose: () => void;
  profileId: string;
  channel: CatalogItem | null;
  onChanged: () => void;
}

export const ChannelEditorModal: React.FC<ChannelEditorModalProps> = ({
  open,
  onClose,
  profileId,
  channel,
  onChanged,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [customName, setCustomName] = useState('');
  const [customLogo, setCustomLogo] = useState('');
  const [hidden, setHidden] = useState(false);
  const [epgOffset, setEpgOffset] = useState<string>('');
  const [groups, setGroups] = useState<CustomChannelGroup[]>([]);
  const [newGroupName, setNewGroupName] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setGroups(listCustomGroups(profileId));
    if (channel) {
      const ov = getChannelOverrides(profileId)[channel.id];
      setCustomName(ov?.customName || '');
      setCustomLogo(ov?.customLogo || '');
      setHidden(Boolean(ov?.hidden));
      setEpgOffset(
        typeof ov?.epgOffsetHours === 'number' ? String(ov.epgOffsetHours) : ''
      );
    }
  }, [open, profileId, channel]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!channel) return;
    saveChannelOverride(profileId, {
      channelId: channel.id,
      customName,
      customLogo,
      hidden,
      epgOffsetHours: epgOffset.trim() !== '' ? Number(epgOffset) : undefined,
    });
    onChanged();
    onClose();
  };

  const handleReset = () => {
    if (!channel) return;
    clearChannelOverride(profileId, channel.id);
    setCustomName('');
    setCustomLogo('');
    setHidden(false);
    setEpgOffset('');
    onChanged();
  };

  const handleCreateGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    const next = saveCustomGroup(profileId, {
      name,
      channelIds: channel ? [channel.id] : [],
    });
    setGroups(next);
    setNewGroupName('');
    onChanged();
  };

  if (!open) {
    return <dialog ref={dialogRef} className="hidden" aria-labelledby={titleId} />;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="vtx-dialog w-[540px] max-w-[94vw]"
    >
      <div className="flex flex-col">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-2">
          <h1 id={titleId} className="text-sm font-bold text-white flex items-center gap-2">
            <Pencil className="w-4 h-4 text-blue-400" />
            {channel ? 'Edit Channel & Custom Groups' : 'Manage Custom Channel Groups'}
          </h1>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Close Channel Editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto vtx-scroll">
          {channel && (
            <form onSubmit={handleSave} className="space-y-3 pb-4 border-b border-white/10">
              <div className="text-xs text-slate-400">
                Original: <span className="text-white font-semibold">{channel.name}</span>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300 block">
                  Custom Display Name
                </label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder={channel.name}
                  className="w-full px-3 py-2 rounded-lg text-xs bg-white/5 border border-white/15 text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-300 block">
                  Custom Logo URL
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={customLogo}
                    onChange={(e) => setCustomLogo(e.target.value)}
                    placeholder={channel.logo || 'https://…/logo.png'}
                    className="flex-1 px-3 py-2 rounded-lg text-xs bg-white/5 border border-white/15 text-white"
                  />
                  {(customLogo || channel.logo) && (
                    <img
                      src={customLogo || channel.logo}
                      alt=""
                      className="w-9 h-9 rounded-lg object-contain bg-black/40 border border-white/10 p-0.5 shrink-0"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-300 block">
                    Per-Channel EPG Offset (hrs)
                  </label>
                  <input
                    type="number"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={epgOffset}
                    onChange={(e) => setEpgOffset(e.target.value)}
                    placeholder="Inherit profile"
                    className="w-full px-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/15 text-white"
                  />
                </div>
                <label className="flex items-center justify-between p-2.5 rounded-xl border border-white/10 bg-white/5 self-end cursor-pointer">
                  <span className="text-xs text-slate-200">Hide Channel</span>
                  <input
                    type="checkbox"
                    checked={hidden}
                    onChange={(e) => setHidden(e.target.checked)}
                    className="accent-red-500 cursor-pointer"
                  />
                </label>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/15 text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Overrides
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  Save Channel Changes
                </button>
              </div>
            </form>
          )}

          {/* Custom Groups Manager */}
          <div className="space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Custom Channel Groups ({groups.length})
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreateGroup();
                  }
                }}
                placeholder="New group name (e.g. Match Day, News)…"
                className="flex-1 px-3 py-1.5 rounded-lg text-xs bg-white/5 border border-white/15 text-white"
              />
              <button
                type="button"
                onClick={handleCreateGroup}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ background: 'var(--accent-primary)' }}
              >
                <FolderPlus className="w-3.5 h-3.5" /> Create
              </button>
            </div>

            {groups.length === 0 ? (
              <p className="text-xs text-slate-500">
                No custom groups yet. Create one above to organize channels into personal folders.
              </p>
            ) : (
              <div className="space-y-1.5">
                {groups.map((grp) => {
                  const hasChannel = Boolean(channel && grp.channelIds.includes(channel.id));
                  return (
                    <div
                      key={grp.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs"
                    >
                      {channel ? (
                        <label className="flex-1 flex items-center gap-2 cursor-pointer min-w-0">
                          <input
                            type="checkbox"
                            checked={hasChannel}
                            onChange={() => {
                              setGroups(toggleChannelInCustomGroup(profileId, grp.id, channel.id));
                              onChanged();
                            }}
                            className="accent-blue-500 cursor-pointer"
                          />
                          <span className="truncate font-medium text-white">{grp.name}</span>
                          <span className="text-[10px] font-mono text-slate-400">
                            ({grp.channelIds.length})
                          </span>
                        </label>
                      ) : (
                        <div className="flex-1 truncate font-medium text-white">
                          {grp.name}{' '}
                          <span className="text-[10px] font-mono text-slate-400">
                            ({grp.channelIds.length} ch)
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setGroups(deleteCustomGroup(profileId, grp.id));
                          onChanged();
                        }}
                        className="p-1 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-300 cursor-pointer"
                        aria-label={`Delete group ${grp.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
};
