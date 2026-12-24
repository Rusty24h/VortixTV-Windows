import type {
  PortalProfile,
  VortixBackupPayload,
  VtxSyncImportResult,
} from '../../src/shared/types/profile';

export const VTX_SYNC_PREFIX = 'VTX1:';

const ALLOWED_STORAGE_KEY_RE =
  /^(?:cfg_|fav_|hist_|resume_|watched_|hidden_|pinned_|vortix|stalker_|m3u_|epg_|rec_|rem_|custom_|dvr_|watchlist_|keymap_|group_|ch_|profile_)/i;

const EXCLUDED_EXPORT_KEYS = new Set(['stalker_live', 'vortixtv_local_backup']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isAllowedVtxStorageKey(key: string): boolean {
  if (!key || key.length > 128 || FORBIDDEN_KEYS.has(key)) {
    return false;
  }
  return ALLOWED_STORAGE_KEY_RE.test(key);
}

export function buildVortixBackupPayload(input: {
  profiles: PortalProfile[];
  activeProfileId: string;
  theme?: string;
  uiFontSize?: string;
  uiEffectsMode?: string;
  storage?: Record<string, string>;
}): VortixBackupPayload {
  const cleanStorage: Record<string, string> = {};
  if (input.storage) {
    for (const [k, v] of Object.entries(input.storage)) {
      if (
        !k ||
        EXCLUDED_EXPORT_KEYS.has(k) ||
        k.startsWith('m3u_raw_') ||
        !isAllowedVtxStorageKey(k)
      ) {
        continue;
      }
      if (typeof v === 'string') {
        cleanStorage[k] = v;
      }
    }
  }
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    profiles: Array.isArray(input.profiles) ? input.profiles : [],
    activeProfileId: String(input.activeProfileId || ''),
    theme: String(input.theme || 'blue'),
    uiFontSize: String(input.uiFontSize || 'large'),
    uiEffectsMode: String(input.uiEffectsMode || 'full'),
    storage: cleanStorage,
  };
}

/**
 * Encodes a backup payload in exact VortixTV Tizen VTX1 format:
 * 'VTX1:' + Base64(UTF-8 JSON), byte-compatible with Tizen's btoa(unescape(encodeURIComponent(...))).
 */
export function encodeVtxSyncCode(payload: VortixBackupPayload): string {
  const jsonStr = JSON.stringify(payload);
  const b64 = Buffer.from(jsonStr, 'utf8').toString('base64');
  return `${VTX_SYNC_PREFIX}${b64}`;
}

export function decodeVtxSyncCode(codeStr: string): VortixBackupPayload | null {
  const raw = String(codeStr || '').trim();
  if (!raw) return null;

  let jsonText = '';
  if (raw.startsWith(VTX_SYNC_PREFIX)) {
    const b64Part = raw.slice(VTX_SYNC_PREFIX.length).trim();
    if (!b64Part || !/^[A-Za-z0-9+/=_-]+$/.test(b64Part)) {
      return null;
    }
    try {
      jsonText = Buffer.from(b64Part, 'base64').toString('utf8');
    } catch {
      return null;
    }
  } else if (raw.startsWith('{')) {
    jsonText = raw;
  } else {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  let obj = parsed as Record<string, unknown>;
  if (obj.backup !== undefined && !obj.storage && !obj.profiles) {
    const inner = obj.backup;
    if (typeof inner === 'string') {
      try {
        const innerParsed = JSON.parse(inner);
        if (!innerParsed || typeof innerParsed !== 'object' || Array.isArray(innerParsed)) {
          return null;
        }
        obj = innerParsed as Record<string, unknown>;
      } catch {
        return null;
      }
    } else if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      obj = inner as Record<string, unknown>;
    } else {
      return null;
    }
  }

  const sanitizedStorage: Record<string, string> = {};
  if (obj.storage && typeof obj.storage === 'object' && !Array.isArray(obj.storage)) {
    for (const [k, v] of Object.entries(obj.storage as Record<string, unknown>)) {
      if (!isAllowedVtxStorageKey(k)) continue;
      if (v !== undefined && v !== null) {
        sanitizedStorage[k] = typeof v === 'string' ? v : JSON.stringify(v);
      }
    }
  }

  let profiles: PortalProfile[] = [];
  if (Array.isArray(obj.profiles)) {
    profiles = (obj.profiles as unknown[]).filter(
      (p): p is PortalProfile =>
        Boolean(p && typeof p === 'object' && typeof (p as PortalProfile).id === 'string')
    );
  } else if (sanitizedStorage.cfg_profiles) {
    try {
      const parsedProfiles = JSON.parse(sanitizedStorage.cfg_profiles);
      if (Array.isArray(parsedProfiles)) {
        profiles = parsedProfiles.filter(
          (p): p is PortalProfile =>
            Boolean(p && typeof p === 'object' && typeof (p as PortalProfile).id === 'string')
        );
      }
    } catch {
      // ignore invalid cfg_profiles
    }
  }

  const hasContent =
    profiles.length > 0 ||
    Object.keys(sanitizedStorage).length > 0 ||
    typeof obj.theme === 'string' ||
    typeof obj.activeProfileId === 'string';

  if (!hasContent) {
    return null;
  }

  return {
    version: typeof obj.version === 'number' ? obj.version : 2,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    profiles,
    activeProfileId: String(obj.activeProfileId || sanitizedStorage.cfg_active_profile || ''),
    theme: String(obj.theme || sanitizedStorage.cfg_theme || 'blue'),
    uiFontSize: String(obj.uiFontSize || sanitizedStorage.cfg_ui_font_size || 'large'),
    uiEffectsMode: String(obj.uiEffectsMode || sanitizedStorage.cfg_ui_effects || 'full'),
    storage: sanitizedStorage,
  };
}

export function validateAndImportVtxSyncCode(codeStr: string): VtxSyncImportResult {
  const payload = decodeVtxSyncCode(codeStr);
  if (!payload) {
    return {
      ok: false,
      restoredKeys: 0,
      restoredProfiles: 0,
      error: 'Invalid or empty VTX1 sync code',
    };
  }
  return {
    ok: true,
    payload,
    restoredKeys: Object.keys(payload.storage).length,
    restoredProfiles: payload.profiles.length,
  };
}
