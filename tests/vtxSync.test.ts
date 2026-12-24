import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProfileStore } from '../electron/services/profileStore';
import {
  buildVortixBackupPayload,
  decodeVtxSyncCode,
  encodeVtxSyncCode,
  validateAndImportVtxSyncCode,
} from '../electron/services/vtxSync';

describe('VTX1: Tizen-compatible sync code round-trip & whitelist security', () => {
  it('round-trips profiles, settings, and Unicode strings byte-compatible with Tizen VTX1:', () => {
    const payload = buildVortixBackupPayload({
      profiles: [
        {
          id: 'prof_1',
          name: 'Living Room 📺 العربية',
          type: 'stalker',
          portal: 'http://portal.example.com/c/',
          mac: '00:1A:79:11:22:33',
          magModel: 'MAG322',
        },
      ],
      activeProfileId: 'prof_1',
      theme: 'cyan',
      uiFontSize: 'large',
      uiEffectsMode: 'full',
      storage: {
        cfg_theme: 'cyan',
        fav_live_prof_1: '["101","202"]',
        stalker_live: 'SHOULD_BE_EXCLUDED',
        m3u_raw_prof_1: 'SHOULD_BE_EXCLUDED',
        vortixtv_local_backup: 'SHOULD_BE_EXCLUDED',
      },
    });

    const code = encodeVtxSyncCode(payload);
    expect(code.startsWith('VTX1:')).toBe(true);

    // Verify exact byte-compatibility with Tizen's btoa(unescape(encodeURIComponent(json)))
    const decodedFromB64 = Buffer.from(code.slice(5), 'base64').toString('utf8');
    expect(JSON.parse(decodedFromB64).profiles[0].name).toBe('Living Room 📺 العربية');

    const decoded = decodeVtxSyncCode(code);
    expect(decoded).not.toBeNull();
    expect(decoded!.version).toBe(2);
    expect(decoded!.theme).toBe('cyan');
    expect(decoded!.profiles).toHaveLength(1);
    expect(decoded!.profiles[0].magModel).toBe('MAG322');
    expect(decoded!.storage.fav_live_prof_1).toBe('["101","202"]');
    expect(decoded!.storage.stalker_live).toBeUndefined();
    expect(decoded!.storage.m3u_raw_prof_1).toBeUndefined();
    expect(decoded!.storage.vortixtv_local_backup).toBeUndefined();
  });

  it('rejects disallowed keys & prototype pollution and persists into ProfileStore', async () => {
    const malicious =
      'VTX1:' +
      Buffer.from(
        JSON.stringify({
          version: 2,
          profiles: [{ id: 'p2', name: 'Xtream Home', type: 'xtream', xtreamUrl: 'http://x.test' }],
          activeProfileId: 'p2',
          theme: 'purple',
          storage: {
            __proto__: '{"polluted":true}',
            constructor: 'bad',
            arbitrary_evil_key: 'blocked',
            cfg_epg_fuzzy: 'on',
            watched_vod_p2: '["55"]',
          },
        }),
        'utf8'
      ).toString('base64');

    const result = validateAndImportVtxSyncCode(malicious);
    expect(result.ok).toBe(true);
    expect(result.restoredProfiles).toBe(1);
    expect(result.restoredKeys).toBe(2);
    expect(result.payload?.storage.arbitrary_evil_key).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(result.payload?.storage, 'constructor')).toBe(false);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vortix-sync-'));
    try {
      const store = new ProfileStore(tmpDir);
      await store.applyBackupPayload(result.payload!);
      const { profiles, activeProfileId } = await store.listProfiles();
      const settings = await store.getSettings();
      expect(profiles).toHaveLength(1);
      expect(activeProfileId).toBe('p2');
      expect(settings.theme).toBe('purple');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
