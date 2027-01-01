<div align="center">
  <img src="build/icon.png" alt="VortixTV Logo" width="96" height="96" />
  <h1>VortixTV for Windows — Standalone x64 Desktop IPTV Player</h1>
  <p><strong>Stalker MAG • Xtream Codes • M3U / M3U8 • MPEG-DASH &amp; ClearKey DRM • Built-In Dolby E-AC-3 Audio • Bundled MPV</strong></p>

  <p>
    <a href="https://github.com/Rusty24h/VortixTV-Windows/releases/latest">
      <img src="https://img.shields.io/badge/Version-1.3.6-00e676?style=for-the-badge" alt="Version 1.3.6" />
    </a>
    <img src="https://img.shields.io/badge/Windows-10_%2F_11_(x64)-0078D6?style=for-the-badge&logo=windows&logoColor=white" alt="Windows 10/11 x64" />
    <img src="https://img.shields.io/badge/Electron_35-React_19_+_TypeScript-3b82f6?style=for-the-badge&logo=electron&logoColor=white" alt="Electron 35 + React 19" />
    <img src="https://img.shields.io/badge/Protocols-Stalker_%7C_Xtream_%7C_M3U8_%7C_DASH_%7C_DRM-a855f7?style=for-the-badge" alt="Supported Protocols" />
    <a href="https://ko-fi.com/rusty24h">
      <img src="https://img.shields.io/badge/Ko--fi-Support%20This%20Project-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white" alt="Ko-fi" />
    </a>
  </p>

  <br />
  <img src="docs/screenshots/live-tv.png" alt="VortixTV for Windows — Live TV Workspace with GPU Ambient Cinema Glow and EPG Timeline" width="96%" />
  <p><sub><em>Live TV Workspace featuring Liquid Glass UI, GPU Ambient Cinema Glow, live EPG Now/Next timeline, and one-click MPV/VLC handoff.</em></sub></p>
</div>

**VortixTV for Windows** is a fast, standalone Windows x64 desktop IPTV player inspired by [VortixTV for Samsung Tizen TVs](https://github.com/Rusty24h/VortixTV). Built with **Electron, React, TypeScript, and Tailwind CSS**, it combines a pure pass-through loopback HTTP proxy (`127.0.0.1`), an off-thread Worker engine capable of indexing **300,000+ live channels, movies, and series**, an in-renderer **WASM Dolby AC-3 / E-AC-3 audio decoder**, and a **pre-bundled Windows `mpv.exe`** (plus external VLC support) inside a sleek **Liquid Glass / Classic Dark / Black OLED** frameless desktop interface.

---

## 📑 Table of Contents

- [📸 Screenshots](#-screenshots)
- [✨ Key Features](#-key-features)
  - [📡 Multi-Protocol & Mega-Portal Engine](#-multi-protocol--mega-portal-engine)
  - [🎬 Playback, Dolby E-AC-3 Audio & External Players](#-playback-dolby-e-ac-3-audio--external-players)
  - [🍿 Full-Screen Cinema VOD & Binge Controls](#-full-screen-cinema-vod--binge-controls)
  - [📅 Smart EPG, Catch-Up, Scheduled DVR & Multi-View](#-smart-epg-catch-up-scheduled-dvr--multi-view)
  - [👤 Profiles, Avatars & VTX1 Sync](#-profiles-avatars--vtx1-sync)
  - [🛠️ Desktop System Tools & Diagnostics](#️-desktop-system-tools--diagnostics)
- [⬇️ Quick Start — Install on Windows (Recommended)](#️-quick-start--install-on-windows-recommended)
- [💻 Run & Build from Source (Developers)](#-run--build-from-source-developers)
- [⌨️ Keyboard Shortcuts](#️-keyboard-shortcuts)
- [📂 Project Structure](#-project-structure)
- [License](#license)
- [Disclaimer](#disclaimer)

---

## 📸 Screenshots

> All screenshots below were captured live in VortixTV using open-license **[Blender Foundation / Blender Studio Open Movies](https://studio.blender.org/films/)** (*CC-BY 2.5 / 3.0 / 4.0*) and free-to-air public / public-domain live broadcasts (*NASA TV Media*, *Europe by Satellite*, *NHK World*, *DW*, *France 24*, *PBS*).

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/home-hub.png" alt="VortixTV Home Hub Dashboard" width="100%" /><br />
      <strong>Home Hub Dashboard</strong><br />
      <sub>Continue Watching, Favorite Live Channels with live EPG titles, and Favorite Movies &amp; Series.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/live-tv.png" alt="Live TV Workspace with GPU Ambient Cinema Glow" width="100%" /><br />
      <strong>Live TV &amp; GPU Ambient Cinema Glow</strong><br />
      <sub>Built-in Web Player default, dynamic edge backlight, Catch-Up badge, and EPG timeline.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/epg-guide.png" alt="2D Multi-Channel EPG Guide with Live Preview" width="100%" /><br />
      <strong>2D Multi-Channel EPG Guide (<code>G</code>)</strong><br />
      <sub>Live video preview above a multi-hour timeline grid with Reminders &amp; Scheduled DVR.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/cinema-grid.png" alt="Movies and Series Poster Wall" width="100%" /><br />
      <strong>Movies &amp; Series Catalog</strong><br />
      <sub>Edge-to-edge poster wall, Continue Watching, Quick Clean, custom Lists, and per-mode player toggle.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/cinema-details.png" alt="Full-Screen Cinema Details Hero" width="100%" /><br />
      <strong>Full-Screen Cinema Details</strong><br />
      <sub>Blurred backdrop hero, ratings, offline download, watchlist, clickable Cast chips, and More Like This.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/global-search.png" alt="5-Tab Global Search Command Palette" width="100%" /><br />
      <strong>5-Tab Global Search (<code>Ctrl+K</code>)</strong><br />
      <sub>Instant search across All, Live TV, airing EPG Guide shows, Movies, and Series.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/first-run-setup.png" alt="First-Run IPTV Source Setup Wizard" width="100%" /><br />
      <strong>First-Run Source Setup Wizard</strong><br />
      <sub>Standalone onboarding for Xtream Codes, Stalker MAG, M3U/M3U8, and <code>VTX1:</code> Sync with 3D avatars.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/settings-appearance.png" alt="Appearance Settings and Themes" width="100%" /><br />
      <strong>Themes &amp; Appearance Settings</strong><br />
      <sub>Liquid Glass, Classic Dark &amp; Black OLED themes, 7 accent palettes, UI Scale, and Ambient Glow.</sub>
    </td>
  </tr>
</table>

---

## ✨ Key Features

### 📡 Multi-Protocol & Mega-Portal Engine
- **Stalker / Ministra (MAG250 / MAG254 / MAG322):** Full handshake, token persistence, automatic 401 token refresh, HLS ↔ TS failover, `create_link`, TV Archive / Catch-Up, and Short/Full EPG.
- **Xtream Codes API:** Fast indexing of 300k+ item portals (`Live`, `VOD`, `Series`), account expiry & active connection status pill (`Exp YYYY-MM-DD · 0/1 conn`), and Catch-Up archive playback.
- **M3U / M3U8 / MPEG-DASH & ClearKey DRM:** Parses `#KODIPROP`, `#EXTVLCOPT`, pipe headers (`|User-Agent=...&Referer=...`), local `.m3u/.m3u8` file associations, and ClearKey / Widevine MPD manifests via Shaka Player.
- **Off-Thread 250k+ Catalog Worker & Live EPG Program Search:** Dedicated Node.js Worker Thread with NDJSON disk partitions and inverted-index 5-tab **`Ctrl+K`** unified search (`All`, `Live TV`, `Guide`, `Movies`, `Series`) across channels, **live & upcoming EPG TV shows** (with 1-click Tune, Remind & Record), movies, series, profiles, and settings in milliseconds.
- **VortixTV Home Hub & Modern First-Run Source Setup Wizard:** Unified **Home** dashboard with **Continue Watching**, **Favorite Live Channels** (with live EPG Now titles), **Favorite Movies & Series**, **Recently Watched**, **Quick Jump** shortcuts, spotlight discovery carousels, and a standalone **Add IPTV Source** setup wizard that launches automatically on fresh installs for one-click Xtream Codes, Stalker MAG, M3U/M3U8, or `VTX1:` onboarding.
- **Mega-Portal Catalog Curation:** **Quick Clean** bulk country/language prefix filter, **Strip Country Prefixes** toggle (`US | `, `UK - `, `[FR] `), optional **Hide Divider / Header Channels** toggle (`##### ... #####` stay clickable when shown and are hidden from both Live TV and `Ctrl+K` Search when enabled), Pin/Hide/Reorder categories, Hide Empty & Hide Adult categories, **Channel Editor & Custom Groups**, Duplicate Quality merge (`2x`/`3x` backup links), and **Merged Multi-Playlist Live View**.

### 🎬 Playback, Dolby E-AC-3 Audio & External Players
- **Built-In Multi-Engine Web Player (Live TV Default), Smart Live Failover & Live Stream Health Graph:** Live TV plays on the built-in **Web Player** by default (with independent Live TV vs. Movies & Series default player selectors in Settings), automatically routing streams across **`hls.js`**, **`mpegts.js`**, **`shaka-player`**, and native HTML5 video with automatic `.ts` ↔ `.m3u8` live failover, terminal HTTP `458`/`456`/`429` fail-fast handling, mid-stream stall watchdog, **Smart Backup Channel Failover** (`RAW` → `FHD` → `HD` mirror auto-switch), proxy `#EXTM3U` content sniffing, and a clickable telemetry HUD that opens a floating **Stream Health Graph** popover (real-time bitrate sparkline, Buffer Ahead bar, FPS, resolution, dropped frames, and codecs over both Web and MPV).
- **GPU Ambient Cinema Glow & Auto-Hide Controls (Windowed + Fullscreen):** Zero-readback GPU edge backlight (`Off` / `Subtle` / `Vivid`) sampled live from the playing video at 60Hz-locked performance, plus configurable **Auto-Hide Controls** (`Off` / `3s` / `5s` / `7s` / `10s`) that smoothly fades player chrome in both windowed and fullscreen playback and wakes immediately on pointer or keyboard input.
- **In-Window Native Win32 Hardware MPV Compositor (`MPV HW`), 200% Software Volume Boost & External VLC:** Ships with official Windows x64 `mpv.exe` ready out of the box—playing hardware-accelerated 4K HEVC/HDR and Dolby AC-3 / E-AC-3 / DTS / TrueHD audio seamlessly inside VortixTV's player stage using native Win32 compositing (`WS_EX_TOOLWINDOW` + `ClientToScreen` 0 px placement + pixel-exact `ExtCreateRegion` rounded cutouts so floating overlays and menus stay crisp over playing 4K video with zero blackout, no separate taskbar/Alt+Tab entry, and full IPC key/mouse forwarding). Boost quiet streams up to **200% volume** across Web Audio, Dolby WASM, and MPV with automatic **per-channel volume memory** and safe reset when changing channels. Normal AAC/MP3/Opus VODs stay in HTML5, while surround-audio VODs seamlessly route to built-in Native MPV. Closing external VLC during Live TV automatically replays the channel in the Web player.
- **Drag-and-Drop Local Video, Subtitle & Playlist Player Mode:** Drop any local video file (`.mkv`, `.mp4`, `.m4v`, `.mov`, `.webm`, `.ts`, `.m2ts`, `.avi`, `.flv`, `.wmv`) directly onto VortixTV to play immediately via local HTTP Range streaming / Embedded MPV with auto-detected sibling `.srt`/`.vtt`/`.ass` subtitles, 200% boost, live picture controls, resume memory, and free online subtitle search — or drop a `.srt`/`.vtt`/`.ass` directly onto the active player.
- **Native Built-In Dolby AC-3 / E-AC-3 Audio (Web Engine):** Integrated in-renderer WASM FFmpeg (`@audio/decode-eac3`) MSE SourceBuffer with ITU-R BS.775 5.1-to-stereo downmix — plays RAW 50fps Dolby broadcast channels with crisp sound right inside the Web player without transcoding.
- **Live Picture Controls & Broadcast Filters:** Adjust **Deinterlace (1080i Sports)**, **HDR Tone-Mapping** (`Auto` / `BT.2446` / `Hable` / `Clip`), and live **Brightness / Contrast / Saturation** directly inside the 4-tab player menu (`Subtitles | Style | Picture | Audio`) across both Web and Native MPV engines.
- **Draggable & Resizable Floating Mini-Player, Native PiP & Always-on-Top:** Keep Live TV or VOD playing seamlessly in a freely draggable, corner-snapping, resizable floating mini-player while browsing Home, Favorites, History, or Downloads, pop out floating Picture-in-Picture video, or pin VortixTV Always on Top from the title bar.
- **Pro Player Controls, Fullscreen Zapping OSD & Free Keyless Subtitles:** Fullscreen Live TV **Zapping Info Banner** (`PgUp` / `PgDn` channel zapping + `I` info toggle with channel logo, number, and live Now/Next EPG progress), Aspect Ratio switcher (`Fit` / `16:9` / `Zoom` / `Stretch` saved per channel), **Audio Night Mode** dynamic compressor & lip-sync delay, **Sleep Timer**, **Last-Channel Recall (`L`)**, Live numeric channel jump (`0–9`), Auto-Reconnect, multi-encoding local `.SRT`/`.VTT`/`.ASS`/`.SSA` with full **RTL BiDi** support, per-series track/sync memory, **Dual Subtitles**, live in-player subtitle styling, and **Free Keyless Online Subtitle Search** (plus optional OpenSubtitles API key).

### 🍿 Full-Screen Cinema VOD & Binge Controls
- **Full-Screen Cinema Details:** Edge-to-edge poster grid opening into a full-screen blurred backdrop hero with tall poster, TMDB ratings/metadata, clickable **Genre / Director / Cast** discovery chips, trailers, and a full-width **"More Like This"** recommendation shelf.
- **Binge-Watching Tools:** **Up-Next** episode countdown & auto-play, per-series **Skip Intro** floating pill (`-5s`/`+5s` tuning), in-player **Episodes Drawer (`E`)**, **Resume Prompt** dialog, VOD playback speed (`0.5x–2.0x`), `0–9` percentage jumps, and timestamp **VOD Bookmarks (`B`)**.
- **Offline Watchlist & Custom Movie/Series Lists:** Save titles to a built-in local **Watchlist** or create custom collections right inside Cinema Details, Home Hub, and Favorites—no external account required.
- **TMDB & Trakt.tv Integration:** Optional TMDB v3/v4 enrichment + Trakt.tv Device Auth scrobbling, watched sync, and watchlist support.
- **Resumable Offline VOD & Full-Season Downloader with Sidecar `.srt`:** HTTP `206 Range` downloads with automatic exponential-backoff retry on dropped connections, one-click **Download Full Season** batch queuing in Series details, optional free keyless sidecar `.srt` subtitle auto-download & auto-load for offline playback, and configurable **VOD Downloads Folder** (plus **Ask where to save** option) in **Settings → General**.

### 📅 Smart EPG, Catch-Up, Scheduled DVR & Multi-View
- **Auto-Loaded Portal EPG, XMLTV (`.xml` & `.xml.gz`), 12 Regional EPG Presets & Manual Mapping:** Automatically loads built-in **Xtream (`xmltv.php`)** and **Stalker (`get_epg_info`)** portal EPG on startup, plus stream-decompressed gzip XMLTV feeds with **12 one-click regional EPG presets** (US, UK, Canada, Germany, France, Spain, Italy, Netherlands, Poland, Brazil, Arabic/MENA, and Global Sports), persisted local `userData` disk cache for instant startup hydration, trigram fuzzy matching, per-channel right-click EPG override, and automatic background Playlist & EPG refresh schedules.
- **2D Multi-Channel EPG Guide (`G`):** Live video remains visible above the grid; single-click switches channels, double-click switches & closes, click future shows to toggle **🔔 Auto-Tune Reminders**, right-click future shows to queue **🔴 Scheduled DVR Recordings**.
- **Live Time-Shift, Catch-Up & Conflict-Aware DVR:** Live buffer scrubbing (`-15s` rewind & `● LIVE` edge jump), **Start Over** / Catch-Up archive playback, pure pass-through `.ts` DVR recording, scheduled overlap/conflict detection badges & warnings, and **Keyword Watchlist Rules** for automatic recording/auto-tuning.
- **Multi-View 2×2 (`M`):** Watch up to 4 live channels simultaneously with per-tile audio focus, fullscreen expand, and portal connection-limit awareness.

### 👤 Profiles, Avatars & VTX1 Sync
- **Full-Screen "Who's watching?" Picker:** Keyboard & mouse navigable profile switcher with `ACTIVE` & provider badges (`STALKER`/`XTREAM`/`M3U`) and optional launch-on-startup mode.
- **3D Studio Avatar Gallery:** Choose from **22 high-DPI 3D studio character portraits** (*Originals & Heroes*: `Bot`, `Panda`, `Ghost`, `Alien`, `Ninja`, `Knight`, `Wizard` · *Animal Friends*: `Fox`, `Cat`, `Shiba`, `Owl`, `Wolf`, `Tiger`, `Lion`, `Koala`, `Penguin`, `Raccoon`, `Bunny`, `Bear`, `Corgi`, `Sloth`, `Frog`) directly inside **Settings → Profiles**.
- **Tizen-Compatible `VTX1:` Sync Codes & Scannable QR:** Import/export profiles, favorites, and themes seamlessly between VortixTV on Samsung Tizen TVs and VortixTV for Windows via copy-paste or built-in scannable QR codes (Full or Compact QR + `.svg` download), plus per-profile custom HTTP headers (`User-Agent`, `Referer`, `Origin`).
- **Liquid Glass, Classic Dark & Black OLED Themes + UI Scale:** Visual theme selector cards with Full Glass active by default, 7 VortixTV accent palettes, native **UI Scale (`85%–150%`)**, text size & cover density controls, **Show titles under covers** toggle, **Reduce Motion**, **43 fully localized languages** with automatic RTL support, and adult / 18+ categories locked by default with click-to-unlock `scrypt`-hashed **Parental PIN (`0000`)**.

### 🛠️ Desktop System Tools & Diagnostics
- **Reorganized Desktop Settings & Startup Control:** Grouped **APP / LIBRARY / DATA & SYSTEM** settings rail with Startup View, **Window on Startup** (*Last Size & Position*, *Maximized*, or *Fullscreen* + `F11`), and **Minimize to System Tray**.
- **Native Windows Media Controls, Lock-Screen Artwork, Taskbar Preview & Live System Tray:** Full Windows 10/11 SMTC lock-screen and volume-flyout artwork (channel logos, TMDB movie/series posters, live EPG show titles, timeline scrubbing, and hardware Play/Pause/Prev/Next media keys for **both Web and Native MPV**), native Windows Taskbar thumbnail preview buttons (`⏮ | ⏯ | ⏭`), live System Tray activity counts (`Pause All Downloads`), Windows desktop toast notifications for DVR & offline downloads, and a safe-close confirmation guard.
- **In-App GitHub Auto-Updater:** Check, download with progress bar, and restart-to-install updates directly inside **Settings → Backup & System**.
- **Full JSON Backups & `.m3u` Export:** One-click full state backup/restore (`.json`), Favorites playlist export (`.m3u`), and configurable backup reminders.
- **Diagnostics & Customization:** Built-in **Network Speed Benchmark** (Mbps, latency & 4K/HD readiness tier), parallel **Dead Channel Scanner** with 1-click hide, **12h/24h Clock** toggle, and **Customizable Keyboard Shortcuts**.

---

## ⬇️ Quick Start — Install on Windows (Recommended)

No Node.js, coding tools, or external player installation required — `mpv.exe` is pre-bundled!

1. Open the **[Releases Page](https://github.com/Rusty24h/VortixTV-Windows/releases/latest)**.
2. Download either:
   - **`VortixTV-1.3.6-win-x64-setup.exe`** — Standard Windows x64 installer (creates Start Menu/Desktop shortcuts, associates `.m3u`/`.m3u8` files, and supports in-app auto-updates).
   - **`VortixTV-1.3.6-win-x64-portable.exe`** — Standalone portable build (run from any folder or USB drive with zero installation).
3. Launch **VortixTV** → the **Add IPTV Source** setup wizard greets you on first launch to connect your **Xtream Codes**, **Stalker MAG**, or **M3U / M3U8** playlist (or paste a **`VTX1:`** sync code from your Samsung TV!).

### 📦 Install via Windows Package Manager (`winget`)

Official `winget-pkgs` v1.6.0 manifests live in [`winget/manifests/r/Rusty24h/VortixTV/`](winget/manifests/r/Rusty24h/VortixTV/).

- **Once published in `microsoft/winget-pkgs`:**
  ```powershell
  winget install Rusty24h.VortixTV
  ```
- **Or install directly right now from this repository's local manifest:**
  ```powershell
  winget install --manifest winget\manifests\r\Rusty24h\VortixTV\1.3.6
  ```

> 💡 **Windows SmartScreen Note:** Because community builds are unsigned, Windows Defender SmartScreen may prompt on first run. Click **More info → Run anyway** to launch.

---

## 💻 Run & Build from Source (Developers)

### Prerequisites
- **Windows 10 / 11 (x64)**
- **Node.js 20+** and **npm** (`node -v`)
- **Git**

### 1. Clone & Install Dependencies
```powershell
git clone https://github.com/Rusty24h/VortixTV-Windows.git
cd VortixTV-Windows
npm install
```

### 2. (Optional) Download Bundled Windows x64 `mpv.exe`
To include the bundled MPV player inside `resources/mpv/mpv.exe` (gitignored to keep the repo lightweight):
```powershell
npm run fetch:mpv
```

### 3. Run in Development Mode (Vite HMR + Electron)
```powershell
npm run dev
```

### 4. Run Typecheck & Automated Tests (26 Suites / 103 Tests)
```powershell
npm run typecheck
npm test
npm run test:e2e
```

### 5. Build & Package Windows Executables
- **Production build (Electron + Renderer):**
  ```powershell
  npm run build
  ```
- **Unpacked Windows `.exe` (`release\win-unpacked\VortixTV.exe`):**
  ```powershell
  npm run pack:dir
  ```
- **Full Windows x64 NSIS Installer + Portable `.exe` (`release\`):**
  ```powershell
  npm run dist:win
  ```

---

## ⌨️ Keyboard Shortcuts

All primary shortcuts can be rebound anytime in **Settings → Backup & System → Keyboard Shortcuts**.

| Shortcut | Action |
| :--- | :--- |
| `Ctrl` + `K` | Open 5-tab **Global Search** (`All`, `Live TV`, `Guide` EPG shows, `Movies`, `Series`) |
| `PgUp` / `PgDn` · `I` | Fullscreen Live TV: **Zap Next / Previous Channel** & toggle **4s EPG Zapping Banner** |
| `Ctrl` + `+` / `-` / `0` | Scale **UI Size** bigger, smaller, or reset to `100%` |
| `Space` | **Play / Pause** toggle (Web & Embedded MPV) |
| `←` / `→` (`Shift` + `←`/`→`) | Seek **`-10s` / `+10s`** (`±30s` with `Shift`) in VOD, Series & Archive |
| `↑` / `↓` | Increase / decrease **Volume** (`±5%`) |
| `F` / `F11` | Toggle player or desktop window **Fullscreen** |
| Media Keys (`⏯` `⏮` `⏭`) | Windows SMTC Play/Pause, Stop, Seek & Live Channel / Series Episode Prev/Next |
| `G` *(customizable)* | Toggle **2D Multi-Channel EPG Guide** |
| `C` *(customizable)* | Toggle fullscreen **Live Channel Drawer** |
| `E` *(customizable)* | Toggle in-player **Episodes Drawer** (Series) |
| `M` *(customizable)* | Toggle **Multi-View 2×2** workspace |
| `A` *(customizable)* | Cycle **Aspect Ratio** (`Fit` / `16:9` / `Zoom` / `Stretch`) |
| `L` *(customizable)* | **Recall Last Watched** live channel |
| `B` *(customizable)* | Save timestamp **VOD Bookmark** |
| `0` – `9` | Live TV: Numeric channel jump · VOD/Series: Jump to `0%`–`90%` |
| `[` / `]` | Step VOD playback speed (`0.5x` – `2.0x`) |
| `Esc` / `Backspace` | Exit Fullscreen / return from Watch Theater / close active modal |

---

## 📂 Project Structure

```text
VortixTV-Windows/
├── electron/
│   ├── main.ts                      # Frameless BrowserWindow, auto-updater, single-instance lock, powerSaveBlocker
│   ├── preload.ts                   # Sandboxed contextBridge (window.vortixDesktop)
│   ├── ipc/                         # Typed IPC channels & handlers
│   └── services/
│       ├── localProxy.ts            # Pure pass-through 127.0.0.1 proxy (auth token, HLS rewrite, Stalker 401 refresh)
│       ├── catalogWorker.ts         # Dedicated off-thread Node Worker (NDJSON partitions + inverted index)
│       ├── stalkerService.ts        # Stalker/Ministra MAG250/254/322 client & archive links
│       ├── xtreamService.ts         # Xtream Codes API client & timeshift builder
│       ├── m3uService.ts            # M3U / #KODIPROP / pipe-header / ClearKey DRM parser
│       ├── xmltvService.ts          # Streaming .xml & .xml.gz XMLTV parser + fuzzy matcher
│       ├── embeddedMpv.ts           # In-window borderless D3D11 native MPV controller (Named Pipe IPC)
│       ├── win32WindowCompositor.ts # Native Win32 koffi compositor (owner lock, ClientToScreen, SetWindowRgn cutouts)
│       ├── windowsTaskbarControls.ts# Native Windows Taskbar hover-preview media buttons (setThumbarButtons)
│       ├── mpvPlayer.ts             # External MPV controller (Windows Named Pipe IPC)
│       ├── vlcPlayer.ts             # External VLC controller (HTTP Basic Auth status polling)
│       ├── dvrRecorder.ts           # Pure pass-through .ts live DVR recorder
│       ├── vodDownloader.ts         # Resumable HTTP Range offline VOD downloader (auto-retry + sidecar .srt)
│       ├── openSubtitlesService.ts  # Multi-encoding subtitle loader, keyless free search & OpenSubtitles API
│       ├── tmdbService.ts           # TMDB v3/v4 metadata & recommendations enrichment
│       ├── traktService.ts          # Trakt.tv Device Auth & scrobbling
│       ├── diagnosticsService.ts    # Speed benchmark, HTTP dead-channel prober & Favorites .m3u export
│       ├── appUpdateService.ts      # Public GitHub Releases auto-updater & NSIS differential self-updater
│       ├── profileStore.ts          # Persisted profiles, settings, favorites, history, scrypt PIN & JSON backups
│       └── vtxSync.ts               # Tizen-compatible VTX1: sync encoder/decoder
├── src/
│   ├── App.tsx                      # Root shell with lazyWithPreload chunks & moveBefore() video parking
│   ├── hooks/                       # Modular hooks (useWindowsMediaControls, useDownloadsAndDvr, useEpgAutomation, shortcuts)
│   ├── assets/                      # VortixTV brand assets & 22 high-DPI 3D Studio profile avatars
│   ├── components/                  # Modular workspaces + player/, settings/, and vod/ sub-modules
│   ├── core/                        # PlayerController, MediaSessionBridge, Dolby WASM Audio Bridge, SubtitleEngine, etc.
│   ├── i18n/                        # 43 localized languages with RTL support
│   └── shared/types/                # Shared TypeScript contracts across Electron & renderer
├── winget/manifests/                # Official Microsoft winget-pkgs v1.6.0 manifests (Rusty24h.VortixTV)
├── scripts/                         # fetch-mpv.mjs, update-winget-manifest.cjs, e2e-playback.cjs
├── .github/workflows/               # Automated Windows CI (typecheck/tests/build) & tagged Release builds
├── tests/                           # 26 Vitest suites (103 automated tests)
└── electron-builder.yml             # Windows x64 NSIS + Portable packaging & GitHub auto-updater config
```

---

## License

This project is licensed under the [MIT License](LICENSE) — free for personal and community use.
Microsoft and Windows are trademarks of their respective owners. This application is an independent client implementation.

## Disclaimer

This application is provided for personal use with legally obtained content. VortixTV for Windows does not include, host, sell, or provide any IPTV playlists, channels, streams, or media content. The developer is not responsible for third-party playlists, external content, or compatibility issues on unsupported devices.
