import type React from 'react';
import type { EmbeddedMpvSubtitleStyle, PlaybackTrack } from '../shared/types/playback';
import type { AppSettings, AspectRatioMode } from '../shared/types/profile';

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface LoadedExternalSubtitle {
  label: string;
  language?: string;
  encoding?: string;
  cues: SubtitleCue[];
}

const ASPECT_STORAGE_KEY = 'vtx_channel_aspect_map_v1';
export const ASPECT_RATIO_MODES: AspectRatioMode[] = ['fit', '16:9', 'zoom', 'stretch'];

export function getChannelAspectRatio(
  mediaKey: string | undefined,
  defaultMode: AspectRatioMode = 'fit'
): AspectRatioMode {
  if (!mediaKey || typeof localStorage === 'undefined') return defaultMode;
  try {
    const raw = localStorage.getItem(ASPECT_STORAGE_KEY);
    if (!raw) return defaultMode;
    const map = JSON.parse(raw) as Record<string, AspectRatioMode>;
    const saved = map[mediaKey];
    if (saved && ASPECT_RATIO_MODES.includes(saved)) return saved;
  } catch {
    // ignore
  }
  return defaultMode;
}

export function saveChannelAspectRatio(mediaKey: string, mode: AspectRatioMode): void {
  if (!mediaKey || typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(ASPECT_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, AspectRatioMode>) : {};
    map[mediaKey] = mode;
    const keys = Object.keys(map);
    if (keys.length > 300) {
      delete map[keys[0]];
    }
    localStorage.setItem(ASPECT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function parseSubtitleTimestampSec(raw: string): number {
  const clean = String(raw || '').trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return m * 60 + s;
  }
  return NaN;
}

function cleanCueText(lines: string[]): string {
  return lines
    .join('\n')
    .replace(/\{\\[^}]*\}/g, '') // ASS/SSA override tags
    .replace(/<\/?(?:font|b|i|u|c|v|ruby|rt)[^>]*>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .trim();
}

/**
 * Parses `.srt` and `.vtt` subtitle text into sorted `SubtitleCue[]`.
 */
export function parseSubtitleCues(rawText: string): SubtitleCue[] {
  const normalized = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l, idx) => !(idx === 0 && /^WEBVTT/i.test(l.trim())));
    if (lines.length === 0) continue;
    if (/^(?:NOTE|STYLE|REGION)\b/i.test(lines[0].trim())) continue;

    let timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx < 0) continue;

    const timingLine = lines[timingIdx];
    const arrowParts = timingLine.split('-->');
    if (arrowParts.length < 2) continue;

    const startSec = parseSubtitleTimestampSec(arrowParts[0]);
    const endToken = arrowParts[1].trim().split(/\s+/)[0];
    const endSec = parseSubtitleTimestampSec(endToken);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) continue;

    const text = cleanCueText(lines.slice(timingIdx + 1));
    if (!text) continue;
    cues.push({ startSec, endSec, text });
  }

  cues.sort((a, b) => a.startSec - b.startSec);
  return cues;
}

/**
 * Finds all active cues at `playbackSec` adjusted by `offsetSec` (positive offset delays cues).
 */
export function findActiveSubtitleText(
  cues: SubtitleCue[],
  playbackSec: number,
  offsetSec = 0
): string {
  if (!cues.length || !Number.isFinite(playbackSec)) return '';
  const querySec = playbackSec - offsetSec;

  // Binary search for first cue whose startSec <= querySec
  let lo = 0;
  let hi = cues.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].startSec <= querySec) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return '';

  // Scan small local neighborhood backwards to capture overlapping cues cleanly
  const active: string[] = [];
  for (let i = Math.max(0, idx - 4); i <= idx; i++) {
    const c = cues[i];
    if (querySec >= c.startSec && querySec <= c.endSec) {
      active.push(c.text);
    }
  }
  return active.join('\n');
}

const LANG_ALIASES: Record<string, string> = {
  en: 'en', eng: 'en', english: 'en',
  ar: 'ar', ara: 'ar', arb: 'ar', arabic: 'ar',
  fr: 'fr', fra: 'fr', fre: 'fr', french: 'fr',
  es: 'es', spa: 'es', spanish: 'es',
  de: 'de', deu: 'de', ger: 'de', german: 'de',
  it: 'it', ita: 'it', italian: 'it',
  pt: 'pt', por: 'pt', portuguese: 'pt',
  tr: 'tr', tur: 'tr', turkish: 'tr',
  ru: 'ru', rus: 'ru', russian: 'ru',
  nl: 'nl', nld: 'nl', dut: 'nl', dutch: 'nl',
  pl: 'pl', pol: 'pl', polish: 'pl',
  hi: 'hi', hin: 'hi', hindi: 'hi',
  ja: 'ja', jpn: 'ja', japanese: 'ja',
  ko: 'ko', kor: 'ko', korean: 'ko',
  zh: 'zh', zho: 'zh', chi: 'zh', chinese: 'zh',
};

export function normalizeLangCode(raw?: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  const primary = s.split(/[-_\s/]/)[0];
  return LANG_ALIASES[s] || LANG_ALIASES[primary] || primary;
}

/**
 * Matches a user's preferred ISO language code against available audio or subtitle tracks.
 */
export function matchPreferredTrack(
  tracks: PlaybackTrack[],
  preferredLang?: string
): PlaybackTrack | null {
  const target = normalizeLangCode(preferredLang);
  if (!target || target === 'auto' || target === 'off' || tracks.length === 0) return null;

  for (const tr of tracks) {
    if (normalizeLangCode(tr.lang) === target) return tr;
  }
  for (const tr of tracks) {
    const titleWords = String(tr.title || '')
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean);
    if (titleWords.some((w) => normalizeLangCode(w) === target)) {
      return tr;
    }
  }
  return null;
}

function hexToRgba(hex: string, opacity0To100: number): string {
  const clean = String(hex || '#000000').replace('#', '');
  const a = Math.max(0, Math.min(1, opacity0To100 / 100));
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`;
    }
  }
  return `rgba(0, 0, 0, ${a.toFixed(2)})`;
}

export function buildSubtitleCueStyle(settings?: AppSettings): React.CSSProperties {
  const fontMap: Record<string, string> = {
    sans: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, Consolas, monospace',
    rounded: '"Segoe UI Variable", "Trebuchet MS", sans-serif',
  };
  const sizeMap: Record<string, string> = {
    small: '0.95rem',
    medium: '1.25rem',
    large: '1.6rem',
    xlarge: '2.05rem',
  };
  const edgeMap: Record<string, string> = {
    none: 'none',
    shadow: '0 2px 6px rgba(0,0,0,0.95)',
    outline:
      '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 4px rgba(0,0,0,0.9)',
    raised: '0 1px 0 #000, 0 2px 3px rgba(0,0,0,0.95)',
  };

  const colorHex = settings?.subtitleColor || '#ffffff';
  const textOpacity = settings?.subtitleTextOpacity ?? 100;
  const bgHex = settings?.subtitleBgColor || '#000000';
  const bgOpacity = settings?.subtitleBgOpacity ?? 68;
  const edge = settings?.subtitleEdge || 'outline';

  return {
    fontFamily: fontMap[settings?.subtitleFont || 'sans'] || fontMap.sans,
    fontSize: sizeMap[settings?.subtitleSize || 'medium'] || sizeMap.medium,
    color: hexToRgba(colorHex, textOpacity),
    backgroundColor: bgOpacity > 0 ? hexToRgba(bgHex, bgOpacity) : 'transparent',
    textShadow: edgeMap[edge] || edgeMap.outline,
  };
}

/**
 * Maps VortixTV subtitle appearance settings to native Embedded MPV OSD/subtitle properties.
 */
export function buildEmbeddedMpvSubtitleStyle(settings?: AppSettings): EmbeddedMpvSubtitleStyle {
  const sizePxMap: Record<string, number> = {
    small: 36,
    medium: 48,
    large: 62,
    xlarge: 76,
  };
  return {
    fontSize: sizePxMap[settings?.subtitleSize || 'medium'] || 48,
    color: settings?.subtitleColor || '#ffffff',
    bgColor: settings?.subtitleBgColor || '#000000',
    bgOpacity: settings?.subtitleBgOpacity ?? 68,
    edge: settings?.subtitleEdge || 'outline',
    position: settings?.subtitlePosition || 'bottom',
  };
}

/**
 * Strips IPTV catalog prefixes ("4K-TOP - ", "4K-EN - ", "[US]") so online subtitle search
 * starts with a clean movie or series title.
 */
export function cleanSubtitleTitle(raw: string): string {
  const s = String(raw || '')
    .trim()
    .replace(
      /^(?:(?:4K|8K|UHD|FHD|HD|SD|EN|FR|DE|ES|IT|NL|PL|TR|AR|UK|US|PT|RU|TOP|VIP|NEW|SUBS|MULTI|RAW|DOC|KIDS|3D|HEVC|HDR)(?:[-_\s|:/]+(?:4K|8K|UHD|FHD|HD|SD|EN|FR|DE|ES|IT|NL|PL|TR|AR|UK|US|PT|RU|TOP|VIP|NEW|SUBS|MULTI|RAW|DOC|KIDS|3D|HEVC|HDR))*\s*(?:[-|:]|\|)\s*)+/i,
      ''
    )
    .replace(/^(?:\[[^\]]{1,24}\]\s*)+/, '')
    .replace(/\s*[·|]\s*S\d+E\d+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s || String(raw || '').trim();
}
