import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  HardDrive,
  Info,
  MonitorPlay,
  Palette,
  Share2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  Tv,
  Users,
  X,
} from 'lucide-react';
import type { CatalogCategory, CatalogItem, EpgChannelMapping } from '../shared/types/media';
import type { DetectedPlayersResult, ExternalPlayerKind } from '../shared/types/playback';
import type { AppSettings, AutoUpdateStatus, PortalProfile } from '../shared/types/profile';
import {
  getProfileAvatar,
  PROFILE_AVATARS,
  resolveProfileAvatarIndex,
} from '../assets/profileAvatars';
import { AvatarPickerModal } from './AvatarPickerModal';
import { getDesktopBridge, type SettingsTabId } from '../core/desktopBridge';
import { AppearanceTab } from './settings/AppearanceTab';
import { AboutTab } from './settings/AboutTab';
import { EpgPlaylistsTab } from './settings/EpgPlaylistsTab';
import { GeneralTab } from './settings/GeneralTab';
import { IntegrationsTab } from './settings/IntegrationsTab';
import { ParentalTab } from './settings/ParentalTab';
import { PlaybackTab } from './settings/PlaybackTab';
import { ProfilesTab, type ProfileFormState } from './settings/ProfilesTab';
import { SubtitlesTab } from './settings/SubtitlesTab';
import { SyncTab } from './settings/SyncTab';
import { SystemTab } from './settings/SystemTab';

export interface SettingsModalProps {
  open: boolean;
  initialTab: SettingsTabId;
  onClose: () => void;
  profiles: PortalProfile[];
  activeProfileId: string;
  settings: AppSettings;
  livePreferredPlayer: 'web' | ExternalPlayerKind;
  preferredPlayer: 'web' | ExternalPlayerKind;
  detectedPlayers: DetectedPlayersResult | null;
  epgMappings: EpgChannelMapping[];
  onSaveProfile: (profile: PortalProfile) => Promise<void>;
  onUpdateProfileMetadata?: (profile: PortalProfile) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onSelectProfile: (profileId: string) => void;
  onSyncActiveProfile: () => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onChangeLivePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onRefreshDetectedPlayers: () => Promise<void>;
  onReloadEpg: (urls: string[]) => Promise<void>;
  onLoadPortalEpg?: () => Promise<void>;
  onDeleteEpgMapping: (channelKey: string) => Promise<void>;
  onVtxImported: () => Promise<void>;
  parentalUnlocked?: boolean;
  onRefreshSettings?: () => Promise<void>;
  onLockParentalNow?: () => void;
  onRequestParentalUnlock?: () => void;
  updaterStatus?: AutoUpdateStatus | null;
  onOpenProfilePicker?: () => void;
  onOpenAddSource?: () => void;
  liveCategories?: CatalogCategory[];
  liveChannels?: CatalogItem[];
  onDeadChannelsHidden?: (count: number) => void;
  initialEditProfile?: PortalProfile | null;
  onConsumedInitialEditProfile?: () => void;
  t?: (key: string, fallback?: string) => string;
}

interface NavGroup {
  heading: string;
  items: Array<{
    id: SettingsTabId;
    label: string;
    icon: React.FC<{ className?: string }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'APP',
    items: [
      { id: 'general', label: 'General', icon: SlidersHorizontal },
      { id: 'appearance', label: 'Appearance', icon: Palette },
      { id: 'player', label: 'Playback', icon: MonitorPlay },
      { id: 'epg', label: 'EPG & Playlists', icon: Tv },
      { id: 'subtitles', label: 'Subtitles', icon: Subtitles },
    ],
  },
  {
    heading: 'LIBRARY',
    items: [
      { id: 'profiles', label: 'Profiles', icon: Users },
      { id: 'integrations', label: 'Metadata & Trakt', icon: Sparkles },
      { id: 'parental', label: 'Parental Control', icon: Shield },
    ],
  },
  {
    heading: 'DATA & SYSTEM',
    items: [
      { id: 'sync', label: 'VTX1: Sync', icon: Share2 },
      { id: 'system', label: 'Backup & System', icon: HardDrive },
    ],
  },
];

const TAB_LABEL_MAP: Record<SettingsTabId, string> = {
  general: 'General',
  appearance: 'Appearance',
  player: 'Playback',
  epg: 'EPG & Playlists',
  subtitles: 'Subtitles',
  profiles: 'Profiles',
  integrations: 'Metadata & Trakt',
  parental: 'Parental Control',
  sync: 'VTX1: Sync',
  system: 'Backup & System',
  about: 'About',
};

function createEmptyProfileForm(avatarIdx = 0): ProfileFormState {
  return {
    editingId: '',
    profName: '',
    profType: 'm3u',
    portalUrl: '',
    macAddr: '00:1A:79:00:00:01',
    magModel: 'MAG254',
    xtreamUrl: '',
    xtreamUser: '',
    xtreamPass: '',
    m3uUrl: '',
    epgUrlInput: '',
    userAgentInput: '',
    httpRefererInput: '',
    httpOriginInput: '',
    avatarIdxInput: avatarIdx,
  };
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  onClose,
  profiles,
  activeProfileId,
  settings,
  livePreferredPlayer,
  preferredPlayer,
  detectedPlayers,
  epgMappings,
  onSaveProfile,
  onUpdateProfileMetadata,
  onDeleteProfile,
  onSelectProfile,
  onSyncActiveProfile,
  onUpdateSettings,
  onChangeLivePreferredPlayer,
  onChangePreferredPlayer,
  onRefreshDetectedPlayers,
  onReloadEpg,
  onLoadPortalEpg,
  onDeleteEpgMapping,
  onVtxImported,
  parentalUnlocked = false,
  onRefreshSettings,
  onLockParentalNow,
  onRequestParentalUnlock,
  updaterStatus,
  onOpenProfilePicker,
  onOpenAddSource,
  liveCategories = [],
  liveChannels = [],
  onDeadChannelsHidden,
  initialEditProfile,
  onConsumedInitialEditProfile,
  t = (_key: string, fallback?: string) => fallback || _key,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [statusMsg, setStatusMsg] = useState('');
  const [profileForm, setProfileForm] = useState<ProfileFormState>(() => createEmptyProfileForm(0));
  const [avatarPickerTarget, setAvatarPickerTarget] = useState<
    { mode: 'form' } | { mode: 'profile'; profile: PortalProfile; fallbackIdx: number } | null
  >(null);
  const [localUpdaterStatus, setLocalUpdaterStatus] = useState<AutoUpdateStatus | null>(null);
  const [appVersion, setAppVersion] = useState<string>('');
  const [defaultDownloadsDir, setDefaultDownloadsDir] = useState('');
  const [defaultRecordingsDir, setDefaultRecordingsDir] = useState('');

  const effectiveUpdaterStatus = localUpdaterStatus || updaterStatus || null;
  const displayVersion = effectiveUpdaterStatus?.currentVersion || appVersion || '1.3.6';
  const activeProfile = profiles.find((p) => p.id === activeProfileId);

  useEffect(() => {
    if (updaterStatus) setLocalUpdaterStatus(updaterStatus);
  }, [updaterStatus]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setStatusMsg('');
      const bridge = getDesktopBridge();
      void bridge?.app
        ?.getVersion?.()
        .then((v) => {
          if (v) setAppVersion(v);
        })
        .catch(() => undefined);
      void bridge?.downloads
        ?.getDefaultDir?.()
        .then((d) => setDefaultDownloadsDir(d || ''))
        .catch(() => undefined);
      void bridge?.dvr
        ?.getDefaultDir?.()
        .then((d) => setDefaultRecordingsDir(d || ''))
        .catch(() => undefined);
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const loadProfileIntoForm = (prof: PortalProfile) => {
    setProfileForm({
      editingId: prof.id,
      profName: prof.name,
      profType: prof.type,
      portalUrl: prof.portal || '',
      macAddr: prof.mac || '00:1A:79:00:00:01',
      magModel: prof.magModel || 'MAG254',
      xtreamUrl: prof.xtreamUrl || '',
      xtreamUser: prof.xtreamUser || '',
      xtreamPass: prof.xtreamPass || '',
      m3uUrl: prof.m3uUrl || '',
      epgUrlInput: prof.epgUrl || '',
      userAgentInput: prof.userAgent || '',
      httpRefererInput: prof.httpReferer || '',
      httpOriginInput: prof.httpOrigin || '',
      avatarIdxInput: resolveProfileAvatarIndex(prof, 0),
    });
  };

  useEffect(() => {
    if (open && initialEditProfile) {
      setActiveTab('profiles');
      loadProfileIntoForm(initialEditProfile);
      onConsumedInitialEditProfile?.();
    }
  }, [open, initialEditProfile, onConsumedInitialEditProfile]);

  const resetProfileForm = () => {
    setProfileForm(createEmptyProfileForm(profiles.length % PROFILE_AVATARS.length));
  };

  const handleSaveProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = profileForm.editingId || `prof_${Date.now()}`;
    const next: PortalProfile = {
      id,
      name: profileForm.profName.trim() || `${profileForm.profType.toUpperCase()} Portal`,
      type: profileForm.profType,
      portal: profileForm.profType === 'stalker' ? profileForm.portalUrl.trim() : undefined,
      mac: profileForm.profType === 'stalker' ? profileForm.macAddr.trim() : undefined,
      magModel: profileForm.profType === 'stalker' ? profileForm.magModel : undefined,
      xtreamUrl: profileForm.profType === 'xtream' ? profileForm.xtreamUrl.trim() : undefined,
      xtreamUser: profileForm.profType === 'xtream' ? profileForm.xtreamUser.trim() : undefined,
      xtreamPass: profileForm.profType === 'xtream' ? profileForm.xtreamPass.trim() : undefined,
      m3uUrl: profileForm.profType === 'm3u' ? profileForm.m3uUrl.trim() : undefined,
      epgUrl: profileForm.epgUrlInput.trim() || undefined,
      userAgent: profileForm.userAgentInput.trim() || undefined,
      httpReferer: profileForm.httpRefererInput.trim() || undefined,
      httpOrigin: profileForm.httpOriginInput.trim() || undefined,
      avatarIdx: profileForm.avatarIdxInput,
    };
    await onSaveProfile(next);
    setStatusMsg(`Saved profile "${next.name}".`);
    resetProfileForm();
  };

  const handleBrowseLocalM3u = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const picked = await bridge.m3u.openFileDialog();
    if (picked) {
      setProfileForm((prev) => ({
        ...prev,
        m3uUrl: picked,
        profName: prev.profName || picked.split(/[\\/]/).pop() || 'Local M3U',
      }));
    }
  };

  const isPointOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dlg = dialogRef.current;
    if (!dlg) return false;
    const r = dlg.getBoundingClientRect();
    return (
      e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
    );
  };

  const hasUpdateBadge =
    effectiveUpdaterStatus?.state === 'available' ||
    effectiveUpdaterStatus?.state === 'downloaded';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        pointerDownOutsideRef.current = isPointOutsideDialog(e);
      }}
      onPointerUp={(e) => {
        if (pointerDownOutsideRef.current && isPointOutsideDialog(e)) {
          onClose();
        }
        pointerDownOutsideRef.current = false;
      }}
      className="vtx-dialog w-[960px] max-w-[94vw] h-[680px] max-h-[90vh] overflow-hidden"
    >
      {open && (
        <div className="flex h-full min-h-0">
          {/* Grouped Left Settings Rail */}
          <aside className="w-56 shrink-0 border-r border-white/10 bg-black/25 flex flex-col min-h-0">
            <div className="px-4 pt-4 pb-3 border-b border-white/[0.07]">
              <h1 id="settings-modal-title" className="text-base font-bold text-white tracking-tight">
                {t('settings_title', 'Settings')}
              </h1>
              <p className="text-[11px] text-slate-400 mt-0.5">VortixTV Preferences</p>
            </div>

            <nav
              aria-label="Settings sections"
              className="flex-1 min-h-0 overflow-y-auto vtx-scroll px-2.5 py-2 space-y-3"
            >
              {NAV_GROUPS.map((group) => (
                <div key={group.heading} className="space-y-0.5">
                  <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                    {group.heading}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveTab(item.id)}
                        aria-current={active ? 'page' : undefined}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors focus:outline-none focus-visible:outline-2 focus-visible:outline-white/70 ${
                          active
                            ? 'text-white font-semibold'
                            : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                        }`}
                        style={
                          active
                            ? {
                                background: 'var(--accent-surface)',
                                border: '1px solid var(--accent-border)',
                              }
                            : { border: '1px solid transparent' }
                        }
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          {item.id === 'general'
                            ? t('settings_cat_general', item.label)
                            : item.id === 'appearance'
                              ? t('settings_cat_appearance', item.label)
                              : item.id === 'player'
                                ? t('settings_cat_playback', item.label)
                                : item.id === 'subtitles'
                                  ? t('settings_cat_subtitles', item.label)
                                  : item.id === 'profiles'
                                    ? t('mode_profiles', item.label)
                                    : item.id === 'epg'
                                      ? t('settings_cat_epg', item.label)
                                      : item.id === 'sync'
                                        ? t('settings_cat_sync', item.label)
                                        : item.id === 'integrations'
                                          ? t('settings_cat_integrations', item.label)
                                          : item.id === 'parental'
                                            ? t('parental_control_title', item.label)
                                            : item.id === 'system'
                                              ? t('settings_cat_system', item.label)
                                              : item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            <div className="px-2.5 py-2.5 border-t border-white/10">
              <button
                type="button"
                onClick={() => setActiveTab('about')}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs cursor-pointer transition-colors ${
                  activeTab === 'about'
                    ? 'text-white font-semibold'
                    : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                }`}
                style={
                  activeTab === 'about'
                    ? {
                        background: 'var(--accent-surface)',
                        border: '1px solid var(--accent-border)',
                      }
                    : { border: '1px solid transparent' }
                }
                title="About VortixTV & Ko-fi Support"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate font-medium">{t('settings_cat_about', 'About')}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-400 shrink-0">
                  {hasUpdateBadge && (
                    <span
                      className="w-2 h-2 rounded-full bg-emerald-400"
                      aria-label="Update available"
                    />
                  )}
                  v{displayVersion}
                </span>
              </button>
            </div>
          </aside>

          {/* Right Settings Content Pane */}
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
            <div className="h-12 px-6 border-b border-white/[0.07] flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0 flex items-center gap-2 text-xs">
                {statusMsg ? (
                  <span
                    className="inline-flex items-center gap-1.5 text-emerald-300 font-medium truncate"
                    title={statusMsg}
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{statusMsg}</span>
                  </span>
                ) : (
                  <span className="text-slate-400 truncate">
                    {t('settings_title', 'Settings')}{' '}
                    <span className="mx-1 text-slate-600">/</span>{' '}
                    <span className="text-slate-200 font-medium">
                      {activeTab === 'general'
                        ? t('settings_cat_general', TAB_LABEL_MAP.general)
                        : activeTab === 'appearance'
                          ? t('settings_cat_appearance', TAB_LABEL_MAP.appearance)
                          : activeTab === 'player'
                            ? t('settings_cat_playback', TAB_LABEL_MAP.player)
                            : activeTab === 'epg'
                              ? t('settings_cat_epg', TAB_LABEL_MAP.epg)
                              : activeTab === 'subtitles'
                                ? t('settings_cat_subtitles', TAB_LABEL_MAP.subtitles)
                                : activeTab === 'profiles'
                                  ? t('mode_profiles', TAB_LABEL_MAP.profiles)
                                  : activeTab === 'integrations'
                                    ? t('settings_cat_integrations', TAB_LABEL_MAP.integrations)
                                    : activeTab === 'parental'
                                      ? t('parental_control_title', TAB_LABEL_MAP.parental)
                                      : activeTab === 'sync'
                                        ? t('settings_cat_sync', TAB_LABEL_MAP.sync)
                                        : activeTab === 'system'
                                          ? t('settings_cat_system', TAB_LABEL_MAP.system)
                                          : activeTab === 'about'
                                            ? t('settings_cat_about', TAB_LABEL_MAP.about)
                                            : TAB_LABEL_MAP[activeTab]}
                    </span>
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer shrink-0 transition-colors"
                aria-label="Close Settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden vtx-scroll px-7 py-6">
              <div className="max-w-[680px] mx-auto space-y-6 pb-4">
                {activeTab === 'general' && (
                  <GeneralTab
                    settings={settings}
                    defaultDownloadsDir={defaultDownloadsDir}
                    defaultRecordingsDir={defaultRecordingsDir}
                    onUpdateSettings={onUpdateSettings}
                    onStatusMessage={setStatusMsg}
                    onClose={onClose}
                    onOpenProfilePicker={onOpenProfilePicker}
                    t={t}
                  />
                )}
                {activeTab === 'appearance' && (
                  <AppearanceTab
                    settings={settings}
                    onUpdateSettings={onUpdateSettings}
                    onStatusMessage={setStatusMsg}
                    t={t}
                  />
                )}
                {activeTab === 'player' && (
                  <PlaybackTab
                    settings={settings}
                    livePreferredPlayer={livePreferredPlayer}
                    preferredPlayer={preferredPlayer}
                    detectedPlayers={detectedPlayers}
                    onUpdateSettings={onUpdateSettings}
                    onChangeLivePreferredPlayer={onChangeLivePreferredPlayer}
                    onChangePreferredPlayer={onChangePreferredPlayer}
                    onRefreshDetectedPlayers={onRefreshDetectedPlayers}
                    onStatusMessage={setStatusMsg}
                    t={t}
                  />
                )}
                {activeTab === 'epg' && (
                  <EpgPlaylistsTab
                    settings={settings}
                    activeProfile={activeProfile}
                    epgMappings={epgMappings}
                    onUpdateSettings={onUpdateSettings}
                    onSaveProfile={onSaveProfile}
                    onUpdateProfileMetadata={onUpdateProfileMetadata}
                    onReloadEpg={onReloadEpg}
                    onLoadPortalEpg={onLoadPortalEpg}
                    onDeleteEpgMapping={onDeleteEpgMapping}
                    onStatusMessage={setStatusMsg}
                    t={t}
                  />
                )}
                {activeTab === 'subtitles' && (
                  <SubtitlesTab settings={settings} onUpdateSettings={onUpdateSettings} />
                )}
                {activeTab === 'profiles' && (
                  <ProfilesTab
                    profiles={profiles}
                    activeProfileId={activeProfileId}
                    form={profileForm}
                    onPatchForm={(patch) => setProfileForm((prev) => ({ ...prev, ...patch }))}
                    onResetForm={resetProfileForm}
                    onLoadProfileIntoForm={loadProfileIntoForm}
                    onSubmitForm={handleSaveProfileSubmit}
                    onBrowseLocalM3u={handleBrowseLocalM3u}
                    onSelectProfile={onSelectProfile}
                    onDeleteProfile={onDeleteProfile}
                    onSyncActiveProfile={onSyncActiveProfile}
                    onOpenAddSource={onOpenAddSource}
                    onOpenAvatarPicker={setAvatarPickerTarget}
                  />
                )}
                {activeTab === 'integrations' && (
                  <IntegrationsTab
                    settings={settings}
                    onUpdateSettings={onUpdateSettings}
                    onRefreshSettings={onRefreshSettings}
                    onStatusMessage={setStatusMsg}
                  />
                )}
                {activeTab === 'parental' && (
                  <ParentalTab
                    settings={settings}
                    parentalUnlocked={parentalUnlocked}
                    onUpdateSettings={onUpdateSettings}
                    onRefreshSettings={onRefreshSettings}
                    onLockParentalNow={onLockParentalNow}
                    onRequestParentalUnlock={onRequestParentalUnlock}
                    onStatusMessage={setStatusMsg}
                  />
                )}
                {activeTab === 'sync' && (
                  <SyncTab onVtxImported={onVtxImported} onStatusMessage={setStatusMsg} />
                )}
                {activeTab === 'system' && (
                  <SystemTab
                    settings={settings}
                    activeProfileId={activeProfileId}
                    appVersion={displayVersion}
                    effectiveUpdaterStatus={effectiveUpdaterStatus}
                    liveCategories={liveCategories}
                    liveChannels={liveChannels}
                    onSetLocalUpdaterStatus={setLocalUpdaterStatus}
                    onUpdateSettings={onUpdateSettings}
                    onRefreshSettings={onRefreshSettings}
                    onVtxImported={onVtxImported}
                    onDeadChannelsHidden={onDeadChannelsHidden}
                    onStatusMessage={setStatusMsg}
                  />
                )}
                {activeTab === 'about' && (
                  <AboutTab
                    appVersion={displayVersion}
                    onOpenUpdates={() => setActiveTab('system')}
                    onStatusMessage={setStatusMsg}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <AvatarPickerModal
        open={avatarPickerTarget !== null}
        profileName={
          avatarPickerTarget?.mode === 'profile'
            ? avatarPickerTarget.profile.name
            : profileForm.profName || 'New Profile'
        }
        selectedAvatarIdx={
          avatarPickerTarget?.mode === 'profile'
            ? resolveProfileAvatarIndex(
                avatarPickerTarget.profile,
                avatarPickerTarget.fallbackIdx
              )
            : profileForm.avatarIdxInput
        }
        onSelectAvatar={(idx) => {
          if (avatarPickerTarget?.mode === 'profile') {
            const updated: PortalProfile = { ...avatarPickerTarget.profile, avatarIdx: idx };
            if (profileForm.editingId === updated.id) {
              setProfileForm((prev) => ({ ...prev, avatarIdxInput: idx }));
            }
            const saveFn = onUpdateProfileMetadata || onSaveProfile;
            void saveFn(updated).then(() => {
              setStatusMsg(
                `Updated avatar for "${updated.name}" to ${getProfileAvatar(idx).label}.`
              );
            });
          } else {
            setProfileForm((prev) => ({ ...prev, avatarIdxInput: idx }));
          }
        }}
        onClose={() => setAvatarPickerTarget(null)}
      />
    </dialog>
  );
};

export default SettingsModal;
