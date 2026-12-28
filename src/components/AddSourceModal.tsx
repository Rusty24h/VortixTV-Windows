import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderOpen,
  ListVideo,
  Loader2,
  QrCode,
  Server,
  ShieldAlert,
  Sparkles,
  Tv,
  Wifi,
  X,
} from 'lucide-react';
import type { MagModel, ProviderType } from '../shared/types/media';
import type { PortalProfile } from '../shared/types/profile';
import {
  getProfileAvatar,
  PROFILE_AVATARS,
  resolveProfileAvatarIndex,
} from '../assets/profileAvatars';
import { getDesktopBridge } from '../core/desktopBridge';
import { BrandMark } from './BrandMark';

type SourceTabMode = ProviderType | 'vtx-sync';

const USER_AGENT_PRESETS: Array<{ label: string; value: string }> = [
  { label: 'Default', value: '' },
  { label: 'VLC', value: 'VLC/3.0.20 LibVLC/3.0.20' },
  {
    label: 'Chrome',
    value:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
  {
    label: 'MAG STB',
    value:
      'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 4 rev: 2721 Mobile Safari/533.3',
  },
];

export interface AddSourceModalProps {
  open: boolean;
  isFirstRun: boolean;
  editProfile?: PortalProfile | null;
  existingProfileCount: number;
  onClose: () => void;
  onSaveProfile: (profile: PortalProfile) => Promise<void>;
  onImportedVtxSync: () => Promise<void>;
  t?: (key: string, fallback?: string) => string;
}

export const AddSourceModal: React.FC<AddSourceModalProps> = ({
  open,
  isFirstRun,
  editProfile = null,
  existingProfileCount,
  onClose,
  onSaveProfile,
  onImportedVtxSync,
  t = (_key, fallback) => fallback || _key,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<SourceTabMode>('xtream');
  const [name, setName] = useState('');
  const [xtreamUrl, setXtreamUrl] = useState('');
  const [xtreamUser, setXtreamUser] = useState('');
  const [xtreamPass, setXtreamPass] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [portalUrl, setPortalUrl] = useState('');
  const [macAddr, setMacAddr] = useState('00:1A:79:');
  const [magModel, setMagModel] = useState<MagModel>('MAG254');

  const [m3uUrl, setM3uUrl] = useState('');
  const [vtxCode, setVtxCode] = useState('');

  const [epgUrl, setEpgUrl] = useState('');
  const [userAgent, setUserAgent] = useState('');
  const [httpReferer, setHttpReferer] = useState('');
  const [httpOrigin, setHttpOrigin] = useState('');
  const [avatarIdx, setAvatarIdx] = useState(0);
  const [showAvatarTray, setShowAvatarTray] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusOk, setStatusOk] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      setStatusOk('');
      setErrorMsg('');
      setTesting(false);
      setSaving(false);
      setShowPass(false);
      setShowAvatarTray(false);

      if (editProfile) {
        setMode(editProfile.type);
        setName(editProfile.name || '');
        setXtreamUrl(editProfile.xtreamUrl || '');
        setXtreamUser(editProfile.xtreamUser || '');
        setXtreamPass(editProfile.xtreamPass || '');
        setPortalUrl(editProfile.portal || '');
        setMacAddr(editProfile.mac || '00:1A:79:');
        setMagModel(editProfile.magModel || 'MAG254');
        setM3uUrl(editProfile.m3uUrl || '');
        setEpgUrl(editProfile.epgUrl || '');
        setUserAgent(editProfile.userAgent || '');
        setHttpReferer(editProfile.httpReferer || '');
        setHttpOrigin(editProfile.httpOrigin || '');
        setAvatarIdx(resolveProfileAvatarIndex(editProfile, existingProfileCount));
        setShowAdvanced(
          Boolean(
            editProfile.epgUrl ||
              editProfile.userAgent ||
              editProfile.httpReferer ||
              editProfile.httpOrigin
          )
        );
      } else {
        setMode('xtream');
        setName('');
        setXtreamUrl('');
        setXtreamUser('');
        setXtreamPass('');
        setPortalUrl('');
        setMacAddr('00:1A:79:');
        setMagModel('MAG254');
        setM3uUrl('');
        setVtxCode('');
        setEpgUrl('');
        setUserAgent('');
        setHttpReferer('');
        setHttpOrigin('');
        setAvatarIdx(existingProfileCount % PROFILE_AVATARS.length);
        setShowAdvanced(false);
      }

      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, editProfile, existingProfileCount]);

  const buildCandidateProfile = (): PortalProfile | null => {
    if (mode === 'vtx-sync') return null;
    const trimmedName =
      name.trim() ||
      (mode === 'xtream'
        ? 'Xtream Codes'
        : mode === 'stalker'
          ? 'Stalker Portal'
          : m3uUrl.split(/[\\/]/).pop() || 'M3U Playlist');

    if (mode === 'xtream') {
      if (!xtreamUrl.trim() || !xtreamUser.trim() || !xtreamPass.trim()) {
        setErrorMsg(
          t('add_source_err_xtream', 'Enter Server URL, Username, and Password for Xtream Codes.')
        );
        return null;
      }
    } else if (mode === 'stalker') {
      if (!portalUrl.trim() || macAddr.trim().length < 11) {
        setErrorMsg(
          t('add_source_err_stalker', 'Enter a valid Portal URL and MAC address (00:1A:79:XX:XX:XX).')
        );
        return null;
      }
    } else if (mode === 'm3u') {
      if (!m3uUrl.trim()) {
        setErrorMsg(
          t('add_source_err_m3u', 'Enter an M3U/M3U8 playlist URL or choose a local playlist file.')
        );
        return null;
      }
    }

    return {
      id: editProfile?.id || `prof_${Date.now()}`,
      name: trimmedName,
      type: mode,
      xtreamUrl: mode === 'xtream' ? xtreamUrl.trim() : undefined,
      xtreamUser: mode === 'xtream' ? xtreamUser.trim() : undefined,
      xtreamPass: mode === 'xtream' ? xtreamPass.trim() : undefined,
      portal: mode === 'stalker' ? portalUrl.trim() : undefined,
      mac: mode === 'stalker' ? macAddr.trim().toUpperCase() : undefined,
      magModel: mode === 'stalker' ? magModel : undefined,
      m3uUrl: mode === 'm3u' ? m3uUrl.trim() : undefined,
      epgUrl: epgUrl.trim() || undefined,
      extraEpgUrls: editProfile?.extraEpgUrls,
      epgOffsetHours: editProfile?.epgOffsetHours,
      userAgent: userAgent.trim() || undefined,
      httpReferer: httpReferer.trim() || undefined,
      httpOrigin: httpOrigin.trim() || undefined,
      avatarIdx,
    };
  };

  const handleBrowseM3u = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const picked = await bridge.m3u.openFileDialog();
    if (picked) {
      setM3uUrl(picked);
      if (!name.trim()) {
        setName(picked.split(/[\\/]/).pop()?.replace(/\.m3u8?$/i, '') || 'Local Playlist');
      }
      setErrorMsg('');
    }
  };

  const handleTestConnection = async () => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setErrorMsg('');
    setStatusOk('');
    const prof = buildCandidateProfile();
    if (!prof) return;

    setTesting(true);
    try {
      if (prof.type === 'xtream') {
        const res = await bridge.xtream.authenticate(prof);
        if (!res.authenticated) {
          throw new Error('Authentication rejected by Xtream server.');
        }
        const expText = res.expDate ? ` · Exp ${res.expDate}` : '';
        const conText =
          typeof res.maxConnections === 'number'
            ? ` · ${res.activeCons ?? 0}/${res.maxConnections} conn`
            : '';
        setStatusOk(`Connected (${res.status || 'Active'}${expText}${conText})`);
      } else if (prof.type === 'stalker') {
        const res = await bridge.stalker.authenticate(prof);
        if (!res.token) {
          throw new Error('Stalker handshake did not return an auth token.');
        }
        setStatusOk(
          `Connected to Stalker portal${res.expiry ? ` · Exp ${res.expiry}` : ''}`
        );
      } else if (prof.type === 'm3u' && prof.m3uUrl) {
        const isHttp = /^https?:\/\//i.test(prof.m3uUrl);
        const parsed = await bridge.m3u.fetchAndParse({
          url: isHttp ? prof.m3uUrl : undefined,
          filePath: !isHttp ? prof.m3uUrl : undefined,
          userAgent: prof.userAgent,
          referer: prof.httpReferer,
          origin: prof.httpOrigin,
          indexAfterParse: false,
        });
        const total = parsed.live.length + parsed.vod.length + parsed.series.length;
        setStatusOk(
          `Playlist valid · ${total.toLocaleString()} items (${parsed.live.length} live, ${parsed.vod.length} movies, ${parsed.series.length} series)`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const bridge = getDesktopBridge();
    if (!bridge) return;
    setErrorMsg('');
    setStatusOk('');

    if (mode === 'vtx-sync') {
      const trimmed = vtxCode.trim();
      if (!trimmed) {
        setErrorMsg(t('add_source_err_vtx', 'Paste a valid VTX1: sync code to import.'));
        return;
      }
      setSaving(true);
      try {
        const res = await bridge.sync.importVtxCode(trimmed);
        if (!res.ok) {
          setErrorMsg(res.error || 'Could not decode VTX1: sync code.');
          return;
        }
        await onImportedVtxSync();
        onClose();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
      return;
    }

    const prof = buildCandidateProfile();
    if (!prof) return;
    setSaving(true);
    try {
      await onSaveProfile(prof);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const sourceCards: Array<{
    id: SourceTabMode;
    label: string;
    sub: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'xtream',
      label: 'Xtream Codes',
      sub: t('add_source_xtream_sub', 'URL, user & pass'),
      icon: Server,
    },
    {
      id: 'stalker',
      label: 'Stalker / MAG',
      sub: t('add_source_stalker_sub', 'Portal & MAC'),
      icon: Tv,
    },
    {
      id: 'm3u',
      label: 'M3U / M3U8',
      sub: t('add_source_m3u_sub', 'URL or local file'),
      icon: ListVideo,
    },
    ...(!editProfile
      ? [
          {
            id: 'vtx-sync' as const,
            label: 'VTX1: Sync',
            sub: t('add_source_vtx_sub', 'Import from TV'),
            icon: QrCode,
          },
        ]
      : []),
  ];

  const activeAvatar = getProfileAvatar(avatarIdx);

  return (
    <dialog
      ref={dialogRef}
      data-add-source-modal="true"
      aria-labelledby="vtx-add-source-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (!isFirstRun && e.target === dialogRef.current) onClose();
      }}
      className={
        isFirstRun
          ? 'fixed inset-0 m-0 p-4 w-screen h-screen max-w-none max-h-none border-0 rounded-none bg-[#050915]/95 backdrop-blur-2xl text-slate-100 open:flex items-center justify-center overflow-y-auto'
          : 'vtx-dialog w-[680px] max-w-[94vw] max-h-[90vh] overflow-hidden text-slate-100'
      }
    >
      {open && (
        <div
          className={
            isFirstRun
              ? 'w-full max-w-[680px] rounded-2xl border border-white/15 bg-[#0b1224]/92 shadow-[0_32px_90px_rgba(0,0,0,0.75)] overflow-hidden flex flex-col max-h-[92vh]'
              : 'flex flex-col max-h-[90vh] overflow-hidden'
          }
        >
          {/* Header */}
          <div className="px-6 pt-5 pb-4 border-b border-white/10 flex items-start justify-between gap-4 shrink-0 bg-gradient-to-b from-white/[0.04] to-transparent">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border border-white/15 shadow-lg"
                style={{ background: 'var(--accent-surface)' }}
              >
                <BrandMark size={28} showWordmark={false} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1
                    id="vtx-add-source-title"
                    className="text-lg font-bold text-white tracking-tight truncate"
                  >
                    {editProfile
                      ? t('add_source_edit_title', 'Edit Profile')
                      : isFirstRun
                        ? t('add_source_welcome_title', 'Welcome to VortixTV')
                        : t('add_source_title', 'Add IPTV Source')}
                  </h1>
                  {isFirstRun && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider text-white shrink-0"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      {t('add_source_setup_badge', 'Quick Setup')}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {isFirstRun
                    ? t(
                        'add_source_welcome_desc',
                        'Add your first IPTV source to start streaming Live TV, Movies, and Series.'
                      )
                    : t(
                        'add_source_desc',
                        'Connect an Xtream Codes, Stalker MAG, or M3U playlist — or import a VTX1: code.'
                      )}
                </p>
              </div>
            </div>

            {!isFirstRun && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer shrink-0"
                aria-label="Close add source dialog"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex-1 min-h-0 overflow-y-auto vtx-scroll p-6 space-y-5"
          >
            {/* Source Protocol Selector Cards */}
            <div
              className={`grid gap-2.5 ${
                sourceCards.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
              }`}
              role="tablist"
              aria-label="Source type"
            >
              {sourceCards.map((card) => {
                const Icon = card.icon;
                const active = mode === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-source-mode={card.id}
                    onClick={() => {
                      setMode(card.id);
                      setErrorMsg('');
                      setStatusOk('');
                    }}
                    className={`rounded-2xl border p-3 text-left transition-all cursor-pointer flex flex-col gap-2 ${
                      active
                        ? 'text-white shadow-lg'
                        : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/25 text-slate-300'
                    }`}
                    style={
                      active
                        ? {
                            background: 'var(--accent-surface)',
                            borderColor: 'var(--accent-light)',
                          }
                        : undefined
                    }
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                        active ? 'bg-white/15 text-white' : 'bg-white/[0.06] text-slate-300'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{card.label}</div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">{card.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {mode === 'vtx-sync' ? (
              <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Sparkles className="w-4 h-4" style={{ color: 'var(--accent-light)' }} />
                  <span>{t('add_source_vtx_heading', 'Import from VortixTV TV or Desktop')}</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {t(
                    'add_source_vtx_hint',
                    'Paste your VTX1: sync code below to import all profiles, favorites, and appearance settings in one click.'
                  )}
                </p>
                <textarea
                  rows={4}
                  value={vtxCode}
                  onChange={(e) => {
                    setVtxCode(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="VTX1:eyJ2ZXJzaW9uIjoyLCJwcm9maWxlcyI6W10..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                />
              </div>
            ) : (
              <>
                {/* Profile Name + Inline Avatar Picker */}
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowAvatarTray((v) => !v)}
                      title={t('add_source_choose_avatar', 'Choose profile avatar')}
                      className="relative w-12 h-12 rounded-xl overflow-hidden border-2 border-white/25 hover:border-white shrink-0 cursor-pointer transition-transform hover:scale-105"
                      style={{
                        background: `linear-gradient(135deg, ${activeAvatar.palette[0]} 0%, ${activeAvatar.palette[1]} 100%)`,
                      }}
                    >
                      <img
                        src={activeAvatar.url}
                        alt={activeAvatar.label}
                        className="w-full h-full object-cover"
                      />
                    </button>

                    <div className="flex-1 min-w-0 space-y-1">
                      <label
                        htmlFor="vtx-source-name"
                        className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                      >
                        {t('profile_name', 'Profile Name')}
                      </label>
                      <input
                        id="vtx-source-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={
                          mode === 'xtream'
                            ? 'My Xtream TV'
                            : mode === 'stalker'
                              ? 'Living Room MAG'
                              : 'My Playlist'
                        }
                        className="w-full px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                      />
                    </div>
                  </div>

                  {showAvatarTray && (
                    <div className="rounded-2xl border border-white/10 bg-black/40 p-2.5 grid grid-cols-6 sm:grid-cols-11 gap-1.5">
                      {PROFILE_AVATARS.map((av, idx) => (
                        <button
                          key={av.idx}
                          type="button"
                          onClick={() => {
                            setAvatarIdx(idx);
                            setShowAvatarTray(false);
                          }}
                          title={av.label}
                          className={`aspect-square rounded-lg overflow-hidden border-2 cursor-pointer transition-transform hover:scale-105 ${
                            avatarIdx === idx
                              ? 'border-white ring-1 ring-blue-400'
                              : 'border-white/15 opacity-80 hover:opacity-100'
                          }`}
                        >
                          <img src={av.url} alt={av.label} className="w-full h-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Protocol Credentials */}
                {mode === 'xtream' && (
                  <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {t('server_url', 'Server URL')}
                      </label>
                      <input
                        type="url"
                        value={xtreamUrl}
                        onChange={(e) => setXtreamUrl(e.target.value)}
                        placeholder="http://provider.example:8080"
                        className="w-full px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {t('username', 'Username')}
                        </label>
                        <input
                          type="text"
                          value={xtreamUser}
                          onChange={(e) => setXtreamUser(e.target.value)}
                          placeholder="username"
                          className="w-full px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {t('password', 'Password')}
                        </label>
                        <div className="relative">
                          <input
                            type={showPass ? 'text' : 'password'}
                            value={xtreamPass}
                            onChange={(e) => setXtreamPass(e.target.value)}
                            placeholder="••••••••"
                            className="w-full pl-3.5 pr-9 py-2 rounded-xl bg-black/45 border border-white/15 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                            aria-label={showPass ? 'Hide password' : 'Show password'}
                          >
                            {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {mode === 'stalker' && (
                  <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {t('portal_server_url', 'Portal Server URL')}
                      </label>
                      <input
                        type="url"
                        value={portalUrl}
                        onChange={(e) => setPortalUrl(e.target.value)}
                        placeholder="http://portal.example:80/stalker_portal/c/"
                        className="w-full px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {t('device_mac', 'Device MAC Address')}
                        </label>
                        <input
                          type="text"
                          value={macAddr}
                          onChange={(e) => setMacAddr(e.target.value)}
                          placeholder="00:1A:79:XX:XX:XX"
                          className="w-full px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 text-xs font-mono uppercase text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          MAG Model
                        </span>
                        <div className="grid grid-cols-3 gap-1 rounded-xl bg-black/45 border border-white/15 p-1">
                          {(['MAG250', 'MAG254', 'MAG322'] as MagModel[]).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setMagModel(m)}
                              className={`py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                                magModel === m ? 'text-white' : 'text-slate-400 hover:text-white'
                              }`}
                              style={magModel === m ? { background: 'var(--accent-primary)' } : undefined}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {mode === 'm3u' && (
                  <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {t('playlist_url', 'Playlist URL (M3U / M3U8)')}
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={m3uUrl}
                          onChange={(e) => setM3uUrl(e.target.value)}
                          placeholder="https://example.com/playlist.m3u8 or local path"
                          className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                        <button
                          type="button"
                          onClick={() => void handleBrowseM3u()}
                          className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>{t('add_source_browse_file', 'Browse')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Collapsible Advanced Options (EPG & Custom HTTP Headers) */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.02] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                  >
                    <span>
                      {t('add_source_advanced', 'Advanced Options (EPG URL & Custom HTTP Headers)')}
                    </span>
                    {showAdvanced ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </button>

                  {showAdvanced && (
                    <div className="px-4 pb-4 pt-1 space-y-3 border-t border-white/10">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          {t('custom_epg_url', 'Custom XMLTV EPG URL (Optional)')}
                        </label>
                        <input
                          type="url"
                          value={epgUrl}
                          onChange={(e) => setEpgUrl(e.target.value)}
                          placeholder="https://example.com/guide.xml.gz"
                          className="w-full px-3 py-1.5 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            {t('custom_ua', 'Custom User-Agent')}
                          </label>
                          <div className="flex items-center gap-1">
                            {USER_AGENT_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => setUserAgent(preset.value)}
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                                  userAgent === preset.value
                                    ? 'bg-white/20 text-white'
                                    : 'bg-white/5 hover:bg-white/15 text-slate-400'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <input
                          type="text"
                          value={userAgent}
                          onChange={(e) => setUserAgent(e.target.value)}
                          placeholder="Optional User-Agent override"
                          className="w-full px-3 py-1.5 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="url"
                          value={httpReferer}
                          onChange={(e) => setHttpReferer(e.target.value)}
                          placeholder={t('http_referer', 'HTTP Referer (Optional)')}
                          className="w-full px-3 py-1.5 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                        <input
                          type="url"
                          value={httpOrigin}
                          onChange={(e) => setHttpOrigin(e.target.value)}
                          placeholder="HTTP Origin (Optional)"
                          className="w-full px-3 py-1.5 rounded-xl bg-black/45 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-400"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Status & Validation Feedback */}
            {errorMsg && (
              <div className="flex items-start gap-2 rounded-xl bg-red-500/15 border border-red-400/35 px-3.5 py-2.5 text-xs text-red-200">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                <span>{errorMsg}</span>
              </div>
            )}
            {statusOk && (
              <div className="flex items-start gap-2 rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3.5 py-2.5 text-xs text-emerald-200">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-300" />
                <span>{statusOk}</span>
              </div>
            )}

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
              >
                {isFirstRun ? t('add_source_skip', 'Skip for now') : t('btn_cancel', 'Cancel')}
              </button>

              <div className="flex items-center gap-2">
                {mode !== 'vtx-sync' && (
                  <button
                    type="button"
                    disabled={testing || saving}
                    onClick={() => void handleTestConnection()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {testing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wifi className="w-3.5 h-3.5" />
                    )}
                    <span>{t('btn_test_connection', 'Test Connection')}</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={saving || testing}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold text-white shadow-lg disabled:opacity-50 cursor-pointer transition-opacity"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {mode === 'vtx-sync'
                      ? t('btn_sync_import', 'Import Sync Code')
                      : editProfile
                        ? t('btn_save_connect', 'Save & Connect')
                        : t('add_source_connect', 'Connect & Sync')}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </dialog>
  );
};
