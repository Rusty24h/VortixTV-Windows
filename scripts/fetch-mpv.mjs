import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TARGET_DIR = path.join(ROOT_DIR, 'resources', 'mpv');

function find7zBinary() {
  try {
    const sevenZip = require('7zip-bin');
    if (sevenZip?.path7za && fs.existsSync(sevenZip.path7za)) {
      return sevenZip.path7za;
    }
  } catch {
    // fall through
  }
  const candidates = [
    path.join(ROOT_DIR, 'node_modules', 'electron-winstaller', 'vendor', '7z-x64.exe'),
    path.join(ROOT_DIR, 'node_modules', 'electron-winstaller', 'vendor', '7z.exe'),
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const MPV_REPO = 'shinchiro/mpv-winbuild-cmake';
const ASSET_NAME_RE = /^mpv-x86_64-\d{8}-git-[a-f0-9]+\.7z$/i;

async function resolveLatestMpvAsset() {
  const ghToken = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  const apiHeaders = {
    'User-Agent': 'VortixTV-Build',
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(ghToken ? { Authorization: `Bearer ${ghToken}` } : {}),
  };

  // 1. Primary: GitHub Releases REST API (authenticated when GITHUB_TOKEN/GH_TOKEN is set)
  try {
    const relRes = await fetch(`https://api.github.com/repos/${MPV_REPO}/releases/latest`, {
      headers: apiHeaders,
    });
    if (relRes.ok) {
      const rel = await relRes.json();
      const asset = (rel.assets || []).find((a) => ASSET_NAME_RE.test(a.name));
      if (asset?.browser_download_url) {
        return {
          name: asset.name,
          size: Number(asset.size) || 0,
          downloadUrl: asset.browser_download_url,
        };
      }
    } else {
      console.warn(
        `[fetch-mpv] GitHub API returned HTTP ${relRes.status} (${ghToken ? 'authenticated' : 'unauthenticated'}) — falling back to web release lookup...`
      );
    }
  } catch (err) {
    console.warn(`[fetch-mpv] GitHub API error (${err.message}) — falling back to web release lookup...`);
  }

  // 2. Fallback: Resolve latest tag via web redirect + expanded_assets HTML (no API rate limit)
  const latestPageRes = await fetch(`https://github.com/${MPV_REPO}/releases/latest`, {
    headers: { 'User-Agent': 'VortixTV-Build' },
    redirect: 'follow',
  });
  if (!latestPageRes.ok) {
    throw new Error(`Release page HTTP ${latestPageRes.status}`);
  }
  const tagMatch = latestPageRes.url.match(/\/releases\/tag\/([^/?#]+)/i);
  if (!tagMatch) {
    throw new Error(`Could not resolve latest release tag from ${latestPageRes.url}`);
  }
  const tag = decodeURIComponent(tagMatch[1]);
  const assetsRes = await fetch(
    `https://github.com/${MPV_REPO}/releases/expanded_assets/${encodeURIComponent(tag)}`,
    { headers: { 'User-Agent': 'VortixTV-Build', Accept: 'text/html' } }
  );
  if (!assetsRes.ok) {
    throw new Error(`Expanded assets HTTP ${assetsRes.status}`);
  }
  const html = await assetsRes.text();
  const hrefRe = /href="(\/shinchiro\/mpv-winbuild-cmake\/releases\/download\/[^"]+\.7z)"/gi;
  let m;
  while ((m = hrefRe.exec(html)) !== null) {
    const relHref = m[1];
    const fileName = decodeURIComponent(relHref.split('/').pop() || '');
    if (ASSET_NAME_RE.test(fileName)) {
      return {
        name: fileName,
        size: 0,
        downloadUrl: `https://github.com${relHref}`,
      };
    }
  }
  throw new Error(`Could not find standard mpv-x86_64-*.7z asset in release ${tag}`);
}

async function main() {
  await fsp.mkdir(TARGET_DIR, { recursive: true });
  const targetExe = path.join(TARGET_DIR, 'mpv.exe');
  if (fs.existsSync(targetExe) && !process.argv.includes('--force')) {
    console.log(`[fetch-mpv] Already present: ${targetExe}`);
    return;
  }

  console.log(`[fetch-mpv] Checking latest official Windows x64 MPV build (${MPV_REPO})...`);
  const asset = await resolveLatestMpvAsset();

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vortix-mpv-'));
  const archivePath = path.join(tmpDir, asset.name);
  try {
    const sizeLabel = asset.size > 0 ? ` (${(asset.size / 1048576).toFixed(1)} MB)` : '';
    console.log(`[fetch-mpv] Downloading ${asset.name}${sizeLabel}...`);
    const dlRes = await fetch(asset.downloadUrl, {
      headers: { 'User-Agent': 'VortixTV-Build' },
      redirect: 'follow',
    });
    if (!dlRes.ok) {
      throw new Error(`Download failed HTTP ${dlRes.status}`);
    }
    const buf = Buffer.from(await dlRes.arrayBuffer());
    await fsp.writeFile(archivePath, buf);

    const extractDir = path.join(tmpDir, 'out');
    await fsp.mkdir(extractDir, { recursive: true });

    const path7za = find7zBinary();
    if (path7za) {
      console.log(`[fetch-mpv] Extracting mpv.exe via 7za (${path7za})...`);
      execFileSync(path7za, ['e', '-y', `-o${extractDir}`, archivePath, 'mpv.exe', 'd3dcompiler_43.dll'], {
        stdio: 'inherit',
      });
    } else {
      console.log('[fetch-mpv] Extracting via Windows tar.exe...');
      execFileSync('tar.exe', ['-xf', archivePath, '-C', extractDir, 'mpv.exe'], {
        stdio: 'inherit',
      });
    }

    const extractedExe = path.join(extractDir, 'mpv.exe');
    if (!fs.existsSync(extractedExe)) {
      throw new Error('mpv.exe was not found after extraction');
    }
    await fsp.copyFile(extractedExe, targetExe);

    const d3d = path.join(extractDir, 'd3dcompiler_43.dll');
    if (fs.existsSync(d3d)) {
      await fsp.copyFile(d3d, path.join(TARGET_DIR, 'd3dcompiler_43.dll'));
    }

    const ver = execFileSync(targetExe, ['--version'], { encoding: 'utf8' }).split(/\r?\n/)[0];
    const stat = await fsp.stat(targetExe);
    console.log(`[fetch-mpv] Ready: ${targetExe} (${(stat.size / 1048576).toFixed(1)} MB) -> ${ver}`);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error('[fetch-mpv] FAILED:', err);
  process.exit(1);
});
