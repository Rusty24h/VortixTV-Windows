import type { CatalogItem } from '../shared/types/media';

const QUALITY_TOKENS_RE =
  /\b(?:8k|4k|uhd|fhd|hd|sd|raw|hevc|h\.?265|h\.?264|1080p|720p|576p|480p|3840p|2160p|60fps|50fps|30fps|hdr|hdr10|dolby|atmos|hq|vip|top|sat|cable|backup|bu|alt|mirror|low|med|high|event|live-event|ppv)\b/gi;

const BRACKET_PREFIX_RE =
  /^(?:[\[(](?:[A-Z]{2,3}|USA|UK|ENG|ARA|FRA|DEU|ESP|ITA|TUR|NLD|POL|POR|RUS|LATAM|INT|SKYGO|NOW|VIP|RAW|4K|8K|UHD|FHD|HD|SD)(?:[-_\s/|](?:[A-Z]{2,3}|4K|8K|UHD|FHD|HD|SD|VIP|RAW))*[\])]\s*(?:\||:|-|–|—|•)?\s*)+/i;

const COUNTRY_PREFIX_RE =
  /^(?:(?:[A-Z]{2,3}|USA|UK|ENG|ARA|FRA|DEU|ESP|ITA|TUR|NLD|POL|POR|RUS|LATAM|INT|SKYGO|NOW|VIP|RAW|4K|8K|UHD|FHD|HD|SD)(?:[-_\s/|](?:[A-Z]{2,3}|4K|8K|UHD|FHD|HD|SD|VIP|RAW))*\s*(?:\||:|-|–|—|•)\s*)+/i;

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  'ᴿ': 'R', 'ᴬ': 'A', 'ᵂ': 'W', 'ᴴ': 'H', 'ᴰ': 'D',
  'ᶠ': 'F', 'ᵁ': 'U', 'ᴾ': 'P', 'ᴷ': 'K', 'ˢ': 'S',
  'ʰ': 'h', 'ᵉ': 'e', 'ᵛ': 'v', 'ᶜ': 'c', 'ᵒ': 'o',
  'ˡ': 'l', 'ᵇ': 'b', 'ʸ': 'y',
};

function normalizeSuperscripts(input: string): string {
  return input.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹ᴿᴬᵂᴴᴰᶠᵁᴾᴷˢʰᵉᵛᶜᵒˡᵇʸ]/g, (ch) => SUPERSCRIPT_MAP[ch] || '');
}

/**
 * Normalizes a live channel name into a canonical fingerprint for matching backup feeds
 * (e.g. "UK: SKY SPORT NEWS ᴿᴬᵂ", "SKYGO: SKY SPORT NEWS HD", "VIP: SKY SPORT NEWS SD" -> "sky sport news").
 */
export function normalizeChannelTitleForBackup(rawName: string): string {
  let s = normalizeSuperscripts(String(rawName || '')).trim();
  if (!s) return '';
  s = s.replace(BRACKET_PREFIX_RE, '').replace(COUNTRY_PREFIX_RE, '');
  s = s.replace(/\([^)]*(?:hd|sd|fhd|uhd|4k|8k|720p|1080p|sat|hevc|backup|alt|raw|hq)[^)]*\)/gi, ' ');
  s = s.replace(/\[[^\]]*(?:hd|sd|fhd|uhd|4k|8k|720p|1080p|sat|hevc|backup|alt|raw|hq)[^\]]*\]/gi, ' ');
  s = s.replace(QUALITY_TOKENS_RE, ' ');
  s = s
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06FF\u0400-\u04FF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

/**
 * Scores a live channel's expected video quality so backup failover tries higher-quality mirrors first.
 */
export function rankChannelQuality(rawName: string): number {
  const s = normalizeSuperscripts(String(rawName || '')).toUpperCase();
  let score = 0;
  if (/\b8K\b/.test(s)) score += 100;
  else if (/\b(?:4K|UHD|2160P|3840P)\b/.test(s)) score += 90;
  else if (/\bRAW\b/.test(s)) score += 85;
  else if (/\b(?:FHD|1080P)\b/.test(s)) score += 75;
  else if (/\b(?:HD|HQ|720P)\b/.test(s)) score += 60;
  else if (/\b(?:SD|480P|576P)\b/.test(s)) score += 30;
  else score += 50;

  if (/\b(?:50FPS|60FPS)\b/.test(s)) score += 6;
  if (/\b(?:HEVC|H\.?265)\b/.test(s)) score -= 5; // slightly deprioritize HEVC on web fallback so H.264 mirrors succeed cleanly
  if (/\b(?:BACKUP|BU)\b/.test(s)) score -= 2;
  return score;
}

/**
 * Finds ordered backup mirror feeds for a failed live channel from candidate channels.
 */
export function findBackupChannels(
  current: Pick<CatalogItem, 'id' | 'name' | 'cmd'>,
  candidates: CatalogItem[],
  excludeIds: ReadonlySet<string> = new Set(),
  limit = 6
): CatalogItem[] {
  const targetNorm = normalizeChannelTitleForBackup(current.name);
  if (!targetNorm || targetNorm.length < 3) return [];

  const seenCmds = new Set<string>();
  if (current.cmd) seenCmds.add(current.cmd.trim());

  const matches: Array<{ item: CatalogItem; score: number }> = [];
  for (const cand of candidates) {
    if (cand.kind !== 'live') continue;
    if (cand.id === current.id || excludeIds.has(cand.id)) continue;
    const cmdKey = (cand.cmd || '').trim();
    if (cmdKey && seenCmds.has(cmdKey)) continue;
    if (/^#{2,}|^={2,}|^-{3,}/.test(cand.name.trim())) continue;

    const candNorm = normalizeChannelTitleForBackup(cand.name);
    if (!candNorm) continue;

    // Require exact canonical match or tight singular/plural match (e.g. "sky sport news" vs "sky sports news")
    const exact = candNorm === targetNorm;
    const pluralLoose =
      !exact &&
      candNorm.replace(/s\b/g, '') === targetNorm.replace(/s\b/g, '') &&
      Math.abs(candNorm.length - targetNorm.length) <= 2;

    if (!exact && !pluralLoose) continue;

    if (cmdKey) seenCmds.add(cmdKey);
    matches.push({
      item: cand,
      score: rankChannelQuality(cand.name) + (exact ? 10 : 0),
    });
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, limit).map((m) => m.item);
}
