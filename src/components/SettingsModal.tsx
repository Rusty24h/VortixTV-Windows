import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FolderOpen,
  Gauge,
  Keyboard,
  Lock,
  MonitorPlay,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  Shield,
  Sparkles,
  Subtitles,
  Trash2,
  Tv,
  Unlock,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CatalogCategory,
  CatalogItem,
  EpgChannelMapping,
  MagModel,
  ProviderType,
  TraktDeviceAuthStart,
} from '../shared/types/media';
import type { DetectedPlayersResult, ExternalPlayerKind } from '../shared/types/playback';
import type {
  AppKeymap,
  AppSettings,
  AspectRatioMode,
  AutoUpdateStatus,
  ChannelProbeResult,
  ClockFormatKind,
  PlaylistAutoUpdateMode,
  PortalProfile,
  SpeedTestResult,
  StartupMode,
  SubtitleEdgeKind,
  SubtitleFontKind,
  SubtitlePositionKind,
  SubtitleSizeKind,
  SurfaceTheme,
  ThemeAccent,
  UiDensity,
} from '../shared/types/profile';
import {
  getProfileAvatar,
  PROFILE_AVATARS,
  resolveProfileAvatarIndex,
} from '../assets/profileAvatars';
import { getChannelOverrides, saveChannelOverride } from '../core/catalogManager';
import { AvatarPickerModal } from './AvatarPickerModal';
import {
  formatBytes,
  formatRelativeTime,
  getDesktopBridge,
  type SettingsTabId,
} from '../core/desktopBridge';
import { buildSubtitleCueStyle } from '../core/subtitleEngine';
import {
  applyRendererBackupExtras,
  collectRendererBackupExtras,
  DEFAULT_KEYMAP,
  KEYMAP_ACTIONS,
  resolveKeymap,
} from '../core/systemTools';
import { LANGUAGES } from '../i18n';

interface SettingsModalProps {
  open: boolean;
  initialTab: SettingsTabId;
  onClose: () => void;
  profiles: PortalProfile[];
  activeProfileId: string;
  settings: AppSettings;
  preferredPlayer: 'web' | ExternalPlayerKind;
  detectedPlayers: DetectedPlayersResult | null;
  epgMappings: EpgChannelMapping[];
  onSaveProfile: (profile: PortalProfile) => Promise<void>;
  onUpdateProfileMetadata?: (profile: PortalProfile) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onSelectProfile: (profileId: string) => void;
  onSyncActiveProfile: () => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onChangePreferredPlayer: (p: 'web' | ExternalPlayerKind) => void;
  onRefreshDetectedPlayers: () => Promise<void>;
  onReloadEpg: (urls: string[]) => Promise<void>;
  onDeleteEpgMapping: (channelKey: string) => Promise<void>;
  onVtxImported: () => Promise<void>;
  parentalUnlocked?: boolean;
  onRefreshSettings?: () => Promise<void>;
  onLockParentalNow?: () => void;
  onRequestParentalUnlock?: () => void;
  updaterStatus?: AutoUpdateStatus | null;
  onOpenProfilePicker?: () => void;
  liveCategories?: CatalogCategory[];
  liveChannels?: CatalogItem[];
  onDeadChannelsHidden?: (count: number) => void;
  initialEditProfile?: PortalProfile | null;
  onConsumedInitialEditProfile?: () => void;
}

const ACCENT_PALETTES: Array<{ id: ThemeAccent; label: string; swatch: string }> = [
  { id: 'blue', label: 'Classic Blue', swatch: '#3b82f6' },
  { id: 'purple', label: 'Royal Purple', swatch: '#a855f7' },
  { id: 'cyan', label: 'Cyber Cyan', swatch: '#06b6d4' },
  { id: 'green', label: 'Emerald Green', swatch: '#10b981' },
  { id: 'red', label: 'Crimson Red', swatch: '#ef4444' },
  { id: 'amber', label: 'Gold Amber', swatch: '#f59e0b' },
  { id: 'rose', label: 'Rose Quartz', swatch: '#f43f5e' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  onClose,
  profiles,
  activeProfileId,
  settings,
  preferredPlayer,
  detectedPlayers,
  epgMappings,
  onSaveProfile,
  onUpdateProfileMetadata,
  onDeleteProfile,
  onSelectProfile,
  onSyncActiveProfile,
  onUpdateSettings,
  onChangePreferredPlayer,
  onRefreshDetectedPlayers,
  onReloadEpg,
  onDeleteEpgMapping,
  onVtxImported,
  parentalUnlocked = false,
  onRefreshSettings,
  onLockParentalNow,
  onRequestParentalUnlock,
  updaterStatus,
  onOpenProfilePicker,
  liveCategories = [],
  liveChannels = [],
  onDeadChannelsHidden,
  initialEditProfile,
  onConsumedInitialEditProfile,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [statusMsg, setStatusMsg] = useState('');

  // Profile Editor Form State
  const [editingId, setEditingId] = useState('');
  const [profName, setProfName] = useState('');
  const [profType, setProfType] = useState<ProviderType>('m3u');
  const [portalUrl, setPortalUrl] = useState('');
  const [macAddr, setMacAddr] = useState('00:1A:79:00:00:01');
  const [magModel, setMagModel] = useState<MagModel>('MAG254');
  const [xtreamUrl, setXtreamUrl] = useState('');
  const [xtreamUser, setXtreamUser] = useState('');
  const [xtreamPass, setXtreamPass] = useState('');
  const [m3uUrl, setM3uUrl] = useState('');
  const [epgUrlInput, setEpgUrlInput] = useState('');
  const [avatarIdxInput, setAvatarIdxInput] = useState<number>(0);
  const [avatarPickerTarget, setAvatarPickerTarget] = useState<
    { mode: 'form' } | { mode: 'profile'; profile: PortalProfile; fallbackIdx: number } | null
  >(null);

  // VTX1 Sync State
  const [exportedCode, setExportedCode] = useState('');
  const [importCode, setImportCode] = useState('');

  // XMLTV Sources State
  const [xmltvUrlsText, setXmltvUrlsText] = useState('');

  // Parental PIN Form State
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [parentalError, setParentalError] = useState('');

  // TMDB & Trakt Integrations State
  const [tmdbKeyInput, setTmdbKeyInput] = useState(settings.tmdbApiKey || '');
  const [tmdbTesting, setTmdbTesting] = useState(false);
  const [tmdbStatus, setTmdbStatus] = useState('');
  const [traktClientIdInput, setTraktClientIdInput] = useState(settings.traktClientId || '');
  const [traktClientSecretInput, setTraktClientSecretInput] = useState(
    settings.traktClientSecret || ''
  );
  const [traktAuthCode, setTraktAuthCode] = useState<TraktDeviceAuthStart | null>(null);
  const [traktStatus, setTraktStatus] = useState('');
  const traktPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Group 5 System & Tools State
  const [recordingKeyAction, setRecordingKeyAction] = useState<keyof AppKeymap | null>(null);
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedResult, setSpeedResult] = useState<SpeedTestResult | null>(null);
  const [scanCategoryId, setScanCategoryId] = useState<string>('*');
  const [scanRunning, setScanRunning] = useState(false);
  const [scanResults, setScanResults] = useState<
    Array<ChannelProbeResult & { name: string }>
  >([]);
  const [localUpdaterStatus, setLocalUpdaterStatus] = useState<AutoUpdateStatus | null>(null);
  const effectiveUpdaterStatus = localUpdaterStatus || updaterStatus || null;

  useEffect(() => {
    if (updaterStatus) setLocalUpdaterStatus(updaterStatus);
  }, [updaterStatus]);

  useEffect(() => {
    if (!recordingKeyAction) return;
    const onCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingKeyAction(null);
        return;
      }
      const k = e.key.toLowerCase();
      if (/^[a-z0-9]$/.test(k)) {
        const nextMap = { ...resolveKeymap(settings.keymap), [recordingKeyAction]: k };
        void onUpdateSettings({ keymap: nextMap });
        setStatusMsg(`Bound "${recordingKeyAction}" shortcut to "${k.toUpperCase()}".`);
        setRecordingKeyAction(null);
      }
    };
    window.addEventListener('keydown', onCapture, true);
    return () => window.removeEventListener('keydown', onCapture, true);
  }, [recordingKeyAction, settings.keymap, onUpdateSettings]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setStatusMsg('');
      setTmdbKeyInput(settings.tmdbApiKey || '');
      setTmdbStatus('');
      setTraktClientIdInput(settings.traktClientId || '');
      setTraktClientSecretInput(settings.traktClientSecret || '');
      setTraktStatus('');
      const activeProf = profiles.find((p) => p.id === activeProfileId);
      if (activeProf) {
        const urls = [activeProf.epgUrl, ...(activeProf.extraEpgUrls || [])].filter(Boolean);
        setXmltvUrlsText(urls.join('\n'));
      }
      dlg.showModal();
    } else if (!open && dlg.open) {
      if (traktPollTimerRef.current) {
        clearInterval(traktPollTimerRef.current);
        traktPollTimerRef.current = null;
      }
      setTraktAuthCode(null);
      dlg.close();
    }
  }, [open, profiles, activeProfileId, settings.tmdbApiKey, settings.traktClientId, settings.traktClientSecret]);

  useEffect(() => {
    return () => {
      if (traktPollTimerRef.current) {
        clearInterval(traktPollTimerRef.current);
        traktPollTimerRef.current = null;
      }
    };
  }, []);

  const loadProfileIntoForm = (prof: PortalProfile) => {
    setEditingId(prof.id);
    setProfName(prof.name);
    setProfType(prof.type);
    setPortalUrl(prof.portal || '');
    setMacAddr(prof.mac || '00:1A:79:00:00:01');
    setMagModel(prof.magModel || 'MAG254');
    setXtreamUrl(prof.xtreamUrl || '');
    setXtreamUser(prof.xtreamUser || '');
    setXtreamPass(prof.xtreamPass || '');
    setM3uUrl(prof.m3uUrl || '');
    setEpgUrlInput(prof.epgUrl || '');
    setAvatarIdxInput(resolveProfileAvatarIndex(prof, 0));
  };

  useEffect(() => {
    if (open && initialEditProfile) {
      setActiveTab('profiles');
      loadProfileIntoForm(initialEditProfile);
      onConsumedInitialEditProfile?.();
    }
  }, [open, initialEditProfile, onConsumedInitialEditProfile]);

  const resetProfileForm = () => {
    setEditingId('');
    setProfName('');
    setProfType('m3u');
    setPortalUrl('');
    setMacAddr('00:1A:79:00:00:01');
    setMagModel('MAG254');
    setXtreamUrl('');
    setXtreamUser('');
    setXtreamPass('');
    setM3uUrl('');
    setEpgUrlInput('');
    setAvatarIdxInput(profiles.length % PROFILE_AVATARS.length);
  };

  const handleSaveProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = editingId || `prof_${Date.now()}`;
    const next: PortalProfile = {
      id,
      name: profName.trim() || `${profType.toUpperCase()} Portal`,
      type: profType,
      portal: profType === 'stalker' ? portalUrl.trim() : undefined,
      mac: profType === 'stalker' ? macAddr.trim() : undefined,
      magModel: profType === 'stalker' ? magModel : undefined,
      xtreamUrl: profType === 'xtream' ? xtreamUrl.trim() : undefined,
      xtreamUser: profType === 'xtream' ? xtreamUser.trim() : undefined,
      xtreamPass: profType === 'xtream' ? xtreamPass.trim() : undefined,
      m3uUrl: profType === 'm3u' ? m3uUrl.trim() : undefined,
      epgUrl: epgUrlInput.trim() || undefined,
      avatarIdx: avatarIdxInput,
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
      setM3uUrl(picked);
      if (!profName) setProfName(picked.split(/[\\/]/).pop() || 'Local M3U');
    }
  };

  const handleExportVtx = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const code = await bridge.sync.exportVtxCode();
    setExportedCode(code);
    setStatusMsg('Generated Tizen-compatible VTX1: sync code.');
  };

  const handleImportVtx = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !importCode.trim()) return;
    const res = await bridge.sync.importVtxCode(importCode.trim());
    if (res.ok) {
      await onVtxImported();
      setImportCode('');
      setStatusMsg(
        `Imported VTX1: sync (${res.restoredProfiles} profiles, ${res.restoredKeys} settings).`
      );
    } else {
      setStatusMsg(res.error || 'Failed to parse VTX1: code.');
    }
  };

  const handleBrowsePlayer = async (player: ExternalPlayerKind) => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const picked = await bridge.browsePlayerExe(player);
    if (picked) {
      await onRefreshDetectedPlayers();
      setStatusMsg(`Configured ${player.toUpperCase()} path: ${picked}`);
    }
  };

  const handleApplyXmltv = async () => {
    const urls = xmltvUrlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    const activeProf = profiles.find((p) => p.id === activeProfileId);
    if (activeProf) {
      const updated = {
        ...activeProf,
        epgUrl: urls[0],
        extraEpgUrls: urls.slice(1),
      };
      if (onUpdateProfileMetadata) {
        await onUpdateProfileMetadata(updated);
      } else {
        await onSaveProfile(updated);
      }
    }
    if (urls.length > 0) {
      await onReloadEpg(urls);
      setStatusMsg(`Loaded XMLTV from ${urls.length} feed(s).`);
    }
  };

  const handleSaveParentalPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setParentalError('');
    if (newPinInput !== confirmPinInput) {
      setParentalError('New PIN and confirmation do not match.');
      return;
    }
    const res = await bridge.parental.setPin({
      newPin: newPinInput,
      currentPin: settings.parentalPinSet ? currentPinInput : undefined,
    });
    if (!res.ok) {
      setParentalError(res.error || 'Could not update PIN.');
      return;
    }
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    await onRefreshSettings?.();
    setStatusMsg('Parental PIN saved and enabled.');
  };

  const handleDisableParental = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setParentalError('');
    const res = await bridge.parental.disable(currentPinInput);
    if (!res.ok) {
      setParentalError(res.error || 'Enter your current PIN to disable parental lock.');
      return;
    }
    setCurrentPinInput('');
    await onRefreshSettings?.();
    setStatusMsg('Parental PIN lock disabled.');
  };

  const handleSaveTmdbKey = async () => {
    await onUpdateSettings({ tmdbApiKey: tmdbKeyInput.trim() || undefined });
    setTmdbStatus(tmdbKeyInput.trim() ? 'TMDB API key saved.' : 'TMDB API key cleared.');
    setStatusMsg('Updated TMDB configuration.');
  };

  const handleTestTmdbKey = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !tmdbKeyInput.trim()) {
      setTmdbStatus('Enter a TMDB v3 API key or v4 Read Access Token first.');
      return;
    }
    setTmdbTesting(true);
    setTmdbStatus('Testing TMDB key…');
    try {
      const res = await bridge.metadata.testTmdbKey(tmdbKeyInput.trim());
      setTmdbStatus(res.ok ? 'TMDB key verified successfully!' : `Verification failed: ${res.error}`);
    } finally {
      setTmdbTesting(false);
    }
  };

  const handleStartTraktAuth = async () => {
    const bridge = getDesktopBridge();
    const cid = traktClientIdInput.trim();
    const csec = traktClientSecretInput.trim();
    if (!bridge || !cid) {
      setTraktStatus('Enter your Trakt Client ID first.');
      return;
    }
    setTraktStatus('Requesting Trakt activation code…');
    try {
      const started = await bridge.trakt.startDeviceAuth(cid);
      setTraktAuthCode(started);
      setTraktStatus(`Enter code ${started.userCode} at ${started.verificationUrl}`);
      if (traktPollTimerRef.current) clearInterval(traktPollTimerRef.current);
      const intervalMs = Math.max(4000, (started.interval || 5) * 1000);
      traktPollTimerRef.current = setInterval(() => {
        void bridge.trakt
          .pollDeviceAuth({
            clientId: cid,
            clientSecret: csec || undefined,
            deviceCode: started.deviceCode,
          })
          .then(async (poll) => {
            if (poll.status === 'authorized') {
              if (traktPollTimerRef.current) {
                clearInterval(traktPollTimerRef.current);
                traktPollTimerRef.current = null;
              }
              setTraktAuthCode(null);
              await onRefreshSettings?.();
              setTraktStatus(`Connected Trakt as @${poll.username || 'user'}!`);
              setStatusMsg('Trakt.tv connected.');
            } else if (poll.status === 'expired' || poll.status === 'denied' || poll.status === 'error') {
              if (traktPollTimerRef.current) {
                clearInterval(traktPollTimerRef.current);
                traktPollTimerRef.current = null;
              }
              setTraktAuthCode(null);
              setTraktStatus(poll.error || `Trakt auth ${poll.status}.`);
            }
          })
          .catch(() => undefined);
      }, intervalMs);
    } catch (err) {
      setTraktStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisconnectTrakt = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    await bridge.trakt.disconnect();
    await onRefreshSettings?.();
    setTraktAuthCode(null);
    setTraktStatus('Trakt account disconnected.');
  };

  const tabs: Array<{ id: SettingsTabId; label: string; icon: React.FC<{ className?: string }> }> =
    [
      { id: 'profiles', label: 'Profiles', icon: Users },
      { id: 'sync', label: 'VTX1: Sync', icon: Share2 },
      { id: 'epg', label: 'EPG / XMLTV', icon: Tv },
      { id: 'player', label: 'Player Engine', icon: MonitorPlay },
      { id: 'subtitles', label: 'Subtitles', icon: Subtitles },
      { id: 'integrations', label: 'TMDB & Trakt', icon: Sparkles },
      { id: 'parental', label: 'Parental Control', icon: Shield },
      { id: 'appearance', label: 'Appearance', icon: Palette },
      { id: 'system', label: 'System & Tools', icon: Wrench },
    ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="vtx-dialog w-[840px] max-w-[94vw] h-[620px] max-h-[90vh]"
    >
      {open && (
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-4 min-w-0">
          <h1 id="settings-modal-title" className="text-sm font-bold text-white shrink-0">
            VortixTV Settings
          </h1>
          <div className="flex items-center gap-3 min-w-0">
            {statusMsg && (
              <span
                className="text-xs text-emerald-400 truncate max-w-[360px]"
                title={statusMsg}
              >
                {statusMsg}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer shrink-0"
              aria-label="Close Settings"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Tab Rail */}
          <nav className="w-48 shrink-0 border-r border-white/10 p-2.5 space-y-1">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                    active ? 'text-white' : 'text-slate-300 hover:bg-white/5'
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
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Tab Body */}
          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden vtx-scroll p-5 space-y-5">
            {activeTab === 'profiles' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Saved Portal Profiles ({profiles.length})
                  </h2>
                  {activeProfileId && (
                    <button
                      type="button"
                      onClick={() => void onSyncActiveProfile()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-white cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Sync Active Catalog
                    </button>
                  )}
                </div>

                {profiles.length > 0 && (
                  <div className="space-y-1.5">
                    {profiles.map((prof, pIdx) => {
                      const active = prof.id === activeProfileId;
                      const profAv = getProfileAvatar(resolveProfileAvatarIndex(prof, pIdx));
                      return (
                        <div
                          key={prof.id}
                          className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setAvatarPickerTarget({
                                mode: 'profile',
                                profile: prof,
                                fallbackIdx: pIdx,
                              })
                            }
                            title="Change Profile Avatar"
                            aria-label={`Change avatar for ${prof.name}`}
                            className="group relative w-10 h-10 rounded-[6px] overflow-hidden border border-white/20 hover:border-white shrink-0 cursor-pointer"
                          >
                            <img
                              src={profAv.url}
                              alt={profAv.label}
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <Pencil className="w-3.5 h-3.5 text-white" />
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onSelectProfile(prof.id)}
                            className="flex-1 text-left min-w-0 cursor-pointer"
                          >
                            <div className="font-semibold text-white truncate">
                              {prof.name}{' '}
                              {active && (
                                <span
                                  className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded uppercase"
                                  style={{
                                    background: 'var(--accent-surface)',
                                    color: 'var(--accent-bright)',
                                  }}
                                >
                                  Active
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {prof.type.toUpperCase()} ·{' '}
                              {prof.portal || prof.xtreamUrl || prof.m3uUrl || 'Local file'}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setAvatarPickerTarget({
                                mode: 'profile',
                                profile: prof,
                                fallbackIdx: pIdx,
                              })
                            }
                            className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 cursor-pointer"
                          >
                            Avatar
                          </button>
                          <button
                            type="button"
                            onClick={() => loadProfileIntoForm(prof)}
                            className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteProfile(prof.id)}
                            className="p-1.5 rounded-lg hover:bg-red-500/20 text-red-400 cursor-pointer"
                            aria-label={`Delete ${prof.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleSaveProfileSubmit(e)}
                  className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-white">
                      {editingId ? 'Edit Portal Profile' : 'Add New Portal Profile'}
                    </h3>
                    {editingId && (
                      <button
                        type="button"
                        onClick={resetProfileForm}
                        className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={profName}
                      onChange={(e) => setProfName(e.target.value)}
                      placeholder="Profile Name (e.g. Living Room)"
                      className="px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                    />
                    <select
                      value={profType}
                      onChange={(e) => setProfType(e.target.value as ProviderType)}
                      className="px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                    >
                      <option value="m3u" className="bg-slate-900">
                        M3U / M3U8 / DRM Playlist
                      </option>
                      <option value="xtream" className="bg-slate-900">
                        Xtream Codes API
                      </option>
                      <option value="stalker" className="bg-slate-900">
                        Stalker / Ministra (MAG)
                      </option>
                    </select>
                  </div>

                  {profType === 'stalker' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input
                        type="url"
                        value={portalUrl}
                        onChange={(e) => setPortalUrl(e.target.value)}
                        placeholder="http://portal.example.com/c/"
                        className="sm:col-span-3 px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                      />
                      <input
                        type="text"
                        value={macAddr}
                        onChange={(e) => setMacAddr(e.target.value)}
                        placeholder="00:1A:79:XX:XX:XX"
                        className="sm:col-span-2 px-3 py-1.5 rounded-lg text-xs font-mono bg-black/30 border border-white/15 text-white"
                      />
                      <select
                        value={magModel}
                        onChange={(e) => setMagModel(e.target.value as MagModel)}
                        className="px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                      >
                        <option value="MAG250" className="bg-slate-900">
                          MAG250
                        </option>
                        <option value="MAG254" className="bg-slate-900">
                          MAG254
                        </option>
                        <option value="MAG322" className="bg-slate-900">
                          MAG322
                        </option>
                      </select>
                    </div>
                  )}

                  {profType === 'xtream' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="url"
                        value={xtreamUrl}
                        onChange={(e) => setXtreamUrl(e.target.value)}
                        placeholder="http://xtream.example.com:8080"
                        className="sm:col-span-2 px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                      />
                      <input
                        type="text"
                        value={xtreamUser}
                        onChange={(e) => setXtreamUser(e.target.value)}
                        placeholder="Username"
                        className="px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                      />
                      <input
                        type="password"
                        value={xtreamPass}
                        onChange={(e) => setXtreamPass(e.target.value)}
                        placeholder="Password"
                        className="px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                      />
                    </div>
                  )}

                  {profType === 'm3u' && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={m3uUrl}
                        onChange={(e) => setM3uUrl(e.target.value)}
                        placeholder="https://example.com/playlist.m3u8 or local path"
                        className="flex-1 px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                      />
                      <button
                        type="button"
                        onClick={() => void handleBrowseLocalM3u()}
                        className="px-3 py-1.5 rounded-lg text-xs bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" /> Browse…
                      </button>
                    </div>
                  )}

                  <input
                    type="url"
                    value={epgUrlInput}
                    onChange={(e) => setEpgUrlInput(e.target.value)}
                    placeholder="Optional XMLTV EPG URL (.xml or .xml.gz)"
                    className="w-full px-3 py-1.5 rounded-lg text-xs bg-black/30 border border-white/15 text-white"
                  />

                  <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-black/25 border border-white/10">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => setAvatarPickerTarget({ mode: 'form' })}
                        className="relative w-12 h-12 rounded-[6px] overflow-hidden border-2 border-white/30 hover:border-white shrink-0 cursor-pointer"
                        title="Open Avatar Gallery"
                      >
                        <img
                          src={getProfileAvatar(avatarIdxInput).url}
                          alt={getProfileAvatar(avatarIdxInput).label}
                          className="w-full h-full object-cover"
                        />
                      </button>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white">
                          Profile Avatar: {getProfileAvatar(avatarIdxInput).label}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {PROFILE_AVATARS.length} studio &amp; classic icons available
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAvatarPickerTarget({ mode: 'form' })}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
                    >
                      Choose Avatar…
                    </button>
                  </div>

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {editingId ? 'Update Profile' : 'Save Profile'}
                  </button>
                </form>
              </div>
            )}

            {activeTab === 'sync' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">VTX1: Portable Sync Codes</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    100% compatible with VortixTV on Samsung Tizen TVs. Transfer portal profiles,
                    favorites, and theme settings in one paste.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Export VTX1: Code</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleExportVtx()}
                        className="px-3 py-1 rounded-lg text-xs font-medium text-white cursor-pointer"
                        style={{ background: 'var(--accent-primary)' }}
                      >
                        Generate Code
                      </button>
                      {exportedCode && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(exportedCode);
                            setStatusMsg('Copied VTX1: code to clipboard.');
                          }}
                          className="px-2.5 py-1 rounded-lg text-xs bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1 cursor-pointer"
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
                    className="w-full p-2.5 rounded-lg text-[11px] font-mono bg-black/40 border border-white/10 text-slate-300"
                  />
                </div>

                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-2.5">
                  <span className="text-xs font-semibold text-white block">Import VTX1: Code</span>
                  <textarea
                    rows={4}
                    value={importCode}
                    onChange={(e) => setImportCode(e.target.value)}
                    placeholder="Paste a VTX1:... sync code from VortixTV Tizen or another PC"
                    className="w-full p-2.5 rounded-lg text-[11px] font-mono bg-black/40 border border-white/15 text-white"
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
              </div>
            )}

            {activeTab === 'epg' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    XMLTV EPG Sources (.xml &amp; .xml.gz)
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Enter one URL per line (up to 5 feeds). Gzipped <code>.xml.gz</code> feeds are
                    stream-decompressed automatically.
                  </p>
                </div>

                <textarea
                  rows={4}
                  value={xmltvUrlsText}
                  onChange={(e) => setXmltvUrlsText(e.target.value)}
                  placeholder="https://example.com/guide.xml.gz"
                  className="w-full p-2.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                />

                <div className="flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.epgFuzzyEnabled}
                      onChange={(e) =>
                        void onUpdateSettings({ epgFuzzyEnabled: e.target.checked })
                      }
                    />
                    <span>Enable trigram fuzzy channel matching</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => void handleApplyXmltv()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Save &amp; Reload EPG
                  </button>
                </div>

                {/* Auto-Refresh Schedules (Playlist & XMLTV EPG) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-xs font-semibold text-white block">
                      XMLTV EPG Auto-Refresh
                    </label>
                    <select
                      value={settings.epgRefreshHours ?? 12}
                      onChange={(e) =>
                        void onUpdateSettings({ epgRefreshHours: Number(e.target.value) })
                      }
                      aria-label="XMLTV EPG Auto-Refresh"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value={0} className="bg-slate-900">Manual Only</option>
                      <option value={6} className="bg-slate-900">Every 6 hours</option>
                      <option value={12} className="bg-slate-900">Every 12 hours</option>
                      <option value={24} className="bg-slate-900">Every 24 hours</option>
                    </select>
                  </div>

                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-xs font-semibold text-white block">
                      Playlist Auto-Update
                    </label>
                    <select
                      value={settings.playlistAutoUpdate || 'manual'}
                      onChange={(e) =>
                        void onUpdateSettings({
                          playlistAutoUpdate: e.target.value as PlaylistAutoUpdateMode,
                        })
                      }
                      aria-label="Playlist Auto-Update"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="manual" className="bg-slate-900">Manual Only</option>
                      <option value="startup" className="bg-slate-900">Every App Startup</option>
                      <option value="6h" className="bg-slate-900">Every 6 hours</option>
                      <option value="12h" className="bg-slate-900">Every 12 hours</option>
                      <option value="24h" className="bg-slate-900">Every 24 hours</option>
                    </select>
                  </div>
                </div>

                {/* Persisted Manual Channel-to-EPG Mappings */}
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <h3 className="text-xs font-semibold text-slate-300">
                    Manual Channel-to-EPG Overrides ({epgMappings.length})
                  </h3>
                  {epgMappings.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No manual overrides yet. Right-click any channel in Live TV → Map EPG channel.
                    </p>
                  ) : (
                    <div className="space-y-1 max-h-40 overflow-y-auto vtx-scroll">
                      {epgMappings.map((m) => (
                        <div
                          key={`${m.profileId || 'g'}:${m.channelKey}`}
                          className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-white/5 text-xs"
                        >
                          <span className="font-mono text-slate-300 truncate">
                            {m.channelKey} → <strong className="text-white">{m.epgChannelId}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => void onDeleteEpgMapping(m.channelKey)}
                            className="p-1 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'player' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">Default Player Engine</h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Use the built-in Chromium Web Player (hls.js / mpegts.js / Shaka DRM) or launch
                    external MPV / VLC for native HEVC / AC3 / EAC3 / DTS decoding.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  {(['web', 'mpv', 'vlc'] as const).map((eng) => (
                    <button
                      key={eng}
                      type="button"
                      onClick={() => onChangePreferredPlayer(eng)}
                      className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                        preferredPlayer === eng
                          ? 'text-white'
                          : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                      }`}
                      style={
                        preferredPlayer === eng
                          ? {
                              background: 'var(--accent-surface)',
                              borderColor: 'var(--accent-border)',
                            }
                          : undefined
                      }
                    >
                      <div className="text-xs font-bold uppercase">{eng}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {eng === 'web'
                          ? 'hls.js · mpegts · Shaka'
                          : eng === 'mpv'
                            ? 'Named Pipe IPC'
                            : 'HTTP Status Sync'}
                      </div>
                    </button>
                  ))}
                </div>

                {/* External Exe Detection & Picker */}
                <div className="space-y-2.5">
                  {(['mpv', 'vlc'] as const).map((p) => {
                    const info = detectedPlayers?.[p];
                    return (
                      <div
                        key={p}
                        className="p-3 rounded-xl border border-white/10 bg-white/5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold uppercase text-white">
                              {p}.exe
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                                info?.found
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-amber-500/20 text-amber-300'
                              }`}
                            >
                              {info?.found ? `Detected (${info.source})` : 'Not Detected'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                            {info?.exePath || 'Click Locate .exe to select manually'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleBrowsePlayer(p)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/20 text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" /> Locate .exe
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Live Stream Format */}
                <div className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5">
                  <div>
                    <div className="text-xs font-semibold text-white">Live Stream Format</div>
                    <div className="text-[11px] text-slate-400">
                      Preferred Xtream / Stalker transport format
                    </div>
                  </div>
                  <select
                    value={settings.streamFormat}
                    onChange={(e) =>
                      void onUpdateSettings({
                        streamFormat: e.target.value as AppSettings['streamFormat'],
                      })
                    }
                    className="px-3 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                  >
                    <option value="auto" className="bg-slate-900">
                      Auto
                    </option>
                    <option value="hls" className="bg-slate-900">
                      HLS (.m3u8)
                    </option>
                    <option value="ts" className="bg-slate-900">
                      MPEG-TS (.ts)
                    </option>
                  </select>
                </div>

                {/* Cinema VOD & Binge-Watching Settings */}
                <div className="pt-2 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Cinema VOD &amp; Binge-Watching
                  </h3>

                  <label className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-white">Auto-Play Next Episode</div>
                      <div className="text-[11px] text-slate-400">
                        Show Up-Next countdown and advance episodes automatically
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoplayNextEpisode !== false}
                      onChange={(e) =>
                        void onUpdateSettings({ autoplayNextEpisode: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                    />
                  </label>

                  <div className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5">
                    <div>
                      <div className="text-xs font-semibold text-white">Up-Next Countdown</div>
                      <div className="text-[11px] text-slate-400">
                        Seconds before automatically playing the next episode
                      </div>
                    </div>
                    <select
                      value={settings.nextEpisodeCountdownSec ?? 10}
                      onChange={(e) =>
                        void onUpdateSettings({ nextEpisodeCountdownSec: Number(e.target.value) })
                      }
                      className="px-3 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      {[5, 10, 15, 20].map((sec) => (
                        <option key={sec} value={sec} className="bg-slate-900">
                          {sec}s
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-white">Resume Prompt Dialog</div>
                      <div className="text-[11px] text-slate-400">
                        Ask to Resume or Start Over when reopening partially watched titles
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.resumePromptEnabled !== false}
                      onChange={(e) =>
                        void onUpdateSettings({ resumePromptEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                    />
                  </label>

                  <div className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5">
                    <div>
                      <div className="text-xs font-semibold text-white">Default Skip Intro</div>
                      <div className="text-[11px] text-slate-400">
                        Default intro duration (can be fine-tuned per series in player)
                      </div>
                    </div>
                    <select
                      value={settings.defaultSkipIntroSec ?? 85}
                      onChange={(e) =>
                        void onUpdateSettings({ defaultSkipIntroSec: Number(e.target.value) })
                      }
                      className="px-3 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      {[45, 60, 75, 85, 90, 120].map((sec) => (
                        <option key={sec} value={sec} className="bg-slate-900">
                          {sec}s
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Video, Audio & Reliability Controls */}
                <div className="pt-2 space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Video, Audio &amp; Reliability
                  </h3>

                  <div className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5">
                    <div>
                      <div className="text-xs font-semibold text-white">Default Aspect Ratio</div>
                      <div className="text-[11px] text-slate-400">
                        Press A in player to cycle &amp; save per channel
                      </div>
                    </div>
                    <select
                      value={settings.defaultAspectRatio || 'fit'}
                      onChange={(e) =>
                        void onUpdateSettings({
                          defaultAspectRatio: e.target.value as AspectRatioMode,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="fit" className="bg-slate-900">Fit (Original)</option>
                      <option value="16:9" className="bg-slate-900">16:9 Widescreen</option>
                      <option value="zoom" className="bg-slate-900">Zoom (Crop Bars)</option>
                      <option value="stretch" className="bg-slate-900">Stretch Fill</option>
                    </select>
                  </div>

                  <label className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-white">Audio Night Mode</div>
                      <div className="text-[11px] text-slate-400">
                        Dynamic range compressor tames loud scenes and boosts quiet dialogue
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.audioNightMode)}
                      onChange={(e) =>
                        void onUpdateSettings({ audioNightMode: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                    />
                  </label>

                  <div className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5">
                    <div>
                      <div className="text-xs font-semibold text-white">Audio Sync Delay</div>
                      <div className="text-[11px] text-slate-400">
                        Fine-tune lip-sync offset ({settings.audioDelayMs || 0} ms)
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateSettings({
                            audioDelayMs: Math.max(-500, (settings.audioDelayMs || 0) - 50),
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
                      >
                        -50ms
                      </button>
                      <span className="w-16 text-center font-mono text-xs text-slate-200">
                        {(settings.audioDelayMs || 0) > 0 ? '+' : ''}
                        {settings.audioDelayMs || 0}ms
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateSettings({
                            audioDelayMs: Math.min(2000, (settings.audioDelayMs || 0) + 50),
                          })
                        }
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
                      >
                        +50ms
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5">
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Fullscreen Controls Auto-Hide
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Seconds of inactivity before fullscreen controls silently hide
                      </div>
                    </div>
                    <select
                      value={settings.osdTimeoutSec ?? 3}
                      onChange={(e) =>
                        void onUpdateSettings({ osdTimeoutSec: Number(e.target.value) })
                      }
                      className="px-3 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      {[3, 5, 7, 10].map((sec) => (
                        <option key={sec} value={sec} className="bg-slate-900">
                          {sec}s
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Auto-Reconnect on Stream Drop
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Automatically retry live HLS / MPEG-TS streams up to 3 times on drop
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.autoReconnectEnabled !== false}
                      onChange={(e) =>
                        void onUpdateSettings({ autoReconnectEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Live Time-Shift Buffer Scrubbing
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Pause, rewind (-15s), and scrub inside the live HLS / MPEG-TS buffer
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.timeshiftEnabled !== false}
                      onChange={(e) =>
                        void onUpdateSettings({ timeshiftEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}

            {activeTab === 'subtitles' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Subtitles, Languages &amp; OpenSubtitles
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Customize external &amp; dual subtitle styling, set preferred track languages,
                    and configure OpenSubtitles online search.
                  </p>
                </div>

                {/* Live Subtitle Style Preview */}
                <div className="relative h-24 rounded-xl border border-white/15 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 flex flex-col items-center justify-center p-3 overflow-hidden">
                  {settings.dualSubtitlesEnabled && (
                    <span
                      className="px-2.5 py-0.5 rounded mb-1 text-center leading-snug opacity-90"
                      style={{
                        ...buildSubtitleCueStyle(settings),
                        fontSize: '0.85rem',
                      }}
                    >
                      Secondary dual subtitle line · ترجمة ثنائية
                    </span>
                  )}
                  <span
                    className="px-3 py-1 rounded text-center leading-snug"
                    style={buildSubtitleCueStyle(settings)}
                  >
                    Live Subtitle Preview — VortixTV Cinema
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-300 block">
                      Preferred Audio Language
                    </label>
                    <select
                      value={settings.preferredAudioLang || 'auto'}
                      onChange={(e) =>
                        void onUpdateSettings({ preferredAudioLang: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="auto" className="bg-slate-900">Stream Default</option>
                      <option value="en" className="bg-slate-900">English (en)</option>
                      <option value="ar" className="bg-slate-900">Arabic (ar)</option>
                      <option value="fr" className="bg-slate-900">French (fr)</option>
                      <option value="es" className="bg-slate-900">Spanish (es)</option>
                      <option value="de" className="bg-slate-900">German (de)</option>
                      <option value="it" className="bg-slate-900">Italian (it)</option>
                      <option value="pt" className="bg-slate-900">Portuguese (pt)</option>
                      <option value="tr" className="bg-slate-900">Turkish (tr)</option>
                      <option value="ru" className="bg-slate-900">Russian (ru)</option>
                    </select>
                  </div>

                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-300 block">
                      Preferred Subtitle Language
                    </label>
                    <select
                      value={settings.preferredSubLang || 'off'}
                      onChange={(e) =>
                        void onUpdateSettings({ preferredSubLang: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="off" className="bg-slate-900">Off (Manual)</option>
                      <option value="en" className="bg-slate-900">English (en)</option>
                      <option value="ar" className="bg-slate-900">Arabic (ar)</option>
                      <option value="fr" className="bg-slate-900">French (fr)</option>
                      <option value="es" className="bg-slate-900">Spanish (es)</option>
                      <option value="de" className="bg-slate-900">German (de)</option>
                      <option value="it" className="bg-slate-900">Italian (it)</option>
                      <option value="pt" className="bg-slate-900">Portuguese (pt)</option>
                      <option value="tr" className="bg-slate-900">Turkish (tr)</option>
                    </select>
                  </div>

                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-300 block">Font</label>
                    <select
                      value={settings.subtitleFont || 'sans'}
                      onChange={(e) =>
                        void onUpdateSettings({ subtitleFont: e.target.value as SubtitleFontKind })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="sans" className="bg-slate-900">Sans-Serif</option>
                      <option value="serif" className="bg-slate-900">Serif</option>
                      <option value="mono" className="bg-slate-900">Monospace</option>
                      <option value="rounded" className="bg-slate-900">Rounded</option>
                    </select>
                  </div>

                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-300 block">Size</label>
                    <select
                      value={settings.subtitleSize || 'medium'}
                      onChange={(e) =>
                        void onUpdateSettings({ subtitleSize: e.target.value as SubtitleSizeKind })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="small" className="bg-slate-900">Small</option>
                      <option value="medium" className="bg-slate-900">Medium</option>
                      <option value="large" className="bg-slate-900">Large</option>
                      <option value="xlarge" className="bg-slate-900">Extra Large</option>
                    </select>
                  </div>

                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-300 block">
                      Text Color &amp; Edge
                    </label>
                    <div className="flex items-center gap-2">
                      {['#ffffff', '#fde047', '#67e8f9', '#86efac'].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => void onUpdateSettings({ subtitleColor: hex })}
                          className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                            (settings.subtitleColor || '#ffffff') === hex
                              ? 'border-blue-400 scale-110'
                              : 'border-white/25'
                          }`}
                          style={{ background: hex }}
                          aria-label={`Subtitle color ${hex}`}
                        />
                      ))}
                      <select
                        value={settings.subtitleEdge || 'outline'}
                        onChange={(e) =>
                          void onUpdateSettings({
                            subtitleEdge: e.target.value as SubtitleEdgeKind,
                          })
                        }
                        className="flex-1 px-2 py-1 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                      >
                        <option value="outline" className="bg-slate-900">Outline</option>
                        <option value="shadow" className="bg-slate-900">Shadow</option>
                        <option value="raised" className="bg-slate-900">Raised</option>
                        <option value="none" className="bg-slate-900">None</option>
                      </select>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl border border-white/10 bg-white/5 space-y-1.5">
                    <label className="text-[11px] font-semibold text-slate-300 block">
                      Position &amp; Box Opacity ({settings.subtitleBgOpacity ?? 68}%)
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={settings.subtitlePosition || 'bottom'}
                        onChange={(e) =>
                          void onUpdateSettings({
                            subtitlePosition: e.target.value as SubtitlePositionKind,
                          })
                        }
                        className="px-2 py-1 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                      >
                        <option value="bottom" className="bg-slate-900">Bottom</option>
                        <option value="raised" className="bg-slate-900">Raised</option>
                        <option value="top" className="bg-slate-900">Top</option>
                      </select>
                      <input
                        type="range"
                        min={0}
                        max={95}
                        step={5}
                        value={settings.subtitleBgOpacity ?? 68}
                        onChange={(e) =>
                          void onUpdateSettings({ subtitleBgOpacity: Number(e.target.value) })
                        }
                        className="flex-1 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl border border-white/10 bg-white/5 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-white">Dual Subtitles Mode</div>
                    <div className="text-[11px] text-slate-400">
                      Render a primary and secondary external subtitle track simultaneously
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.dualSubtitlesEnabled)}
                    onChange={(e) =>
                      void onUpdateSettings({ dualSubtitlesEnabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-blue-500 cursor-pointer"
                  />
                </label>

                {/* OpenSubtitles API Integration */}
                <div className="p-3.5 rounded-xl border border-white/10 bg-white/5 space-y-2.5">
                  <div>
                    <div className="text-xs font-semibold text-white">OpenSubtitles REST API</div>
                    <div className="text-[11px] text-slate-400">
                      Search &amp; download `.srt` subtitles directly inside the player
                    </div>
                  </div>
                  <input
                    type="password"
                    value={settings.openSubtitlesApiKey || ''}
                    onChange={(e) =>
                      void onUpdateSettings({ openSubtitlesApiKey: e.target.value.trim() })
                    }
                    placeholder="Paste your OpenSubtitles API key…"
                    className="w-full px-3 py-2 rounded-lg text-xs bg-black/40 border border-white/15 text-white placeholder:text-slate-500"
                  />
                  <label className="flex items-center justify-between pt-1 cursor-pointer">
                    <span className="text-xs text-slate-300">
                      Auto-fetch online subtitle on VOD/Series start (uses preferred language)
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.openSubtitlesAutoFetch)}
                      onChange={(e) =>
                        void onUpdateSettings({ openSubtitlesAutoFetch: e.target.checked })
                      }
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}

            {activeTab === 'integrations' && (
              <div className="space-y-5">
                {/* TMDB Rich Metadata Section */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        TMDB Rich Metadata &amp; Trailers
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Enrich Movies &amp; Series with HD backdrops, cast photos, ratings,
                        taglines, and official YouTube trailers. Supports both TMDB v3 API keys and
                        v4 Read Access Tokens.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void getDesktopBridge()?.app.openExternal(
                          'https://www.themoviedb.org/settings/api'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 shrink-0 cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" /> Get Free Key
                    </button>
                  </div>

                  <input
                    type="password"
                    value={tmdbKeyInput}
                    onChange={(e) => setTmdbKeyInput(e.target.value)}
                    placeholder="TMDB v3 API Key or v4 Bearer Token"
                    className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSaveTmdbKey()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Check className="w-3.5 h-3.5" /> Save TMDB Key
                    </button>
                    <button
                      type="button"
                      disabled={tmdbTesting}
                      onClick={() => void handleTestTmdbKey()}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 disabled:opacity-50 cursor-pointer"
                    >
                      {tmdbTesting ? 'Testing…' : 'Test Key'}
                    </button>
                    {tmdbStatus && (
                      <span className="text-xs text-slate-300">{tmdbStatus}</span>
                    )}
                  </div>
                </div>

                {/* Trakt.tv Scrobbling Section */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        Trakt.tv Scrobbling &amp; Watchlist
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Automatically scrobble movies and episodes as you watch, mark titles
                        watched, and sync to your Trakt Watchlist via Device Auth.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void getDesktopBridge()?.app.openExternal(
                            'https://developer.trakt.tv/apps'
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                      >
                        <ExternalLink className="w-3 h-3" /> Developer Apps
                      </button>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                          settings.traktToken
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-white/10 text-slate-400'
                        }`}
                      >
                        {settings.traktToken
                          ? `Connected (@${settings.traktUser || 'user'})`
                          : 'Not Connected'}
                      </span>
                    </div>
                  </div>

                  {settings.traktToken ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(settings.traktScrobbleEnabled)}
                          onChange={(e) =>
                            void onUpdateSettings({ traktScrobbleEnabled: e.target.checked })
                          }
                        />
                        <span>Auto-scrobble Movies &amp; Series playback</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => void handleDisconnectTrakt()}
                        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 cursor-pointer"
                      >
                        Disconnect Trakt
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          value={traktClientIdInput}
                          onChange={(e) => setTraktClientIdInput(e.target.value)}
                          placeholder="Trakt Client ID"
                          className="px-3 py-1.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                        />
                        <input
                          type="password"
                          value={traktClientSecretInput}
                          onChange={(e) => setTraktClientSecretInput(e.target.value)}
                          placeholder="Trakt Client Secret (optional for PKCE apps)"
                          className="px-3 py-1.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                        />
                      </div>

                      {traktAuthCode ? (
                        <div className="p-3 rounded-xl bg-black/40 border border-white/15 flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="text-[11px] text-slate-400">
                              Enter this activation code at {traktAuthCode.verificationUrl}:
                            </div>
                            <div className="text-lg font-mono font-bold tracking-widest text-white mt-0.5">
                              {traktAuthCode.userCode}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void getDesktopBridge()?.app.openExternal(
                                traktAuthCode.verificationUrl
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                            style={{ background: 'var(--accent-primary)' }}
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Open trakt.tv/activate
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStartTraktAuth()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Connect Trakt Account
                        </button>
                      )}
                    </div>
                  )}

                  {traktStatus && <p className="text-xs text-slate-300">{traktStatus}</p>}
                </div>
              </div>
            )}

            {activeTab === 'parental' && (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-white">Parental Control &amp; PIN Lock</h2>
                    <p className="text-xs text-slate-400 mt-1">
                      Protect adult / 18+ channels, movies, and categories with a 4–8 digit PIN
                      stored locally as a salted scrypt hash.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 ${
                      settings.parentalEnabled
                        ? parentalUnlocked
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/10 text-slate-400'
                    }`}
                  >
                    {settings.parentalEnabled
                      ? parentalUnlocked
                        ? 'Session Unlocked'
                        : 'Active · Locked'
                      : 'Disabled'}
                  </span>
                </div>

                {settings.parentalEnabled && (
                  <div className="p-3.5 rounded-xl border border-white/10 bg-white/5 flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(settings.parentalHideLocked)}
                        onChange={(e) =>
                          void onUpdateSettings({ parentalHideLocked: e.target.checked })
                        }
                      />
                      <span>Hide locked adult categories &amp; items completely</span>
                    </label>

                    {parentalUnlocked ? (
                      <button
                        type="button"
                        onClick={() => onLockParentalNow?.()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" /> Lock Now
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onRequestParentalUnlock?.()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        <Unlock className="w-3.5 h-3.5" /> Unlock for Session
                      </button>
                    )}
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleSaveParentalPin(e)}
                  className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3"
                >
                  <h3 className="text-xs font-semibold text-white">
                    {settings.parentalPinSet ? 'Change or Disable Parental PIN' : 'Enable Parental PIN'}
                  </h3>

                  {settings.parentalPinSet && (
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={currentPinInput}
                      onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D+/g, ''))}
                      placeholder="Current PIN (required to change or disable)"
                      className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                    />
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={newPinInput}
                      onChange={(e) => setNewPinInput(e.target.value.replace(/\D+/g, ''))}
                      placeholder="New PIN (4–8 digits)"
                      className="px-3 py-1.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                    />
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={confirmPinInput}
                      onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D+/g, ''))}
                      placeholder="Confirm New PIN"
                      className="px-3 py-1.5 rounded-lg text-xs font-mono bg-black/35 border border-white/15 text-white"
                    />
                  </div>

                  {parentalError && <p className="text-xs text-red-400">{parentalError}</p>}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      {settings.parentalPinSet ? 'Update PIN' : 'Set & Enable PIN'}
                    </button>

                    {settings.parentalPinSet && (
                      <button
                        type="button"
                        onClick={() => void handleDisableParental()}
                        className="px-3.5 py-2 rounded-xl text-xs font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 cursor-pointer"
                      >
                        Disable Parental Lock
                      </button>
                    )}
                  </div>
                </form>
              </div>
            )}

            {activeTab === 'appearance' && (
              <div className="space-y-5">
                {/* 1. UI Scale (Native Electron Interface Zoom) */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">UI Scale (Interface Size)</h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Scale the entire app bigger or smaller for 4K monitors, TVs, or easier reading.
                        Shortcuts: <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">Ctrl +</kbd>{' '}
                        <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">Ctrl -</kbd>{' '}
                        <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">Ctrl 0</kbd>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label="Decrease UI scale"
                        onClick={() =>
                          void onUpdateSettings({
                            uiScale: Math.max(85, (settings.uiScale || 100) - 5),
                          })
                        }
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        −
                      </button>
                      <span
                        data-ui-scale-badge="true"
                        className="w-14 text-center font-mono text-xs font-bold text-white px-2 py-1 rounded-lg bg-black/40 border border-white/15"
                      >
                        {settings.uiScale || 100}%
                      </span>
                      <button
                        type="button"
                        aria-label="Increase UI scale"
                        onClick={() =>
                          void onUpdateSettings({
                            uiScale: Math.min(150, (settings.uiScale || 100) + 5),
                          })
                        }
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={85}
                    max={150}
                    step={5}
                    value={settings.uiScale || 100}
                    onChange={(e) => void onUpdateSettings({ uiScale: Number(e.target.value) })}
                    aria-label="UI Scale percentage"
                    className="w-full cursor-pointer"
                  />

                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {[90, 100, 110, 125, 140, 150].map((pct) => {
                      const active = (settings.uiScale || 100) === pct;
                      return (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => void onUpdateSettings({ uiScale: pct })}
                          className={`py-1.5 px-2 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'text-white'
                              : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                          }`}
                          style={
                            active
                              ? {
                                  background: 'var(--accent-surface)',
                                  borderColor: 'var(--accent-border)',
                                }
                              : undefined
                          }
                        >
                          {pct}%{pct === 100 ? ' Default' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Text Size & Layout Density */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-4">
                  <div className="space-y-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Text Size
                    </h2>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          { id: 'compact', label: 'Compact', sub: 'More on screen' },
                          { id: 'normal', label: 'Normal', sub: 'Balanced default' },
                          { id: 'large', label: 'Large', sub: 'Easier to read' },
                          { id: 'xlarge', label: 'Extra Large', sub: 'Living room / TV' },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.uiFontSize || 'normal') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void onUpdateSettings({ uiFontSize: opt.id })}
                            className={`p-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                              active
                                ? 'text-white'
                                : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                            }`}
                            style={
                              active
                                ? {
                                    background: 'var(--accent-surface)',
                                    borderColor: 'var(--accent-border)',
                                  }
                                : undefined
                            }
                          >
                            <div className="text-xs font-bold">{opt.label}</div>
                            <div className="text-[10px] text-slate-400 mt-0.5">{opt.sub}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/10">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-300 block">
                        Movies &amp; Series Poster Size
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'compact' as UiDensity, label: 'Compact' },
                            { id: 'comfortable' as UiDensity, label: 'Balanced' },
                            { id: 'large' as UiDensity, label: 'Large' },
                          ] as const
                        ).map((opt) => {
                          const active = (settings.posterDensity || 'comfortable') === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => void onUpdateSettings({ posterDensity: opt.id })}
                              className={`py-1.5 px-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                                active
                                  ? 'text-white font-semibold'
                                  : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                              }`}
                              style={
                                active
                                  ? {
                                      background: 'var(--accent-surface)',
                                      borderColor: 'var(--accent-border)',
                                    }
                                  : undefined
                              }
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-300 block">
                        Live Channel List Rows
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'compact' as UiDensity, label: 'Compact' },
                            { id: 'comfortable' as UiDensity, label: 'Normal' },
                            { id: 'large' as UiDensity, label: 'Large' },
                          ] as const
                        ).map((opt) => {
                          const active = (settings.channelDensity || 'comfortable') === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => void onUpdateSettings({ channelDensity: opt.id })}
                              className={`py-1.5 px-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                                active
                                  ? 'text-white font-semibold'
                                  : 'border-white/10 bg-black/25 text-slate-300 hover:bg-white/10'
                              }`}
                              style={
                                active
                                  ? {
                                      background: 'var(--accent-surface)',
                                      borderColor: 'var(--accent-border)',
                                    }
                                  : undefined
                              }
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. Surface Theme Switcher: Liquid Glass vs Classic Dark */}
                <div className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Surface Theme
                  </h2>
                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
                        {
                          id: 'liquid-glass' as SurfaceTheme,
                          name: 'Liquid Glass',
                          desc: 'Translucent frosted depth & ambient backdrop glow',
                        },
                        {
                          id: 'classic-dark' as SurfaceTheme,
                          name: 'Classic Dark',
                          desc: 'High-contrast opaque VortixTV #060913 surfaces',
                        },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => void onUpdateSettings({ surfaceTheme: s.id })}
                        className={`p-3.5 rounded-xl border text-left cursor-pointer transition-colors ${
                          settings.surfaceTheme === s.id
                            ? 'text-white'
                            : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                        }`}
                        style={
                          settings.surfaceTheme === s.id
                            ? {
                                background: 'var(--accent-surface)',
                                borderColor: 'var(--accent-border)',
                              }
                            : undefined
                        }
                      >
                        <div className="text-xs font-bold">{s.name}</div>
                        <div className="text-[11px] text-slate-400 mt-1">{s.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 4. 7 VortixTV Accent Color Themes */}
                <div className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    VortixTV Accent Palette
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {ACCENT_PALETTES.map((pal) => {
                      const active = settings.theme === pal.id;
                      return (
                        <button
                          key={pal.id}
                          type="button"
                          onClick={() => void onUpdateSettings({ theme: pal.id })}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                            active
                              ? 'border-white/40 bg-white/15 text-white font-semibold'
                              : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full shrink-0"
                            style={{ background: pal.swatch }}
                          />
                          <span className="truncate">{pal.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 5. Visual Effects & Accessibility Comfort */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-white">Visual Effects Mode</div>
                      <div className="text-[11px] text-slate-400">
                        Switch to Lite to disable glass blur &amp; glow for maximum laptop/HTPC performance.
                      </div>
                    </div>
                    <div className="inline-flex rounded-lg border border-white/10 bg-black/35 p-0.5 text-xs shrink-0">
                      {(
                        [
                          { id: 'full', label: 'Full Glass' },
                          { id: 'lite', label: 'Lite (Fast)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void onUpdateSettings({ uiEffectsMode: opt.id })}
                          className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
                            (settings.uiEffectsMode || 'full') === opt.id
                              ? 'bg-white/15 text-white font-semibold'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3 pt-2 border-t border-white/10 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-white">Reduce Motion</div>
                      <div className="text-[11px] text-slate-400">
                        Minimize animations, spinners, and hover scale effects for visual comfort.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.reduceMotion)}
                      onChange={(e) => void onUpdateSettings({ reduceMotion: e.target.checked })}
                      className="w-4 h-4 accent-blue-500 cursor-pointer shrink-0"
                    />
                  </label>
                </div>

                {/* 6. 43-Language Localization Picker */}
                <div className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Display Language ({LANGUAGES.length} Locales · Auto RTL)
                  </h2>
                  <select
                    value={settings.language}
                    onChange={(e) => void onUpdateSettings({ language: e.target.value })}
                    aria-label="Display Language"
                    className="w-full px-3 py-2 rounded-xl text-xs bg-black/40 border border-white/15 text-white"
                  >
                    {LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code} className="bg-slate-900">
                        {lang.nativeName} — {lang.englishName}
                        {lang.rtl ? ' (RTL)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Reset Appearance Defaults */}
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      void onUpdateSettings({
                        uiScale: 100,
                        uiFontSize: 'normal',
                        posterDensity: 'comfortable',
                        channelDensity: 'comfortable',
                        surfaceTheme: 'liquid-glass',
                        theme: 'blue',
                        uiEffectsMode: 'full',
                        reduceMotion: false,
                      });
                      setStatusMsg('Appearance reset to defaults (100% scale, Normal text).');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset Appearance to Defaults
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'system' && (
              <div className="space-y-5 min-w-0">
                {/* 1. In-App Auto-Updater (GitHub Releases + NSIS Self-Update) */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3 min-w-0 overflow-hidden">
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                          <ArrowDownToLine className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-light)' }} />
                          VortixTV Software Updates
                        </h2>
                        {effectiveUpdaterStatus?.state === 'not-available' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300">
                            Up to Date
                          </span>
                        )}
                        {effectiveUpdaterStatus?.state === 'available' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/25 text-blue-200">
                            v{effectiveUpdaterStatus.availableVersion} Available
                          </span>
                        )}
                        {effectiveUpdaterStatus?.state === 'downloaded' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/25 text-emerald-200">
                            Ready to Install
                          </span>
                        )}
                        {effectiveUpdaterStatus?.state === 'error' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-300">
                            Check Failed
                          </span>
                        )}
                      </div>
                      <p
                        className={`text-xs mt-1 break-words leading-relaxed ${
                          effectiveUpdaterStatus?.state === 'error'
                            ? 'text-amber-200/90'
                            : 'text-slate-400'
                        }`}
                      >
                        {effectiveUpdaterStatus?.message ||
                          'Check GitHub Releases for new Windows builds and install automatically.'}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-white/10 text-slate-200 shrink-0">
                      v{effectiveUpdaterStatus?.currentVersion || '1.1.1'}
                    </span>
                  </div>

                  {effectiveUpdaterStatus?.state === 'downloading' && (
                    <div className="space-y-1">
                      <progress
                        value={effectiveUpdaterStatus.progressPct ?? 0}
                        max={100}
                        className="w-full h-2 rounded overflow-hidden accent-blue-500"
                      />
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                        <span>{Math.round(effectiveUpdaterStatus.progressPct ?? 0)}%</span>
                        {effectiveUpdaterStatus.transferredBytes &&
                        effectiveUpdaterStatus.totalBytes ? (
                          <span>
                            {formatBytes(effectiveUpdaterStatus.transferredBytes)} /{' '}
                            {formatBytes(effectiveUpdaterStatus.totalBytes)}
                            {effectiveUpdaterStatus.bytesPerSecond
                              ? ` · ${formatBytes(effectiveUpdaterStatus.bytesPerSecond)}/s`
                              : ''}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  )}

                  {effectiveUpdaterStatus?.releaseNotes &&
                    (effectiveUpdaterStatus.state === 'available' ||
                      effectiveUpdaterStatus.state === 'downloaded') && (
                      <div className="p-2.5 rounded-lg bg-black/35 border border-white/10 max-h-28 overflow-y-auto vtx-scroll text-[11px] text-slate-300 whitespace-pre-wrap break-words">
                        {effectiveUpdaterStatus.releaseNotes}
                      </div>
                    )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={effectiveUpdaterStatus?.state === 'checking'}
                      onClick={async () => {
                        const bridge = getDesktopBridge();
                        if (!bridge) return;
                        const st = await bridge.updater.check();
                        setLocalUpdaterStatus(st);
                        setStatusMsg(
                          st.state === 'error'
                            ? 'Update check failed — see details below.'
                            : st.message || 'Checked for updates.'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          effectiveUpdaterStatus?.state === 'checking' ? 'animate-spin' : ''
                        }`}
                      />
                      Check for Updates
                    </button>

                    {effectiveUpdaterStatus?.state === 'available' &&
                      effectiveUpdaterStatus.supportedSelfUpdate && (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await getDesktopBridge()?.updater.download();
                            if (res && !res.ok && res.error) setStatusMsg(res.error);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" /> Download v
                          {effectiveUpdaterStatus.availableVersion}
                        </button>
                      )}

                    {effectiveUpdaterStatus?.state === 'downloaded' && (
                      <button
                        type="button"
                        onClick={() => void getDesktopBridge()?.updater.install()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Restart &amp; Install
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        void getDesktopBridge()?.app.openExternal(
                          effectiveUpdaterStatus?.releaseUrl ||
                            'https://github.com/Rusty24h/VortixTV-Windows/releases'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Releases Page
                    </button>
                  </div>

                  <div className="pt-2.5 border-t border-white/10">
                    <label className="flex items-center justify-between gap-2 text-xs text-slate-200 cursor-pointer">
                      <span>Check for updates automatically on startup</span>
                      <input
                        type="checkbox"
                        checked={settings.checkUpdatesOnStartup !== false}
                        onChange={(e) =>
                          void onUpdateSettings({ checkUpdatesOnStartup: e.target.checked })
                        }
                        className="w-4 h-4 accent-blue-500 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>

                {/* 2. Full JSON Backup & Favorites .m3u Export */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        Full JSON Backups &amp; Favorites Export
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Save or restore all profiles, settings, favorites, history, category
                        curation, channel edits, and DVR watchlist rules in one portable file.
                      </p>
                    </div>
                    {settings.lastBackupAt && (
                      <span className="text-[11px] text-slate-400 shrink-0">
                        Last backup: {formatRelativeTime(settings.lastBackupAt)}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const bridge = getDesktopBridge();
                        if (!bridge) return;
                        const res = await bridge.backup.exportJson(collectRendererBackupExtras());
                        if (res.ok) {
                          await onRefreshSettings?.();
                          setStatusMsg(`Exported full backup to ${res.filePath}`);
                        } else if (!res.canceled) {
                          setStatusMsg(res.error || 'Backup export failed.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Download className="w-3.5 h-3.5" /> Export Full Backup (.json)
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        const bridge = getDesktopBridge();
                        if (!bridge) return;
                        const res = await bridge.backup.importJson();
                        if (res.ok) {
                          applyRendererBackupExtras(res.rendererExtras);
                          await onVtxImported();
                          setStatusMsg(
                            `Restored ${res.restoredProfiles ?? 0} profiles & ${res.restoredFavorites ?? 0} favorites.`
                          );
                        } else if (!res.canceled) {
                          setStatusMsg(res.error || 'Backup restore failed.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" /> Restore Backup (.json)
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        const bridge = getDesktopBridge();
                        if (!bridge) return;
                        const res = await bridge.backup.exportFavoritesM3u(
                          activeProfileId || undefined
                        );
                        if (res.ok) {
                          setStatusMsg(`Exported ${res.count ?? 0} favorites to .m3u`);
                        } else if (!res.canceled) {
                          setStatusMsg(res.error || 'M3U export failed.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                    >
                      <FileDown className="w-3.5 h-3.5" /> Export Favorites (.m3u)
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-white/10">
                    <span className="text-xs text-slate-300">Backup Reminder Frequency</span>
                    <select
                      value={settings.backupReminderDays ?? 30}
                      onChange={(e) =>
                        void onUpdateSettings({ backupReminderDays: Number(e.target.value) })
                      }
                      aria-label="Backup Reminder Frequency"
                      className="px-2.5 py-1 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value={0} className="bg-slate-900">Off</option>
                      <option value={7} className="bg-slate-900">Every 7 days</option>
                      <option value={30} className="bg-slate-900">Every 30 days</option>
                      <option value={90} className="bg-slate-900">Every 90 days</option>
                    </select>
                  </div>
                </div>

                {/* 3. Startup Mode & 12h/24h Clock Format */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-xl border border-white/10 bg-white/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-white">Startup Screen</label>
                      {onOpenProfilePicker && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenProfilePicker();
                          }}
                          className="text-[11px] text-blue-300 hover:text-blue-200 cursor-pointer"
                        >
                          Open Picker
                        </button>
                      )}
                    </div>
                    <select
                      value={settings.startupMode || 'live'}
                      onChange={(e) =>
                        void onUpdateSettings({ startupMode: e.target.value as StartupMode })
                      }
                      aria-label="Startup Screen"
                      className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                    >
                      <option value="live" className="bg-slate-900">Live TV Guide</option>
                      <option value="resume-last" className="bg-slate-900">Resume Last Watched Channel</option>
                      <option value="favorites" className="bg-slate-900">Favorites Library</option>
                      <option value="profile-picker" className="bg-slate-900">
                        Who&apos;s Watching? Profile Picker
                      </option>
                    </select>
                  </div>

                  <div className="p-3.5 rounded-xl border border-white/10 bg-white/5 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      <Clock className="w-3.5 h-3.5 text-slate-300" />
                      Clock Display Format
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(['24h', '12h'] as ClockFormatKind[]).map((fmt) => {
                        const active = (settings.clockFormat || '24h') === fmt;
                        return (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => void onUpdateSettings({ clockFormat: fmt })}
                            className={`py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                              active
                                ? 'text-white'
                                : 'bg-black/30 border-white/10 text-slate-300 hover:bg-white/10'
                            }`}
                            style={
                              active
                                ? {
                                    background: 'var(--accent-surface)',
                                    borderColor: 'var(--accent-border)',
                                  }
                                : undefined
                            }
                          >
                            {fmt === '24h' ? '24-Hour (14:30)' : '12-Hour (2:30 PM)'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 4. Customizable Keyboard Shortcuts */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Keyboard className="w-4 h-4" style={{ color: 'var(--accent-light)' }} />
                        Keyboard Shortcuts
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Click any shortcut key and press a new letter or digit (Esc cancels).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRecordingKeyAction(null);
                        void onUpdateSettings({ keymap: { ...DEFAULT_KEYMAP } });
                        setStatusMsg('Keyboard shortcuts reset to defaults.');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Reset Defaults
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {KEYMAP_ACTIONS.map((item) => {
                      const activeKey = resolveKeymap(settings.keymap)[item.action];
                      const isListening = recordingKeyAction === item.action;
                      return (
                        <div
                          key={item.action}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-black/30 border border-white/10"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">
                              {item.label}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {item.description}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setRecordingKeyAction(isListening ? null : item.action)
                            }
                            aria-label={`Rebind ${item.label}`}
                            className={`px-2.5 py-1 rounded-md text-xs font-mono uppercase cursor-pointer shrink-0 border ${
                              isListening
                                ? 'bg-amber-500/25 border-amber-400 text-amber-200 animate-pulse'
                                : 'bg-white/10 hover:bg-white/20 border-white/15 text-white'
                            }`}
                          >
                            {isListening ? 'Press key…' : activeKey}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 5. Network Speed Benchmark & Dead Channel Scanner */}
                <div className="p-4 rounded-xl border border-white/10 bg-white/5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                        <Gauge className="w-4 h-4" style={{ color: 'var(--accent-light)' }} />
                        Network Speed Benchmark
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Measure download bandwidth &amp; latency to check 4K / FHD streaming readiness.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={speedRunning}
                      onClick={async () => {
                        const bridge = getDesktopBridge();
                        if (!bridge) return;
                        setSpeedRunning(true);
                        try {
                          const res = await bridge.diagnostics.runSpeedTest();
                          setSpeedResult(res);
                        } finally {
                          setSpeedRunning(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Activity className={`w-3.5 h-3.5 ${speedRunning ? 'animate-pulse' : ''}`} />
                      {speedRunning ? 'Testing…' : 'Run Speed Test'}
                    </button>
                  </div>

                  {speedResult && (
                    <div className="p-3 rounded-xl bg-black/35 border border-white/10 grid grid-cols-3 gap-3 text-center">
                      <div>
                        <div className="text-[10px] uppercase text-slate-400">Download</div>
                        <div className="text-base font-bold font-mono text-white">
                          {speedResult.mbps.toFixed(1)} Mbps
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-400">Latency</div>
                        <div className="text-base font-bold font-mono text-white">
                          {speedResult.latencyMs} ms
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-400">Readiness</div>
                        <div className="text-xs font-bold text-emerald-300 mt-1">
                          {speedResult.tier}
                        </div>
                      </div>
                      <div className="col-span-3 text-[11px] text-slate-300 border-t border-white/10 pt-2 text-left">
                        {speedResult.error
                          ? `Error: ${speedResult.error}`
                          : speedResult.recommendedBuffer}
                      </div>
                    </div>
                  )}

                  {/* Dead Channel Scanner */}
                  <div className="pt-3 border-t border-white/10 space-y-2.5">
                    <div>
                      <h3 className="text-xs font-semibold text-white">
                        Dead Channel Scanner (HTTP Probe)
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        Probes up to 25 live channels in parallel to flag offline streams and hide
                        them in one click.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={scanCategoryId}
                        onChange={(e) => setScanCategoryId(e.target.value)}
                        aria-label="Category to scan"
                        className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg text-xs bg-black/40 border border-white/15 text-white"
                      >
                        <option value="*" className="bg-slate-900">
                          Visible Live Channels ({liveChannels.length})
                        </option>
                        {liveCategories.slice(0, 120).map((cat) => (
                          <option key={cat.id} value={cat.id} className="bg-slate-900">
                            {cat.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={scanRunning}
                        onClick={async () => {
                          const bridge = getDesktopBridge();
                          if (!bridge) return;
                          setScanRunning(true);
                          setScanResults([]);
                          try {
                            let candidates =
                              scanCategoryId === '*'
                                ? liveChannels
                                : liveChannels.filter((c) => c.categoryId === scanCategoryId);
                            if (candidates.length === 0 && scanCategoryId !== '*' && activeProfileId) {
                              const pg = await bridge.catalog
                                .queryPage({
                                  profileId: activeProfileId,
                                  kind: 'live',
                                  categoryId: scanCategoryId,
                                  offset: 0,
                                  limit: 25,
                                })
                                .catch(() => ({ items: [] as CatalogItem[] }));
                              candidates = pg.items;
                            }
                            const sample = candidates.slice(0, 25);
                            const nameById = new Map(sample.map((c) => [c.id, c.name]));
                            const probed = await bridge.diagnostics.probeChannels({
                              channels: sample.map((c) => ({
                                id: c.id,
                                url: c.cmd,
                                userAgent: c.drmMeta?.userAgent,
                              })),
                              timeoutMs: 4000,
                            });
                            setScanResults(
                              probed.map((r) => ({
                                ...r,
                                name: nameById.get(r.channelId) || r.channelId,
                              }))
                            );
                          } finally {
                            setScanRunning(false);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white cursor-pointer disabled:opacity-50"
                      >
                        {scanRunning ? 'Scanning…' : 'Scan Up to 25 Channels'}
                      </button>
                    </div>

                    {scanResults.length > 0 && (() => {
                      const dead = scanResults.filter((r) => !r.ok);
                      const alive = scanResults.length - dead.length;
                      return (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-300">
                              Scanned {scanResults.length}:{' '}
                              <strong className="text-emerald-300">{alive} online</strong> ·{' '}
                              <strong className="text-red-300">{dead.length} dead</strong>
                            </span>
                            {dead.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const pid = activeProfileId || 'default';
                                  const existing = getChannelOverrides(pid);
                                  for (const d of dead) {
                                    saveChannelOverride(pid, {
                                      ...(existing[d.channelId] || {}),
                                      channelId: d.channelId,
                                      hidden: true,
                                    });
                                  }
                                  onDeadChannelsHidden?.(dead.length);
                                  setStatusMsg(`Hidden ${dead.length} dead channel(s).`);
                                }}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-red-600/80 hover:bg-red-500 text-white cursor-pointer"
                              >
                                Hide All {dead.length} Dead Channels
                              </button>
                            )}
                          </div>
                          {dead.length > 0 && (
                            <div className="max-h-32 overflow-y-auto vtx-scroll space-y-1">
                              {dead.map((d) => (
                                <div
                                  key={d.channelId}
                                  className="flex items-center justify-between px-2.5 py-1 rounded bg-red-500/10 border border-red-500/20 text-[11px]"
                                >
                                  <span className="text-slate-200 truncate">{d.name}</span>
                                  <span className="font-mono text-red-300 shrink-0 ml-2">
                                    {d.error || `HTTP ${d.status}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      <AvatarPickerModal
        open={avatarPickerTarget !== null}
        profileName={
          avatarPickerTarget?.mode === 'profile'
            ? avatarPickerTarget.profile.name
            : profName || 'New Profile'
        }
        selectedAvatarIdx={
          avatarPickerTarget?.mode === 'profile'
            ? resolveProfileAvatarIndex(
                avatarPickerTarget.profile,
                avatarPickerTarget.fallbackIdx
              )
            : avatarIdxInput
        }
        onSelectAvatar={(idx) => {
          if (avatarPickerTarget?.mode === 'profile') {
            const updated: PortalProfile = { ...avatarPickerTarget.profile, avatarIdx: idx };
            if (editingId === updated.id) setAvatarIdxInput(idx);
            const saveFn = onUpdateProfileMetadata || onSaveProfile;
            void saveFn(updated).then(() => {
              setStatusMsg(`Updated avatar for "${updated.name}" to ${getProfileAvatar(idx).label}.`);
            });
          } else {
            setAvatarIdxInput(idx);
          }
        }}
        onClose={() => setAvatarPickerTarget(null)}
      />
    </dialog>
  );
};
