import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import type {
  CatalogCategory,
  CatalogItem,
  ChannelLink,
  DrmMeta,
  DrmType,
  M3uParseResult,
  SeriesEpisode,
  StreamHeaders,
} from '../../src/shared/types/media';
import { MAG_FALLBACK_UA } from './magIdentity';
import {
  isCrossOrigin,
  resolveSafeTarget,
  sanitizeHeaders,
  sanitizeHeaderValue,
  stripSensitiveHeadersForCrossOrigin,
} from './urlSafety';

const AUTH_COOKIE_NAMES = new Set(['__hdnea__', 'hdnea', 'hdntl', 'hdnts']);
const M3U_UA_FALLBACKS = [
  MAG_FALLBACK_UA,
  'VLC/3.0.20 LibVLC/3.0.20',
  'OTT Navigator/1.7.1.5 (Linux; Android 11)',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];

const KNOWN_PIPE_HEADER_RE =
  /^(?:http-)?(?:user-agent|referer|referrer|origin|cookie|authorization|accept|accept-language|content-type|soapaction|drmscheme|drmlicense|x-[a-z0-9_-]+|edge-[a-z0-9_-]+|sec-[a-z0-9_-]+)\s*[:=]/i;

export function normalizeHexStr(s: string): string {
  return String(s || '').replace(/-/g, '').toLowerCase();
}

export function isHexKeyStr(s: string): boolean {
  return /^[a-f0-9]+$/.test(s) && s.length >= 16 && s.length % 2 === 0;
}

export function base64UrlToHexStr(b64Url: string): string {
  let padded = String(b64Url || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!padded) return '';
  while (padded.length % 4 !== 0) {
    padded += '=';
  }
  try {
    const buf = Buffer.from(padded, 'base64');
    return buf.toString('hex').toLowerCase();
  } catch {
    return '';
  }
}

export function hexStrToBase64Url(hexStr: string): string {
  const clean = normalizeHexStr(hexStr);
  if (!isHexKeyStr(clean)) return '';
  return Buffer.from(clean, 'hex')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function coerceClearKeyTokenToHex(rawToken: string): string {
  const clean = String(rawToken || '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return '';
  const asHex = normalizeHexStr(clean);
  if (isHexKeyStr(asHex)) {
    return asHex;
  }
  if (/^[A-Za-z0-9+/_-]{16,44}={0,2}$/.test(clean)) {
    const decodedHex = base64UrlToHexStr(clean);
    if (isHexKeyStr(decodedHex) && decodedHex.length === 32) {
      return decodedHex;
    }
  }
  return '';
}

export function normalizeM3uDrmType(rawType: string): DrmType {
  const low = String(rawType || '').trim().toLowerCase();
  if (!low) return '';
  if (low.includes('widevine') || low.includes('com.widevine.alpha')) return 'widevine';
  if (low.includes('playready') || low.includes('com.microsoft.playready')) return 'playready';
  if (low.includes('clearkey') || low.includes('org.w3.clearkey') || low.includes('clear_key')) {
    return 'clearkey';
  }
  return '';
}

function splitHeaderPairsPreservingValues(rawHeaderPart: string): string[] {
  const str = String(rawHeaderPart || '').trim();
  if (!str) return [];
  const pairs: string[] = [];
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '&') {
      const rest = str.slice(i + 1).trimStart();
      if (KNOWN_PIPE_HEADER_RE.test(rest)) {
        pairs.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
  }
  const tail = str.slice(start).trim();
  if (tail) pairs.push(tail);
  return pairs.filter(Boolean);
}

function decodePipeHeaderValue(hKey: string, rawVal: string): string {
  const val = String(rawVal || '').trim();
  if (!val) return '';
  const lowK = String(hKey || '').toLowerCase();
  const preservePlus =
    lowK === 'cookie' ||
    lowK === 'http-cookie' ||
    lowK === 'authorization' ||
    lowK === 'drmlicense' ||
    lowK.startsWith('x-');
  try {
    if (val.includes('%')) {
      return decodeURIComponent(preservePlus ? val : val.replace(/\+/g, '%20'));
    }
    if (!preservePlus && lowK === 'user-agent' && val.includes('+') && !val.includes(' ')) {
      return val.replace(/\+/g, ' ');
    }
  } catch {
    // keep raw value
  }
  return val;
}

export interface ParsedPipeUrl {
  url: string;
  headers: StreamHeaders;
  userAgent: string;
  inlineDrmScheme: DrmType;
  inlineDrmLicense: string;
}

export function splitM3uPipeHeaders(rawUrlLine: string): ParsedPipeUrl {
  const str = String(rawUrlLine || '').trim();
  let pipeIdx = str.indexOf('|');
  let delimLen = 1;

  if (str.includes('%')) {
    const lowStr = str.toLowerCase();
    let searchFrom = 0;
    while (searchFrom < lowStr.length) {
      const candEnc = lowStr.indexOf('%7c', searchFrom);
      if (candEnc === -1) break;
      const afterEnc = str.slice(candEnc + 3).trim();
      if (KNOWN_PIPE_HEADER_RE.test(afterEnc)) {
        if (pipeIdx === -1 || candEnc < pipeIdx) {
          pipeIdx = candEnc;
          delimLen = 3;
        }
        break;
      }
      searchFrom = candEnc + 3;
    }
  }

  if (pipeIdx === -1) {
    return { url: str, headers: {}, userAgent: '', inlineDrmScheme: '', inlineDrmLicense: '' };
  }

  let cleanUrl = str.slice(0, pipeIdx).trim();
  if (cleanUrl.endsWith('?')) {
    cleanUrl = cleanUrl.slice(0, -1);
  }
  const rawHeaderPart = str.slice(pipeIdx + delimLen).trim();
  const headers: StreamHeaders = {};
  let userAgent = '';
  let inlineDrmScheme: DrmType = '';
  let inlineDrmLicense = '';
  const edgeParams: string[] = [];

  if (rawHeaderPart) {
    for (const kv of splitHeaderPairsPreservingValues(rawHeaderPart)) {
      let eqIdx = kv.indexOf('=');
      if (eqIdx === -1) eqIdx = kv.indexOf(':');
      if (eqIdx <= 0) continue;
      const hKey = kv.slice(0, eqIdx).trim();
      const hVal = sanitizeHeaderValue(decodePipeHeaderValue(hKey, kv.slice(eqIdx + 1)));
      if (!hKey || !hVal) continue;

      if (/^drmscheme$/i.test(hKey)) {
        inlineDrmScheme = normalizeM3uDrmType(hVal);
        continue;
      }
      if (/^drmlicense$/i.test(hKey)) {
        inlineDrmLicense = hVal;
        continue;
      }
      if (hKey.toLowerCase().startsWith('edge-')) {
        edgeParams.push(`${hKey}=${hVal}`);
        continue;
      }
      const lowKey = hKey.toLowerCase();
      let canonicalKey = hKey;
      if (lowKey === 'http-user-agent' || lowKey === 'user-agent') {
        canonicalKey = 'User-Agent';
        userAgent = hVal;
      } else if (
        lowKey === 'http-referrer' ||
        lowKey === 'http-referer' ||
        lowKey === 'referrer' ||
        lowKey === 'referer'
      ) {
        canonicalKey = 'Referer';
      } else if (lowKey === 'http-origin' || lowKey === 'origin') {
        canonicalKey = 'Origin';
      } else if (lowKey === 'http-cookie' || lowKey === 'cookie') {
        canonicalKey = 'Cookie';
      }
      headers[canonicalKey] = hVal;
    }
  }

  if (edgeParams.length > 0) {
    cleanUrl += (cleanUrl.includes('?') ? '&' : '?') + edgeParams.join('&');
  }

  return {
    url: cleanUrl,
    headers: sanitizeHeaders(headers),
    userAgent,
    inlineDrmScheme,
    inlineDrmLicense,
  };
}

function extractAuthQueryFromHeaders(customHeaders?: StreamHeaders): string {
  if (!customHeaders) return '';
  let cookie = '';
  for (const [k, v] of Object.entries(customHeaders)) {
    if (k.toLowerCase() === 'cookie' && v) {
      cookie = v;
      break;
    }
  }
  if (!cookie) return '';
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    const low = name.toLowerCase();
    if (AUTH_COOKIE_NAMES.has(low) && val && !seen.has(low)) {
      seen.add(low);
      out.push(`${name}=${val}`);
    }
  }
  return out.join('&');
}

interface PendingDrmState {
  drmType: DrmType;
  drmLicenseUrl: string;
  drmCustomData: string;
  drmServerCert: string;
  clearKeyPair: string;
  clearKeyJwk: string;
  clearKeys: Record<string, string>;
  streamHeaders: StreamHeaders;
  drmHeaders: StreamHeaders;
  userAgent: string;
  manifestType: 'mpd' | 'hls' | '';
}

function createEmptyDrmState(): PendingDrmState {
  return {
    drmType: '',
    drmLicenseUrl: '',
    drmCustomData: '',
    drmServerCert: '',
    clearKeyPair: '',
    clearKeyJwk: '',
    clearKeys: {},
    streamHeaders: {},
    drmHeaders: {},
    userAgent: '',
    manifestType: '',
  };
}

export function parseKodiLicenseKeySpec(
  rawSpec: string,
  currentDrmType: DrmType,
  drmState: PendingDrmState
): void {
  let spec = String(rawSpec || '').trim();
  if (!spec) return;
  if (
    (spec.startsWith('"') && spec.endsWith('"')) ||
    (spec.startsWith("'") && spec.endsWith("'"))
  ) {
    const unquoted = spec.slice(1, -1).trim();
    if (unquoted.startsWith('{')) spec = unquoted;
  }

  // 1. JSON / JWK / unquoted Kodi dict / wrapped payload
  if (spec.startsWith('{')) {
    let parsedObj: Record<string, unknown> = {};
    try {
      parsedObj = JSON.parse(spec) as Record<string, unknown>;
    } catch {
      const inner = spec.replace(/^\{/, '').replace(/\}$/, '');
      for (const seg of inner.split(',')) {
        const ci = seg.indexOf(':');
        if (ci <= 0) continue;
        const uk = seg.slice(0, ci).trim().replace(/^["']|["']$/g, '');
        const uv = seg.slice(ci + 1).trim().replace(/^["']|["']$/g, '');
        if (uk && uv) parsedObj[uk] = uv;
      }
    }

    let jwkList: Array<Record<string, unknown>> | null = null;
    let mapSource: Record<string, unknown> | null = null;

    if (Array.isArray(parsedObj.keys)) {
      jwkList = parsedObj.keys as Array<Record<string, unknown>>;
    } else if (parsedObj.kid && parsedObj.k) {
      jwkList = [parsedObj];
    } else {
      for (const wrapper of ['base64', 'data', 'clearkey', 'clearKey', 'result', 'response', 'hex']) {
        const cand = parsedObj[wrapper];
        if (cand && typeof cand === 'object') {
          if (Array.isArray((cand as Record<string, unknown>).keys)) {
            jwkList = (cand as Record<string, unknown>).keys as Array<Record<string, unknown>>;
            break;
          }
          if (!mapSource && !Array.isArray(cand)) {
            mapSource = cand as Record<string, unknown>;
          }
        }
      }
      if (!jwkList && !mapSource) {
        mapSource = parsedObj;
      }
    }

    if (jwkList && jwkList.length > 0) {
      drmState.clearKeyJwk = spec;
      for (const entry of jwkList) {
        if (!entry?.kid || !entry?.k) continue;
        const jKid = coerceClearKeyTokenToHex(String(entry.kid));
        const jKey = coerceClearKeyTokenToHex(String(entry.k));
        if (jKid && jKey) {
          drmState.clearKeys[jKid] = jKey;
          if (!drmState.clearKeyPair) drmState.clearKeyPair = `${jKid}:${jKey}`;
        }
      }
      if (Object.keys(drmState.clearKeys).length > 0) {
        if (!drmState.drmType) drmState.drmType = 'clearkey';
        return;
      }
    }

    if (mapSource) {
      let matched = 0;
      for (const [rawK, rawV] of Object.entries(mapSource)) {
        const cKid = coerceClearKeyTokenToHex(rawK);
        const cVal = coerceClearKeyTokenToHex(String(rawV ?? ''));
        if (cKid && cVal) {
          drmState.clearKeys[cKid] = cVal;
          if (!drmState.clearKeyPair) drmState.clearKeyPair = `${cKid}:${cVal}`;
          matched++;
        }
      }
      if (matched > 0) {
        if (!drmState.drmType) drmState.drmType = 'clearkey';
        return;
      }
    }
  }

  // 2. Single or multi-pair KID:KEY (hex, UUID, or base64url)
  if (!/^https?:\/\//i.test(spec) && spec.includes(':')) {
    let parsedPairs = 0;
    for (const seg of spec.split(/[,;\s]+/)) {
      const colonIdx = seg.indexOf(':');
      if (colonIdx <= 0) continue;
      const sKid = coerceClearKeyTokenToHex(seg.slice(0, colonIdx));
      const sKey = coerceClearKeyTokenToHex(seg.slice(colonIdx + 1));
      if (sKid && sKey) {
        drmState.clearKeys[sKid] = sKey;
        if (!drmState.clearKeyPair) drmState.clearKeyPair = `${sKid}:${sKey}`;
        parsedPairs++;
      }
    }
    if (parsedPairs > 0) {
      if (!drmState.drmType) drmState.drmType = 'clearkey';
      return;
    }
  }

  // 3. License URL: https://lic.example.com|Header=Val&...|CustomData|ResponseFilter
  const parts = spec.split('|');
  const licUrl = String(parts[0] || '').trim();
  if (/^https?:\/\//i.test(licUrl)) {
    drmState.drmLicenseUrl = licUrl;
    if (!drmState.drmType) {
      drmState.drmType =
        normalizeM3uDrmType(currentDrmType) ||
        (/playready/i.test(licUrl)
          ? 'playready'
          : /clearkey/i.test(licUrl)
            ? 'clearkey'
            : 'widevine');
    }
  }
  if (parts[1]) {
    for (const pair of splitHeaderPairsPreservingValues(parts[1])) {
      let eq = pair.indexOf('=');
      if (eq === -1) eq = pair.indexOf(':');
      if (eq <= 0) continue;
      const k = pair.slice(0, eq).trim();
      const v = sanitizeHeaderValue(decodePipeHeaderValue(k, pair.slice(eq + 1)));
      if (k && v) drmState.drmHeaders[k] = v;
    }
  }
  if (parts[2]) {
    const bodySpec = parts[2].trim();
    if (bodySpec && !/^[rRbB](?:\{SSM\})?$/.test(bodySpec)) {
      drmState.drmCustomData = bodySpec;
    }
  }
}

export function normalizeClearKeyLicenseJson(rawText: string): string | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  if (!trimmed.startsWith('{')) {
    if (trimmed.includes(':') && !trimmed.includes('<') && trimmed.length <= 4096) {
      const keys: Array<{ kty: 'oct'; k: string; kid: string }> = [];
      for (const seg of trimmed.split(/[\r\n,;]+/)) {
        const col = seg.indexOf(':');
        if (col <= 0) continue;
        const kid = coerceClearKeyTokenToHex(seg.slice(0, col));
        const key = coerceClearKeyTokenToHex(seg.slice(col + 1));
        if (kid && key) {
          keys.push({ kty: 'oct', k: hexStrToBase64Url(key), kid: hexStrToBase64Url(kid) });
        }
      }
      if (keys.length > 0) {
        return JSON.stringify({ keys, type: 'temporary' });
      }
    }
    return null;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  let rawKeysArr: Array<Record<string, unknown>> | null = null;
  let mapCandidate: Record<string, unknown> | null = null;
  let licenseType = 'temporary';

  if (Array.isArray(parsed.keys)) {
    rawKeysArr = parsed.keys as Array<Record<string, unknown>>;
    if (typeof parsed.type === 'string' && parsed.type) licenseType = parsed.type;
  } else {
    for (const w of ['base64', 'data', 'clearkey', 'clearKey', 'result', 'response', 'hex']) {
      const cand = parsed[w];
      if (cand && typeof cand === 'object') {
        if (Array.isArray((cand as Record<string, unknown>).keys)) {
          rawKeysArr = (cand as Record<string, unknown>).keys as Array<Record<string, unknown>>;
          const t = (cand as Record<string, unknown>).type;
          if (typeof t === 'string' && t) licenseType = t;
          break;
        }
        if (!mapCandidate && !Array.isArray(cand)) {
          mapCandidate = cand as Record<string, unknown>;
        }
      }
    }
    if (!rawKeysArr && !mapCandidate) {
      mapCandidate = parsed;
    }
  }

  const normalizedKeys: Array<{ kty: 'oct'; k: string; kid: string }> = [];
  if (rawKeysArr) {
    for (const entry of rawKeysArr) {
      const hKid = coerceClearKeyTokenToHex(String(entry?.kid ?? ''));
      const hKey = coerceClearKeyTokenToHex(String(entry?.k ?? ''));
      if (hKid && hKey) {
        normalizedKeys.push({
          kty: 'oct',
          k: hexStrToBase64Url(hKey),
          kid: hexStrToBase64Url(hKid),
        });
      }
    }
  } else if (mapCandidate) {
    for (const [k, v] of Object.entries(mapCandidate)) {
      const hKid = coerceClearKeyTokenToHex(k);
      const hKey = coerceClearKeyTokenToHex(String(v ?? ''));
      if (hKid && hKey) {
        normalizedKeys.push({
          kty: 'oct',
          k: hexStrToBase64Url(hKey),
          kid: hexStrToBase64Url(hKid),
        });
      }
    }
  }

  if (normalizedKeys.length === 0) return null;
  return JSON.stringify({ keys: normalizedKeys, type: licenseType });
}

export function extractClearKeyMapFromLicenseText(rawText: string): {
  keys: Record<string, string> | null;
  isDummy: boolean;
} {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { keys: null, isDummy: false };
  const normalized = normalizeClearKeyLicenseJson(trimmed);
  if (normalized) {
    const parsed = JSON.parse(normalized) as { keys: Array<{ kid: string; k: string }> };
    const map: Record<string, string> = {};
    for (const entry of parsed.keys) {
      const kid = coerceClearKeyTokenToHex(entry.kid);
      const key = coerceClearKeyTokenToHex(entry.k);
      if (kid && key) map[kid] = key;
    }
    if (Object.keys(map).length > 0) {
      return { keys: map, isDummy: false };
    }
  }

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      let arr = Array.isArray(obj.keys) ? (obj.keys as Array<Record<string, unknown>>) : null;
      if (!arr) {
        for (const w of ['base64', 'data', 'clearkey', 'clearKey', 'result', 'response', 'hex']) {
          const cand = obj[w] as Record<string, unknown> | undefined;
          if (cand && Array.isArray(cand.keys)) {
            arr = cand.keys as Array<Record<string, unknown>>;
            break;
          }
        }
      }
      if (arr) {
        const isDummy = arr.some((e) => {
          const kid = String(e?.kid ?? '').trim();
          const k = String(e?.k ?? '').trim();
          return (
            (kid.length > 0 && kid.length < 16) ||
            (k.length > 0 && k.length < 16) ||
            /^A+$/i.test(kid) ||
            /^0+$/.test(kid)
          );
        });
        if (isDummy) return { keys: null, isDummy: true };
      }
    } catch {
      // ignore
    }
  }

  return { keys: null, isDummy: false };
}

function parseExtInfAttributes(line: string): { attrs: Record<string, string>; title: string } {
  const attrs: Record<string, string> = {};
  let inQuote = false;
  let commaIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ',' && !inQuote) {
      commaIdx = i;
      break;
    }
  }
  const attrPart = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
  const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';

  const attrRe = /([A-Za-z0-9_.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrPart)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = val.trim();
  }
  return { attrs, title };
}

function finalizeDrmMeta(state: PendingDrmState, pipeInfo: ParsedPipeUrl): DrmMeta | undefined {
  const working: PendingDrmState = {
    ...state,
    clearKeys: { ...state.clearKeys },
    streamHeaders: { ...state.streamHeaders, ...pipeInfo.headers },
    drmHeaders: { ...state.drmHeaders },
    userAgent: pipeInfo.userAgent || state.userAgent,
  };

  if (pipeInfo.inlineDrmScheme && !working.drmType) {
    working.drmType = pipeInfo.inlineDrmScheme;
  }
  if (pipeInfo.inlineDrmLicense) {
    parseKodiLicenseKeySpec(pipeInfo.inlineDrmLicense, working.drmType, working);
  }

  const authQuery = extractAuthQueryFromHeaders(working.streamHeaders);
  const hasClearKeys = Object.keys(working.clearKeys).length > 0;
  const hasStreamHeaders = Object.keys(working.streamHeaders).length > 0;
  const hasDrmHeaders = Object.keys(working.drmHeaders).length > 0;

  if (
    !working.drmType &&
    !working.drmLicenseUrl &&
    !hasClearKeys &&
    !hasStreamHeaders &&
    !hasDrmHeaders &&
    !working.userAgent &&
    !working.manifestType &&
    !authQuery
  ) {
    return undefined;
  }

  return {
    drmType: working.drmType,
    drmLicenseUrl: working.drmLicenseUrl || undefined,
    drmCustomData: working.drmCustomData || undefined,
    drmServerCert: working.drmServerCert || undefined,
    clearKeyPair: working.clearKeyPair || undefined,
    clearKeyJwk: working.clearKeyJwk || undefined,
    clearKeys: hasClearKeys ? working.clearKeys : undefined,
    streamHeaders: hasStreamHeaders ? working.streamHeaders : undefined,
    drmHeaders: hasDrmHeaders ? working.drmHeaders : undefined,
    userAgent: working.userAgent || undefined,
    authQuery: authQuery || undefined,
    manifestType: working.manifestType || undefined,
  };
}

const MAX_RAW_EPG_URLS_COLLECTED = 200;
const MAX_SELECTED_EPG_URLS = 16;

function extractEpgUrlsFromExtM3u(line: string, out: Set<string>): void {
  const re = /\b(?:url-tvg|x-tvg-url|tvg-url|epg-url|url-epg|x-epg-url)\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const raw = m[1] || m[2] || m[3] || '';
    for (const part of raw.split(/[\s,;]+/)) {
      const trimmed = part.trim();
      if (/^https?:\/\//i.test(trimmed) && out.size < MAX_RAW_EPG_URLS_COLLECTED) {
        out.add(trimmed);
      }
    }
  }
}

/**
 * Selects the highest-value XMLTV EPG URLs when a mega-playlist header lists dozens or hundreds
 * of regional feeds (e.g. Free-TV/IPTV's ~100 epgshare01 feeds). Prioritizes:
 *   1. All-sources / global feeds (e.g. `ALL_SOURCES`),
 *   2. Regional feeds matching the playlist's most-populated `tvg-country` / `tvg-id` suffixes,
 *   3. Remaining feeds up to `maxCount`.
 */
export function selectPrioritizedEpgUrls(
  allUrls: string[],
  channels: Array<{ epgChannelId?: string; country?: string; categoryName?: string }>,
  maxCount = MAX_SELECTED_EPG_URLS
): string[] {
  const unique = Array.from(new Set(allUrls.map((u) => String(u || '').trim()).filter(Boolean)));
  if (unique.length <= 1) return unique;

  const countryCounts = new Map<string, number>();
  const bumpCountry = (code: string) => {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(c)) return;
    countryCounts.set(c, (countryCounts.get(c) || 0) + 1);
    if (c === 'GB') countryCounts.set('UK', (countryCounts.get('UK') || 0) + 1);
    if (c === 'UK') countryCounts.set('GB', (countryCounts.get('GB') || 0) + 1);
  };

  for (const ch of channels) {
    if (ch.country) {
      for (const part of ch.country.split(/[\s,;/]+/)) {
        bumpCountry(part);
      }
    }
    if (ch.epgChannelId) {
      const suffixMatch = ch.epgChannelId.match(/\.([A-Za-z]{2})(?:$|@)/);
      if (suffixMatch) bumpCountry(suffixMatch[1]);
    }
  }

  const scored = unique.map((url, idx) => {
    const filePart = url.split('/').pop()?.split('?')[0] || url;
    const upper = filePart.toUpperCase();
    let score = 0;

    if (/ALL[_-]?SOURCES|GLOBAL|WORLDWIDE/i.test(upper)) {
      score += 100_000;
    }

    // Match regional tokens like `_US1.xml.gz`, `_UK1.xml.gz`, `/us.xml`, `epg_de.xml.gz`, `US_LOCALS`
    const tokens = upper.match(/(?:^|[^A-Z])([A-Z]{2})(?:[0-9]|[^A-Z]|$)/g) || [];
    let bestCountryHits = 0;
    for (const rawTok of tokens) {
      const m = rawTok.match(/[A-Z]{2}/);
      if (!m) continue;
      const cc = m[0];
      const hits = countryCounts.get(cc) || 0;
      if (hits > bestCountryHits) bestCountryHits = hits;
    }
    score += bestCountryHits * 10;

    // Slight preference for primary country feeds (`US1`, `UK1`, `DE1`) over niche/dummy sub-feeds
    if (/DUMMY/i.test(upper)) {
      score -= 50_000;
    } else if (/_[A-Z]{2}1\.XML/i.test(upper)) {
      score += 5;
    }

    return { url, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, maxCount).map((s) => s.url);
}

export function detectDirectHlsManifest(rawText: string): boolean {
  const head = String(rawText || '').slice(0, 8192);
  if (/#EXTINF:-1\b/i.test(head) || /\btvg-(?:id|name|logo)\s*=/i.test(head) || /\bgroup-title\s*=/i.test(head)) {
    return false;
  }
  return /#EXT-X-STREAM-INF:|#EXT-X-TARGETDURATION:|#EXT-X-MEDIA-SEQUENCE:/i.test(head);
}

export function parseM3uPlaylist(rawText: string, sourceBaseUrl?: string): M3uParseResult {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const epgUrlSet = new Set<string>();

  if (detectDirectHlsManifest(text)) {
    const liveItem: CatalogItem = {
      id: 'm3u_hls_auto',
      kind: 'live',
      name: 'Auto ABR Stream',
      categoryId: 'hls_streams',
      categoryName: 'HLS Streams',
      cmd: sourceBaseUrl || '',
      drmMeta: { drmType: '', manifestType: 'hls' },
    };
    return {
      categories: [{ id: 'hls_streams', name: 'HLS Streams', kind: 'live', count: 1 }],
      live: sourceBaseUrl ? [liveItem] : [],
      vod: [],
      series: [],
      epgUrls: [],
      isDirectHlsManifest: true,
    };
  }

  const lines = text.split(/\r?\n/);
  const live: CatalogItem[] = [];
  const vod: CatalogItem[] = [];
  const seriesMap = new Map<string, CatalogItem>();
  const liveDedupMap = new Map<string, CatalogItem>();
  const categoryMap = new Map<string, CatalogCategory>();
  const epgRankHints: Array<{ epgChannelId?: string; country?: string; categoryName?: string }> = [];

  let currentExtGrp = '';
  let pendingAttrs: Record<string, string> | null = null;
  let pendingTitle = '';
  let pendingDrm = createEmptyDrmState();

  const ensureCategory = (name: string, kind: 'live' | 'vod' | 'series'): string => {
    const clean = name.trim() || 'Uncategorized';
    const catKey = `${kind}:${clean.toLowerCase()}`;
    let cat = categoryMap.get(catKey);
    if (!cat) {
      cat = {
        id: `m3u_${kind}_${categoryMap.size + 1}`,
        name: clean,
        kind,
        count: 0,
      };
      categoryMap.set(catKey, cat);
    }
    cat.count = (cat.count || 0) + 1;
    return cat.id;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      extractEpgUrlsFromExtM3u(line, epgUrlSet);
      currentExtGrp = '';
      pendingDrm = createEmptyDrmState();
      continue;
    }

    if (/^#EXT-X-TVG-URL:/i.test(line)) {
      const val = line.slice(line.indexOf(':') + 1).trim();
      for (const u of val.split(/[\s,;]+/)) {
        if (/^https?:\/\//i.test(u) && epgUrlSet.size < MAX_RAW_EPG_URLS_COLLECTED) epgUrlSet.add(u);
      }
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      currentExtGrp = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const parsed = parseExtInfAttributes(line.slice(8));
      pendingAttrs = parsed.attrs;
      pendingTitle = parsed.title;

      // Inline DRM & header attributes inside #EXTINF
      const inlineDrmType =
        parsed.attrs['drm-type'] ||
        parsed.attrs['license-type'] ||
        parsed.attrs['inputstream.adaptive.license_type'];
      if (inlineDrmType) {
        pendingDrm.drmType = normalizeM3uDrmType(inlineDrmType);
      }
      const inlineLicKey =
        parsed.attrs['license-key'] ||
        parsed.attrs['drm-license-url'] ||
        parsed.attrs['clearkey'] ||
        parsed.attrs['inputstream.adaptive.license_key'];
      if (inlineLicKey) {
        parseKodiLicenseKeySpec(inlineLicKey, pendingDrm.drmType, pendingDrm);
      }
      const inlineUa = parsed.attrs['http-user-agent'] || parsed.attrs['user-agent'];
      if (inlineUa) {
        pendingDrm.userAgent = sanitizeHeaderValue(inlineUa);
        pendingDrm.streamHeaders['User-Agent'] = pendingDrm.userAgent;
      }
      const inlineRef = parsed.attrs['http-referrer'] || parsed.attrs['http-referer'];
      if (inlineRef) {
        pendingDrm.streamHeaders.Referer = sanitizeHeaderValue(inlineRef);
      }
      continue;
    }

    if (line.startsWith('#KODIPROP:')) {
      const body = line.slice(10).trim();
      const eq = body.indexOf('=');
      if (eq > 0) {
        const k = body.slice(0, eq).trim().toLowerCase();
        const v = body.slice(eq + 1).trim();
        if (k.endsWith('manifest_type')) {
          if (/mpd|dash/i.test(v)) pendingDrm.manifestType = 'mpd';
          else if (/hls|m3u8|mpegurl/i.test(v)) pendingDrm.manifestType = 'hls';
        } else if (k.endsWith('license_type')) {
          pendingDrm.drmType = normalizeM3uDrmType(v);
        } else if (k.endsWith('drm_legacy')) {
          const pipe = v.indexOf('|');
          if (pipe > 0) {
            pendingDrm.drmType = normalizeM3uDrmType(v.slice(0, pipe));
            parseKodiLicenseKeySpec(v.slice(pipe + 1), pendingDrm.drmType, pendingDrm);
          }
        } else if (k.endsWith('license_key')) {
          parseKodiLicenseKeySpec(v, pendingDrm.drmType, pendingDrm);
        } else if (k.endsWith('stream_headers') || k.endsWith('manifest_headers')) {
          const parsedH = splitM3uPipeHeaders(`http://h|${v}`);
          Object.assign(pendingDrm.streamHeaders, parsedH.headers);
          if (parsedH.userAgent) pendingDrm.userAgent = parsedH.userAgent;
        } else if (k.endsWith('license_headers')) {
          const parsedH = splitM3uPipeHeaders(`http://h|${v}`);
          Object.assign(pendingDrm.drmHeaders, parsedH.headers);
        } else if (k.endsWith('server_certificate')) {
          pendingDrm.drmServerCert = v;
        } else if (k.endsWith('license_data')) {
          pendingDrm.drmCustomData = v;
        } else if (k === 'http-user-agent' || k === 'user-agent') {
          pendingDrm.userAgent = sanitizeHeaderValue(v);
          pendingDrm.streamHeaders['User-Agent'] = pendingDrm.userAgent;
        } else if (k === 'http-referrer' || k === 'http-referer' || k === 'referer') {
          pendingDrm.streamHeaders.Referer = sanitizeHeaderValue(v);
        } else if (k === 'http-origin' || k === 'origin') {
          pendingDrm.streamHeaders.Origin = sanitizeHeaderValue(v);
        } else if (k === 'http-cookie' || k === 'cookie') {
          pendingDrm.streamHeaders.Cookie = sanitizeHeaderValue(v);
        }
      }
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const body = line.slice(11).trim();
      const eq = body.indexOf('=');
      if (eq > 0) {
        const k = body.slice(0, eq).trim().toLowerCase();
        const v = sanitizeHeaderValue(body.slice(eq + 1).trim());
        if (k === 'http-user-agent' || k === 'user-agent') {
          pendingDrm.userAgent = v;
          pendingDrm.streamHeaders['User-Agent'] = v;
        } else if (k === 'http-referrer' || k === 'http-referer' || k === 'referer') {
          pendingDrm.streamHeaders.Referer = v;
        } else if (k === 'http-origin' || k === 'origin') {
          pendingDrm.streamHeaders.Origin = v;
        } else if (k === 'http-cookie' || k === 'cookie') {
          pendingDrm.streamHeaders.Cookie = v;
        } else if (k === 'http-authorization' || k === 'authorization') {
          pendingDrm.streamHeaders.Authorization = v;
        } else if (k === 'http-extra-headers') {
          for (const pair of v.split(/[;\n]+/)) {
            const col = pair.indexOf(':');
            if (col > 0) {
              const hk = pair.slice(0, col).trim();
              const hv = sanitizeHeaderValue(pair.slice(col + 1));
              if (hk && hv) pendingDrm.streamHeaders[hk] = hv;
            }
          }
        }
      }
      continue;
    }

    if (line.startsWith('#EXTHTTP:')) {
      const rawJson = line.slice(9).trim();
      try {
        const parsedObj = JSON.parse(rawJson) as Record<string, unknown>;
        const clean = sanitizeHeaders(parsedObj);
        Object.assign(pendingDrm.streamHeaders, clean);
        Object.assign(pendingDrm.drmHeaders, clean);
        if (clean['User-Agent']) pendingDrm.userAgent = clean['User-Agent'];
      } catch {
        // ignore malformed EXTHTTP
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    // Stream URL line
    const pipeInfo = splitM3uPipeHeaders(line);
    let finalUrl = pipeInfo.url;
    if (sourceBaseUrl && !/^[a-z][a-z0-9+.-]*:\/\//i.test(finalUrl)) {
      try {
        finalUrl = new URL(finalUrl, sourceBaseUrl).toString();
      } catch {
        // keep relative
      }
    }

    const attrs = pendingAttrs || {};
    const groupName = attrs['group-title'] || currentExtGrp || 'Uncategorized';
    const title = pendingTitle || attrs['tvg-name'] || finalUrl;
    const drmMeta = finalizeDrmMeta(pendingDrm, pipeInfo);

    // Reset per-entry pending metadata
    pendingAttrs = null;
    pendingTitle = '';
    pendingDrm = createEmptyDrmState();

    // Auto-detect Series vs VOD vs Live
    const is24x7 = /\b24\s*[x/]\s*7\b/i.test(title) || /\b24\s*[x/]\s*7\b/i.test(groupName);
    const epMatch = !is24x7
      ? title.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i) ||
        title.match(/\bSeason\s*(\d{1,2})\s*Episode\s*(\d{1,3})\b/i)
      : null;
    const isSeries = Boolean(
      epMatch || /\/series\//i.test(finalUrl) || /\bseries\b/i.test(groupName)
    );
    const isVod =
      !isSeries &&
      (/\/(?:movie|vod)\//i.test(finalUrl) ||
        /\b(?:vod|movies?|cinema|films?)\b/i.test(groupName) ||
        /\.(?:mp4|mkv|avi|mov|wmv|m4v|flv)(?:\?|$)/i.test(finalUrl));

    if (isSeries) {
      const seriesTitle = epMatch
        ? title.slice(0, epMatch.index).replace(/[\s\-:|]+$/, '').trim() || title
        : title;
      const seasonNum = epMatch ? Number(epMatch[1]) : 1;
      const episodeNum = epMatch ? Number(epMatch[2]) : 1;
      const seriesKey = `${groupName.toLowerCase()}|${seriesTitle.toLowerCase()}`;
      let sItem = seriesMap.get(seriesKey);
      if (!sItem) {
        const catId = ensureCategory(groupName, 'series');
        sItem = {
          id: `m3u_ser_${seriesMap.size + 1}`,
          kind: 'series',
          name: seriesTitle,
          categoryId: catId,
          categoryName: groupName,
          cmd: finalUrl,
          poster: attrs['tvg-logo'] || attrs['logo'] || undefined,
          year: attrs['tvg-year'] || attrs['year'] || undefined,
          rating: attrs['tvg-rating'] || attrs['rating'] || undefined,
          seasons: [],
          drmMeta,
        };
        seriesMap.set(seriesKey, sItem);
      }
      let season = sItem.seasons!.find((s) => s.seasonNum === seasonNum);
      if (!season) {
        season = { seasonNum, name: `Season ${seasonNum}`, episodes: [] };
        sItem.seasons!.push(season);
      }
      const ep: SeriesEpisode = {
        id: `${sItem.id}_s${seasonNum}e${episodeNum}_${season.episodes.length + 1}`,
        seasonNum,
        episodeNum,
        title,
        cmd: finalUrl,
        drmMeta,
      };
      season.episodes.push(ep);
      continue;
    }

    if (isVod) {
      const catId = ensureCategory(groupName, 'vod');
      vod.push({
        id: `m3u_vod_${vod.length + 1}`,
        kind: 'vod',
        name: title,
        categoryId: catId,
        categoryName: groupName,
        cmd: finalUrl,
        poster: attrs['tvg-logo'] || attrs['logo'] || undefined,
        year: attrs['tvg-year'] || attrs['year'] || undefined,
        rating: attrs['tvg-rating'] || attrs['rating'] || undefined,
        drmMeta,
      });
      continue;
    }

    // Live channel (group duplicate same-group + same-title entries into cmds[] backup links)
    const dedupKey = `${groupName.toLowerCase()}|${title.toLowerCase()}`;
    const existing = liveDedupMap.get(dedupKey);
    if (existing) {
      if (!existing.cmds) {
        existing.cmds = [{ cmd: existing.cmd, drmMeta: existing.drmMeta }];
      }
      if (existing.cmds.length < 4 && !existing.cmds.some((c) => c.cmd === finalUrl)) {
        const link: ChannelLink = { cmd: finalUrl, drmMeta };
        existing.cmds.push(link);
      }
      continue;
    }

    const catId = ensureCategory(groupName, 'live');
    const liveItem: CatalogItem = {
      id: `m3u_live_${live.length + 1}`,
      kind: 'live',
      name: title,
      categoryId: catId,
      categoryName: groupName,
      num: Number(attrs['tvg-chno'] || attrs['channel-number']) || undefined,
      cmd: finalUrl,
      logo: attrs['tvg-logo'] || attrs['logo'] || undefined,
      epgChannelId: attrs['tvg-id'] || attrs['channel-id'] || attrs['epg-id'] || undefined,
      tvgName: attrs['tvg-name'] || undefined,
      catchup: attrs['catchup'] || undefined,
      catchupDays: Number(attrs['catchup-days'] || attrs['tvg-rec']) || undefined,
      catchupSource: attrs['catchup-source'] || undefined,
      drmMeta,
    };
    live.push(liveItem);
    liveDedupMap.set(dedupKey, liveItem);
    epgRankHints.push({
      epgChannelId: liveItem.epgChannelId,
      country: attrs['tvg-country'] || attrs['country'],
      categoryName: groupName,
    });
  }

  return {
    categories: Array.from(categoryMap.values()),
    live,
    vod,
    series: Array.from(seriesMap.values()),
    epgUrls: selectPrioritizedEpgUrls(Array.from(epgUrlSet), epgRankHints),
    isDirectHlsManifest: false,
  };
}

function decodeBuf(buf: Buffer, encoding?: string): Promise<Buffer> {
  const enc = String(encoding || '').toLowerCase();
  const isGzipMagic = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  return new Promise((resolve) => {
    const done = (err: Error | null, out?: Buffer) => resolve(err || !out ? buf : out);
    if (isGzipMagic || enc.includes('gzip')) zlib.gunzip(buf, done);
    else if (enc.includes('br')) zlib.brotliDecompress(buf, done);
    else if (enc.includes('deflate')) zlib.inflate(buf, done);
    else resolve(buf);
  });
}

export class M3uService {
  private readonly allowLoopbackUpstream: boolean;

  constructor(opts?: { allowLoopbackUpstream?: boolean }) {
    this.allowLoopbackUpstream = Boolean(opts?.allowLoopbackUpstream);
  }

  public parseText(rawText: string, baseUrl?: string): M3uParseResult {
    return parseM3uPlaylist(rawText, baseUrl);
  }

  public async loadFromFile(filePath: string): Promise<M3uParseResult> {
    const buf = await fs.readFile(filePath);
    const decoded = await decodeBuf(buf);
    return parseM3uPlaylist(decoded.toString('utf8'));
  }

  public async fetchFromUrl(opts: {
    url: string;
    userAgent?: string;
    referer?: string;
    origin?: string;
  }): Promise<M3uParseResult> {
    const uaCandidates = opts.userAgent
      ? [sanitizeHeaderValue(opts.userAgent), ...M3U_UA_FALLBACKS]
      : M3U_UA_FALLBACKS;

    let lastErr: Error = new Error('Failed to fetch M3U playlist');
    for (const ua of uaCandidates) {
      try {
        const { text, finalUrl } = await this.downloadWithRedirects(
          opts.url,
          ua,
          opts.referer,
          opts.origin
        );
        return parseM3uPlaylist(text, finalUrl);
      } catch (err) {
        lastErr = err as Error;
      }
    }
    throw lastErr;
  }

  private async downloadWithRedirects(
    initialUrl: string,
    userAgent: string,
    referer?: string,
    origin?: string
  ): Promise<{ text: string; finalUrl: string }> {
    let currentUrl = initialUrl;
    let currentHeaders = sanitizeHeaders({
      'User-Agent': userAgent,
      Accept: '*/*',
      'Accept-Encoding': 'gzip, deflate, br',
      ...(referer ? { Referer: referer } : {}),
      ...(origin ? { Origin: origin } : {}),
    });
    let redirectsUsed = 0;

    while (true) {
      const safeTarget = await resolveSafeTarget(currentUrl, {
        allowLoopback: this.allowLoopbackUpstream,
      });

      const res = await new Promise<{
        status: number;
        headers: http.IncomingHttpHeaders;
        body: Buffer;
      }>((resolve, reject) => {
        const client = safeTarget.isHttps ? https : http;
        const req = client.request(
          {
            hostname: safeTarget.resolvedIp,
            port: safeTarget.port,
            path: safeTarget.path,
            method: 'GET',
            servername: safeTarget.hostname,
            headers: { ...currentHeaders, Host: safeTarget.url.host },
            rejectUnauthorized: false,
            timeout: 30000,
          },
          (upRes) => {
            const chunks: Buffer[] = [];
            upRes.on('data', (c: Buffer | string) =>
              chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
            );
            upRes.on('end', () =>
              resolve({
                status: upRes.statusCode || 502,
                headers: upRes.headers,
                body: Buffer.concat(chunks),
              })
            );
            upRes.on('error', reject);
          }
        );
        req.once('timeout', () => req.destroy(new Error('M3U download timed out')));
        req.once('error', reject);
        req.end();
      });

      if (
        (res.status === 301 ||
          res.status === 302 ||
          res.status === 303 ||
          res.status === 307 ||
          res.status === 308) &&
        res.headers.location
      ) {
        if (redirectsUsed >= 5) {
          throw new Error('M3U exceeded max redirects (5)');
        }
        const nextUrl = new URL(res.headers.location, safeTarget.url);
        if (isCrossOrigin(safeTarget.url, nextUrl)) {
          currentHeaders = stripSensitiveHeadersForCrossOrigin(currentHeaders);
        }
        currentUrl = nextUrl.toString();
        redirectsUsed++;
        continue;
      }

      if (res.status >= 400) {
        throw new Error(`M3U HTTP ${res.status}`);
      }

      const decoded = await decodeBuf(res.body, res.headers['content-encoding']);
      return { text: decoded.toString('utf8'), finalUrl: safeTarget.url.toString() };
    }
  }
}
