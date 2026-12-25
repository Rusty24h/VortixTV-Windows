import cyberbotImg from './avatars/cyberbot.jpg';
import cinemapandaImg from './avatars/cinemapanda.jpg';
import foxImg from './avatars/fox.jpg';
import catImg from './avatars/cat.jpg';
import shibaImg from './avatars/shiba.jpg';
import owlImg from './avatars/owl.jpg';
import wolfImg from './avatars/wolf.jpg';
import tigerImg from './avatars/tiger.jpg';
import lionImg from './avatars/lion.jpg';
import koalaImg from './avatars/koala.jpg';
import penguinImg from './avatars/penguin.jpg';
import raccoonImg from './avatars/raccoon.jpg';
import bunnyImg from './avatars/bunny.jpg';
import bearImg from './avatars/bear.jpg';
import corgiImg from './avatars/corgi.jpg';
import slothImg from './avatars/sloth.jpg';
import frogImg from './avatars/frog.jpg';
import ghostImg from './avatars/ghost.jpg';
import alienImg from './avatars/alien.jpg';
import ninjaImg from './avatars/ninja.jpg';
import knightImg from './avatars/knight.jpg';
import wizardImg from './avatars/wizard.jpg';
import type { PortalProfile } from '../shared/types/profile';

export interface ProfileAvatarOption {
  idx: number;
  label: string;
  collection: 'Originals & Heroes' | 'Animal Friends';
  url: string;
  palette: readonly [string, string];
  isKids?: boolean;
}

export const PROFILE_AVATARS: readonly ProfileAvatarOption[] = [
  {
    idx: 0,
    label: 'Bot',
    collection: 'Originals & Heroes',
    url: cyberbotImg,
    palette: ['#0284c7', '#1e3a8a'],
  },
  {
    idx: 1,
    label: 'Panda',
    collection: 'Originals & Heroes',
    url: cinemapandaImg,
    palette: ['#b45309', '#451a03'],
  },
  {
    idx: 2,
    label: 'Fox',
    collection: 'Animal Friends',
    url: foxImg,
    palette: ['#ea580c', '#431407'],
  },
  {
    idx: 3,
    label: 'Cat',
    collection: 'Animal Friends',
    url: catImg,
    palette: ['#7c3aed', '#0f172a'],
  },
  {
    idx: 4,
    label: 'Shiba',
    collection: 'Animal Friends',
    url: shibaImg,
    palette: ['#d97706', '#1e293b'],
  },
  {
    idx: 5,
    label: 'Owl',
    collection: 'Animal Friends',
    url: owlImg,
    palette: ['#3b82f6', '#0f172a'],
  },
  {
    idx: 6,
    label: 'Wolf',
    collection: 'Animal Friends',
    url: wolfImg,
    palette: ['#0891b2', '#0f172a'],
  },
  {
    idx: 7,
    label: 'Tiger',
    collection: 'Animal Friends',
    url: tigerImg,
    palette: ['#f59e0b', '#064e3b'],
  },
  {
    idx: 8,
    label: 'Lion',
    collection: 'Animal Friends',
    url: lionImg,
    palette: ['#dc2626', '#451a03'],
  },
  {
    idx: 9,
    label: 'Koala',
    collection: 'Animal Friends',
    url: koalaImg,
    palette: ['#10b981', '#1e293b'],
  },
  {
    idx: 10,
    label: 'Penguin',
    collection: 'Animal Friends',
    url: penguinImg,
    palette: ['#38bdf8', '#1e3a8a'],
  },
  {
    idx: 11,
    label: 'Raccoon',
    collection: 'Animal Friends',
    url: raccoonImg,
    palette: ['#b45309', '#1c1917'],
  },
  {
    idx: 12,
    label: 'Bunny',
    collection: 'Animal Friends',
    url: bunnyImg,
    palette: ['#ec4899', '#4c1d95'],
  },
  {
    idx: 13,
    label: 'Bear',
    collection: 'Animal Friends',
    url: bearImg,
    palette: ['#92400e', '#1c1917'],
  },
  {
    idx: 14,
    label: 'Corgi',
    collection: 'Animal Friends',
    url: corgiImg,
    palette: ['#2563eb', '#1e1b4b'],
  },
  {
    idx: 15,
    label: 'Sloth',
    collection: 'Animal Friends',
    url: slothImg,
    palette: ['#059669', '#1c1917'],
  },
  {
    idx: 16,
    label: 'Frog',
    collection: 'Animal Friends',
    url: frogImg,
    palette: ['#10b981', '#064e3b'],
  },
  {
    idx: 17,
    label: 'Ghost',
    collection: 'Originals & Heroes',
    url: ghostImg,
    palette: ['#06b6d4', '#1e1b4b'],
  },
  {
    idx: 18,
    label: 'Alien',
    collection: 'Originals & Heroes',
    url: alienImg,
    palette: ['#a855f7', '#0f172a'],
  },
  {
    idx: 19,
    label: 'Ninja',
    collection: 'Originals & Heroes',
    url: ninjaImg,
    palette: ['#ef4444', '#0f172a'],
  },
  {
    idx: 20,
    label: 'Knight',
    collection: 'Originals & Heroes',
    url: knightImg,
    palette: ['#2563eb', '#0f172a'],
  },
  {
    idx: 21,
    label: 'Wizard',
    collection: 'Originals & Heroes',
    url: wizardImg,
    palette: ['#7c3aed', '#1e1b4b'],
  },
];

export const AVATAR_COLLECTIONS: ReadonlyArray<{
  title: ProfileAvatarOption['collection'];
  subtitle: string;
  items: ProfileAvatarOption[];
}> = [
  {
    title: 'Originals & Heroes',
    subtitle: 'High-DPI 3D studio VortixTV originals & characters',
    items: PROFILE_AVATARS.filter((a) => a.collection === 'Originals & Heroes'),
  },
  {
    title: 'Animal Friends',
    subtitle: 'High-DPI 3D studio wildlife & companion portraits',
    items: PROFILE_AVATARS.filter((a) => a.collection === 'Animal Friends'),
  },
];

export const KIDS_AVATAR_INDEX = 12;

export function getProfileAvatar(idx: number): ProfileAvatarOption {
  const safe = Math.max(0, Math.min(PROFILE_AVATARS.length - 1, Math.floor(Number(idx) || 0)));
  return PROFILE_AVATARS[safe] || PROFILE_AVATARS[0];
}

export function resolveProfileAvatarIndex(prof: PortalProfile, fallbackIndex: number): number {
  if (/kid|child/i.test(prof.name || '')) return KIDS_AVATAR_INDEX;
  if (typeof prof.avatarIdx === 'number' && Number.isFinite(prof.avatarIdx)) {
    return Math.max(0, Math.min(PROFILE_AVATARS.length - 1, Math.floor(prof.avatarIdx)));
  }
  return Math.abs(fallbackIndex) % PROFILE_AVATARS.length;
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
