/* eslint-disable no-console */
/**
 * Generates official Microsoft winget-pkgs v1.6.0 multi-file manifests for VortixTV for Windows
 * under `winget/manifests/r/Rusty24h/VortixTV/<version>/` using the real SHA-256 of the built
 * NSIS installer (`release/VortixTV-<version>-win-x64-setup.exe`).
 *
 * Usage:
 *   node scripts/update-winget-manifest.cjs
 *   node scripts/update-winget-manifest.cjs --version 1.3.0 --installer release/VortixTV-1.3.0-win-x64-setup.exe
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');

function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex').toUpperCase();
}

function buildWingetManifestFiles({ version, sha256, releaseDate }) {
  const cleanVer = String(version).replace(/^v/i, '').trim();
  const dateStr = releaseDate || new Date().toISOString().slice(0, 10);
  const installerUrl = `https://github.com/Rusty24h/VortixTV-Windows/releases/download/v${cleanVer}/VortixTV-${cleanVer}-win-x64-setup.exe`;

  const versionYaml = `# Created using VortixTV release tooling
# yaml-language-server: $schema=https://aka.ms/winget-manifest.version.1.6.0.schema.json

PackageIdentifier: Rusty24h.VortixTV
PackageVersion: ${cleanVer}
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.6.0
`;

  const installerYaml = `# Created using VortixTV release tooling
# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.1.6.0.schema.json

PackageIdentifier: Rusty24h.VortixTV
PackageVersion: ${cleanVer}
Platform:
- Windows.Desktop
MinimumOSVersion: 10.0.17763.0
InstallerType: nullsoft
Scope: user
InstallModes:
- interactive
- silent
InstallerSwitches:
  Silent: /S
  SilentWithProgress: /S
UpgradeBehavior: install
FileExtensions:
- m3u
- m3u8
ReleaseDate: ${dateStr}
Installers:
- Architecture: x64
  InstallerUrl: ${installerUrl}
  InstallerSha256: ${String(sha256).toUpperCase()}
ManifestType: installer
ManifestVersion: 1.6.0
`;

  const localeYaml = `# Created using VortixTV release tooling
# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.1.6.0.schema.json

PackageIdentifier: Rusty24h.VortixTV
PackageVersion: ${cleanVer}
PackageLocale: en-US
Publisher: Rusty24h
PublisherUrl: https://github.com/Rusty24h
PublisherSupportUrl: https://github.com/Rusty24h/VortixTV-Windows/issues
Author: Rusty24h
PackageName: VortixTV
PackageUrl: https://github.com/Rusty24h/VortixTV-Windows
License: MIT
LicenseUrl: https://github.com/Rusty24h/VortixTV-Windows/blob/main/LICENSE
Copyright: Copyright (c) 2026 Rusty24h
ShortDescription: Standalone Windows x64 IPTV player for Stalker MAG, Xtream Codes, M3U/M3U8, MPEG-DASH & ClearKey DRM with built-in Dolby E-AC-3 audio and bundled MPV.
Description: >-
  VortixTV for Windows is a fast, standalone Windows x64 desktop IPTV player supporting Stalker/Ministra MAG portals,
  Xtream Codes APIs, M3U/M3U8 playlists, MPEG-DASH & ClearKey DRM, XMLTV EPG guides, built-in Dolby AC-3/E-AC-3 WASM audio,
  in-window hardware MPV with Win32 compositing and live picture controls, keyless online subtitle search (.srt/.vtt/.ass + RTL),
  scheduled DVR recording, resumable offline VOD/season downloads, Multi-View 2x2, and VTX1 sync codes.
Moniker: vortixtv
Tags:
- iptv
- media-player
- mpv
- m3u
- stalker
- xtream
- xmltv
- epg
- dvr
- video-player
ReleaseNotesUrl: https://github.com/Rusty24h/VortixTV-Windows/releases/tag/v${cleanVer}
ManifestType: defaultLocale
ManifestVersion: 1.6.0
`;

  return {
    'Rusty24h.VortixTV.yaml': versionYaml,
    'Rusty24h.VortixTV.installer.yaml': installerYaml,
    'Rusty24h.VortixTV.locale.en-US.yaml': localeYaml,
  };
}

function writeWingetManifests({ version, sha256, releaseDate, outRoot }) {
  const cleanVer = String(version).replace(/^v/i, '').trim();
  const dir = path.join(outRoot || path.join(REPO_ROOT, 'winget', 'manifests'), 'r', 'Rusty24h', 'VortixTV', cleanVer);
  fs.mkdirSync(dir, { recursive: true });
  const files = buildWingetManifestFiles({ version: cleanVer, sha256, releaseDate });
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content.replace(/\r\n/g, '\n'), 'utf8');
  }
  return { dir, files: Object.keys(files) };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const version = getArg('--version') || pkg.version;
  const installerPath =
    getArg('--installer') ||
    path.join(REPO_ROOT, 'release', `VortixTV-${version}-win-x64-setup.exe`);
  let sha256 = getArg('--sha256');
  if (!sha256) {
    if (!fs.existsSync(installerPath)) {
      console.error(`Installer not found at ${installerPath}. Run "npm run dist:win" first or pass --sha256.`);
      process.exit(1);
    }
    sha256 = computeFileSha256(installerPath);
  }
  const res = writeWingetManifests({ version, sha256 });
  console.log(`Generated Winget v1.6.0 manifests for v${version} (SHA256=${sha256})`);
  console.log(`Directory: ${res.dir}`);
  console.log(`Files: ${res.files.join(', ')}`);
}

module.exports = {
  buildWingetManifestFiles,
  computeFileSha256,
  writeWingetManifests,
};
