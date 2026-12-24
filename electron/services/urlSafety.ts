import dns from 'node:dns';
import net from 'node:net';

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_CHAR_RE = /[\r\n\0\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export const SENSITIVE_CROSS_ORIGIN_HEADERS = new Set([
  'authorization',
  'cookie',
  'proxy-authorization',
]);

export function sanitizeHeaderName(raw: string): string {
  const cleaned = String(raw || '').trim().replace(CONTROL_CHAR_RE, '');
  if (!cleaned || !HEADER_NAME_RE.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function sanitizeHeaderValue(raw: unknown): string {
  if (raw === undefined || raw === null) {
    return '';
  }
  const str = Array.isArray(raw) ? raw.join(', ') : String(raw);
  return str.replace(CONTROL_CHAR_RE, '').trim();
}

export function sanitizeHeaders(
  input: Record<string, unknown> | undefined | null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object') {
    return out;
  }
  for (const [k, v] of Object.entries(input)) {
    const cleanKey = sanitizeHeaderName(k);
    if (!cleanKey) continue;
    const cleanVal = sanitizeHeaderValue(v);
    if (!cleanVal) continue;
    out[cleanKey] = cleanVal;
  }
  return out;
}

export function isCrossOrigin(fromUrl: string | URL, toUrl: string | URL): boolean {
  const a = typeof fromUrl === 'string' ? new URL(fromUrl) : fromUrl;
  const b = typeof toUrl === 'string' ? new URL(toUrl) : toUrl;
  return a.origin.toLowerCase() !== b.origin.toLowerCase();
}

export function stripSensitiveHeadersForCrossOrigin(
  headers: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_CROSS_ORIGIN_HEADERS.has(k.toLowerCase())) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function parseHttpUrl(rawUrl: string): URL {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Empty URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid URL: ${trimmed.slice(0, 120)}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed protocol: ${parsed.protocol}`);
  }
  return parsed;
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isBlockedIpv4(ip: string, allowLoopback: boolean): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 127) return !allowLoopback; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function extractMappedIpv4FromIpv6(rawIpv6: string): string | null {
  const low = rawIpv6.toLowerCase().replace(/^\[|\]$/g, '');
  const dottedMatch = low.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (dottedMatch) {
    return dottedMatch[1];
  }
  const hexMatch = low.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMatch) {
    const hi = parseInt(hexMatch[1], 16);
    const lo = parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return null;
}

export function isBlockedIpAddress(rawIp: string, allowLoopback = false): boolean {
  const ip = String(rawIp || '').trim().replace(/^\[|\]$/g, '');
  const zoneIdx = ip.indexOf('%');
  const clean = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    return isBlockedIpv4(clean, allowLoopback);
  }
  if (ipVer === 6) {
    const mappedV4 = extractMappedIpv4FromIpv6(clean);
    if (mappedV4) {
      return isBlockedIpv4(mappedV4, allowLoopback);
    }
    const low = clean.toLowerCase();
    if (low === '::' || low === '0:0:0:0:0:0:0:0') return true;
    if (low === '::1' || low === '0:0:0:0:0:0:0:1') return !allowLoopback;
    if (low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (low.startsWith('ff')) {
      return true; // multicast
    }
    return false;
  }
  return true;
}

export interface SafeUpstreamTarget {
  url: URL;
  hostname: string;
  resolvedIp: string;
  family: 4 | 6;
  port: number;
  path: string;
  isHttps: boolean;
}

export async function resolveSafeTarget(
  rawUrl: string,
  opts?: { allowLoopback?: boolean }
): Promise<SafeUpstreamTarget> {
  const allowLoopback = Boolean(opts?.allowLoopback);
  const parsed = parseHttpUrl(rawUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  const isHttps = parsed.protocol === 'https:';
  const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80;
  const path = `${parsed.pathname || '/'}${parsed.search || ''}`;

  const ipVer = net.isIP(hostname);
  if (ipVer === 4 || ipVer === 6) {
    if (isBlockedIpAddress(hostname, allowLoopback)) {
      throw new Error(`Blocked upstream IP: ${hostname}`);
    }
    return {
      url: parsed,
      hostname,
      resolvedIp: hostname,
      family: ipVer,
      port,
      path,
      isHttps,
    };
  }

  if (hostname.toLowerCase() === 'localhost' && !allowLoopback) {
    throw new Error('Blocked upstream host: localhost');
  }

  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!results || results.length === 0) {
    throw new Error(`DNS resolution failed for ${hostname}`);
  }
  for (const entry of results) {
    if (isBlockedIpAddress(entry.address, allowLoopback)) {
      throw new Error(`Blocked resolved IP ${entry.address} for ${hostname}`);
    }
  }
  const chosen = results[0];
  return {
    url: parsed,
    hostname,
    resolvedIp: chosen.address,
    family: chosen.family === 6 ? 6 : 4,
    port,
    path,
    isHttps,
  };
}
