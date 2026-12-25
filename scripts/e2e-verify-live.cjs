/* eslint-disable no-console */
/**
 * VortixTV Windows — Exhaustive Live End-to-End & Performance Verification Suite
 *
 * Launches the built Electron app against the user's real configured profiles & local
 * Electron runtime via Chrome DevTools Protocol (CDP), exercises every UI workspace,
 * protocol, player engine, modal, and setting one by one, restores any temporary test
 * state, and prints a structured pass/fail report + post-GC memory/jank telemetry.
 *
 * Usage: node scripts/e2e-verify-live.cjs
 */
const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const ELECTRON_EXE = path.join(REPO_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const CDP_PORT = 9255;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 1;
    this.pending = new Map();
    this.consoleErrors = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('message', (evt) => {
        const msg = JSON.parse(String(evt.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method === 'Runtime.exceptionThrown') {
          this.consoleErrors.push(
            msg.params?.exceptionDetails?.exception?.description ||
              msg.params?.exceptionDetails?.text ||
              'Uncaught exception'
          );
        } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          this.consoleErrors.push(
            (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
          );
        }
      });
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  async getMetrics() {
    const res = await this.send('Performance.getMetrics');
    const map = {};
    for (const m of res.metrics || []) map[m.name] = m.value;
    return {
      heapMB: Number(((map.JSHeapUsedSize || 0) / 1048576).toFixed(2)),
      nodes: map.Nodes || 0,
      listeners: map.JSEventListeners || 0,
    };
  }
  close() {
    try {
      this.ws?.close();
    } catch {}
  }
}

async function waitForCdpTarget(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json`);
      const targets = await r.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(300);
  }
  throw new Error('Timed out waiting for Electron CDP target');
}

(async () => {
  const results = [];
  const record = (name, ok, detail) => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  };

  const child = spawn(ELECTRON_EXE, [REPO_ROOT, `--remote-debugging-port=${CDP_PORT}`], {
    stdio: 'ignore',
    detached: false,
  });

  let cdp;
  try {
    const target = await waitForCdpTarget(CDP_PORT);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');

    await cdp.eval(`(() => {
      window.__e2eLongTasks = [];
      try {
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            window.__e2eLongTasks.push(Math.round(e.duration));
          }
        }).observe({ entryTypes: ['longtask'] });
      } catch {}
    })()`);

    // 1. Wait for app bootstrap + catalog hydration
    const t0 = Date.now();
    for (let i = 0; i < 60; i++) {
      const ready = await cdp.eval(`(() => {
        const home = document.querySelector('[data-home-hub="true"]');
        const chs = document.querySelectorAll('section[aria-label="Live TV Channels"] button');
        return Boolean(window.vortixDesktop && (home || chs.length >= 5));
      })()`);
      if (ready) break;
      await sleep(350);
    }
    await sleep(1000);
    // Verify VortixTV Home Hub & default PIN 0000 parental lock, then jump to Live TV via Home Quick Jump
    const homeAndPinCheck = await cdp.eval(`(async () => {
      Array.from(document.querySelectorAll('aside button')).find((b) => /^Home$/i.test((b.textContent || '').trim()))?.click();
      await new Promise((r) => setTimeout(r, 450));
      const homeEl = document.querySelector('[data-home-hub="true"]');
      const hasQuickJump = Boolean(homeEl?.querySelector('button[data-home-quick="quick-live"]'));
      const settings = await window.vortixDesktop.profiles.getSettings();
      const pin0000Valid = await window.vortixDesktop.parental.verifyPin('0000');
      homeEl?.querySelector('button[data-home-quick="quick-live"]')?.click();
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (document.querySelectorAll('section[aria-label="Live TV Channels"] button').length >= 5) break;
      }
      return {
        homeVisible: Boolean(homeEl),
        hasQuickJump,
        parentalEnabled: Boolean(settings.parentalEnabled),
        pin0000Valid,
        liveHydrated: document.querySelectorAll('section[aria-label="Live TV Channels"] button').length >= 5,
      };
    })()`);
    await cdp.send('HeapProfiler.collectGarbage');
    const baseline = await cdp.getMetrics();
    const bridgeInfo = await cdp.eval(`(async () => {
      const ver = await window.vortixDesktop.app.getVersion();
      const profs = await window.vortixDesktop.profiles.list();
      const players = await window.vortixDesktop.detectPlayers();
      return { ver, profileCount: profs.profiles.length, activeProfileId: profs.activeProfileId, profiles: profs.profiles.map((p) => ({ id: p.id, name: p.name, type: p.type })), mpv: players.mpv, vlc: players.vlc };
    })()`);
    record(
      '01. Bootstrap, Home Hub, Default PIN 0000 & Hydration',
      bridgeInfo.profileCount >= 1 &&
        homeAndPinCheck.homeVisible &&
        homeAndPinCheck.hasQuickJump &&
        homeAndPinCheck.parentalEnabled &&
        homeAndPinCheck.pin0000Valid &&
        homeAndPinCheck.liveHydrated,
      {
        hydrationMs: Date.now() - t0,
        version: bridgeInfo.ver,
        profiles: bridgeInfo.profileCount,
        homeAndPinCheck,
        baseline,
      }
    );

    // 2. Bundled MPV / VLC Detection
    record('02. External Players Detection (Bundled MPV)', Boolean(bridgeInfo.mpv?.found), {
      mpvFound: bridgeInfo.mpv?.found,
      mpvSource: bridgeInfo.mpv?.source,
      vlcFound: bridgeInfo.vlc?.found,
    });

    // 3. TitleBar Shell & Sidebar Collapse/Expand
    const shellCheck = await cdp.eval(`(async () => {
      const header = document.querySelector('header');
      const badge = document.querySelector('[data-account-status-badge="true"]');
      const aside = document.querySelector('aside');
      const wBefore = aside?.getBoundingClientRect().width || 0;
      const collapseBtn = aside?.querySelector('button');
      collapseBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const wCollapsed = aside?.getBoundingClientRect().width || 0;
      collapseBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const wRestored = aside?.getBoundingClientRect().width || 0;
      return {
        hasHeader: Boolean(header),
        accountBadge: badge?.textContent?.trim() || '',
        wBefore: Math.round(wBefore),
        wCollapsed: Math.round(wCollapsed),
        wRestored: Math.round(wRestored),
      };
    })()`);
    record(
      '03. TitleBar, Account Badge & Sidebar Collapse',
      shellCheck.hasHeader && shellCheck.wCollapsed < shellCheck.wBefore && shellCheck.wRestored === shellCheck.wBefore,
      shellCheck
    );

    // 4. Full-Screen "Who's Watching?" Profile Picker + Avatar Gallery
    const pickerCheck = await cdp.eval(`(async () => {
      document.querySelector('header button[title="Profiles"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      Array.from(document.querySelectorAll('header button')).find((b) => /Who's Watching/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 350));
      const dlg = document.querySelector('dialog#profile-picker-modal[open]');
      const box = dlg?.querySelector('.profile-avatar-box')?.getBoundingClientRect();
      const imgs = Array.from(dlg?.querySelectorAll('img.profile-avatar-img') || []);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      const manageFocused = Boolean(dlg?.querySelector('#btn-manage-profiles.focused'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      return {
        opened: Boolean(dlg),
        boxPx: box ? Math.round(box.width) : 0,
        imgsLoaded: imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0),
        manageFocused,
      };
    })()`);
    record(
      '04. Profile Picker & Keyboard Nav',
      pickerCheck.opened && pickerCheck.imgsLoaded && pickerCheck.manageFocused && pickerCheck.boxPx >= 110 && pickerCheck.boxPx <= 156,
      pickerCheck
    );

    // 5. Profile Avatar Gallery in Settings -> Profiles (switch & restore)
    const avatarGalleryCheck = await cdp.eval(`(async () => {
      Array.from(document.querySelectorAll('button')).find((b) => /^Settings$/i.test((b.getAttribute('aria-label') || '').trim()))?.click();
      await new Promise((r) => setTimeout(r, 300));
      const profNav = Array.from(document.querySelectorAll('dialog[open] nav button')).find((b) => /^Profiles$/i.test((b.textContent || '').trim()));
      profNav?.click();
      await new Promise((r) => setTimeout(r, 250));
      const avBtn = Array.from(document.querySelectorAll('dialog[open] button')).find((b) => /^Avatar$/i.test((b.textContent || '').trim()));
      avBtn?.click();
      await new Promise((r) => setTimeout(r, 300));
      const dlgs = Array.from(document.querySelectorAll('dialog[open]'));
      const gal = dlgs[dlgs.length - 1];
      const txt = gal?.innerText || '';
      const imgs = Array.from(gal?.querySelectorAll('img') || []);
      document.querySelector('button[aria-label="Close Avatar Picker"]')?.click();
      document.querySelector('button[aria-label="Close Settings"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      return {
        hasHeroes: /Originals & Heroes/i.test(txt),
        hasAnimals: /Animal Friends/i.test(txt),
        loadedCount: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
      };
    })()`);
    record(
      '05. Profile Avatar Gallery (22 High-DPI 3D Studio Avatars)',
      avatarGalleryCheck.hasHeroes && avatarGalleryCheck.hasAnimals && avatarGalleryCheck.loadedCount >= 22,
      avatarGalleryCheck
    );

    // 6. Multi-Protocol Switching (Stalker + M3U + back to original Xtream profile)
    const origProfileId = bridgeInfo.activeProfileId;
    const stalkerProf = bridgeInfo.profiles.find((p) => p.type === 'stalker');
    const m3uProf = bridgeInfo.profiles.find((p) => p.type === 'm3u');
    const switchAndCount = async (profName) => {
      await cdp.eval(`(async () => {
        document.querySelector('header button[title="Profiles"]')?.click();
        await new Promise((r) => setTimeout(r, 200));
        const btn = Array.from(document.querySelectorAll('header button')).find((b) => (b.textContent || '').includes(${JSON.stringify(profName)}));
        btn?.click();
      })()`);
      await sleep(2500);
      return cdp.eval(`(() => {
        const liveBadge = Array.from(document.querySelectorAll('aside button')).find((b) => /Live TV/i.test(b.textContent || ''))?.textContent?.trim() || '';
        const rows = document.querySelectorAll('section[aria-label="Live TV Channels"] div[class*="group w-full"]').length;
        return { liveBadge, visibleRows: rows };
      })()`);
    };
    if (stalkerProf) {
      const stRes = await switchAndCount(stalkerProf.name);
      record('06a. Stalker MAG Protocol Profile Switch', stRes.visibleRows > 0, stRes);
    }
    if (m3uProf) {
      const m3uRes = await switchAndCount(m3uProf.name);
      record('06b. M3U / XMLTV Protocol Profile Switch', m3uRes.visibleRows > 0, m3uRes);
    }
    const origProf = bridgeInfo.profiles.find((p) => p.id === origProfileId);
    if (origProf) {
      const backRes = await switchAndCount(origProf.name);
      record('06c. Xtream Mega-Portal Profile Restore', backRes.visibleRows > 0, backRes);
    }

    // 7. Quick Clean Modal (Prefix Filter, Pin & Order, Dedup, Adult/Empty toggles)
    const qcCheck = await cdp.eval(`(async () => {
      document.querySelector('button[aria-label="Quick clean categories"]')?.click();
      await new Promise((r) => setTimeout(r, 300));
      const dlg = document.querySelector('dialog[open]');
      const hasPrefixes = /By Prefix/i.test(dlg?.innerText || '');
      const pinTab = Array.from(dlg?.querySelectorAll('button') || []).find((b) => /Pin & Order/i.test(b.textContent || ''));
      pinTab?.click();
      await new Promise((r) => setTimeout(r, 250));
      const hasPinRows = (dlg?.querySelectorAll('button[title*="Pin"]').length || 0) > 0;
      document.querySelector('button[aria-label="Close Quick Clean"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      return { opened: Boolean(dlg), hasPrefixes, hasPinRows };
    })()`);
    record('07. Quick Clean & Category Pin/Order Modal', qcCheck.opened && qcCheck.hasPrefixes && qcCheck.hasPinRows, qcCheck);

    // 8. Right-Click Menu, Channel Editor & Custom Group CRUD + Map EPG Dialog + Merged Playlists
    const chManageCheck = await cdp.eval(`(async () => {
      const row = document.querySelector('section[aria-label="Live TV Channels"] div[class*="group w-full"]');
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 250, clientY: 250 }));
      await new Promise((r) => setTimeout(r, 200));
      const menuText = document.body.innerText;
      const hasAllCtxActions =
        /Play in Built-in Player/i.test(menuText) &&
        /Open in External MPV/i.test(menuText) &&
        /Open in External VLC/i.test(menuText) &&
        /Map EPG channel/i.test(menuText);

      // Open Channel Editor -> create temporary Custom Group -> verify -> delete!
      Array.from(document.querySelectorAll('button')).find((b) => /Edit Channel.*Custom Groups/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 250));
      const grpInput = document.querySelector('dialog[open] input[placeholder*="New group name"]');
      let customGroupWorked = false;
      if (grpInput) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(grpInput, 'QA Temp Group');
        grpInput.dispatchEvent(new Event('input', { bubbles: true }));
        Array.from(document.querySelectorAll('dialog[open] button')).find((b) => /Create/i.test(b.textContent || ''))?.click();
        await new Promise((r) => setTimeout(r, 250));
        customGroupWorked = /QA Temp Group/i.test(document.querySelector('dialog[open]')?.innerText || '');
        const delGrp = Array.from(document.querySelectorAll('dialog[open] button')).find((b) => /Delete group QA Temp Group/i.test(b.getAttribute('aria-label') || ''));
        delGrp?.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      document.querySelector('button[aria-label="Close Channel Editor"]')?.click();
      await new Promise((r) => setTimeout(r, 200));

      // Open Map EPG dialog via context menu
      row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 250, clientY: 250 }));
      await new Promise((r) => setTimeout(r, 150));
      Array.from(document.querySelectorAll('button')).find((b) => /Map EPG channel/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 200));
      const mapDialogOpen = /Map EPG Channel Override/i.test(document.body.innerText);
      Array.from(document.querySelectorAll('button')).find((b) => /^Cancel$/i.test((b.textContent || '').trim()))?.click();
      await new Promise((r) => setTimeout(r, 150));

      // Toggle Merged Multi-Playlist View ON -> OFF
      const mergeBtn = document.querySelector('button[aria-label="Toggle merged playlists"]');
      let mergedText = '';
      if (mergeBtn) {
        mergeBtn.click();
        await new Promise((r) => setTimeout(r, 700));
        mergedText = document.querySelector('select[aria-label="Channel Category"] option')?.textContent?.trim() || '';
        mergeBtn.click();
        await new Promise((r) => setTimeout(r, 350));
      }
      return { hasAllCtxActions, customGroupWorked, mapDialogOpen, mergedText };
    })()`);
    record(
      '08. Channel Context Menu, Custom Groups, Map EPG & Merged Portals',
      chManageCheck.hasAllCtxActions && chManageCheck.customGroupWorked && chManageCheck.mapDialogOpen && /All Portals/i.test(chManageCheck.mergedText),
      chManageCheck
    );

    // 9. Live Dolby E-AC-3 WASM Playback + Live Time-Shift + Player Controls + Recall + Channel Drawer + Live DVR .ts Record!
    await cdp.eval(`(async () => {
      const inp = document.querySelector('section[aria-label="Live TV Channels"] input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'SKY SPORT NEWS');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 700));
      const btns = Array.from(document.querySelectorAll('section[aria-label="Live TV Channels"] button'));
      const rawBtn = btns.find((b) => /UK: SKY SPORT NEWS/i.test(b.textContent || '') && /RAW|ᴿᴬᵂ/i.test(b.textContent || '')) ||
                     btns.find((b) => /SKY SPORT NEWS/i.test(b.textContent || ''));
      rawBtn?.click();
    })()`);
    await sleep(7500);

    const livePlayerCheck = await cdp.eval(`(async () => {
      const v = document.querySelector('video');
      const readyBeforeSeek = v?.readyState || 0;
      const resBeforeSeek = (v?.videoWidth || 0) + 'x' + (v?.videoHeight || 0);
      const dbg = typeof window.__vortixDolbyStats === 'function' ? window.__vortixDolbyStats() : null;
      const warnVisible = /EAC3 is not fully supported/i.test(document.body.innerText);

      // Test Time-Shift -15s & LIVE edge jump (use exact title selectors!)
      const minus15Btn = document.querySelector('button[title="Rewind Live Time-Shift 15s"]');
      const timeshiftRange = document.querySelector('input[aria-label="Live time-shift timeline"]');
      minus15Btn?.click();
      await new Promise((r) => setTimeout(r, 600));
      const liveEdgeBtn = document.querySelector('button[title="Jump back to Live Edge"]');
      liveEdgeBtn?.click();
      await new Promise((r) => setTimeout(r, 250));

      // Test Aspect Ratio cycle ('a')
      const getAspect = () => Array.from(document.querySelectorAll('button')).find((b) => /Cycle Aspect Ratio/i.test(b.getAttribute('title') || ''))?.textContent?.trim();
      const aspect0 = getAspect();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
      const aspect1 = getAspect();
      for (let i = 0; i < 3; i++) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
      }

      // Test Sleep Timer (15m -> Off)
      const sleepBtn = document.querySelector('button[aria-label="Sleep timer"]');
      sleepBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      Array.from(document.querySelectorAll('button')).find((b) => /^15 minutes$/i.test((b.textContent || '').trim()))?.click();
      await new Promise((r) => setTimeout(r, 200));
      const sleepActive = /15m/.test(sleepBtn?.textContent || '');
      sleepBtn?.click();
      await new Promise((r) => setTimeout(r, 120));
      Array.from(document.querySelectorAll('button')).find((b) => /^Off$/i.test((b.textContent || '').trim()))?.click();

      // Test Night Mode + Audio Sync Delay inside Audio & Subtitles menu
      const subMenuBtn = document.querySelector('button[aria-label="Audio and subtitle tracks"]');
      subMenuBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      const nightChk = Array.from(document.querySelectorAll('label')).find((l) => /Night Mode/i.test(l.textContent || ''))?.querySelector('input');
      nightChk?.click();
      await new Promise((r) => setTimeout(r, 200));
      const nightOn = /\\bNIGHT\\b/.test(document.body.innerText);
      nightChk?.click();
      subMenuBtn?.click();

      // Test Channel Drawer ('c') open & close
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      const drawerOpened = /Channels \\(/i.test(document.body.innerText) || Boolean(document.querySelector('input[placeholder*="Filter channels"]'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));

      return {
        readyState: Math.max(readyBeforeSeek, v?.readyState || 0),
        res: resBeforeSeek !== '0x0' ? resBeforeSeek : (v?.videoWidth || 0) + 'x' + (v?.videoHeight || 0),
        dolbyChunks: dbg?.decodedChunks || 0,
        dolbyRate: dbg?.lastSampleRate || 0,
        warnVisible,
        hasTimeshift: Boolean(minus15Btn && timeshiftRange),
        aspectCycled: aspect0 !== aspect1,
        sleepActive,
        nightOn,
        drawerOpened,
      };
    })()`);
    record(
      '09. Live Dolby E-AC-3 WASM + Time-Shift + Controls',
      livePlayerCheck.readyState >= 3 &&
        livePlayerCheck.dolbyChunks > 0 &&
        !livePlayerCheck.warnVisible &&
        livePlayerCheck.hasTimeshift &&
        livePlayerCheck.aspectCycled &&
        livePlayerCheck.sleepActive &&
        livePlayerCheck.nightOn &&
        livePlayerCheck.drawerOpened,
      livePlayerCheck
    );

    // 10. Live .ts DVR Recording (Start -> wait 3.5s -> Stop -> verify >0 bytes -> Delete cleanly!)
    const dvrRecordCheck = await cdp.eval(`(async () => {
      const recBtn = Array.from(document.querySelectorAll('button')).find((b) => /^Rec$/i.test((b.textContent || '').trim()));
      if (!recBtn) return { started: false };
      recBtn.click();
      await new Promise((r) => setTimeout(r, 3800));
      const listDuring = await window.vortixDesktop.dvr.list();
      const activeRec = listDuring.find((r) => r.status === 'recording');
      if (activeRec) {
        await window.vortixDesktop.dvr.stop(activeRec.id);
        await new Promise((r) => setTimeout(r, 400));
      }
      const listAfter = await window.vortixDesktop.dvr.list();
      const saved = activeRec ? listAfter.find((r) => r.id === activeRec.id) : listAfter[0];
      const bytes = saved?.bytesWritten || 0;
      if (saved) {
        await window.vortixDesktop.dvr.delete(saved.id);
      }
      return { started: Boolean(activeRec), bytesWritten: bytes, cleanedUp: Boolean(saved) };
    })()`);
    record('10. Live .ts DVR Recording & Clean Cleanup', dvrRecordCheck.started && dvrRecordCheck.bytesWritten > 0, dvrRecordCheck);

    // 11. Last-Channel Recall ('L') & Stop Cleanup (verify Dolby activeBuffers === 0)
    const recallAndStop = await cdp.eval(`(async () => {
      // Clear search box
      const inp = document.querySelector('section[aria-label="Live TV Channels"] input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 500));

      // Click another channel so previousLiveChannel is populated, then press 'L' to recall
      const secondBtn = Array.from(document.querySelectorAll('section[aria-label="Live TV Channels"] div[class*="group w-full"] > button'))[1];
      secondBtn?.click();
      await new Promise((r) => setTimeout(r, 1500));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
      await new Promise((r) => setTimeout(r, 700));
      const stageText = document.querySelector('[data-fullscreen]')?.innerText || '';
      const recalledTitle = /SKY SPORT NEWS/i.test(stageText);

      // Stop playback and verify zero active Dolby buffers
      Array.from(document.querySelectorAll('button')).find((b) => /Stop/i.test(b.getAttribute('aria-label') || b.getAttribute('title') || ''))?.click();
      await new Promise((r) => setTimeout(r, 500));
      const dbg = typeof window.__vortixDolbyStats === 'function' ? window.__vortixDolbyStats() : null;
      return { recalledTitle, dolbyActiveAfterStop: dbg?.activeBuffers ?? 0 };
    })()`);
    record('11. Last-Channel Recall (L) & Zero-Leak Stop', recallAndStop.recalledTitle && recallAndStop.dolbyActiveAfterStop === 0, recallAndStop);

    // 12. Full-Screen Cinema Movies + Binge Controls (Speed, Bookmark, Pro Subtitles, Discovery Chips, More Like This)
    const vodFlowCheck = await cdp.eval(`(async () => {
      Array.from(document.querySelectorAll('aside button')).find((b) => /Movies/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 900));
      const cards = Array.from(document.querySelectorAll('main button')).filter((b) => b.querySelector('img') && b.getBoundingClientRect().height > 150);
      if (cards.length === 0) return { gridCount: 0 };
      cards[0].click();
      await new Promise((r) => setTimeout(r, 900));
      const det = document.querySelector('[data-vod-cinema-details="true"]');
      const detTxt = det?.innerText || '';
      const hasPlayBtn = Array.from(det?.querySelectorAll('button') || []).some((b) => /^(Play|Play in |Resume)/i.test((b.textContent || '').trim()));
      const hasDetails = Boolean(det) && hasPlayBtn && /Download Offline/i.test(detTxt) && /Back to Grid/i.test(detTxt);

      // Play movie -> test speed ']' & '[' + Pro Subtitles popover -> Back
      Array.from(det?.querySelectorAll('button') || []).find((b) => /^(Play|Play in (WEB|MPV|VLC)|Resume)/i.test((b.textContent || '').trim()))?.click();
      await new Promise((r) => setTimeout(r, 2500));
      const resumeDlg = document.querySelector('dialog[open]');
      if (resumeDlg) {
        Array.from(resumeDlg.querySelectorAll('button')).find((b) => /Resume|Start Over/i.test(b.textContent || ''))?.click();
        await new Promise((r) => setTimeout(r, 1200));
      }
      for (let i = 0; i < 15; i++) {
        if (document.querySelector('button[aria-label="Audio and subtitle tracks"]')) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      const speedVal = Array.from(document.querySelectorAll('button')).find((b) => /Playback Speed/i.test(b.getAttribute('title') || ''))?.textContent?.trim() || '';
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));

      const subBtn = document.querySelector('button[aria-label="Audio and subtitle tracks"]');
      subBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const subTxt = document.body.innerText;
      const hasProSubtitles = /Load Primary/i.test(subTxt) && /Dual 2nd/i.test(subTxt) && /OpenSubtitles Online Search/i.test(subTxt);
      subBtn?.click();

      Array.from(document.querySelectorAll('button')).find((b) => /Back to/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 300));
      return { gridCount: cards.length, hasDetails, speedVal, hasProSubtitles };
    })()`);
    record(
      '12. Cinema VOD Details, Speed & Pro Subtitles',
      vodFlowCheck.gridCount > 0 && vodFlowCheck.hasDetails && vodFlowCheck.speedVal === '1.25x' && vodFlowCheck.hasProSubtitles,
      vodFlowCheck
    );

    // 13. Full-Screen Series Details, Seasons & Episodes Drawer ('E')
    const seriesCheck = await cdp.eval(`(async () => {
      Array.from(document.querySelectorAll('aside button')).find((b) => /Series/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 900));
      const cards = Array.from(document.querySelectorAll('main button')).filter((b) => b.querySelector('img') && b.getBoundingClientRect().height > 150);
      if (cards.length === 0) return { gridCount: 0 };
      cards[0].click();
      let playEpBtn = null;
      let txt = '';
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 300));
        const det = document.querySelector('[data-vod-cinema-details="true"]');
        txt = det?.innerText || '';
        playEpBtn = Array.from(det?.querySelectorAll('button') || []).find((b) => /Play S\\d+E\\d+/i.test(b.textContent || ''));
        if (playEpBtn) break;
      }
      let epDrawerOpened = false;
      if (playEpBtn) {
        playEpBtn.click();
        await new Promise((r) => setTimeout(r, 2000));
        const resumeDlg = document.querySelector('dialog[open]');
        if (resumeDlg) {
          Array.from(resumeDlg.querySelectorAll('button')).find((b) => /Resume|Start Over/i.test(b.textContent || ''))?.click();
          await new Promise((r) => setTimeout(r, 900));
        }
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
        await new Promise((r) => setTimeout(r, 250));
        epDrawerOpened = Boolean(document.querySelector('button[aria-label="Close episodes drawer"]'));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
        Array.from(document.querySelectorAll('button')).find((b) => /Back to/i.test(b.textContent || ''))?.click();
        await new Promise((r) => setTimeout(r, 250));
      }
      return { gridCount: cards.length, hasSeasons: /Season|Episodes/i.test(txt), epDrawerOpened };
    })()`);
    record('13. Cinema Series Details & In-Player Episodes Drawer (E)', seriesCheck.gridCount > 0 && seriesCheck.hasSeasons && seriesCheck.epDrawerOpened, seriesCheck);

    // 14. 2D Multi-Channel EPG Guide ('G') + DVR Schedules & Watchlist Rules CRUD
    const epgDvrCheck = await cdp.eval(`(async () => {
      Array.from(document.querySelectorAll('aside button')).find((b) => /Live TV/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 300));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      await new Promise((r) => setTimeout(r, 600));
      const epgOpen = /2D Multi-Channel EPG Guide/i.test(document.body.innerText);
      const compactBtn = Array.from(document.querySelectorAll('button')).find((b) => /^Compact$/i.test((b.textContent || '').trim()));
      compactBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('button[aria-label="Close EPG Grid"]')?.click();
      await new Promise((r) => setTimeout(r, 200));

      // DVR Schedules & Keyword Watchlist Rule CRUD
      Array.from(document.querySelectorAll('aside button')).find((b) => /DVR/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 300));
      Array.from(document.querySelectorAll('button')).find((b) => /Schedules & Rules/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 250));
      const kw = document.querySelector('input[placeholder*="Champions League"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      if (kw) {
        setter.call(kw, 'E2E Rule Check');
        kw.dispatchEvent(new Event('input', { bubbles: true }));
        Array.from(document.querySelectorAll('button')).find((b) => /Add Rule/i.test(b.textContent || ''))?.click();
        await new Promise((r) => setTimeout(r, 250));
      }
      const ruleCreated = /E2E Rule Check/i.test(document.body.innerText);
      document.querySelector('button[aria-label="Delete rule E2E Rule Check"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      return { epgOpen, ruleCreated };
    })()`);
    record('14. 2D EPG Guide (G) & Watchlist Rules CRUD', epgDvrCheck.epgOpen && epgDvrCheck.ruleCreated, epgDvrCheck);

    // 15. Multi-View 2x2 ('M'), Favorites, History & Ctrl+K Command Palette
    const viewsCheck = await cdp.eval(`(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const hasMultiView = /Multi-View/i.test(document.body.innerText) && /Plan Max/i.test(document.body.innerText);

      Array.from(document.querySelectorAll('aside button')).find((b) => /Favorites/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 250));
      const hasFavView = /Favorites/i.test(document.body.innerText);

      Array.from(document.querySelectorAll('aside button')).find((b) => /History/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 250));
      const hasHistView = /Watch History|History/i.test(document.body.innerText);

      // Ctrl+K Global Search with dedicated All / Live TV / Movies / Series tabs
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      const palDlg = document.querySelector('dialog[aria-labelledby="command-palette-title"][open]');
      const scopeTabCount = palDlg?.querySelectorAll('[role="tab"]').length || 0;
      const inp = palDlg?.querySelector('#vtx-cmd-search');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'Sky Sport');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 450));
      const paletteHits = palDlg?.querySelectorAll('[role="tabpanel"] button').length || 0;
      document.querySelector('button[aria-label="Close command palette"]')?.click();
      await new Promise((r) => setTimeout(r, 200));

      return { hasMultiView, hasFavView, hasHistView, paletteHits, scopeTabCount };
    })()`);
    record(
      '15. Multi-View (M), Favorites, History & Ctrl+K 4-Tab Search',
      viewsCheck.hasMultiView && viewsCheck.hasFavView && viewsCheck.hasHistView && viewsCheck.paletteHits >= 5 && viewsCheck.scopeTabCount === 4,
      viewsCheck
    );

    // 16. ALL 10 Settings Tabs + Startup/Window/Prefix/Black OLED + REAL LIVE PUBLIC GITHUB AUTO-UPDATER + RTL + Speed Test + Dead Scanner!
    const settingsFullCheck = await cdp.eval(`(async () => {
      Array.from(document.querySelectorAll('aside button')).find((b) => /Live TV/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 300));
      Array.from(document.querySelectorAll('button')).find((b) => /^Settings$/i.test((b.getAttribute('aria-label') || '').trim()))?.click();
      await new Promise((r) => setTimeout(r, 350));

      const getSettingsDlg = () => document.querySelector('dialog[aria-labelledby="settings-modal-title"][open]');
      const clickTab = async (re) => {
        const dlg = getSettingsDlg();
        const b = Array.from(dlg?.querySelectorAll('nav button') || []).find((x) => re.test(x.textContent || ''));
        b?.click();
        await new Promise((r) => setTimeout(r, 220));
        return getSettingsDlg()?.innerText || '';
      };

      // General tab: Test Arabic RTL -> restore English LTR + Window on startup + Strip prefixes
      const genTxt = await clickTab(/^General$/i);
      const genHasControls =
        /Window on startup/i.test(genTxt) &&
        /Strip country prefixes/i.test(genTxt) &&
        Boolean(getSettingsDlg()?.querySelector('select[aria-label="Window on startup"]'));
      const langSel = getSettingsDlg()?.querySelector('select[aria-label="Display Language"]');
      let rtlWorked = false;
      if (langSel) {
        langSel.value = 'ar';
        langSel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 300));
        rtlWorked = document.documentElement.dir === 'rtl';
        langSel.value = 'en';
        langSel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 250));
      }

      // Appearance: Test Black OLED visual theme card -> restore Liquid Glass + Show titles under covers
      const appTxt = await clickTab(/^Appearance$/i);
      const oledBtn = Array.from(getSettingsDlg()?.querySelectorAll('button') || []).find((b) => /Black OLED/i.test(b.textContent || ''));
      const glassBtn = Array.from(getSettingsDlg()?.querySelectorAll('button') || []).find((b) => /Liquid Glass/i.test(b.textContent || ''));
      oledBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const blackOledApplied = document.body.classList.contains('surface-black-oled');
      glassBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const appearanceOk = blackOledApplied && /Show titles under covers/i.test(appTxt);

      // Sync VTX1 export
      await clickTab(/VTX1/i);
      Array.from(getSettingsDlg()?.querySelectorAll('button') || []).find((b) => /Generate Code/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 250));
      const vtxCode = getSettingsDlg()?.querySelector('textarea')?.value || '';
      const vtxOk = vtxCode.startsWith('VTX1:');

      // EPG, Playback, Subtitles, Metadata & Trakt, Parental
      const epgTxt = await clickTab(/EPG/i);
      const epgOk = /XMLTV EPG Auto-Refresh/i.test(epgTxt) && /Playlist Auto-Update/i.test(epgTxt);
      const playerTxt = await clickTab(/Playback|Player Engine/i);
      const playerOk = /Auto-Play Next Episode/i.test(playerTxt) && /Live Time-Shift Buffer Scrubbing/i.test(playerTxt);
      const subTxt = await clickTab(/Subtitles/i);
      const subOk = /Live Subtitle Preview/i.test(subTxt) && /OpenSubtitles/i.test(subTxt);
      const intTxt = await clickTab(/Metadata|TMDB/i);
      const intOk = /TMDB Rich Metadata/i.test(intTxt) && /Trakt\\.tv Scrobbling/i.test(intTxt);
      const parTxt = await clickTab(/Parental/i);
      const parOk = /Parental Control & PIN Lock/i.test(parTxt);

      // Backup & System: PUBLIC GitHub Auto-Updater check, NO private token field, Keymap, Speed Test, Dead Scanner!
      await clickTab(/Backup & System|System & Tools/i);
      const hasTokenInput = Boolean(getSettingsDlg()?.querySelector('input[placeholder*="github_pat"]'));
      Array.from(getSettingsDlg()?.querySelectorAll('button') || []).find((b) => /Check for Updates/i.test(b.textContent || ''))?.click();
      let updaterState = '';
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 400));
        const t = getSettingsDlg()?.innerText || '';
        if (/Up to Date|is up to date|Available|Check Failed/i.test(t)) {
          updaterState = /Up to Date|is up to date/i.test(t) ? 'up-to-date' : /Available/i.test(t) ? 'available' : 'failed';
          break;
        }
      }

      // Check zero horizontal overflow
      const dlg = getSettingsDlg();
      const scroller = dlg?.querySelector('.vtx-scroll');
      const noHorizontalOverflow =
        (!dlg || dlg.scrollWidth <= dlg.clientWidth + 2) &&
        (!scroller || scroller.scrollWidth <= scroller.clientWidth + 2);

      // Keymap rebind + reset
      document.querySelector('button[aria-label="Rebind 2D EPG Guide"]')?.click();
      await new Promise((r) => setTimeout(r, 100));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      const rebound = document.querySelector('button[aria-label="Rebind 2D EPG Guide"]')?.textContent?.trim()?.toLowerCase();
      Array.from(getSettingsDlg()?.querySelectorAll('button') || []).find((b) => /Reset Defaults/i.test(b.textContent || ''))?.click();
      await new Promise((r) => setTimeout(r, 150));
      const resetBack = document.querySelector('button[aria-label="Rebind 2D EPG Guide"]')?.textContent?.trim()?.toLowerCase();

      // Run Live Speed Test
      Array.from(getSettingsDlg()?.querySelectorAll('button') || []).find((b) => /Run Speed Test/i.test(b.textContent || ''))?.click();
      let speedMbps = '';
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 450));
        const t = getSettingsDlg()?.innerText || '';
        const m = t.match(/([0-9]+\\.[0-9]+)\\s*Mbps/);
        if (m) {
          speedMbps = m[0];
          break;
        }
      }

      const hasDeadScanner = /Dead Channel Scanner/i.test(getSettingsDlg()?.innerText || '');

      document.querySelector('button[aria-label="Close Settings"]')?.click();
      await new Promise((r) => setTimeout(r, 200));

      return {
        genHasControls,
        appearanceOk,
        vtxOk,
        epgOk,
        playerOk,
        subOk,
        intOk,
        parOk,
        rtlWorked,
        hasTokenInput,
        updaterState,
        noHorizontalOverflow,
        keymapOk: rebound === 'z' && resetBack === 'g',
        speedMbps,
        hasDeadScanner,
      };
    })()`);
    record(
      '16a. All 10 Settings Tabs (General, Appearance/OLED, VTX1, EPG, Playback, Subs, TMDB/Trakt, Parental, RTL)',
      settingsFullCheck.genHasControls &&
        settingsFullCheck.appearanceOk &&
        settingsFullCheck.vtxOk &&
        settingsFullCheck.epgOk &&
        settingsFullCheck.playerOk &&
        settingsFullCheck.subOk &&
        settingsFullCheck.intOk &&
        settingsFullCheck.parOk &&
        settingsFullCheck.rtlWorked,
      {
        genHasControls: settingsFullCheck.genHasControls,
        appearanceOk: settingsFullCheck.appearanceOk,
        vtxOk: settingsFullCheck.vtxOk,
        epgOk: settingsFullCheck.epgOk,
        playerOk: settingsFullCheck.playerOk,
        subOk: settingsFullCheck.subOk,
        intOk: settingsFullCheck.intOk,
        parOk: settingsFullCheck.parOk,
        rtlWorked: settingsFullCheck.rtlWorked,
      }
    );
    record(
      '16b. Public GitHub Auto-Updater, Keymap, Speed Test & Dead Scanner',
      !settingsFullCheck.hasTokenInput &&
        (settingsFullCheck.updaterState === 'up-to-date' || settingsFullCheck.updaterState === 'available') &&
        settingsFullCheck.noHorizontalOverflow &&
        settingsFullCheck.keymapOk &&
        Boolean(settingsFullCheck.speedMbps) &&
        settingsFullCheck.hasDeadScanner,
      {
        hasTokenInput: settingsFullCheck.hasTokenInput,
        updaterState: settingsFullCheck.updaterState,
        noHorizontalOverflow: settingsFullCheck.noHorizontalOverflow,
        keymapOk: settingsFullCheck.keymapOk,
        speedMbps: settingsFullCheck.speedMbps,
        hasDeadScanner: settingsFullCheck.hasDeadScanner,
      }
    );

    // 17. Final Post-GC Performance & Memory Leak Audit
    await sleep(400);
    await cdp.send('HeapProfiler.collectGarbage');
    await sleep(250);
    await cdp.send('HeapProfiler.collectGarbage');
    const finalMetrics = await cdp.getMetrics();
    const longTasks = await cdp.eval(`window.__e2eLongTasks || []`);
    const maxLongTaskMs = longTasks.reduce((m, x) => Math.max(m, x), 0);
    const heapDeltaMB = Number((finalMetrics.heapMB - baseline.heapMB).toFixed(2));
    record(
      '17. Post-GC Performance, Memory & Zero Console Errors',
      cdp.consoleErrors.length === 0 && heapDeltaMB < 20 && maxLongTaskMs < 200,
      {
        baseline,
        finalMetrics,
        heapDeltaMB,
        longTaskCount: longTasks.length,
        maxLongTaskMs,
        consoleErrors: cdp.consoleErrors,
      }
    );

    const passed = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok);
    console.log('\n======================================================');
    console.log(`EXHAUSTIVE LIVE E2E SUMMARY: ${passed}/${results.length} PASSED`);
    console.log('======================================================');
    if (failed.length > 0) {
      console.error('FAILED CHECKS:', JSON.stringify(failed, null, 2));
      process.exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    try {
      execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' });
    } catch {}
  }
})().catch((err) => {
  console.error('FATAL E2E RUNNER ERROR:', err);
  process.exit(1);
});
