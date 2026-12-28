import React from 'react';
import { FolderOpen, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { MagModel, ProviderType } from '../../shared/types/media';
import type { PortalProfile } from '../../shared/types/profile';
import {
  getProfileAvatar,
  PROFILE_AVATARS,
  resolveProfileAvatarIndex,
} from '../../assets/profileAvatars';
import {
  INPUT_CLASS,
  SELECT_CLASS,
  SettingsGroup,
  SettingsPageHeader,
} from './SettingsPrimitives';

export interface ProfileFormState {
  editingId: string;
  profName: string;
  profType: ProviderType;
  portalUrl: string;
  macAddr: string;
  magModel: MagModel;
  xtreamUrl: string;
  xtreamUser: string;
  xtreamPass: string;
  m3uUrl: string;
  epgUrlInput: string;
  userAgentInput: string;
  httpRefererInput: string;
  httpOriginInput: string;
  avatarIdxInput: number;
}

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

interface ProfilesTabProps {
  profiles: PortalProfile[];
  activeProfileId: string;
  form: ProfileFormState;
  onPatchForm: (patch: Partial<ProfileFormState>) => void;
  onResetForm: () => void;
  onLoadProfileIntoForm: (prof: PortalProfile) => void;
  onSubmitForm: (e: React.FormEvent) => Promise<void>;
  onBrowseLocalM3u: () => Promise<void>;
  onSelectProfile: (profileId: string) => void;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onSyncActiveProfile: () => Promise<void>;
  onOpenAddSource?: () => void;
  onOpenAvatarPicker: (
    target: { mode: 'form' } | { mode: 'profile'; profile: PortalProfile; fallbackIdx: number }
  ) => void;
}

export const ProfilesTab: React.FC<ProfilesTabProps> = ({
  profiles,
  activeProfileId,
  form,
  onPatchForm,
  onResetForm,
  onLoadProfileIntoForm,
  onSubmitForm,
  onBrowseLocalM3u,
  onSelectProfile,
  onDeleteProfile,
  onSyncActiveProfile,
  onOpenAddSource,
  onOpenAvatarPicker,
}) => (
  <>
    <SettingsPageHeader
      title="Profiles"
      subtitle="Manage Stalker MAG, Xtream Codes, and M3U portal accounts and profile avatars."
      badge={
        <div className="flex items-center gap-2">
          {onOpenAddSource && (
            <button
              type="button"
              onClick={onOpenAddSource}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Plus className="w-3.5 h-3.5" /> Add Source
            </button>
          )}
          {activeProfileId && (
            <button
              type="button"
              onClick={() => void onSyncActiveProfile()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Sync Active Catalog
            </button>
          )}
        </div>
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
                  onOpenAvatarPicker({
                    mode: 'profile',
                    profile: prof,
                    fallbackIdx: pIdx,
                  })
                }
                title="Change Profile Avatar"
                aria-label={`Change avatar for ${prof.name}`}
                className="group relative w-11 h-11 rounded-lg overflow-hidden border border-white/20 hover:border-white shrink-0 cursor-pointer"
              >
                <img src={profAv.url} alt={profAv.label} className="w-full h-full object-cover" />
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
                  {(prof.userAgent || prof.httpReferer || prof.httpOrigin) && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
                      Custom Headers
                    </span>
                  )}
                </div>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onOpenAvatarPicker({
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
                  onClick={() => onLoadProfileIntoForm(prof)}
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

    <SettingsGroup title={form.editingId ? 'Edit portal profile' : 'Add new portal profile'}>
      <form onSubmit={(e) => void onSubmitForm(e)} className="p-4 space-y-3">
        {form.editingId && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onResetForm}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Cancel Edit
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            value={form.profName}
            onChange={(e) => onPatchForm({ profName: e.target.value })}
            placeholder="Profile Name (e.g. Living Room)"
            className={INPUT_CLASS}
          />
          <select
            value={form.profType}
            onChange={(e) => onPatchForm({ profType: e.target.value as ProviderType })}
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

        {form.profType === 'stalker' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="url"
              value={form.portalUrl}
              onChange={(e) => onPatchForm({ portalUrl: e.target.value })}
              placeholder="http://portal.example.com/c/"
              className={`${INPUT_CLASS} sm:col-span-3`}
            />
            <input
              type="text"
              value={form.macAddr}
              onChange={(e) => onPatchForm({ macAddr: e.target.value })}
              placeholder="00:1A:79:XX:XX:XX"
              className={`${INPUT_CLASS} font-mono sm:col-span-2`}
            />
            <select
              value={form.magModel}
              onChange={(e) => onPatchForm({ magModel: e.target.value as MagModel })}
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

        {form.profType === 'xtream' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="url"
              value={form.xtreamUrl}
              onChange={(e) => onPatchForm({ xtreamUrl: e.target.value })}
              placeholder="http://xtream.example.com:8080"
              className={`${INPUT_CLASS} sm:col-span-2`}
            />
            <input
              type="text"
              value={form.xtreamUser}
              onChange={(e) => onPatchForm({ xtreamUser: e.target.value })}
              placeholder="Username"
              className={INPUT_CLASS}
            />
            <input
              type="password"
              value={form.xtreamPass}
              onChange={(e) => onPatchForm({ xtreamPass: e.target.value })}
              placeholder="Password"
              className={INPUT_CLASS}
            />
          </div>
        )}

        {form.profType === 'm3u' && (
          <div className="flex gap-2">
            <input
              type="text"
              value={form.m3uUrl}
              onChange={(e) => onPatchForm({ m3uUrl: e.target.value })}
              placeholder="https://example.com/playlist.m3u8 or local path"
              className={`${INPUT_CLASS} flex-1`}
            />
            <button
              type="button"
              onClick={() => void onBrowseLocalM3u()}
              className="px-3 py-2 rounded-xl text-xs bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Browse…
            </button>
          </div>
        )}

        <input
          type="url"
          value={form.epgUrlInput}
          onChange={(e) => onPatchForm({ epgUrlInput: e.target.value })}
          placeholder="Optional XMLTV EPG URL (.xml or .xml.gz)"
          className={`${INPUT_CLASS} w-full`}
        />

        <details
          open={Boolean(form.userAgentInput || form.httpRefererInput || form.httpOriginInput)}
          className="rounded-xl bg-black/25 border border-white/10"
        >
          <summary className="px-3 py-2.5 text-xs font-semibold text-slate-200 cursor-pointer select-none flex items-center justify-between">
            <span>Custom HTTP Headers (Optional)</span>
            <span className="text-[11px] font-normal text-slate-400">
              User-Agent · Referer · Origin
            </span>
          </summary>
          <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-white/10">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] text-slate-400">User-Agent</label>
                <div className="flex flex-wrap items-center gap-1">
                  {USER_AGENT_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onPatchForm({ userAgentInput: preset.value })}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium cursor-pointer transition-colors ${
                        form.userAgentInput === preset.value
                          ? 'bg-white/20 text-white'
                          : 'bg-white/[0.06] text-slate-400 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={form.userAgentInput}
                onChange={(e) => onPatchForm({ userAgentInput: e.target.value })}
                placeholder="Leave blank for automatic provider User-Agent"
                className={`${INPUT_CLASS} w-full font-mono text-[11px]`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="url"
                value={form.httpRefererInput}
                onChange={(e) => onPatchForm({ httpRefererInput: e.target.value })}
                placeholder="Referer (e.g. https://player.example.com/)"
                className={`${INPUT_CLASS} font-mono text-[11px]`}
              />
              <input
                type="url"
                value={form.httpOriginInput}
                onChange={(e) => onPatchForm({ httpOriginInput: e.target.value })}
                placeholder="Origin (e.g. https://player.example.com)"
                className={`${INPUT_CLASS} font-mono text-[11px]`}
              />
            </div>
          </div>
        </details>

        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-black/25 border border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => onOpenAvatarPicker({ mode: 'form' })}
              className="relative w-12 h-12 rounded-lg overflow-hidden border-2 border-white/30 hover:border-white shrink-0 cursor-pointer"
              title="Open Avatar Gallery"
            >
              <img
                src={getProfileAvatar(form.avatarIdxInput).url}
                alt={getProfileAvatar(form.avatarIdxInput).label}
                className="w-full h-full object-cover"
              />
            </button>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white">
                Profile Avatar: {getProfileAvatar(form.avatarIdxInput).label}
              </div>
              <div className="text-[11px] text-slate-400">
                {PROFILE_AVATARS.length} avatars available
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenAvatarPicker({ mode: 'form' })}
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
          {form.editingId ? 'Update Profile' : 'Save Profile'}
        </button>
      </form>
    </SettingsGroup>
  </>
);
