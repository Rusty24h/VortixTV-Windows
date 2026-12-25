import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ChevronDown,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  PinOff,
  Search,
  Settings,
  Tv,
  Unlock,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  AutoUpdateStatus,
  PortalAccountStatus,
  PortalProfile,
  WindowStateSnapshot,
} from '../shared/types/profile';
import { formatAccountExpiryBadge } from '../core/catalogManager';
import { getDesktopBridge, type SettingsTabId } from '../core/desktopBridge';
import { BrandMark } from './BrandMark';

interface TitleBarProps {
  profiles: PortalProfile[];
  activeProfileId: string;
  accountStatus?: PortalAccountStatus | null;
  updaterStatus?: AutoUpdateStatus | null;
  onSelectProfile: (profileId: string) => void;
  onOpenProfilePicker?: () => void;
  onOpenCommandPalette: () => void;
  onOpenEpgGrid: () => void;
  onOpenSettings: (tab?: SettingsTabId) => void;
  parentalEnabled?: boolean;
  parentalUnlocked?: boolean;
  onToggleParentalLock?: () => void;
  t: (key: string, fallback?: string) => string;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  profiles,
  activeProfileId,
  accountStatus,
  updaterStatus,
  onSelectProfile,
  onOpenProfilePicker,
  onOpenCommandPalette,
  onOpenEpgGrid,
  onOpenSettings,
  parentalEnabled = false,
  parentalUnlocked = false,
  onToggleParentalLock,
  t,
}) => {
  const [winState, setWinState] = useState<WindowStateSnapshot>({
    isMaximized: false,
    isFullScreen: false,
    isMinimized: false,
    isAlwaysOnTop: false,
  });
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0] || null;

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    void bridge.window.getState().then(setWinState).catch(() => undefined);
    return bridge.window.onStateChanged(setWinState);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [profileMenuOpen]);

  const bridge = getDesktopBridge();

  return (
    <header className="h-11 shrink-0 flex items-center justify-between px-3 border-b vtx-panel-strong app-drag-region z-40">
      {/* Left: Brand & Profile Switcher */}
      <div className="flex items-center gap-3 app-no-drag">
        <BrandMark size={22} />

        <div className="h-4 w-px bg-white/10" aria-hidden="true" />

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setProfileMenuOpen((v) => !v)}
            className="flex items-center gap-2 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 transition-colors cursor-pointer"
            title={t('mode_profiles', 'Profiles')}
          >
            <UserCheck className="w-3.5 h-3.5" style={{ color: 'var(--accent-light)' }} />
            <span className="max-w-[160px] truncate">
              {activeProfile ? activeProfile.name : 'No Profile'}
            </span>
            {activeProfile && (
              <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
                {activeProfile.type}
              </span>
            )}
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </button>

          {profileMenuOpen && (
            <div className="absolute left-0 mt-1.5 w-64 rounded-xl border vtx-panel-strong shadow-2xl p-1.5 z-50">
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {t('mode_profiles', 'Profiles')}
              </div>
              {profiles.length === 0 ? (
                <div className="px-2.5 py-2 text-xs text-slate-400">
                  No portal profiles configured yet.
                </div>
              ) : (
                <div className="max-h-60 overflow-y-auto vtx-scroll space-y-0.5">
                  {profiles.map((prof) => {
                    const isActive = prof.id === activeProfileId;
                    return (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => {
                          onSelectProfile(prof.id);
                          setProfileMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'text-white font-semibold'
                            : 'text-slate-300 hover:bg-white/10'
                        }`}
                        style={
                          isActive
                            ? {
                                background: 'var(--accent-surface)',
                                border: '1px solid var(--accent-border)',
                              }
                            : undefined
                        }
                      >
                        <span className="truncate">{prof.name}</span>
                        <span className="uppercase text-[10px] text-slate-400 ml-2 shrink-0">
                          {prof.type}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="mt-1.5 pt-1.5 border-t border-white/10 space-y-0.5">
                {onOpenProfilePicker && (
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      onOpenProfilePicker();
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium text-left text-slate-200 hover:bg-white/10 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" /> Who&apos;s Watching? Picker…
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onOpenSettings('profiles');
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-xs font-medium text-left hover:bg-white/10 transition-colors cursor-pointer"
                  style={{ color: 'var(--accent-light)' }}
                >
                  + Manage / Add Portal Profile…
                </button>
              </div>
            </div>
          )}
        </div>

        {(() => {
          if (!accountStatus) return null;
          const expBadge = formatAccountExpiryBadge(accountStatus.expDate);
          const hasConn =
            typeof accountStatus.maxConnections === 'number' &&
            accountStatus.maxConnections > 0;
          if (!expBadge && !hasConn) return null;
          return (
            <div
              data-account-status-badge="true"
              className={`hidden xl:inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-mono whitespace-nowrap shrink-0 ${
                expBadge?.expired
                  ? 'bg-red-500/20 border-red-400/50 text-red-200'
                  : expBadge?.expiringSoon
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              }`}
              title={`Portal Account Status: ${accountStatus.status || 'Active'}`}
            >
              {expBadge && <span>{expBadge.label}</span>}
              {expBadge && hasConn && <span className="opacity-50">·</span>}
              {hasConn && (
                <span>
                  {accountStatus.activeCons ?? 0}/{accountStatus.maxConnections} conn
                </span>
              )}
            </div>
          );
        })()}
      </div>

      {/* Center: Command Palette Search Trigger */}
      <div className="flex items-center gap-2 app-no-drag">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="flex items-center gap-2.5 w-72 md:w-88 px-3 py-1 rounded-lg text-xs text-slate-400 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer"
        >
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate flex-1 text-left">
            Search Live TV, Movies, Series, Settings…
          </span>
          <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-white/10 text-slate-300">
            Ctrl+K
          </kbd>
        </button>

        <button
          type="button"
          onClick={onOpenEpgGrid}
          className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-slate-300 bg-white/5 hover:bg-white/10 border border-white/10 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          title="Open 2D EPG Guide (G)"
        >
          <Tv className="w-3.5 h-3.5" style={{ color: 'var(--accent-light)' }} />
          <span>EPG</span>
          <kbd className="text-[10px] font-mono text-slate-400">G</kbd>
        </button>

        {parentalEnabled && onToggleParentalLock && (
          <button
            type="button"
            onClick={onToggleParentalLock}
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              parentalUnlocked
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-200 hover:bg-amber-500/25'
                : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
            }`}
            title={
              parentalUnlocked
                ? 'Parental lock temporarily unlocked — click to lock now'
                : 'Parental lock active — click to unlock with PIN'
            }
          >
            {parentalUnlocked ? (
              <>
                <Unlock className="w-3.5 h-3.5 text-amber-300" />
                <span>Lock Now</span>
              </>
            ) : (
              <>
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>PIN Locked</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Right: Update Pill + Settings + Frameless Windows Controls */}
      <div className="flex items-center gap-1 app-no-drag">
        {(updaterStatus?.state === 'available' || updaterStatus?.state === 'downloaded') && (
          <button
            type="button"
            onClick={() => onOpenSettings('system')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 transition-colors cursor-pointer mr-1"
            title={updaterStatus.message || 'Update available'}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            <span>
              {updaterStatus.state === 'downloaded'
                ? `Install v${updaterStatus.availableVersion || ''}`
                : `Update v${updaterStatus.availableVersion || ''}`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void bridge?.window.setAlwaysOnTop(!winState.isAlwaysOnTop)}
          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
            winState.isAlwaysOnTop
              ? 'bg-white/15 text-white'
              : 'text-slate-300 hover:text-white hover:bg-white/10'
          }`}
          style={
            winState.isAlwaysOnTop
              ? { background: 'var(--accent-surface)', color: 'var(--accent-bright)' }
              : undefined
          }
          title={winState.isAlwaysOnTop ? 'Unpin Always on Top' : 'Pin Window Always on Top'}
          aria-label="Toggle Always on Top"
          aria-pressed={Boolean(winState.isAlwaysOnTop)}
        >
          {winState.isAlwaysOnTop ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings('general')}
          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          title={t('settings_title', 'Settings')}
          aria-label="Settings"
        >
          <Settings className="w-4 h-4" />
        </button>

        <div className="h-4 w-px bg-white/10 mx-1" aria-hidden="true" />

        <button
          type="button"
          onClick={() => void bridge?.window.minimize()}
          className="w-9 h-7 inline-flex items-center justify-center rounded-md text-slate-300 hover:bg-white/10 transition-colors cursor-pointer"
          aria-label="Minimize window"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void bridge?.window.toggleMaximize()}
          className="w-9 h-7 inline-flex items-center justify-center rounded-md text-slate-300 hover:bg-white/10 transition-colors cursor-pointer"
          aria-label={winState.isMaximized ? 'Restore window' : 'Maximize window'}
        >
          {winState.isMaximized ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => void bridge?.window.close()}
          className="w-9 h-7 inline-flex items-center justify-center rounded-md text-slate-300 hover:bg-red-500/80 hover:text-white transition-colors cursor-pointer"
          aria-label="Close window"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
