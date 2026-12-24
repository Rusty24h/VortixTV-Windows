import React, { useEffect, useId, useRef } from 'react';
import { ArrowLeft, Check, X } from 'lucide-react';
import {
  AVATAR_COLLECTIONS,
  getProfileAvatar,
  type ProfileAvatarOption,
} from '../assets/profileAvatars';

interface AvatarPickerModalProps {
  open: boolean;
  profileName: string;
  selectedAvatarIdx: number;
  onSelectAvatar: (idx: number) => void;
  onClose: () => void;
}

export const AvatarPickerModal: React.FC<AvatarPickerModalProps> = ({
  open,
  profileName,
  selectedAvatarIdx,
  onSelectAvatar,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const currentAvatar = getProfileAvatar(selectedAvatarIdx);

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
      className="vtx-dialog w-[780px] max-w-[94vw] max-h-[84vh]"
    >
      {open && (
        <div className="flex flex-col max-h-[84vh]">
          {/* Netflix-style Top Header: Back + Edit Profile / Choose Icon + Current Avatar Preview */}
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
                aria-label="Back"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0">
                <h1 id={titleId} className="text-base font-bold text-white">
                  Choose Profile Avatar
                </h1>
                <p className="text-xs text-slate-400 truncate">
                  Selecting icon for <span className="text-slate-200 font-medium">{profileName || 'Profile'}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10">
                <img
                  src={currentAvatar.url}
                  alt={currentAvatar.label}
                  className="w-8 h-8 rounded object-cover"
                />
                <span className="text-xs font-medium text-slate-200">{currentAvatar.label}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Avatar Picker"
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Netflix-style Categorized Avatar Rows */}
          <div className="flex-1 overflow-y-auto vtx-scroll p-6 space-y-6">
            {AVATAR_COLLECTIONS.map((col) => (
              <section key={col.title} className="space-y-3">
                <div>
                  <h2 className="text-sm font-bold text-white">{col.title}</h2>
                  <p className="text-[11px] text-slate-400">{col.subtitle}</p>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-6 gap-3.5">
                  {col.items.map((av: ProfileAvatarOption) => {
                    const isSelected = av.idx === selectedAvatarIdx;
                    return (
                      <button
                        key={av.idx}
                        type="button"
                        onClick={() => {
                          onSelectAvatar(av.idx);
                          onClose();
                        }}
                        className="group flex flex-col items-center gap-1.5 text-center cursor-pointer focus:outline-none"
                      >
                        <div
                          className={`relative w-[104px] h-[104px] rounded-[6px] overflow-hidden border-[3px] transition-all duration-150 ${
                            isSelected
                              ? 'border-white ring-2 ring-blue-400 scale-[1.03] shadow-xl'
                              : 'border-white/10 group-hover:border-white group-hover:scale-105'
                          }`}
                          style={{
                            background: `linear-gradient(135deg, ${av.palette[0]} 0%, ${av.palette[1]} 100%)`,
                          }}
                        >
                          <img
                            src={av.url}
                            alt={av.label}
                            className="w-full h-full object-cover"
                            draggable={false}
                          />
                          {av.isKids && (
                            <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-900/85 border border-white/40 text-[9px] font-black tracking-widest text-white">
                              KIDS
                            </span>
                          )}
                          {isSelected && (
                            <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shadow">
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[11px] truncate max-w-[104px] ${
                            isSelected
                              ? 'text-white font-semibold'
                              : 'text-slate-400 group-hover:text-white'
                          }`}
                        >
                          {av.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}
    </dialog>
  );
};
