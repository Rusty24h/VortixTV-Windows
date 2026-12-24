import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { PortalProfile } from '../shared/types/profile';
import {
  formatProfileSubtitle,
  getProfileAvatar,
  resolveProfileAvatarIndex,
} from '../assets/profileAvatars';

interface ProfilePickerModalProps {
  open: boolean;
  profiles: PortalProfile[];
  activeProfileId: string;
  onSelectProfile: (profileId: string) => void;
  onAddProfile: () => void;
  onEditProfile: (profile: PortalProfile) => void;
  onManageProfiles: () => void;
  onClose: () => void;
}

export const ProfilePickerModal: React.FC<ProfilePickerModalProps> = ({
  open,
  profiles,
  activeProfileId,
  onSelectProfile,
  onAddProfile,
  onEditProfile,
  onManageProfiles,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [focusedIdx, setFocusedIdx] = useState(0);

  const addIdx = profiles.length;
  const manageIdx = profiles.length + 1;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      const activeIndex = profiles.findIndex((p) => p.id === activeProfileId);
      setFocusedIdx(activeIndex >= 0 ? activeIndex : 0);
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, profiles, activeProfileId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        setFocusedIdx((cur) => (cur >= addIdx ? cur : cur + 1));
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setFocusedIdx((cur) => (cur <= 0 ? 0 : cur === manageIdx ? addIdx : cur - 1));
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIdx(manageIdx);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIdx((cur) => (cur === manageIdx ? Math.min(addIdx, 0) : cur));
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (focusedIdx < profiles.length) {
          onSelectProfile(profiles[focusedIdx].id);
          onClose();
        } else if (focusedIdx === addIdx) {
          onClose();
          onAddProfile();
        } else {
          onClose();
          onManageProfiles();
        }
        return;
      }
      if (e.key.toLowerCase() === 'e' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (focusedIdx < profiles.length) {
          e.preventDefault();
          const prof = profiles[focusedIdx];
          onClose();
          onEditProfile(prof);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    open,
    focusedIdx,
    profiles,
    addIdx,
    manageIdx,
    onSelectProfile,
    onAddProfile,
    onEditProfile,
    onManageProfiles,
    onClose,
  ]);

  return (
    <dialog
      ref={dialogRef}
      id="profile-picker-modal"
      aria-labelledby="profile-picker-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="profile-picker-backdrop"
    >
      {open && (
        <>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Profile Picker"
            className="fixed top-4 right-5 p-2 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white cursor-pointer z-10"
          >
            <X className="w-5 h-5" />
          </button>

          <div id="profile-picker-box" className="profile-picker-container">
            <h1 id="profile-picker-title" className="profile-picker-title">
              Who&apos;s watching?
            </h1>

            <div ref={gridRef} id="profile-picker-grid" className="profile-picker-grid vtx-scroll">
              {profiles.map((prof, idx) => {
                const isFocused = focusedIdx === idx;
                const isActive = prof.id === activeProfileId;
                const avatar = getProfileAvatar(resolveProfileAvatarIndex(prof, idx));
                const pType = String(prof.type || 'stalker').toUpperCase();

                return (
                  <button
                    key={prof.id}
                    type="button"
                    onMouseEnter={() => setFocusedIdx(idx)}
                    onFocus={() => setFocusedIdx(idx)}
                    onClick={() => {
                      onSelectProfile(prof.id);
                      onClose();
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onClose();
                      onEditProfile(prof);
                    }}
                    className={`profile-picker-card${isFocused ? ' focused' : ''}`}
                  >
                    <div
                      className="profile-avatar-box"
                      style={{
                        background: `linear-gradient(135deg, ${avatar.palette[0]} 0%, ${avatar.palette[1]} 100%)`,
                      }}
                    >
                      <img
                        src={avatar.url}
                        alt={`${prof.name} avatar`}
                        className="profile-avatar-img"
                        draggable={false}
                      />
                      {avatar.isKids && <span className="profile-kids-badge">KIDS</span>}
                      {isActive && <span className="profile-active-tag">ACTIVE</span>}
                      <span className="profile-prov-tag">{pType}</span>
                    </div>
                    <div className="profile-card-name">{prof.name || `Profile ${idx + 1}`}</div>
                    <div className="profile-card-sub">{formatProfileSubtitle(prof)}</div>
                  </button>
                );
              })}

              <button
                type="button"
                onMouseEnter={() => setFocusedIdx(addIdx)}
                onFocus={() => setFocusedIdx(addIdx)}
                onClick={() => {
                  onClose();
                  onAddProfile();
                }}
                className={`profile-picker-card add-profile-card${focusedIdx === addIdx ? ' focused' : ''}`}
              >
                <div className="profile-avatar-box">
                  <div className="profile-add-circle">+</div>
                </div>
                <div className="profile-card-name">Add Profile</div>
                <div className="profile-card-sub">New Portal / Playlist</div>
              </button>
            </div>

            <div className="profile-picker-actions">
              <button
                id="btn-manage-profiles"
                type="button"
                onMouseEnter={() => setFocusedIdx(manageIdx)}
                onFocus={() => setFocusedIdx(manageIdx)}
                onClick={() => {
                  onClose();
                  onManageProfiles();
                }}
                className={`profile-manage-btn${focusedIdx === manageIdx ? ' focused' : ''}`}
              >
                Manage Profiles
              </button>
            </div>

            <div id="profile-picker-hint" className="profile-picker-hint">
              Arrow Keys: Select Profile &bull; Down: Manage Profiles &bull; Enter: Watch &bull; E
              / Right-Click: Edit Profile &bull; Esc: Close
            </div>
          </div>
        </>
      )}
    </dialog>
  );
};
