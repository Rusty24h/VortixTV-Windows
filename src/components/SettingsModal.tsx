import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FolderOpen,
  Gauge,
  HardDrive,
  Info,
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
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  Trash2,
  Tv,
  Unlock,
  Upload,
  Users,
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
  WindowStartupMode,
} from '../shared/types/profile';
import {
  getProfileAvatar,
  PROFILE_AVATARS,
  resolveProfileAvatarIndex,
} from '../assets/profileAvatars';
import { getChannelOverrides, saveChannelOverride } from '../core/catalogManager';
import {
  isEpgPresetActive,
  MAX_EPG_SOURCE_URLS,
  parseEpgUrlLines,
  REGIONAL_EPG_PRESETS,
  toggleEpgPresetUrl,
} from '../core/epgPresets';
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
  t?: (key: string, fallback?: string) => string;
}

const ACCENT_PALETTES: Array<{ id: ThemeAccent; label: string; swatch: string }> = [
  { id: 'blue', label: 'Classic Blue', swatch: '#3b82f6' },
  { id: 'cyan', label: 'Cyber Cyan', swatch: '#06b6d4' },
  { id: 'green', label: 'Emerald Green', swatch: '#10b981' },
  { id: 'amber', label: 'Gold Amber', swatch: '#f59e0b' },
  { id: 'red', label: 'Crimson Red', swatch: '#ef4444' },
  { id: 'rose', label: 'Rose Quartz', swatch: '#f43f5e' },
  { id: 'purple', label: 'Royal Purple', swatch: '#a855f7' },
];

const SURFACE_THEME_CARDS: Array<{
  id: SurfaceTheme;
  name: string;
  desc: string;
  canvasBg: string;
  sidebarBg: string;
  cardBg: string;
  barBg: string;
}> = [
  {
    id: 'liquid-glass',
    name: 'Liquid Glass',
    desc: 'Frosted depth & ambient glow',
    canvasBg: 'linear-gradient(135deg, #0d1b3a 0%, #071022 65%, #061826 100%)',
    sidebarBg: 'rgba(15, 23, 42, 0.78)',
    cardBg: 'rgba(30, 41, 59, 0.72)',
    barBg: 'rgba(226, 232, 240, 0.65)',
  },
  {
    id: 'classic-dark',
    name: 'Classic Dark',
    desc: 'Crisp high-contrast slate',
    canvasBg: '#060913',
    sidebarBg: '#0c1324',
    cardBg: '#111827',
    barBg: 'rgba(203, 213, 225, 0.55)',
  },
  {
    id: 'black-oled',
    name: 'Black OLED',
    desc: 'True #000000 OLED black',
    canvasBg: '#000000',
    sidebarBg: '#09090b',
    cardBg: '#141418',
    barBg: 'rgba(228, 228, 231, 0.58)',
  },
];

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
};

const SELECT_CLASS =
  'px-3 py-1.5 rounded-xl text-xs bg-black/45 border border-white/15 text-white focus:outline-none focus:border-white/35 transition-colors cursor-pointer';

const INPUT_CLASS =
  'px-3 py-2 rounded-xl text-xs bg-black/40 border border-white/15 text-white placeholder:text-slate-500 focus:outline-none focus:border-white/35 transition-colors';

const SettingsPageHeader: React.FC<{ title: string; subtitle: string; badge?: React.ReactNode }> = ({
  title,
  subtitle,
  badge,
}) => (
  <div className="flex items-start justify-between gap-3 pb-1">
    <div className="space-y-1 min-w-0">
      <h2 className="text-xl font-bold tracking-tight text-white">{title}</h2>
      <p className="text-xs text-slate-400 leading-relaxed">{subtitle}</p>
    </div>
    {badge && <div className="shrink-0 pt-1">{badge}</div>}
  </div>
);

const SettingsGroup: React.FC<{ title?: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <section className="space-y-2">
    {title && (
      <h3 className="text-[12px] font-semibold text-slate-300/90 px-0.5 tracking-tight">
        {title}
      </h3>
    )}
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] divide-y divide-white/[0.07] overflow-hidden">
      {children}
    </div>
  </section>
);

const SettingsRow: React.FC<{
  title: string;
  description?: React.ReactNode;
  badge?: string;
  action: React.ReactNode;
}> = ({ title, description, badge, action }) => (
  <div className="px-4 py-3.5 flex items-center justify-between gap-4">
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-semibold text-white">{title}</span>
        {badge && (
          <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-white/10 text-slate-300 border border-white/10">
            {badge}
          </span>
        )}
      </div>
      {description && (
        <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">{description}</div>
      )}
    </div>
    <div className="shrink-0">{action}</div>
  </div>
);

const SettingsToggleRow: React.FC<{
  title: string;
  description?: React.ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
}> = ({ title, description, checked, onChange, ariaLabel }) => (
  <label className="px-4 py-3.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-white/[0.02] transition-colors">
    <div className="min-w-0 flex-1">
      <div className="text-[13px] font-semibold text-white">{title}</div>
      {description && (
        <div className="text-xs text-slate-400 mt-0.5 leading-relaxed">{description}</div>
      )}
    </div>
    <input
      type="checkbox"
      role="switch"
      aria-label={ariaLabel || title}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="vtx-switch"
      {...({ switch: '' } as Record<string, string>)}
    />
  </label>
);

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
  t = (_key: string, fallback?: string) => fallback || _key,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);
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
  const xmltvUrlsRef = useRef('');
  xmltvUrlsRef.current = xmltvUrlsText;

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

  // Backup & System Tools State
  const [recordingKeyAction, setRecordingKeyAction] = useState<keyof AppKeymap | null>(null);
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedResult, setSpeedResult] = useState<SpeedTestResult | null>(null);
  const [scanCategoryId, setScanCategoryId] = useState<string>('*');
  const [scanRunning, setScanRunning] = useState(false);
  const [scanResults, setScanResults] = useState<
    Array<ChannelProbeResult & { name: string }>
  >([]);
  const [localUpdaterStatus, setLocalUpdaterStatus] = useState<AutoUpdateStatus | null>(null);
  const [defaultDownloadsDir, setDefaultDownloadsDir] = useState<string>('');
  const [defaultRecordingsDir, setDefaultRecordingsDir] = useState<string>('');
  const [subtitlesSubTab, setSubtitlesSubTab] = useState<'style' | 'languages' | 'online'>('style');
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
      const bridge = getDesktopBridge();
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
      if (traktPollTimerRef.current) {
        clearInterval(traktPollTimerRef.current);
        traktPollTimerRef.current = null;
      }
      setTraktAuthCode(null);
      dlg.close();
    }
  }, [
    open,
    profiles,
    activeProfileId,
    settings.tmdbApiKey,
    settings.traktClientId,
    settings.traktClientSecret,
  ]);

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
      setTmdbStatus(
        res.ok ? 'TMDB key verified successfully!' : `Verification failed: ${res.error}`
      );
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
            } else if (
              poll.status === 'expired' ||
              poll.status === 'denied' ||
              poll.status === 'error'
            ) {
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

  const isPointOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dlg = dialogRef.current;
    if (!dlg) return false;
    const r = dlg.getBoundingClientRect();
    return (
      e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
    );
  };

  const activeAccentMeta =
    ACCENT_PALETTES.find((p) => p.id === settings.theme) || ACCENT_PALETTES[0];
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
              <h1
                id="settings-modal-title"
                className="text-base font-bold text-white tracking-tight"
              >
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
                                    : item.id === 'parental'
                                      ? t('parental_control_title', item.label)
                                      : item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            {/* Pinned Version / About Footer */}
            <div className="px-2.5 py-2.5 border-t border-white/10">
              <button
                type="button"
                onClick={() => setActiveTab('system')}
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs text-slate-300 hover:bg-white/[0.06] hover:text-white cursor-pointer transition-colors"
                title="View version & software updates"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate font-medium">About</span>
                </span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-400 shrink-0">
                  {hasUpdateBadge && (
                    <span
                      className="w-2 h-2 rounded-full bg-emerald-400"
                      aria-label="Update available"
                    />
                  )}
                  v{effectiveUpdaterStatus?.currentVersion || '1.2.1'}
                </span>
              </button>
            </div>
          </aside>

          {/* Right Settings Content Pane */}
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
            {/* Compact Top Utility Bar */}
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
                    Settings <span className="mx-1 text-slate-600">/</span>{' '}
                    <span className="text-slate-200 font-medium">{TAB_LABEL_MAP[activeTab]}</span>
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

            {/* Scrollable Body */}
            <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden vtx-scroll px-7 py-6">
              <div className="max-w-[680px] mx-auto space-y-6 pb-4">
                {/* ==================== GENERAL TAB ==================== */}
                {activeTab === 'general' && (
                  <>
                    <SettingsPageHeader
                      title="General"
                      subtitle="Language, startup behavior, window mode, and channel display preferences."
                    />

                    <SettingsGroup title="Language">
                      <SettingsRow
                        title="Language"
                        description={`Select the interface language (${LANGUAGES.length} locales with automatic RTL layout).`}
                        action={
                          <select
                            value={settings.language}
                            onChange={(e) => void onUpdateSettings({ language: e.target.value })}
                            aria-label="Display Language"
                            className={`${SELECT_CLASS} min-w-[210px]`}
                          >
                            {LANGUAGES.map((lang) => (
                              <option key={lang.code} value={lang.code} className="bg-slate-900">
                                {lang.nativeName} — {lang.englishName}
                                {lang.rtl ? ' (RTL)' : ''}
                              </option>
                            ))}
                          </select>
                        }
                      />
                    </SettingsGroup>

                    <SettingsGroup title="Startup">
                      <SettingsRow
                        title="Startup view"
                        description={
                          <span>
                            Choose which workspace opens when VortixTV starts.
                            {onOpenProfilePicker && (
                              <>
                                {' '}
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onOpenProfilePicker();
                                  }}
                                  className="text-blue-400 hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                                >
                                  Open Profile Picker
                                </button>
                              </>
                            )}
                          </span>
                        }
                        action={
                          <select
                            value={settings.startupMode || 'home'}
                            onChange={(e) =>
                              void onUpdateSettings({
                                startupMode: e.target.value as StartupMode,
                              })
                            }
                            aria-label="Startup Screen"
                            className={`${SELECT_CLASS} min-w-[210px]`}
                          >
                            <option value="home" className="bg-slate-900">
                              Home Hub
                            </option>
                            <option value="live" className="bg-slate-900">
                              Live TV Guide
                            </option>
                            <option value="last-view" className="bg-slate-900">
                              Restore Last View
                            </option>
                            <option value="resume-last" className="bg-slate-900">
                              Resume Last Watched Channel
                            </option>
                            <option value="favorites" className="bg-slate-900">
                              Favorites Library
                            </option>
                            <option value="profile-picker" className="bg-slate-900">
                              Who&apos;s Watching? Profile Picker
                            </option>
                          </select>
                        }
                      />

                      <SettingsRow
                        title="Window on startup"
                        badge="Restart"
                        description="Choose how the desktop window opens: at its last size and position, maximized, or fullscreen. Press F11 at any time to toggle fullscreen."
                        action={
                          <select
                            value={settings.windowStartupMode || 'last'}
                            onChange={(e) =>
                              void onUpdateSettings({
                                windowStartupMode: e.target.value as WindowStartupMode,
                              })
                            }
                            aria-label="Window on startup"
                            className={`${SELECT_CLASS} min-w-[210px]`}
                          >
                            <option value="last" className="bg-slate-900">
                              Last Size &amp; Position
                            </option>
                            <option value="maximized" className="bg-slate-900">
                              Maximized
                            </option>
                            <option value="fullscreen" className="bg-slate-900">
                              Fullscreen
                            </option>
                          </select>
                        }
                      />

                      <SettingsToggleRow
                        title="Minimize to system tray on close"
                        description="Keep VortixTV running in the Windows system tray when closing the window. Active DVR recordings and downloads always prompt before exiting."
                        checked={Boolean(settings.minimizeToTray)}
                        onChange={(next) => void onUpdateSettings({ minimizeToTray: next })}
                      />
                    </SettingsGroup>

                    <SettingsGroup title="Downloads & Recordings">
                      <div className="p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium text-white">
                              VOD Downloads Folder
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                              Choose where offline movies and series episodes are saved on your PC.
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              data-vod-download-dir-btn="true"
                              onClick={async () => {
                                const dir = await getDesktopBridge()?.downloads.browseDir();
                                if (dir) {
                                  await onUpdateSettings({ downloadsDir: dir });
                                  setStatusMsg(`VOD downloads folder set to: ${dir}`);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                              style={{ background: 'var(--accent-primary)' }}
                            >
                              <FolderOpen className="w-3.5 h-3.5" /> Choose Folder…
                            </button>
                            <button
                              type="button"
                              onClick={() => void getDesktopBridge()?.downloads.openDir()}
                              className="px-2.5 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 cursor-pointer"
                              title="Open VOD downloads folder in Explorer"
                            >
                              Open
                            </button>
                            {settings.downloadsDir && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await onUpdateSettings({ downloadsDir: '' });
                                  setStatusMsg('VOD downloads folder reset to default.');
                                }}
                                className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer"
                                title="Reset to default Downloads folder"
                                aria-label="Reset VOD downloads folder to default"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div
                          data-vod-download-dir-path="true"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-slate-300 truncate"
                          title={
                            settings.downloadsDir ||
                            defaultDownloadsDir ||
                            'Default Downloads\\VortixTV Downloads'
                          }
                        >
                          {settings.downloadsDir ||
                            defaultDownloadsDir ||
                            'Default Downloads\\VortixTV Downloads'}
                        </div>
                      </div>

                      <SettingsToggleRow
                        title="Ask where to save before each VOD download"
                        description="Prompt with a folder picker every time you click Download Offline on a movie or episode."
                        checked={Boolean(settings.askDownloadFolder)}
                        onChange={(next) => void onUpdateSettings({ askDownloadFolder: next })}
                      />

                      <div className="p-4 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-medium text-white">
                              DVR Recordings Folder
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                              Choose where live TV .ts DVR recordings are stored.
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                const dir = await getDesktopBridge()?.dvr.browseDir();
                                if (dir) {
                                  await onUpdateSettings({ recordingsDir: dir });
                                  setStatusMsg(`DVR recordings folder set to: ${dir}`);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/20 border border-white/10 text-white cursor-pointer"
                            >
                              <FolderOpen className="w-3.5 h-3.5" /> Choose Folder…
                            </button>
                            <button
                              type="button"
                              onClick={() => void getDesktopBridge()?.dvr.openDir()}
                              className="px-2.5 py-1.5 rounded-xl text-xs bg-white/5 hover:bg-white/15 border border-white/10 text-slate-200 cursor-pointer"
                              title="Open DVR recordings folder in Explorer"
                            >
                              Open
                            </button>
                            {settings.recordingsDir && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await onUpdateSettings({ recordingsDir: '' });
                                  setStatusMsg('DVR recordings folder reset to default.');
                                }}
                                className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer"
                                title="Reset to default Videos folder"
                                aria-label="Reset DVR recordings folder to default"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-slate-300 truncate"
                          title={
                            settings.recordingsDir ||
                            defaultRecordingsDir ||
                            'Default Videos\\VortixTV Recordings'
                          }
                        >
                          {settings.recordingsDir ||
                            defaultRecordingsDir ||
                            'Default Videos\\VortixTV Recordings'}
                        </div>
                      </div>
                    </SettingsGroup>

                    <SettingsGroup title="Channels & Clock">
                      <SettingsToggleRow
                        title="Strip country prefixes from channel names"
                        description='Removes country or group prefixes like "US | " or "UK - " from live channel names throughout the guide.'
                        checked={Boolean(settings.stripChannelPrefixes)}
                        onChange={(next) =>
                          void onUpdateSettings({ stripChannelPrefixes: next })
                        }
                      />

                      <SettingsRow
                        title="Clock display format"
                        description="Choose 24-hour or 12-hour formatting across the EPG timeline and clock."
                        action={
                          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
                            {(
                              [
                                { id: '24h' as ClockFormatKind, label: '24-Hour' },
                                { id: '12h' as ClockFormatKind, label: '12-Hour' },
                              ] as const
                            ).map((fmt) => {
                              const active = (settings.clockFormat || '24h') === fmt.id;
                              return (
                                <button
                                  key={fmt.id}
                                  type="button"
                                  onClick={() => void onUpdateSettings({ clockFormat: fmt.id })}
                                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                                    active
                                      ? 'text-white font-semibold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                  style={
                                    active
                                      ? { background: 'var(--accent-surface)' }
                                      : undefined
                                  }
                                >
                                  {fmt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />
                    </SettingsGroup>
                  </>
                )}

                {/* ==================== APPEARANCE TAB ==================== */}
                {activeTab === 'appearance' && (
                  <>
                    <SettingsPageHeader
                      title="Appearance"
                      subtitle="Visual theme, accent palette, cover grid layout, and interface zoom."
                    />

                    {/* Visual Theme + Accent Color Unified Card */}
                    <SettingsGroup title="Visual theme">
                      <div className="p-4 space-y-3.5">
                        <div>
                          <div className="text-[13px] font-semibold text-white">Visual theme</div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            Select the surface theme of the application
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          {SURFACE_THEME_CARDS.map((card) => {
                            const active = settings.surfaceTheme === card.id;
                            return (
                              <button
                                key={card.id}
                                type="button"
                                onClick={() => void onUpdateSettings({ surfaceTheme: card.id })}
                                aria-pressed={active}
                                className={`group rounded-2xl border p-2.5 text-left cursor-pointer transition-all ${
                                  active
                                    ? 'bg-white/[0.06] ring-1'
                                    : 'border-white/10 bg-black/25 hover:border-white/25 hover:bg-white/[0.04]'
                                }`}
                                style={
                                  active
                                    ? {
                                        borderColor: 'var(--accent-light)',
                                        boxShadow: '0 0 0 1px var(--accent-border)',
                                      }
                                    : undefined
                                }
                              >
                                {/* Mini App Window Mockup */}
                                <div
                                  className="h-20 rounded-xl border border-white/10 overflow-hidden flex p-1.5 gap-1.5"
                                  style={{ background: card.canvasBg }}
                                >
                                  {/* Mini Sidebar */}
                                  <div
                                    className="w-6 rounded-lg p-1 flex flex-col gap-1 border border-white/[0.07]"
                                    style={{ background: card.sidebarBg }}
                                  >
                                    <span
                                      className="h-1.5 w-full rounded-full"
                                      style={{ background: activeAccentMeta.swatch }}
                                    />
                                    <span className="h-1 w-3/4 rounded-full bg-white/25" />
                                    <span className="h-1 w-2/3 rounded-full bg-white/20" />
                                    <span className="h-1 w-3/4 rounded-full bg-white/15" />
                                  </div>
                                  {/* Mini Stage + Cards */}
                                  <div
                                    className="flex-1 rounded-lg p-1.5 flex flex-col gap-1.5 border border-white/[0.07]"
                                    style={{ background: card.cardBg }}
                                  >
                                    <div
                                      className="h-1.5 w-3/4 rounded-full"
                                      style={{ background: card.barBg }}
                                    />
                                    <div className="h-1 w-1/2 rounded-full bg-white/20" />
                                    <div className="mt-auto flex items-center gap-1.5">
                                      <span
                                        className="h-4 w-10 rounded-md"
                                        style={{ background: activeAccentMeta.swatch }}
                                      />
                                      <span className="h-4 flex-1 rounded-md bg-white/[0.08]" />
                                    </div>
                                  </div>
                                </div>

                                <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-white truncate">
                                      {card.name}
                                    </div>
                                    <div className="text-[10px] text-slate-400 truncate">
                                      {card.desc}
                                    </div>
                                  </div>
                                  <span
                                    className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border ${
                                      active
                                        ? 'border-transparent text-white'
                                        : 'border-white/25 bg-transparent'
                                    }`}
                                    style={
                                      active ? { background: 'var(--accent-primary)' } : undefined
                                    }
                                  >
                                    {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Circular Accent Color Swatches */}
                      <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-white">Accent color</div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            Highlights selections, progress bars, and focus rings.
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          {ACCENT_PALETTES.map((pal) => {
                            const active = settings.theme === pal.id;
                            return (
                              <button
                                key={pal.id}
                                type="button"
                                onClick={() => void onUpdateSettings({ theme: pal.id })}
                                title={pal.label}
                                aria-label={`Accent color ${pal.label}`}
                                aria-pressed={active}
                                className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                                  active
                                    ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-slate-950'
                                    : 'opacity-85 hover:opacity-100 hover:scale-105'
                                }`}
                                style={{ background: pal.swatch }}
                              />
                            );
                          })}
                          <span className="text-[11px] text-slate-400 pl-1 hidden sm:inline">
                            {activeAccentMeta.label}
                          </span>
                        </div>
                      </div>
                    </SettingsGroup>

                    {/* Covers & Layout */}
                    <SettingsGroup title="Covers & layout">
                      <SettingsRow
                        title="Cover size"
                        description="Adjust the size of poster cards across Movies & Series grids. Larger sizes work well on TVs; smaller sizes fit more per row."
                        action={
                          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
                            {(
                              [
                                { id: 'compact' as UiDensity, label: 'Small' },
                                { id: 'comfortable' as UiDensity, label: 'Medium' },
                                { id: 'large' as UiDensity, label: 'Large' },
                              ] as const
                            ).map((opt) => {
                              const active = (settings.posterDensity || 'comfortable') === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => void onUpdateSettings({ posterDensity: opt.id })}
                                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                                    active
                                      ? 'text-white font-semibold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                  style={
                                    active
                                      ? { background: 'var(--accent-surface)' }
                                      : undefined
                                  }
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />

                      <SettingsToggleRow
                        title="Show titles under covers"
                        description="Turn off for a posters-only wall in Movie and Series grids; the title appears on the cover when you hover or focus it."
                        checked={settings.showPosterTitles !== false}
                        onChange={(next) => void onUpdateSettings({ showPosterTitles: next })}
                      />

                      <SettingsRow
                        title="Live channel list rows"
                        description="Adjust row spacing in the Live TV channel sidebar."
                        action={
                          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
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
                                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                                    active
                                      ? 'text-white font-semibold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                  style={
                                    active
                                      ? { background: 'var(--accent-surface)' }
                                      : undefined
                                  }
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />
                    </SettingsGroup>

                    {/* Display Scale & Typography */}
                    <SettingsGroup title="Display scale & typography">
                      <div className="p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-white">
                              UI Scale (Interface Size)
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5">
                              Make the entire app bigger or smaller for 4K monitors and TVs.
                              Shortcuts:{' '}
                              <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">
                                Ctrl +
                              </kbd>{' '}
                              <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">
                                Ctrl -
                              </kbd>{' '}
                              <kbd className="px-1 py-0.5 rounded bg-white/10 font-mono text-[10px]">
                                Ctrl 0
                              </kbd>
                            </div>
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
                              className="w-14 text-center font-mono text-xs font-bold text-white px-2 py-1 rounded-lg bg-black/45 border border-white/15"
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
                          onChange={(e) =>
                            void onUpdateSettings({ uiScale: Number(e.target.value) })
                          }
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
                                className={`py-1.5 px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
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
                                {pct}%{pct === 100 ? ' Default' : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <SettingsRow
                        title="Text size"
                        description="Adjust typography readability independently of interface zoom."
                        action={
                          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
                            {(
                              [
                                { id: 'compact', label: 'Compact' },
                                { id: 'normal', label: 'Normal' },
                                { id: 'large', label: 'Large' },
                                { id: 'xlarge', label: 'XL' },
                              ] as const
                            ).map((opt) => {
                              const active = (settings.uiFontSize || 'normal') === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => void onUpdateSettings({ uiFontSize: opt.id })}
                                  className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                                    active
                                      ? 'text-white font-semibold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                  style={
                                    active
                                      ? { background: 'var(--accent-surface)' }
                                      : undefined
                                  }
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />
                    </SettingsGroup>

                    {/* Effects & Comfort */}
                    <SettingsGroup title="Effects & comfort">
                      <SettingsRow
                        title="Visual effects mode"
                        description="Switch to Lite to disable glass blur & backdrop gradients for maximum laptop performance."
                        action={
                          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
                            {(
                              [
                                { id: 'full', label: 'Full Glass' },
                                { id: 'lite', label: 'Lite (Fast)' },
                              ] as const
                            ).map((opt) => {
                              const active = (settings.uiEffectsMode || 'full') === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => void onUpdateSettings({ uiEffectsMode: opt.id })}
                                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                                    active
                                      ? 'text-white font-semibold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                  style={
                                    active
                                      ? { background: 'var(--accent-surface)' }
                                      : undefined
                                  }
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />

                      <SettingsToggleRow
                        title="Reduce motion"
                        description="Minimize animations, spinners, and hover scale effects for visual comfort."
                        checked={Boolean(settings.reduceMotion)}
                        onChange={(next) => void onUpdateSettings({ reduceMotion: next })}
                      />
                    </SettingsGroup>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          void onUpdateSettings({
                            uiScale: 100,
                            uiFontSize: 'normal',
                            posterDensity: 'comfortable',
                            channelDensity: 'comfortable',
                            showPosterTitles: true,
                            surfaceTheme: 'liquid-glass',
                            theme: 'blue',
                            uiEffectsMode: 'full',
                            reduceMotion: false,
                          });
                          setStatusMsg('Appearance reset to defaults.');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Reset Appearance to Defaults
                      </button>
                    </div>
                  </>
                )}

                {/* ==================== PLAYBACK TAB ==================== */}
                {activeTab === 'player' && (
                  <>
                    <SettingsPageHeader
                      title="Playback"
                      subtitle="Default player engine, external MPV / VLC paths, cinema binge-watching, and audio/video reliability."
                    />

                    <SettingsGroup title="Player engine">
                      <div className="p-4 space-y-3">
                        <div className="grid grid-cols-3 gap-2.5">
                          {(['web', 'mpv', 'vlc'] as const).map((eng) => {
                            const active = preferredPlayer === eng;
                            return (
                              <button
                                key={eng}
                                type="button"
                                onClick={() => onChangePreferredPlayer(eng)}
                                className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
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
                                <div className="text-xs font-bold uppercase">
                                  {eng === 'web' ? 'Web Player' : eng}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  {eng === 'web'
                                    ? 'hls.js · mpegts · Shaka'
                                    : eng === 'mpv'
                                      ? (settings.mpvWindowMode || 'embedded') === 'embedded'
                                        ? 'In-Window 4K HW · IPC'
                                        : 'External Window · IPC'
                                      : 'HTTP Status Sync'}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {(['mpv', 'vlc'] as const).map((p) => {
                        const info = detectedPlayers?.[p];
                        return (
                          <SettingsRow
                            key={p}
                            title={`${p.toUpperCase()} Executable`}
                            badge={info?.found ? `Detected · ${info.source}` : 'Not Detected'}
                            description={
                              <span className="font-mono text-[11px] break-all">
                                {info?.exePath || 'Click Locate .exe to select manually'}
                              </span>
                            }
                            action={
                              <button
                                type="button"
                                onClick={() => void handleBrowsePlayer(p)}
                                className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/20 text-white inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <FolderOpen className="w-3.5 h-3.5" /> Locate .exe
                              </button>
                            }
                          />
                        );
                      })}

                      <SettingsRow
                        title="Live Stream Format"
                        description="Preferred Xtream / Stalker transport format. Applies immediately on next channel tune."
                        action={
                          <select
                            value={settings.streamFormat}
                            onChange={(e) =>
                              void onUpdateSettings({
                                streamFormat: e.target.value as AppSettings['streamFormat'],
                              })
                            }
                            className={SELECT_CLASS}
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
                        }
                      />

                      <SettingsRow
                        title="MPV Playback Window Mode"
                        description="Run native MPV directly inside VortixTV's video stage (with full 4K HDR/HEVC/DTS/ASS support) or open in a separate window."
                        action={
                          <div className="inline-flex rounded-xl border border-white/10 bg-black/40 p-0.5 text-xs">
                            {(
                              [
                                { id: 'embedded', label: 'Embedded In-App' },
                                { id: 'external', label: 'External Window' },
                              ] as const
                            ).map((opt) => {
                              const active = (settings.mpvWindowMode || 'embedded') === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => void onUpdateSettings({ mpvWindowMode: opt.id })}
                                  className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                                    active
                                      ? 'text-white font-semibold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                  style={
                                    active ? { background: 'var(--accent-surface)' } : undefined
                                  }
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        }
                      />

                      <SettingsToggleRow
                        title="Auto-switch to native MPV on unsupported codecs"
                        description="Automatically hand off streams with unsupported DTS, TrueHD, or HEVC tracks straight to bundled MPV without needing a manual click."
                        checked={Boolean(settings.autoFallbackExternalMpv)}
                        onChange={(next) =>
                          void onUpdateSettings({ autoFallbackExternalMpv: next })
                        }
                      />
                    </SettingsGroup>

                    <SettingsGroup title="Cinema VOD & binge-watching">
                      <SettingsToggleRow
                        title="Auto-Play Next Episode"
                        description="Show Up-Next countdown and advance episodes automatically."
                        checked={settings.autoplayNextEpisode !== false}
                        onChange={(next) => void onUpdateSettings({ autoplayNextEpisode: next })}
                      />

                      <SettingsRow
                        title="Up-Next Countdown"
                        description="Seconds before automatically playing the next episode."
                        action={
                          <select
                            value={settings.nextEpisodeCountdownSec ?? 10}
                            onChange={(e) =>
                              void onUpdateSettings({
                                nextEpisodeCountdownSec: Number(e.target.value),
                              })
                            }
                            className={SELECT_CLASS}
                          >
                            {[5, 10, 15, 20].map((sec) => (
                              <option key={sec} value={sec} className="bg-slate-900">
                                {sec}s
                              </option>
                            ))}
                          </select>
                        }
                      />

                      <SettingsToggleRow
                        title="Resume Prompt Dialog"
                        description="Ask to Resume or Start Over when reopening partially watched titles."
                        checked={settings.resumePromptEnabled !== false}
                        onChange={(next) => void onUpdateSettings({ resumePromptEnabled: next })}
                      />

                      <SettingsRow
                        title="Default Skip Intro"
                        description="Default intro duration (can be fine-tuned per series in player)."
                        action={
                          <select
                            value={settings.defaultSkipIntroSec ?? 85}
                            onChange={(e) =>
                              void onUpdateSettings({
                                defaultSkipIntroSec: Number(e.target.value),
                              })
                            }
                            className={SELECT_CLASS}
                          >
                            {[45, 60, 75, 85, 90, 120].map((sec) => (
                              <option key={sec} value={sec} className="bg-slate-900">
                                {sec}s
                              </option>
                            ))}
                          </select>
                        }
                      />
                    </SettingsGroup>

                    <SettingsGroup title="Video, audio & reliability">
                      <SettingsRow
                        title="Default Aspect Ratio"
                        description="Press A in player to cycle & save per channel."
                        action={
                          <select
                            value={settings.defaultAspectRatio || 'fit'}
                            onChange={(e) =>
                              void onUpdateSettings({
                                defaultAspectRatio: e.target.value as AspectRatioMode,
                              })
                            }
                            className={SELECT_CLASS}
                          >
                            <option value="fit" className="bg-slate-900">
                              Fit (Original)
                            </option>
                            <option value="16:9" className="bg-slate-900">
                              16:9 Widescreen
                            </option>
                            <option value="zoom" className="bg-slate-900">
                              Zoom (Crop Bars)
                            </option>
                            <option value="stretch" className="bg-slate-900">
                              Stretch Fill
                            </option>
                          </select>
                        }
                      />

                      <SettingsToggleRow
                        title="Audio Night Mode"
                        description="Dynamic range compressor tames loud scenes and boosts quiet dialogue."
                        checked={Boolean(settings.audioNightMode)}
                        onChange={(next) => void onUpdateSettings({ audioNightMode: next })}
                      />

                      <SettingsRow
                        title="Audio Sync Delay"
                        description={`Fine-tune lip-sync offset (${settings.audioDelayMs || 0} ms).`}
                        action={
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateSettings({
                                  audioDelayMs: Math.max(-500, (settings.audioDelayMs || 0) - 50),
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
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
                              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
                            >
                              +50ms
                            </button>
                          </div>
                        }
                      />

                      <SettingsRow
                        title="Fullscreen Controls Auto-Hide"
                        description="Seconds of inactivity before fullscreen controls silently hide."
                        action={
                          <select
                            value={settings.osdTimeoutSec ?? 3}
                            onChange={(e) =>
                              void onUpdateSettings({ osdTimeoutSec: Number(e.target.value) })
                            }
                            className={SELECT_CLASS}
                          >
                            {[3, 5, 7, 10].map((sec) => (
                              <option key={sec} value={sec} className="bg-slate-900">
                                {sec}s
                              </option>
                            ))}
                          </select>
                        }
                      />

                      <SettingsToggleRow
                        title="Auto-Reconnect on Stream Freeze / Drop"
                        description="Detect frozen live video and silently reconnect HLS / MPEG-TS / MPV streams with backoff (up to 3 retries)."
                        checked={settings.autoReconnectEnabled !== false}
                        onChange={(next) =>
                          void onUpdateSettings({ autoReconnectEnabled: next })
                        }
                      />

                      <SettingsToggleRow
                        title="Smart Backup Channel Failover"
                        description="Automatically tune a matching alternate mirror feed (e.g. RAW → FHD → HD) if the active live channel stays down after retries."
                        checked={settings.liveBackupFailoverEnabled !== false}
                        onChange={(next) =>
                          void onUpdateSettings({ liveBackupFailoverEnabled: next })
                        }
                      />

                      <SettingsToggleRow
                        title="Live Time-Shift Buffer Scrubbing"
                        description="Pause, rewind (-15s), and scrub inside the live HLS / MPEG-TS buffer."
                        checked={settings.timeshiftEnabled !== false}
                        onChange={(next) => void onUpdateSettings({ timeshiftEnabled: next })}
                      />
                    </SettingsGroup>
                  </>
                )}

                {/* ==================== EPG & PLAYLISTS TAB ==================== */}
                {activeTab === 'epg' && (
                  <>
                    <SettingsPageHeader
                      title="EPG & Playlists"
                      subtitle="XMLTV guide feeds (.xml and .xml.gz), automatic refresh schedules, and channel overrides."
                    />

                    <SettingsGroup title="One-click regional XMLTV EPG presets">
                      <div className="p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                          <span>
                            Click any region to add its free gzipped{' '}
                            <code className="text-slate-300">.xml.gz</code> guide feed (up to{' '}
                            {MAX_EPG_SOURCE_URLS} active feeds).
                          </span>
                          <span className="font-mono text-[11px] text-slate-300 shrink-0">
                            {parseEpgUrlLines(xmltvUrlsText).length}/{MAX_EPG_SOURCE_URLS}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {REGIONAL_EPG_PRESETS.map((preset) => {
                            const currentUrls = parseEpgUrlLines(xmltvUrlsText);
                            const active = isEpgPresetActive(currentUrls, preset.url);
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                data-epg-preset={preset.id}
                                aria-pressed={active}
                                onClick={() => {
                                  const res = toggleEpgPresetUrl(
                                    parseEpgUrlLines(xmltvUrlsRef.current),
                                    preset.url
                                  );
                                  if (res.action === 'limit-reached') {
                                    setStatusMsg(
                                      `Maximum ${MAX_EPG_SOURCE_URLS} XMLTV feeds reached — remove one first.`
                                    );
                                    return;
                                  }
                                  const nextText = res.urls.join('\n');
                                  xmltvUrlsRef.current = nextText;
                                  setXmltvUrlsText(nextText);
                                  setStatusMsg(
                                    res.action === 'added'
                                      ? `Added ${preset.region} XMLTV preset — click Save & Reload EPG.`
                                      : `Removed ${preset.region} XMLTV preset.`
                                  );
                                }}
                                title={preset.description}
                                className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                  active
                                    ? 'text-white'
                                    : 'border-white/10 bg-black/30 hover:bg-white/[0.07] text-slate-200'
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
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold truncate">
                                    {preset.region}
                                  </div>
                                  <div className="text-[10px] text-slate-400 truncate">
                                    {preset.description}
                                  </div>
                                </div>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 inline-flex items-center gap-0.5 ${
                                    active
                                      ? 'bg-emerald-500/25 text-emerald-200'
                                      : 'bg-white/10 text-slate-300'
                                  }`}
                                >
                                  {active ? <Check className="w-3 h-3" /> : preset.badge}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </SettingsGroup>

                    <SettingsGroup title="XMLTV EPG sources">
                      <div className="p-4 space-y-3">
                        <div className="text-xs text-slate-400">
                          Enter one URL per line (up to 5 feeds). Gzipped{' '}
                          <code className="text-slate-300">.xml.gz</code> feeds are
                          stream-decompressed automatically.
                        </div>
                        <textarea
                          rows={4}
                          value={xmltvUrlsText}
                          onChange={(e) => setXmltvUrlsText(e.target.value)}
                          placeholder="https://example.com/guide.xml.gz"
                          className="w-full p-3 rounded-xl text-xs font-mono bg-black/40 border border-white/15 text-white focus:outline-none focus:border-white/35"
                        />
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => void handleApplyXmltv()}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                            style={{ background: 'var(--accent-primary)' }}
                          >
                            <RefreshCw className="w-3.5 h-3.5" /> Save &amp; Reload EPG
                          </button>
                        </div>
                      </div>

                      <SettingsToggleRow
                        title="Trigram fuzzy channel matching"
                        description="Match channels to EPG entries even when naming conventions differ slightly."
                        checked={settings.epgFuzzyEnabled}
                        onChange={(next) => void onUpdateSettings({ epgFuzzyEnabled: next })}
                      />
                    </SettingsGroup>

                    <SettingsGroup title="Auto-refresh schedules">
                      <SettingsRow
                        title="XMLTV EPG Auto-Refresh"
                        description="How often VortixTV refreshes your XMLTV guide in the background."
                        action={
                          <select
                            value={settings.epgRefreshHours ?? 12}
                            onChange={(e) =>
                              void onUpdateSettings({ epgRefreshHours: Number(e.target.value) })
                            }
                            aria-label="XMLTV EPG Auto-Refresh"
                            className={SELECT_CLASS}
                          >
                            <option value={0} className="bg-slate-900">
                              Manual Only
                            </option>
                            <option value={6} className="bg-slate-900">
                              Every 6 hours
                            </option>
                            <option value={12} className="bg-slate-900">
                              Every 12 hours
                            </option>
                            <option value={24} className="bg-slate-900">
                              Every 24 hours
                            </option>
                          </select>
                        }
                      />

                      <SettingsRow
                        title="Playlist Auto-Update"
                        description="Keep channels, movies, and series synchronized automatically."
                        action={
                          <select
                            value={settings.playlistAutoUpdate || 'manual'}
                            onChange={(e) =>
                              void onUpdateSettings({
                                playlistAutoUpdate: e.target.value as PlaylistAutoUpdateMode,
                              })
                            }
                            aria-label="Playlist Auto-Update"
                            className={SELECT_CLASS}
                          >
                            <option value="manual" className="bg-slate-900">
                              Manual Only
                            </option>
                            <option value="startup" className="bg-slate-900">
                              Every App Startup
                            </option>
                            <option value="6h" className="bg-slate-900">
                              Every 6 hours
                            </option>
                            <option value="12h" className="bg-slate-900">
                              Every 12 hours
                            </option>
                            <option value="24h" className="bg-slate-900">
                              Every 24 hours
                            </option>
                          </select>
                        }
                      />
                    </SettingsGroup>

                    <SettingsGroup title={`Manual channel-to-EPG overrides (${epgMappings.length})`}>
                      {epgMappings.length === 0 ? (
                        <div className="px-4 py-4 text-xs text-slate-400">
                          No manual overrides yet. Right-click any channel in Live TV → Map EPG
                          channel.
                        </div>
                      ) : (
                        <div className="max-h-44 overflow-y-auto vtx-scroll divide-y divide-white/[0.06]">
                          {epgMappings.map((m) => (
                            <div
                              key={`${m.profileId || 'g'}:${m.channelKey}`}
                              className="flex items-center justify-between px-4 py-2.5 text-xs"
                            >
                              <span className="font-mono text-slate-300 truncate">
                                {m.channelKey} →{' '}
                                <strong className="text-white">{m.epgChannelId}</strong>
                              </span>
                              <button
                                type="button"
                                onClick={() => void onDeleteEpgMapping(m.channelKey)}
                                className="p-1.5 text-red-400 hover:bg-red-500/20 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </SettingsGroup>
                  </>
                )}

                {/* ==================== SUBTITLES TAB ==================== */}
                {activeTab === 'subtitles' && (
                  <>
                    <SettingsPageHeader
                      title="Subtitles"
                      subtitle="Caption styling, preferred track languages, and free keyless or OpenSubtitles API online search."
                    />

                    {/* Accessible Sub-Tabs: Appearance & Style | Languages & Sync | Online Search */}
                    <div
                      role="tablist"
                      aria-label="Subtitle settings sections"
                      data-settings-subtitles-tablist="true"
                      className="vtx-tablist rounded-t-xl bg-white/[0.03] px-1"
                    >
                      {(
                        [
                          { id: 'style' as const, label: 'Appearance & Style' },
                          { id: 'languages' as const, label: 'Languages & Sync' },
                          { id: 'online' as const, label: 'Online Search (Free)' },
                        ] as const
                      ).map((tab, idx, arr) => {
                        const selected = subtitlesSubTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            id={`vtx-set-sub-tab-${tab.id}`}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => setSubtitlesSubTab(tab.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                                e.preventDefault();
                                const nextIdx =
                                  (idx + (e.key === 'ArrowRight' ? 1 : -1) + arr.length) % arr.length;
                                setSubtitlesSubTab(arr[nextIdx].id);
                                document.getElementById(`vtx-set-sub-tab-${arr[nextIdx].id}`)?.focus();
                              }
                            }}
                            className="vtx-tab text-xs font-semibold text-center"
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Sub-Tab 1: Appearance & Style */}
                    <div
                      role="tabpanel"
                      aria-labelledby="vtx-set-sub-tab-style"
                      hidden={subtitlesSubTab !== 'style'}
                    >
                      <div className="space-y-5">
                        {/* Live Subtitle Style Preview */}
                        <div className="relative h-24 rounded-2xl border border-white/15 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 flex flex-col items-center justify-center p-3 overflow-hidden">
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

                        <SettingsGroup title="Caption styling">
                          <SettingsRow
                            title="Font & Size"
                            description="Typography family and scale for rendered captions (also adjustable live in the player)."
                            action={
                              <div className="flex items-center gap-2">
                                <select
                                  value={settings.subtitleFont || 'sans'}
                                  onChange={(e) =>
                                    void onUpdateSettings({
                                      subtitleFont: e.target.value as SubtitleFontKind,
                                    })
                                  }
                                  className={SELECT_CLASS}
                                >
                                  <option value="sans" className="bg-slate-900">
                                    Sans-Serif
                                  </option>
                                  <option value="serif" className="bg-slate-900">
                                    Serif
                                  </option>
                                  <option value="mono" className="bg-slate-900">
                                    Monospace
                                  </option>
                                  <option value="rounded" className="bg-slate-900">
                                    Rounded
                                  </option>
                                </select>
                                <select
                                  value={settings.subtitleSize || 'medium'}
                                  onChange={(e) =>
                                    void onUpdateSettings({
                                      subtitleSize: e.target.value as SubtitleSizeKind,
                                    })
                                  }
                                  className={SELECT_CLASS}
                                >
                                  <option value="small" className="bg-slate-900">
                                    Small
                                  </option>
                                  <option value="medium" className="bg-slate-900">
                                    Medium
                                  </option>
                                  <option value="large" className="bg-slate-900">
                                    Large
                                  </option>
                                  <option value="xlarge" className="bg-slate-900">
                                    Extra Large
                                  </option>
                                </select>
                              </div>
                            }
                          />

                          <SettingsRow
                            title="Text color & edge style"
                            description="Choose caption text tint and drop-shadow / outline style."
                            action={
                              <div className="flex items-center gap-2">
                                {['#ffffff', '#fde047', '#67e8f9', '#86efac', '#fdba74'].map(
                                  (hex) => (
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
                                  )
                                )}
                                <select
                                  value={settings.subtitleEdge || 'outline'}
                                  onChange={(e) =>
                                    void onUpdateSettings({
                                      subtitleEdge: e.target.value as SubtitleEdgeKind,
                                    })
                                  }
                                  className={SELECT_CLASS}
                                >
                                  <option value="outline" className="bg-slate-900">
                                    Outline
                                  </option>
                                  <option value="shadow" className="bg-slate-900">
                                    Shadow
                                  </option>
                                  <option value="raised" className="bg-slate-900">
                                    Raised
                                  </option>
                                  <option value="none" className="bg-slate-900">
                                    None
                                  </option>
                                </select>
                              </div>
                            }
                          />

                          <SettingsRow
                            title="Position & backdrop opacity"
                            description={`Box opacity: ${settings.subtitleBgOpacity ?? 68}%`}
                            action={
                              <div className="flex items-center gap-2.5">
                                <select
                                  value={settings.subtitlePosition || 'bottom'}
                                  onChange={(e) =>
                                    void onUpdateSettings({
                                      subtitlePosition: e.target.value as SubtitlePositionKind,
                                    })
                                  }
                                  className={SELECT_CLASS}
                                >
                                  <option value="bottom" className="bg-slate-900">
                                    Bottom
                                  </option>
                                  <option value="raised" className="bg-slate-900">
                                    Raised
                                  </option>
                                  <option value="top" className="bg-slate-900">
                                    Top
                                  </option>
                                </select>
                                <input
                                  type="range"
                                  min={0}
                                  max={95}
                                  step={5}
                                  value={settings.subtitleBgOpacity ?? 68}
                                  onChange={(e) =>
                                    void onUpdateSettings({
                                      subtitleBgOpacity: Number(e.target.value),
                                    })
                                  }
                                  className="w-28 cursor-pointer"
                                />
                              </div>
                            }
                          />

                          <SettingsToggleRow
                            title="Dual Subtitles Mode"
                            description="Render a primary and secondary external subtitle track simultaneously."
                            checked={Boolean(settings.dualSubtitlesEnabled)}
                            onChange={(next) =>
                              void onUpdateSettings({ dualSubtitlesEnabled: next })
                            }
                          />
                        </SettingsGroup>
                      </div>
                    </div>

                    {/* Sub-Tab 2: Languages & Sync */}
                    <div
                      role="tabpanel"
                      aria-labelledby="vtx-set-sub-tab-languages"
                      hidden={subtitlesSubTab !== 'languages'}
                    >
                      <div className="space-y-5">
                        <SettingsGroup title="Preferred track languages">
                          <SettingsRow
                            title="Preferred audio language"
                            description="Automatically select this audio track when multiple languages are available."
                            action={
                              <select
                                value={settings.preferredAudioLang || 'auto'}
                                onChange={(e) =>
                                  void onUpdateSettings({ preferredAudioLang: e.target.value })
                                }
                                className={SELECT_CLASS}
                              >
                                <option value="auto" className="bg-slate-900">
                                  Stream Default
                                </option>
                                <option value="en" className="bg-slate-900">
                                  English (en)
                                </option>
                                <option value="ar" className="bg-slate-900">
                                  Arabic (ar)
                                </option>
                                <option value="fr" className="bg-slate-900">
                                  French (fr)
                                </option>
                                <option value="es" className="bg-slate-900">
                                  Spanish (es)
                                </option>
                                <option value="de" className="bg-slate-900">
                                  German (de)
                                </option>
                                <option value="it" className="bg-slate-900">
                                  Italian (it)
                                </option>
                                <option value="pt" className="bg-slate-900">
                                  Portuguese (pt)
                                </option>
                                <option value="tr" className="bg-slate-900">
                                  Turkish (tr)
                                </option>
                                <option value="ru" className="bg-slate-900">
                                  Russian (ru)
                                </option>
                              </select>
                            }
                          />

                          <SettingsRow
                            title="Preferred subtitle language"
                            description="Default subtitle language for embedded tracks and free online lookup."
                            action={
                              <select
                                value={settings.preferredSubLang || 'off'}
                                onChange={(e) =>
                                  void onUpdateSettings({ preferredSubLang: e.target.value })
                                }
                                className={SELECT_CLASS}
                              >
                                <option value="off" className="bg-slate-900">
                                  Off (Manual)
                                </option>
                                <option value="en" className="bg-slate-900">
                                  English (en)
                                </option>
                                <option value="ar" className="bg-slate-900">
                                  Arabic (ar)
                                </option>
                                <option value="fr" className="bg-slate-900">
                                  French (fr)
                                </option>
                                <option value="es" className="bg-slate-900">
                                  Spanish (es)
                                </option>
                                <option value="de" className="bg-slate-900">
                                  German (de)
                                </option>
                                <option value="it" className="bg-slate-900">
                                  Italian (it)
                                </option>
                                <option value="pt" className="bg-slate-900">
                                  Portuguese (pt)
                                </option>
                                <option value="tr" className="bg-slate-900">
                                  Turkish (tr)
                                </option>
                              </select>
                            }
                          />

                          <SettingsRow
                            title="Default subtitle sync offset"
                            description="Starting timing shift applied to loaded external subtitles."
                            action={
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onUpdateSettings({
                                      subtitleOffsetSec: Math.max(
                                        -5,
                                        Math.round(((settings.subtitleOffsetSec || 0) - 0.25) * 100) /
                                          100
                                      ),
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                                >
                                  -0.25s
                                </button>
                                <span className="w-14 text-center font-mono text-xs text-slate-200">
                                  {(settings.subtitleOffsetSec || 0) > 0 ? '+' : ''}
                                  {(settings.subtitleOffsetSec || 0).toFixed(2)}s
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onUpdateSettings({
                                      subtitleOffsetSec: Math.min(
                                        5,
                                        Math.round(((settings.subtitleOffsetSec || 0) + 0.25) * 100) /
                                          100
                                      ),
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs cursor-pointer"
                                >
                                  +0.25s
                                </button>
                              </div>
                            }
                          />
                        </SettingsGroup>
                      </div>
                    </div>

                    {/* Sub-Tab 3: Online Search (Free Keyless + Optional OpenSubtitles API) */}
                    <div
                      role="tabpanel"
                      aria-labelledby="vtx-set-sub-tab-online"
                      hidden={subtitlesSubTab !== 'online'}
                    >
                      <div className="space-y-5">
                        <SettingsGroup title="Free Online Subtitles (Built-In)">
                          <div className="p-4 flex items-start justify-between gap-3">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="text-[13px] font-semibold text-white">
                                  Zero-Configuration Free Subtitle Search
                                </span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300">
                                  Ready · No Key Needed
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 leading-relaxed">
                                Search and download multi-language <code>.srt</code> subtitles
                                directly inside the video player with no account or API key
                                required.
                              </p>
                            </div>
                          </div>
                          <SettingsToggleRow
                            title="Auto-fetch online subtitle on VOD / Series start"
                            description="Automatically finds and loads a subtitle matching your preferred subtitle language (uses free search if no API key is set)."
                            checked={Boolean(settings.openSubtitlesAutoFetch)}
                            onChange={(next) =>
                              void onUpdateSettings({ openSubtitlesAutoFetch: next })
                            }
                          />
                        </SettingsGroup>

                        <SettingsGroup title="OpenSubtitles.com REST API (Optional)">
                          <div className="p-4 space-y-2.5">
                            <div className="text-xs text-slate-400">
                              Optional personal API key if you prefer using your own OpenSubtitles
                              v1 account quota in addition to the built-in free search.
                            </div>
                            <input
                              type="password"
                              value={settings.openSubtitlesApiKey || ''}
                              onChange={(e) =>
                                void onUpdateSettings({ openSubtitlesApiKey: e.target.value.trim() })
                              }
                              placeholder="Optional — paste OpenSubtitles API key…"
                              className={`${INPUT_CLASS} w-full`}
                            />
                          </div>
                        </SettingsGroup>
                      </div>
                    </div>
                  </>
                )}

                {/* ==================== PROFILES TAB ==================== */}
                {activeTab === 'profiles' && (
                  <>
                    <SettingsPageHeader
                      title="Profiles"
                      subtitle="Manage Stalker MAG, Xtream Codes, and M3U portal accounts and profile avatars."
                      badge={
                        activeProfileId ? (
                          <button
                            type="button"
                            onClick={() => void onSyncActiveProfile()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" /> Sync Active Catalog
                          </button>
                        ) : undefined
                      }
                    />

                    {profiles.length > 0 && (
                      <SettingsGroup title={`Saved portal profiles (${profiles.length})`}>
                        {profiles.map((prof, pIdx) => {
                          const active = prof.id === activeProfileId;
                          const profAv = getProfileAvatar(resolveProfileAvatarIndex(prof, pIdx));
                          return (
                            <div
                              key={prof.id}
                              className="flex items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-white/[0.02] transition-colors"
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
                                className="group relative w-11 h-11 rounded-lg overflow-hidden border border-white/20 hover:border-white shrink-0 cursor-pointer"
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
                                <div className="text-[13px] font-semibold text-white truncate">
                                  {prof.name}{' '}
                                  {active && (
                                    <span
                                      className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-md uppercase"
                                      style={{
                                        background: 'var(--accent-surface)',
                                        color: 'var(--accent-bright)',
                                      }}
                                    >
                                      Active
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-400 truncate mt-0.5">
                                  {prof.type.toUpperCase()} ·{' '}
                                  {prof.portal || prof.xtreamUrl || prof.m3uUrl || 'Local file'}
                                </div>
                              </button>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAvatarPickerTarget({
                                      mode: 'profile',
                                      profile: prof,
                                      fallbackIdx: pIdx,
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/15 text-slate-200 cursor-pointer"
                                >
                                  Avatar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => loadProfileIntoForm(prof)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/15 text-slate-200 cursor-pointer"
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
                            </div>
                          );
                        })}
                      </SettingsGroup>
                    )}

                    <SettingsGroup
                      title={editingId ? 'Edit portal profile' : 'Add new portal profile'}
                    >
                      <form
                        onSubmit={(e) => void handleSaveProfileSubmit(e)}
                        className="p-4 space-y-3"
                      >
                        {editingId && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={resetProfileForm}
                              className="text-xs text-slate-400 hover:text-white cursor-pointer"
                            >
                              Cancel Edit
                            </button>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={profName}
                            onChange={(e) => setProfName(e.target.value)}
                            placeholder="Profile Name (e.g. Living Room)"
                            className={INPUT_CLASS}
                          />
                          <select
                            value={profType}
                            onChange={(e) => setProfType(e.target.value as ProviderType)}
                            className={SELECT_CLASS}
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
                              className={`${INPUT_CLASS} sm:col-span-3`}
                            />
                            <input
                              type="text"
                              value={macAddr}
                              onChange={(e) => setMacAddr(e.target.value)}
                              placeholder="00:1A:79:XX:XX:XX"
                              className={`${INPUT_CLASS} font-mono sm:col-span-2`}
                            />
                            <select
                              value={magModel}
                              onChange={(e) => setMagModel(e.target.value as MagModel)}
                              className={SELECT_CLASS}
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
                              className={`${INPUT_CLASS} sm:col-span-2`}
                            />
                            <input
                              type="text"
                              value={xtreamUser}
                              onChange={(e) => setXtreamUser(e.target.value)}
                              placeholder="Username"
                              className={INPUT_CLASS}
                            />
                            <input
                              type="password"
                              value={xtreamPass}
                              onChange={(e) => setXtreamPass(e.target.value)}
                              placeholder="Password"
                              className={INPUT_CLASS}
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
                              className={`${INPUT_CLASS} flex-1`}
                            />
                            <button
                              type="button"
                              onClick={() => void handleBrowseLocalM3u()}
                              className="px-3 py-2 rounded-xl text-xs bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1.5 cursor-pointer"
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
                          className={`${INPUT_CLASS} w-full`}
                        />

                        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-black/25 border border-white/10">
                          <div className="flex items-center gap-3 min-w-0">
                            <button
                              type="button"
                              onClick={() => setAvatarPickerTarget({ mode: 'form' })}
                              className="relative w-12 h-12 rounded-lg overflow-hidden border-2 border-white/30 hover:border-white shrink-0 cursor-pointer"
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
                                {PROFILE_AVATARS.length} high-DPI 3D studio avatars available
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setAvatarPickerTarget({ mode: 'form' })}
                            className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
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
                    </SettingsGroup>
                  </>
                )}

                {/* ==================== METADATA & TRAKT TAB ==================== */}
                {activeTab === 'integrations' && (
                  <>
                    <SettingsPageHeader
                      title="Metadata & Trakt"
                      subtitle="Enrich Movies & Series with TMDB artwork and trailers, and sync watch progress with Trakt.tv."
                    />

                    <SettingsGroup title="TMDB Rich Metadata & Trailers">
                      <div className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-xs text-slate-400 leading-relaxed">
                            Enrich Movies &amp; Series with HD backdrops, cast photos, ratings,
                            taglines, and official YouTube trailers. Supports both TMDB v3 API
                            keys and v4 Read Access Tokens.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void getDesktopBridge()?.app.openExternal(
                                'https://www.themoviedb.org/settings/api'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 shrink-0 cursor-pointer"
                          >
                            <ExternalLink className="w-3 h-3" /> Get Free Key
                          </button>
                        </div>

                        <input
                          type="password"
                          value={tmdbKeyInput}
                          onChange={(e) => setTmdbKeyInput(e.target.value)}
                          placeholder="TMDB v3 API Key or v4 Bearer Token"
                          className={`${INPUT_CLASS} font-mono w-full`}
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveTmdbKey()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                            style={{ background: 'var(--accent-primary)' }}
                          >
                            <Check className="w-3.5 h-3.5" /> Save TMDB Key
                          </button>
                          <button
                            type="button"
                            disabled={tmdbTesting}
                            onClick={() => void handleTestTmdbKey()}
                            className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 disabled:opacity-50 cursor-pointer"
                          >
                            {tmdbTesting ? 'Testing…' : 'Test Key'}
                          </button>
                          {tmdbStatus && (
                            <span className="text-xs text-slate-300">{tmdbStatus}</span>
                          )}
                        </div>
                      </div>
                    </SettingsGroup>

                    <SettingsGroup title="Trakt.tv Scrobbling & Watchlist">
                      <div className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-xs text-slate-400 leading-relaxed">
                            Automatically scrobble movies and episodes as you watch, mark titles
                            watched, and sync to your Trakt Watchlist via Device Auth.
                          </p>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void getDesktopBridge()?.app.openExternal(
                                  'https://developer.trakt.tv/apps'
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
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

                        {!settings.traktToken && (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <input
                                type="text"
                                value={traktClientIdInput}
                                onChange={(e) => setTraktClientIdInput(e.target.value)}
                                placeholder="Trakt Client ID"
                                className={`${INPUT_CLASS} font-mono`}
                              />
                              <input
                                type="password"
                                value={traktClientSecretInput}
                                onChange={(e) => setTraktClientSecretInput(e.target.value)}
                                placeholder="Trakt Client Secret (optional for PKCE apps)"
                                className={`${INPUT_CLASS} font-mono`}
                              />
                            </div>

                            {traktAuthCode ? (
                              <div className="p-3.5 rounded-xl bg-black/40 border border-white/15 flex flex-wrap items-center justify-between gap-3">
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
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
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

                      {settings.traktToken && (
                        <>
                          <SettingsToggleRow
                            title="Auto-scrobble Movies & Series playback"
                            description="Send playback start, pause, and completion updates to Trakt.tv automatically."
                            checked={Boolean(settings.traktScrobbleEnabled)}
                            onChange={(next) =>
                              void onUpdateSettings({ traktScrobbleEnabled: next })
                            }
                          />
                          <SettingsRow
                            title="Connected Trakt Account"
                            description={`Signed in as @${settings.traktUser || 'user'}`}
                            action={
                              <button
                                type="button"
                                onClick={() => void handleDisconnectTrakt()}
                                className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-red-500/15 hover:bg-red-500/25 text-red-300 cursor-pointer"
                              >
                                Disconnect Trakt
                              </button>
                            }
                          />
                        </>
                      )}
                    </SettingsGroup>
                  </>
                )}

                {/* ==================== PARENTAL LOCK TAB ==================== */}
                {activeTab === 'parental' && (
                  <>
                    <SettingsPageHeader
                      title="Parental Control & PIN Lock"
                      subtitle="Adult / 18+ categories and channels are locked by default (default PIN: 0000). Change or disable your PIN anytime below."
                      badge={
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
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
                      }
                    />

                    {settings.parentalEnabled && (
                      <SettingsGroup title="Session controls">
                        <SettingsToggleRow
                          title="Hide locked adult categories & items completely"
                          description="Conceals protected items from channel lists, VOD grids, and search results while locked."
                          checked={Boolean(settings.parentalHideLocked)}
                          onChange={(next) =>
                            void onUpdateSettings({ parentalHideLocked: next })
                          }
                        />
                        <SettingsRow
                          title="Current session access"
                          description={
                            parentalUnlocked
                              ? 'Protected categories are temporarily accessible until locked or app restart.'
                              : 'Protected categories require your PIN before opening.'
                          }
                          action={
                            parentalUnlocked ? (
                              <button
                                type="button"
                                onClick={() => onLockParentalNow?.()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 cursor-pointer"
                              >
                                <Lock className="w-3.5 h-3.5" /> Lock Now
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onRequestParentalUnlock?.()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                              >
                                <Unlock className="w-3.5 h-3.5" /> Unlock for Session
                              </button>
                            )
                          }
                        />
                      </SettingsGroup>
                    )}

                    <SettingsGroup
                      title={
                        settings.parentalPinSet
                          ? 'Change or disable Parental PIN'
                          : 'Enable Parental PIN'
                      }
                    >
                      <form
                        onSubmit={(e) => void handleSaveParentalPin(e)}
                        className="p-4 space-y-3"
                      >
                        {settings.parentalPinSet && (
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={8}
                            value={currentPinInput}
                            onChange={(e) =>
                              setCurrentPinInput(e.target.value.replace(/\D+/g, ''))
                            }
                            placeholder="Current PIN (required to change or disable)"
                            className={`${INPUT_CLASS} font-mono w-full`}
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
                            className={`${INPUT_CLASS} font-mono`}
                          />
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={8}
                            value={confirmPinInput}
                            onChange={(e) =>
                              setConfirmPinInput(e.target.value.replace(/\D+/g, ''))
                            }
                            placeholder="Confirm New PIN"
                            className={`${INPUT_CLASS} font-mono`}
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
                    </SettingsGroup>
                  </>
                )}

                {/* ==================== VTX1 SYNC TAB ==================== */}
                {activeTab === 'sync' && (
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
                                  setStatusMsg('Copied VTX1: code to clipboard.');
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
                )}

                {/* ==================== BACKUP & SYSTEM TAB ==================== */}
                {activeTab === 'system' && (
                  <>
                    <SettingsPageHeader
                      title="Backup & System"
                      subtitle="Software updates, full JSON backups, favorites export, keyboard shortcuts, and stream diagnostics."
                    />

                    {/* 1. VortixTV Software Updates */}
                    <SettingsGroup title="Software updates">
                      <div className="p-4 space-y-3 min-w-0">
                        <div className="flex items-start justify-between gap-3 min-w-0">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[13px] font-semibold text-white flex items-center gap-2">
                                <ArrowDownToLine
                                  className="w-4 h-4 shrink-0"
                                  style={{ color: 'var(--accent-light)' }}
                                />
                                VortixTV Software Updates
                              </span>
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
                            v{effectiveUpdaterStatus?.currentVersion || '1.2.1'}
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
                            <div className="p-3 rounded-xl bg-black/35 border border-white/10 max-h-28 overflow-y-auto vtx-scroll text-[11px] text-slate-300 whitespace-pre-wrap break-words">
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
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
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" /> Download v
                                {effectiveUpdaterStatus.availableVersion}
                              </button>
                            )}

                          {effectiveUpdaterStatus?.state === 'downloaded' && (
                            <button
                              type="button"
                              onClick={() => void getDesktopBridge()?.updater.install()}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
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
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Open Releases Page
                          </button>
                        </div>
                      </div>

                      <SettingsToggleRow
                        title="Check for updates automatically on startup"
                        description="Silently checks GitHub Releases shortly after VortixTV launches."
                        checked={settings.checkUpdatesOnStartup !== false}
                        onChange={(next) =>
                          void onUpdateSettings({ checkUpdatesOnStartup: next })
                        }
                      />
                    </SettingsGroup>

                    {/* 2. Full JSON Backup & Favorites Export */}
                    <SettingsGroup title="Backup & data">
                      <div className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-semibold text-white">
                              Full JSON Backups &amp; Favorites Export
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                              Save or restore all profiles, settings, favorites, history, category
                              curation, channel edits, and DVR watchlist rules in one portable
                              file.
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
                              const res = await bridge.backup.exportJson(
                                collectRendererBackupExtras()
                              );
                              if (res.ok) {
                                await onRefreshSettings?.();
                                setStatusMsg(`Exported full backup to ${res.filePath}`);
                              } else if (!res.canceled) {
                                setStatusMsg(res.error || 'Backup export failed.');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white cursor-pointer"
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                          >
                            <FileDown className="w-3.5 h-3.5" /> Export Favorites (.m3u)
                          </button>
                        </div>
                      </div>

                      <SettingsRow
                        title="Backup reminder frequency"
                        description="Remind you to export a fresh local backup on a schedule."
                        action={
                          <select
                            value={settings.backupReminderDays ?? 30}
                            onChange={(e) =>
                              void onUpdateSettings({
                                backupReminderDays: Number(e.target.value),
                              })
                            }
                            aria-label="Backup Reminder Frequency"
                            className={SELECT_CLASS}
                          >
                            <option value={0} className="bg-slate-900">
                              Off
                            </option>
                            <option value={7} className="bg-slate-900">
                              Every 7 days
                            </option>
                            <option value={30} className="bg-slate-900">
                              Every 30 days
                            </option>
                            <option value={90} className="bg-slate-900">
                              Every 90 days
                            </option>
                          </select>
                        }
                      />
                    </SettingsGroup>

                    {/* 3. Keyboard Shortcuts */}
                    <SettingsGroup title="Keyboard shortcuts">
                      <div className="p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs text-slate-400">
                            <Keyboard
                              className="w-4 h-4 shrink-0"
                              style={{ color: 'var(--accent-light)' }}
                            />
                            <span>
                              Click any shortcut key and press a new letter or digit (Esc cancels).
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setRecordingKeyAction(null);
                              void onUpdateSettings({ keymap: { ...DEFAULT_KEYMAP } });
                              setStatusMsg('Keyboard shortcuts reset to defaults.');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] bg-white/10 hover:bg-white/15 text-slate-200 shrink-0 cursor-pointer"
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
                                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-black/30 border border-white/10"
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
                                  className={`px-2.5 py-1 rounded-lg text-xs font-mono uppercase cursor-pointer shrink-0 border ${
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
                    </SettingsGroup>

                    {/* 4. Network Diagnostics & Dead Channel Scanner */}
                    <SettingsGroup title="Diagnostics & maintenance">
                      <div className="p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-semibold text-white flex items-center gap-2">
                              <Gauge
                                className="w-4 h-4 shrink-0"
                                style={{ color: 'var(--accent-light)' }}
                              />
                              Network Speed Benchmark
                            </div>
                            <p className="text-xs text-slate-400 mt-0.5">
                              Measure download bandwidth &amp; latency to check 4K / FHD streaming
                              readiness.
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
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                            style={{ background: 'var(--accent-primary)' }}
                          >
                            <Activity
                              className={`w-3.5 h-3.5 ${speedRunning ? 'animate-pulse' : ''}`}
                            />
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
                      </div>

                      {/* Dead Channel Scanner */}
                      <div className="p-4 space-y-2.5">
                        <div>
                          <div className="text-[13px] font-semibold text-white">
                            Dead Channel Scanner (HTTP Probe)
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Probes up to 25 live channels in parallel to flag offline streams and
                            hide them in one click.
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={scanCategoryId}
                            onChange={(e) => setScanCategoryId(e.target.value)}
                            aria-label="Category to scan"
                            className={`${SELECT_CLASS} flex-1 min-w-[180px]`}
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
                                if (
                                  candidates.length === 0 &&
                                  scanCategoryId !== '*' &&
                                  activeProfileId
                                ) {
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
                            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white cursor-pointer disabled:opacity-50"
                          >
                            {scanRunning ? 'Scanning…' : 'Scan Up to 25 Channels'}
                          </button>
                        </div>

                        {scanResults.length > 0 &&
                          (() => {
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
                                        className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-[11px]"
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
                    </SettingsGroup>
                  </>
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
              setStatusMsg(
                `Updated avatar for "${updated.name}" to ${getProfileAvatar(idx).label}.`
              );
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
