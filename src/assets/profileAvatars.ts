import astronautImg from './avatars/astronaut.jpg';
import cyberbotImg from './avatars/cyberbot.jpg';
import cinemapandaImg from './avatars/cinemapanda.jpg';
import babydragonImg from './avatars/babydragon.jpg';
import type { PortalProfile } from '../shared/types/profile';

export interface ProfileAvatarOption {
  idx: number;
  label: string;
  collection: '3D Studio Characters' | 'The Classics';
  url: string;
  palette: readonly [string, string];
  isKids?: boolean;
}

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// Netflix "The Classics" inspired crisp shaded geometric character avatars
const CLASSIC_CRIMSON = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ef4444"/><stop offset="100%" stop-color="#991b1b"/></linearGradient>
      <radialGradient id="s" cx="35%" cy="28%" r="70%"><stop offset="0%" stop-color="rgba(255,255,255,0.22)"/><stop offset="100%" stop-color="rgba(0,0,0,0.22)"/></radialGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/><rect width="200" height="200" fill="url(#s)"/>
    <circle cx="62" cy="80" r="14" fill="#ffffff"/><circle cx="138" cy="80" r="14" fill="#ffffff"/>
    <path d="M 52 122 Q 100 162 148 122" fill="none" stroke="#ffffff" stroke-width="13" stroke-linecap="round"/>
  </svg>`
);

const CLASSIC_COBALT = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#1d4ed8"/></linearGradient>
      <radialGradient id="s" cx="30%" cy="25%" r="75%"><stop offset="0%" stop-color="rgba(255,255,255,0.26)"/><stop offset="100%" stop-color="rgba(0,0,0,0.2)"/></radialGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/><rect width="200" height="200" fill="url(#s)"/>
    <circle cx="64" cy="78" r="14" fill="#ffffff"/><circle cx="136" cy="78" r="14" fill="#ffffff"/>
    <path d="M 56 124 Q 108 158 148 116" fill="none" stroke="#ffffff" stroke-width="13" stroke-linecap="round"/>
  </svg>`
);

const CLASSIC_SHADES = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#fbbf24"/><stop offset="100%" stop-color="#d97706"/></linearGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <rect x="28" y="64" width="62" height="38" rx="12" fill="#0f172a"/><rect x="110" y="64" width="62" height="38" rx="12" fill="#0f172a"/>
    <rect x="88" y="76" width="24" height="9" rx="4" fill="#0f172a"/>
    <path d="M 38 74 L 54 74 L 44 92 L 34 92 Z" fill="rgba(255,255,255,0.24)"/>
    <path d="M 120 74 L 136 74 L 126 92 L 116 92 Z" fill="rgba(255,255,255,0.24)"/>
    <path d="M 62 132 Q 104 156 144 126" fill="none" stroke="#0f172a" stroke-width="11" stroke-linecap="round"/>
  </svg>`
);

const CLASSIC_VISOR = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#3b0764"/></linearGradient>
      <linearGradient id="v" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#22d3ee"/><stop offset="50%" stop-color="#f472b6"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <rect x="24" y="62" width="152" height="44" rx="22" fill="#090d16" stroke="url(#v)" stroke-width="5"/>
    <line x1="46" y1="84" x2="154" y2="84" stroke="#22d3ee" stroke-width="7" stroke-linecap="round"/>
    <path d="M 70 134 Q 100 152 130 134" fill="none" stroke="#f8fafc" stroke-width="10" stroke-linecap="round"/>
  </svg>`
);

const CLASSIC_EMERALD = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#047857"/></linearGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <circle cx="64" cy="80" r="13" fill="#ffffff"/>
    <path d="M 120 80 Q 136 66 152 80" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round"/>
    <path d="M 56 122 Q 100 158 144 122" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round"/>
  </svg>`
);

const CLASSIC_CINEMA = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f43f5e"/><stop offset="100%" stop-color="#881337"/></linearGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <polygon points="64,60 69,75 85,75 72,84 77,99 64,90 51,99 56,84 43,75 59,75" fill="#fde047"/>
    <polygon points="136,60 141,75 157,75 144,84 149,99 136,90 123,99 128,84 115,75 131,75" fill="#fde047"/>
    <path d="M 58 128 Q 100 160 142 128" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round"/>
  </svg>`
);

const CLASSIC_NINJA = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#334155"/><stop offset="100%" stop-color="#0f172a"/></linearGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <rect x="0" y="54" width="200" height="58" fill="#020617"/>
    <rect x="26" y="66" width="148" height="34" rx="17" fill="#fef3c7"/>
    <ellipse cx="70" cy="83" rx="11" ry="11" fill="#0f172a"/><ellipse cx="130" cy="83" rx="11" ry="11" fill="#0f172a"/>
    <circle cx="74" cy="79" r="3.5" fill="#ffffff"/><circle cx="134" cy="79" r="3.5" fill="#ffffff"/>
    <rect x="0" y="42" width="200" height="14" fill="#ef4444"/>
  </svg>`
);

const CLASSIC_KIDS = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#f472b6"/><stop offset="50%" stop-color="#a78bfa"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
    </defs>
    <rect width="200" height="200" fill="url(#g)"/>
    <circle cx="64" cy="74" r="13" fill="#ffffff"/><circle cx="136" cy="74" r="13" fill="#ffffff"/>
    <circle cx="67" cy="71" r="5" fill="#0f172a"/><circle cx="139" cy="71" r="5" fill="#0f172a"/>
    <circle cx="44" cy="94" r="10" fill="rgba(255,255,255,0.38)"/><circle cx="156" cy="94" r="10" fill="rgba(255,255,255,0.38)"/>
    <path d="M 66 106 Q 100 138 134 106" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round"/>
  </svg>`
);

export const PROFILE_AVATARS: readonly ProfileAvatarOption[] = [
  {
    idx: 0,
    label: 'Astronaut',
    collection: '3D Studio Characters',
    url: astronautImg,
    palette: ['#1e3a8a', '#0f172a'],
  },
  {
    idx: 1,
    label: 'Cyber Bot',
    collection: '3D Studio Characters',
    url: cyberbotImg,
    palette: ['#0284c7', '#1e3a8a'],
  },
  {
    idx: 2,
    label: 'Cinema Panda',
    collection: '3D Studio Characters',
    url: cinemapandaImg,
    palette: ['#b45309', '#451a03'],
  },
  {
    idx: 3,
    label: 'Baby Dragon',
    collection: '3D Studio Characters',
    url: babydragonImg,
    palette: ['#0d9488', '#312e81'],
  },
  {
    idx: 4,
    label: 'Crimson Classic',
    collection: 'The Classics',
    url: CLASSIC_CRIMSON,
    palette: ['#ef4444', '#991b1b'],
  },
  {
    idx: 5,
    label: 'Cobalt Classic',
    collection: 'The Classics',
    url: CLASSIC_COBALT,
    palette: ['#38bdf8', '#1d4ed8'],
  },
  {
    idx: 6,
    label: 'Cool Shades',
    collection: 'The Classics',
    url: CLASSIC_SHADES,
    palette: ['#fbbf24', '#d97706'],
  },
  {
    idx: 7,
    label: 'Neon Visor',
    collection: 'The Classics',
    url: CLASSIC_VISOR,
    palette: ['#8b5cf6', '#3b0764'],
  },
  {
    idx: 8,
    label: 'Emerald Chill',
    collection: 'The Classics',
    url: CLASSIC_EMERALD,
    palette: ['#34d399', '#047857'],
  },
  {
    idx: 9,
    label: 'Cinema Star',
    collection: 'The Classics',
    url: CLASSIC_CINEMA,
    palette: ['#f43f5e', '#881337'],
  },
  {
    idx: 10,
    label: 'Shadow Ninja',
    collection: 'The Classics',
    url: CLASSIC_NINJA,
    palette: ['#334155', '#0f172a'],
  },
  {
    idx: 11,
    label: 'Kids Rainbow',
    collection: 'The Classics',
    url: CLASSIC_KIDS,
    palette: ['#f472b6', '#38bdf8'],
    isKids: true,
  },
];

export const AVATAR_COLLECTIONS: ReadonlyArray<{
  title: ProfileAvatarOption['collection'];
  subtitle: string;
  items: ProfileAvatarOption[];
}> = [
  {
    title: '3D Studio Characters',
    subtitle: 'High-DPI Pixar-inspired VortixTV originals',
    items: PROFILE_AVATARS.filter((a) => a.collection === '3D Studio Characters'),
  },
  {
    title: 'The Classics',
    subtitle: 'Timeless iconic streaming profile badges',
    items: PROFILE_AVATARS.filter((a) => a.collection === 'The Classics'),
  },
];

export const KIDS_AVATAR_INDEX = 11;

export function getProfileAvatar(idx: number): ProfileAvatarOption {
  const safe = Math.max(0, Math.min(PROFILE_AVATARS.length - 1, Math.floor(Number(idx) || 0)));
  return PROFILE_AVATARS[safe] || PROFILE_AVATARS[0];
}

export function resolveProfileAvatarIndex(prof: PortalProfile, fallbackIndex: number): number {
  if (/kid|child/i.test(prof.name || '')) return KIDS_AVATAR_INDEX;
  if (typeof prof.avatarIdx === 'number' && Number.isFinite(prof.avatarIdx)) {
    return Math.max(0, Math.min(PROFILE_AVATARS.length - 1, Math.floor(prof.avatarIdx)));
  }
  return Math.abs(fallbackIndex) % (PROFILE_AVATARS.length - 1);
}

/**
 * Exact subtitle formatter ported from VortixTV Tizen `formatProfileSubtitle`.
 */
export function formatProfileSubtitle(prof: PortalProfile | null | undefined): string {
  if (!prof) return '';
  const pType = String(prof.type || 'stalker').toLowerCase();
  if (pType === 'xtream') {
    const u = String(prof.xtreamUser || '').trim();
    const h = String(prof.xtreamUrl || '')
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
    return u ? `${u}${h ? ` @ ${h}` : ''}` : h || 'Xtream Codes API';
  }
  if (pType === 'm3u') {
    if (prof.m3uFileName) return prof.m3uFileName;
    const m = String(prof.m3uUrl || '').replace(/^https?:\/\//i, '');
    return m || 'M3U Playlist';
  }
  return String(prof.mac || '00:1A:79:A4:B2:C9');
}
