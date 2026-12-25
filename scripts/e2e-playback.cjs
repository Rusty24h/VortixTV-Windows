/* eslint-disable no-console */
/**
 * Automated End-to-End Windows Playback Regression Suite (`npm run test:e2e`).
 * Launches the packaged `release/win-unpacked/VortixTV.exe` in a fully isolated temporary
 * `--user-data-dir` (never touching user profiles or settings) and verifies real playback of
 * public legal test streams over Chromium DevTools Protocol (CDP):
 *   1. ClearKey Inline Hex DASH (Axinom 1080p) via Shaka + /dash-proxy
 *   2. ClearKey Kodi 21 drm_legacy DASH (Google Shaka Angel One) via Shaka + HTTP Range 206
 *   3. ClearKey Remote License Server (Shaka CWIP Proxy) via /dash-proxy POST
 *   4. HLS AES-128 Encrypted fMP4 (Google Sintel, unquoted URI=key0.bin) via hls.js
 *   5. Multi-Link DRM Failover (Dead Link 1 -> Link 2 ClearKey) via cmds[] auto-switch
 *   6. Unencrypted Live DASH (DASH-IF 2s Live) via Shaka + UTCTiming HEAD Date sync
 *   7. Fail-Fast HTTP 404 stream (verifies immediate clear offline error with 0 reconnect loops)
 *   8. Series Embedded MPV Up Next transition (verifies Ep1 -> Ep2 never re-pops Up Next or crashes)
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const EXE_PATH = path.join(REPO_ROOT, 'release', 'win-unpacked', 'VortixTV.exe');
const CDP_PORT = 9288;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildTestPlaylist(dead404Url) {
  return `#EXTM3U

#EXTINF:-1 tvg-id="e2e.ck.hex" group-title="E2E Live",01. ClearKey Hex (Axinom)
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=4060a865887842679cbf91ae5bae1e72:fc35340837310cc0fb53de97e22a69e0
https://media.axprod.net/TestVectors/Dash/protected_dash_1080p_h264_singlekey/manifest.mpd

#EXTINF:-1 tvg-id="e2e.ck.legacy" group-title="E2E Live",02. ClearKey Kodi 21 drm_legacy (Angel One)
#KODIPROP:inputstream.adaptive.drm_legacy=org.w3.clearkey|feedf00deedeadbeeff0baadf00dd00d:00112233445566778899aabbccddeeff
https://storage.googleapis.com/shaka-demo-assets/angel-one-clearkey/dash.mpd

#EXTINF:-1 tvg-id="e2e.ck.remote" group-title="E2E Live",03. ClearKey Remote License Server (CWIP)
#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey
#KODIPROP:inputstream.adaptive.license_key=https://cwip-shaka-proxy.appspot.com/clearkey?_u3wDe7erb7v8Lqt8A3QDQ=ABEiM0RVZneImaq7zN3u_w
https://storage.googleapis.com/shaka-demo-assets/angel-one-clearkey/dash.mpd

#EXTINF:-1 tvg-id="e2e.hls.fmp4" group-title="E2E Live",04. HLS AES-128 fMP4 (Sintel)
https://storage.googleapis.com/shaka-demo-assets/sintel-fmp4-aes/master.m3u8

#EXTINF:-1 tvg-id="e2e.failover" group-title="E2E Live",05. Multi-Link DRM Failover
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=deadbeefdeadbeefdeadbeefdeadbeef:deadbeefdeadbeefdeadbeefdeadbeef
https://invalid.example.invalid/dead-link-1.mpd

#EXTINF:-1 tvg-id="e2e.failover" group-title="E2E Live",05. Multi-Link DRM Failover
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=4060a865887842679cbf91ae5bae1e72:fc35340837310cc0fb53de97e22a69e0
https://media.axprod.net/TestVectors/Dash/protected_dash_1080p_h264_singlekey/manifest.mpd

#EXTINF:-1 tvg-id="e2e.dash.live" group-title="E2E Live",06. Live DASH Control (DASH-IF)
https://livesim2.dashif.org/livesim2/utc_head/testpic_2s/Manifest.mpd

#EXTINF:-1 tvg-id="e2e.dead.404" group-title="E2E Live",07. Dead 404 Fail-Fast Check
${dead404Url}

#EXTINF:-1 group-title="E2E Series",E2E Show S01E01
https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8

#EXTINF:-1 group-title="E2E Series",E2E Show S01E02
https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8
`;
}

async function main() {
  if (!fs.existsSync(EXE_PATH)) {
    throw new Error(`Packaged binary missing at ${EXE_PATH}. Run "npm run pack:dir" first.`);
  }

  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'vortix-e2e-'));
  // Local HTTP server only to serve a deterministic 404 for the Fail-Fast test (note: localProxy blocks
  // loopback by default, so we use a real public 404 URL on shaka-demo-assets instead!)
  const dead404Url = 'https://storage.googleapis.com/shaka-demo-assets/nonexistent-vortix-e2e-404/manifest.mpd';
  const m3uPath = path.join(tmpUserData, 'e2e-suite.m3u');
  fs.writeFileSync(m3uPath, buildTestPlaylist(dead404Url), 'utf8');

  let exitInfo = null;
  const child = spawn(
    EXE_PATH,
    [`--user-data-dir=${tmpUserData}`, `--remote-debugging-port=${CDP_PORT}`],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  child.on('exit', (code, signal) => {
    exitInfo = { code, signal };
  });

  let ws;
  const results = [];
  const consoleErrors = [];

  try {
    let page;
    for (let i = 0; i < 60; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
        page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) break;
      } catch {
        // wait for CDP
      }
      await sleep(250);
    }
    if (!page) throw new Error('Timed out waiting for VortixTV CDP debugger');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    let seq = 1;
    const pending = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)(m.result);
        pending.delete(m.id);
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        consoleErrors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });
    await new Promise((r) => ws.addEventListener('open', r));

    const send = (method, params = {}) =>
      new Promise((res) => {
        const id = seq++;
        pending.set(id, res);
        ws.send(JSON.stringify({ id, method, params }));
      });
    await send('Runtime.enable');

    const ev = async (expression) => {
      const r = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r?.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      }
      return r?.result?.value;
    };

    for (let i = 0; i < 40; i++) {
      const ready = await ev(`Boolean(window.vortixDesktop?.profiles?.save)`);
      if (ready) break;
      await sleep(250);
    }

    // Seed isolated E2E M3U profile using the real local-file fetchAndParse path
    await ev(`(async () => {
      const pid = 'e2e_profile';
      await window.vortixDesktop.profiles.save({
        id: pid,
        name: 'E2E Playback Suite',
        type: 'm3u',
        m3uUrl: ${JSON.stringify(m3uPath)},
      });
      await window.vortixDesktop.m3u.fetchAndParse({
        filePath: ${JSON.stringify(m3uPath)},
        profileId: pid,
        indexAfterParse: true,
      });
      await window.vortixDesktop.profiles.setActive(pid);
      location.reload();
    })()`);
    await sleep(3200);

    // Switch to Live TV
    await ev(`Array.from(document.querySelectorAll('aside button')).find(b => /Live TV/i.test(b.textContent || ''))?.click()`);
    await sleep(900);

    const liveCases = [
      { label: '01. ClearKey Hex (Axinom)', maxSteps: 26 },
      { label: '02. ClearKey Kodi 21 drm_legacy', maxSteps: 26 },
      { label: '03. ClearKey Remote License Server', maxSteps: 28 },
      { label: '04. HLS AES-128 fMP4', maxSteps: 26 },
      { label: '05. Multi-Link DRM Failover', maxSteps: 38 },
      { label: '06. Live DASH Control', maxSteps: 26 },
    ];

    for (const tc of liveCases) {
      await ev(`(() => {
        const btns = Array.from(document.querySelectorAll('section[aria-label="Live TV Channels"] button'));
        btns.find(b => (b.textContent || '').includes(${JSON.stringify(tc.label)}))?.click();
      })()`);

      let ok = false;
      let t0 = -1;
      let lastSnap = null;
      for (let i = 0; i < tc.maxSteps; i++) {
        if (exitInfo) throw new Error(`App exited unexpectedly during ${tc.label}`);
        await sleep(350);
        const s = await ev(`(() => {
          const v = document.querySelector('video');
          return {
            rs: v?.readyState || 0,
            w: v?.videoWidth || 0,
            h: v?.videoHeight || 0,
            t: Number((v?.currentTime || 0).toFixed(2)),
          };
        })()`);
        lastSnap = s;
        if (s.rs >= 3 && s.w > 0) {
          if (t0 < 0) t0 = s.t;
          else if (s.t > t0 + 0.15) {
            ok = true;
            break;
          }
        }
      }
      results.push({ name: tc.label, ok, detail: `${lastSnap?.w || 0}x${lastSnap?.h || 0} t=${lastSnap?.t || 0}s` });
      console.log(`${ok ? 'PASS' : 'FAIL'} | ${tc.label} | ${lastSnap?.w || 0}x${lastSnap?.h || 0} t=${lastSnap?.t || 0}s`);
    }

    // 7. Fail-Fast HTTP 404 check: must report offline/404 immediately and NEVER show "reconnecting (1/3)"
    await ev(`(() => {
      const btns = Array.from(document.querySelectorAll('section[aria-label="Live TV Channels"] button'));
      btns.find(b => (b.textContent || '').includes('07. Dead 404 Fail-Fast Check'))?.click();
    })()`);
    let sawReconnecting = false;
    let sawClearOfflineMsg = false;
    let lastToast = '';
    for (let i = 0; i < 14; i++) {
      await sleep(300);
      const toast = await ev(`document.querySelector('[role="status"]')?.textContent?.trim() || ''`);
      if (toast) lastToast = toast;
      if (/reconnecting/i.test(toast)) sawReconnecting = true;
      if (/offline|no longer available|404/i.test(toast)) sawClearOfflineMsg = true;
    }
    const failFastOk = sawClearOfflineMsg && !sawReconnecting;
    results.push({ name: '07. Fail-Fast HTTP 404', ok: failFastOk, detail: lastToast || 'no toast' });
    console.log(`${failFastOk ? 'PASS' : 'FAIL'} | 07. Fail-Fast HTTP 404 | toast="${lastToast}" reconnecting=${sawReconnecting}`);

    // 8. Series Embedded MPV Up Next transition check (if bundled mpv.exe is present)
    const players = await ev(`window.vortixDesktop.detectPlayers()`);
    if (players?.mpv?.found) {
      await ev(`(async () => {
        document.querySelector('button[aria-label="Stop"]')?.click();
        localStorage.setItem('vtx_preferred_player', 'mpv');
        location.reload();
      })()`);
      await sleep(3000);
      await ev(`Array.from(document.querySelectorAll('aside button')).find(b => /^Series/i.test((b.textContent || '').trim()))?.click()`);
      await sleep(800);
      await ev(`Array.from(document.querySelectorAll('button')).find(b => /E2E Show/i.test(b.textContent || ''))?.click()`);
      await sleep(800);
      await ev(`Array.from(document.querySelectorAll('button')).find(b => /S01E01|Episode 1/i.test(b.textContent || ''))?.click()`);

      let st1 = null;
      for (let i = 0; i < 40; i++) {
        await sleep(350);
        st1 = await ev(`window.vortixDesktop.embeddedMpv.getState()`);
        if (st1?.state === 'playing' && st1.durationSec > 120) break;
      }
      const seekPos = Math.max(10, Math.floor((st1?.durationSec || 600) - 12));
      await ev(`window.vortixDesktop.embeddedMpv.control({ action: 'seek', positionSec: ${seekPos} })`);

      let sawEp1UpNext = false;
      let ep2StartedClean = false;
      let ep2RepopBug = false;
      for (let i = 0; i < 65; i++) {
        if (exitInfo) throw new Error('App crashed during Series MPV Up Next transition');
        await sleep(400);
        const s = await ev(`(() => {
          const up = Array.from(document.querySelectorAll('div')).find(d => /Up Next in \\d+s/i.test(d.textContent || '') && d.textContent.length < 180)?.textContent?.trim() || '';
          const title = document.querySelector('[data-fullscreen]')?.innerText?.split('\\n').filter(Boolean).slice(0, 2).join(' | ') || '';
          return { up, title };
        })()`);
        const mst = await ev(`window.vortixDesktop.embeddedMpv.getState()`);
        if (/S1E1/i.test(s.title) && s.up) sawEp1UpNext = true;
        if (/S1E2/i.test(s.title)) {
          if (s.up) ep2RepopBug = true;
          if (mst?.state === 'playing' && mst.durationSec > 120 && mst.positionSec >= 2) {
            ep2StartedClean = true;
            break;
          }
        }
      }
      await ev(`document.querySelector('button[aria-label="Stop"]')?.click()`);
      const seriesOk = sawEp1UpNext && ep2StartedClean && !ep2RepopBug && !exitInfo;
      results.push({
        name: '08. Series Embedded MPV Up Next',
        ok: seriesOk,
        detail: `ep1UpNext=${sawEp1UpNext} ep2Clean=${ep2StartedClean} ep2Repop=${ep2RepopBug}`,
      });
      console.log(
        `${seriesOk ? 'PASS' : 'FAIL'} | 08. Series Embedded MPV Up Next | ep1UpNext=${sawEp1UpNext} ep2Clean=${ep2StartedClean} ep2Repop=${ep2RepopBug}`
      );
    }

    const passed = results.filter((r) => r.ok).length;
    console.log(`\nE2E_SUMMARY: ${passed}/${results.length} passed | crashed=${Boolean(exitInfo)} | consoleErrors=${consoleErrors.length}`);
    if (passed !== results.length || exitInfo) {
      process.exitCode = 1;
    }
  } finally {
    try { ws?.close(); } catch {}
    try { child.kill(); } catch {}
    await sleep(600);
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[e2e-playback] FAILED:', err);
  process.exit(1);
});
