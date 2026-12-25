export interface RegionalEpgPreset {
  id: string;
  region: string;
  badge: string;
  description: string;
  url: string;
}

/**
 * Curated free community XMLTV (.xml.gz) guide feeds streamed and disk-cached by XmltvService.
 * Users can toggle up to 5 feeds at once inside Settings -> EPG & Playlists.
 */
export const REGIONAL_EPG_PRESETS: RegionalEpgPreset[] = [
  {
    id: 'us',
    region: 'United States',
    badge: 'US',
    description: 'US national, cable, news & sports channels',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_US1.xml.gz',
  },
  {
    id: 'uk',
    region: 'United Kingdom',
    badge: 'UK',
    description: 'UK Freeview, BBC, ITV & sports channels',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_UK1.xml.gz',
  },
  {
    id: 'ca',
    region: 'Canada',
    badge: 'CA',
    description: 'Canadian English & French broadcast channels',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_CA1.xml.gz',
  },
  {
    id: 'fr',
    region: 'France',
    badge: 'FR',
    description: 'French TNT, cinema & sports schedules',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_FR1.xml.gz',
  },
  {
    id: 'de',
    region: 'Germany',
    badge: 'DE',
    description: 'German public & private broadcast guide',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_DE1.xml.gz',
  },
  {
    id: 'es',
    region: 'Spain',
    badge: 'ES',
    description: 'Spanish TDT & entertainment schedules',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_ES1.xml.gz',
  },
  {
    id: 'it',
    region: 'Italy',
    badge: 'IT',
    description: 'Italian RAI, Mediaset & sports schedules',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_IT1.xml.gz',
  },
  {
    id: 'ae',
    region: 'MENA / Arabic',
    badge: 'AR',
    description: 'Middle East & North Africa Arabic channels',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_AE1.xml.gz',
  },
  {
    id: 'au',
    region: 'Australia',
    badge: 'AU',
    description: 'Australian metropolitan & sports channels',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_AU1.xml.gz',
  },
  {
    id: 'nl',
    region: 'Netherlands',
    badge: 'NL',
    description: 'Dutch NPO, RTL & sports broadcast guide',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_NL1.xml.gz',
  },
  {
    id: 'mx',
    region: 'Latin America',
    badge: 'LATAM',
    description: 'Mexico & Spanish-language Americas channels',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_MX1.xml.gz',
  },
  {
    id: 'sports',
    region: 'Sports Plus',
    badge: 'SPORTS',
    description: 'International live sports & event schedules',
    url: 'https://epgshare01.online/epgshare01/epg_ripper_US_SPORTS1.xml.gz',
  },
];

export const MAX_EPG_SOURCE_URLS = 5;

export function parseEpgUrlLines(rawText: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_EPG_SOURCE_URLS) break;
  }
  return out;
}

export function isEpgPresetActive(existingUrls: string[], presetUrl: string): boolean {
  const target = presetUrl.trim().toLowerCase();
  return existingUrls.some((u) => u.trim().toLowerCase() === target);
}

/**
 * Toggles a regional preset URL inside the user's active XMLTV URL list (respecting the 5-URL cap).
 */
export function toggleEpgPresetUrl(
  existingUrls: string[],
  presetUrl: string
): { urls: string[]; action: 'added' | 'removed' | 'limit-reached' } {
  const cleanList = parseEpgUrlLines(existingUrls.join('\n'));
  const target = presetUrl.trim();
  const targetLower = target.toLowerCase();

  if (cleanList.some((u) => u.toLowerCase() === targetLower)) {
    return {
      urls: cleanList.filter((u) => u.toLowerCase() !== targetLower),
      action: 'removed',
    };
  }

  if (cleanList.length >= MAX_EPG_SOURCE_URLS) {
    return {
      urls: cleanList,
      action: 'limit-reached',
    };
  }

  return {
    urls: [...cleanList, target],
    action: 'added',
  };
}
