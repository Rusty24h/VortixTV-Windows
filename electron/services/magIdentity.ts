import type { MagModel } from '../../src/shared/types/media';
import { sanitizeHeaderValue } from './urlSafety';

export interface MagHardwareSpec {
  model: MagModel;
  stbType: MagModel;
  userAgent: string;
  xUserAgent: string;
  ver: string;
  imageVersion: string;
  hwVersion: string;
}

export const MAG_FALLBACK_UA =
  'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';

export const MAG_HARDWARE_SPECS: Record<MagModel, MagHardwareSpec> = {
  MAG250: {
    model: 'MAG250',
    stbType: 'MAG250',
    userAgent: MAG_FALLBACK_UA,
    xUserAgent: 'Model: MAG250; Link: WiFi',
    ver: 'ImageDescription: 0.2.18-r14-pub-250; PORTAL version: 5.1.0;',
    imageVersion: '218',
    hwVersion: '1.7-BD-00',
  },
  MAG254: {
    model: 'MAG254',
    stbType: 'MAG254',
    userAgent:
      'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 4 rev: 2721 Mobile Safari/533.3',
    xUserAgent: 'Model: MAG254; Link: WiFi',
    ver: 'ImageDescription: 0.2.18-r23-254; ImageDate: Wed Aug 29 10:49:53 EEST 2018; PORTAL version: 5.5.0;',
    imageVersion: '218',
    hwVersion: '2.6-IB-00',
  },
  MAG322: {
    model: 'MAG322',
    stbType: 'MAG322',
    userAgent:
      'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG322 stbapp ver: 4 rev: 2721 Mobile Safari/533.3',
    xUserAgent: 'Model: MAG322; Link: WiFi',
    ver: 'ImageDescription: 2.20.09-322; ImageDate: Tue Oct 27 14:21:00 EET 2020; PORTAL version: 5.6.2;',
    imageVersion: '220',
    hwVersion: '1.11-BD-00',
  },
};

export function normalizeMagModel(raw?: string | null): MagModel {
  const upper = String(raw || 'MAG250').trim().toUpperCase();
  if (upper === 'MAG254') return 'MAG254';
  if (upper === 'MAG322') return 'MAG322';
  return 'MAG250';
}

export function getMagHardwareSpec(model?: string | null): MagHardwareSpec {
  return MAG_HARDWARE_SPECS[normalizeMagModel(model)];
}

/**
 * Deterministic hash ported verbatim from VortixTV Tizen (01-core-state.js)
 * so MAG serial/device IDs remain identical between Tizen and Windows.
 */
export function simpleHashHex(input: string, length: number): string {
  const str = String(input || '');
  let out = '';
  let seed1 = 2166136261;
  let seed2 = 463116947;
  while (out.length < length) {
    for (let i = 0; i < str.length; i++) {
      seed1 = ((seed1 + str.charCodeAt(i)) * 16777619) % 4294967296;
      seed2 = (seed2 * 33 + str.charCodeAt(i)) % 4294967296;
    }
    const h1 = Math.abs(seed1).toString(16);
    const h2 = Math.abs(seed2).toString(16);
    out += ('00000000' + h1).slice(-8) + ('00000000' + h2).slice(-8);
    seed1 = (seed1 + 248729395) % 4294967296;
  }
  return out.slice(0, length).toUpperCase();
}

export interface MagDerivedIdentity {
  mac: string;
  model: MagModel;
  sn: string;
  device_id: string;
  device_id2: string;
  signature: string;
  spec: MagHardwareSpec;
}

export function deriveMagIdentity(mac: string, model?: string | null): MagDerivedIdentity {
  const cleanMac = String(mac || '00:1A:79:00:00:01').toUpperCase().trim();
  const normModel = normalizeMagModel(model);
  const sn = '022018' + simpleHashHex('SN:' + cleanMac, 7);
  const devId = simpleHashHex('DEVID1:' + cleanMac + ':' + sn, 64);
  const devId2 = simpleHashHex('DEVID2:' + cleanMac + ':' + sn, 64);
  const sig = simpleHashHex('SIG:' + cleanMac + ':' + sn + ':' + devId, 64);
  return {
    mac: cleanMac,
    model: normModel,
    sn,
    device_id: devId,
    device_id2: devId2,
    signature: sig,
    spec: MAG_HARDWARE_SPECS[normModel],
  };
}

export function buildPortalReferer(rawPortal: string): string {
  const clean = String(rawPortal || '').trim();
  if (!clean) return '';
  let withScheme = clean;
  if (!/^https?:\/\//i.test(withScheme)) {
    withScheme = 'http://' + withScheme;
  }
  const base = withScheme
    .replace(/\/stalker_portal\/server\/load\.php.*$/i, '/stalker_portal/c/')
    .replace(/\/server\/load\.php.*$/i, '/c/')
    .replace(/\/portal\.php.*$/i, '/c/')
    .replace(/\/+$/, '');
  if (/\/c$/i.test(base)) {
    return base + '/';
  }
  if (/\/c\/$/i.test(base)) {
    return base;
  }
  return base + '/c/';
}

export function buildMagCookieString(
  mac: string,
  timezone = 'UTC',
  extraCookie = ''
): string {
  const cleanMac = sanitizeHeaderValue(mac || '00:1A:79:00:00:01');
  const cleanTz = sanitizeHeaderValue(timezone || 'UTC');
  const base = `mac=${encodeURIComponent(cleanMac)}; stb_lang=en; timezone=${encodeURIComponent(cleanTz)}`;
  const extra = sanitizeHeaderValue(extraCookie);
  if (!extra) return base;
  return `${base}; ${extra}`;
}

export function buildMagRequestHeaders(opts: {
  mac?: string;
  model?: MagModel | string;
  timezone?: string;
  token?: string;
  portal?: string;
  referer?: string;
  origin?: string;
  userAgent?: string;
  extraCookie?: string;
}): Record<string, string> {
  const spec = getMagHardwareSpec(opts.model);
  const headers: Record<string, string> = {
    'User-Agent': sanitizeHeaderValue(opts.userAgent) || spec.userAgent,
    'X-User-Agent': spec.xUserAgent,
    Accept: '*/*',
  };
  if (opts.mac) {
    headers.Cookie = buildMagCookieString(opts.mac, opts.timezone, opts.extraCookie);
  } else if (opts.extraCookie) {
    headers.Cookie = sanitizeHeaderValue(opts.extraCookie);
  }
  const ref = sanitizeHeaderValue(opts.referer) || (opts.portal ? buildPortalReferer(opts.portal) : '');
  if (ref) {
    headers.Referer = ref;
  }
  const cleanOrigin = sanitizeHeaderValue(opts.origin);
  if (cleanOrigin) {
    headers.Origin = cleanOrigin;
  }
  const cleanToken = sanitizeHeaderValue(opts.token);
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}
