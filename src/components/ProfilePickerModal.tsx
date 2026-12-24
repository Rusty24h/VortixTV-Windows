import React, { useEffect, useRef } from 'react';
import { Plus, Tv, UserCheck, X } from 'lucide-react';
import type { PortalProfile } from '../shared/types/profile';

interface ProfilePickerModalProps {
  open: boolean;
  profiles: PortalProfile[];
  activeProfileId: string;
  onSelectProfile: (profileId: string) => void;
  onManageProfiles: () => void;
  onClose: () => void;
}

const AVATAR_GRADIENTS = [
  'from-blue-500 to-indigo-600',
  'from-emerald-500 to-teal-600',
  'from-purple-500 to-fuchsia-600',
  'from-amber-500 to-orange-600',
  'from-cyan-500 to-sky-600',
  'from-rose-500 to-pink-600',
];

function getInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z0-9]+/, ''))
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || name.trim()).slice(0, 2).toUpperCase() || 'TV';
}

export const ProfilePickerModal: React.FC<ProfilePickerModalProps> = ({
  open,
  profiles,
  activeProfileId,
  onSelectProfile,
  onManageProfiles,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="profile-picker-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="vtx-dialog w-[720px] max-w-[92vw]"
    >
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 id="profile-picker-title" className="text-lg font-bold text-white">
              Who&apos;s Watching?
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose a portal profile to launch straight into its channels, movies &amp; EPG
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Profile Picker"
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {profiles.map((prof, idx) => {
            const isActive = prof.id === activeProfileId;
            const grad = AVATAR_GRADIENTS[idx % AVATAR_GRADIENTS.length];
            return (
              <button
                key={prof.id}
                type="button"
                onClick={() => {
                  onSelectProfile(prof.id);
                  onClose();
                }}
                className={`group p-4 rounded-2xl border flex flex-col items-center text-center gap-3 transition-all cursor-pointer ${
                  isActive
                    ? 'bg-white/15 border-blue-400/70 shadow-lg'
                    : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-white/25'
                }`}
              >
                <div
                  className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${grad} flex items-center justify-center text-xl font-black text-white shadow-lg group-hover:scale-105 transition-transform`}
                >
                  {getInitials(prof.name)}
                </div>
                <div className="min-w-0 w-full space-y-1">
                  <div className="text-sm font-semibold text-white truncate flex items-center justify-center gap-1.5">
                    {isActive && <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    <span className="truncate">{prof.name}</span>
                  </div>
                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/35 text-[10px] font-mono uppercase text-slate-300">
                    <Tv className="w-2.5 h-2.5" />
                    {prof.type}
                  </div>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              onClose();
              onManageProfiles();
            }}
            className="p-4 rounded-2xl border border-dashed border-white/20 bg-white/[0.03] hover:bg-white/10 flex flex-col items-center justify-center text-center gap-2.5 transition-colors cursor-pointer"
          >
            <div className="w-16 h-16 rounded-2xl bg-white/10 flex items-center justify-center text-slate-300">
              <Plus className="w-7 h-7" />
            </div>
            <div className="text-xs font-semibold text-slate-300">Manage / Add Profile</div>
          </button>
        </div>
      </div>
    </dialog>
  );
};
