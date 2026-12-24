import { describe, expect, it } from 'vitest';
import {
  DolbyVirtualSourceBuffer,
  downmixWavChannelsToStereo,
  isDolbyAudioMimeType,
  parseFmp4InitSegment,
  parseFmp4MediaFragments,
  type Eac3DecoderInstance,
} from '../src/core/dolbyAudioBridge';
import { detectUnsupportedCodecs } from '../src/core/playerController';

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.byteLength);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function buildInitSegment(timescale: number, version: 0 | 1 = 0): Uint8Array {
  const mdhdPayload = new Uint8Array(version === 1 ? 32 : 20);
  const view = new DataView(mdhdPayload.buffer);
  mdhdPayload[0] = version;
  if (version === 1) {
    view.setUint32(20, timescale);
  } else {
    view.setUint32(12, timescale);
  }
  const mdhd = makeBox('mdhd', mdhdPayload);
  const mdia = makeBox('mdia', mdhd);
  const trak = makeBox('trak', mdia);
  const moov = makeBox('moov', trak);
  const ftyp = makeBox('ftyp', new Uint8Array(8));
  return concatBytes(ftyp, moov);
}

function buildMediaSegment(decodeTime: number, rawPayload: Uint8Array, version: 0 | 1 = 1): Uint8Array {
  const tfdtPayload = new Uint8Array(version === 1 ? 12 : 8);
  const view = new DataView(tfdtPayload.buffer);
  tfdtPayload[0] = version;
  if (version === 1) {
    view.setBigUint64(4, BigInt(decodeTime));
  } else {
    view.setUint32(4, decodeTime);
  }
  const tfdt = makeBox('tfdt', tfdtPayload);
  const traf = makeBox('traf', tfdt);
  const moof = makeBox('moof', traf);
  const mdat = makeBox('mdat', rawPayload);
  return concatBytes(moof, mdat);
}

describe('DolbyAudioBridge — fMP4 parsing, 5.1 downmix, WASM decoder & virtual SourceBuffer', () => {
  it('matches Dolby AC-3 / E-AC-3 audio MIME strings without catching video or AAC', () => {
    expect(isDolbyAudioMimeType('audio/mp4; codecs="ec-3"')).toBe(true);
    expect(isDolbyAudioMimeType('audio/mp4; codecs="ac-3"')).toBe(true);
    expect(isDolbyAudioMimeType('audio/mp4; codecs="eac-3"')).toBe(true);
    expect(isDolbyAudioMimeType('audio/mp4; codecs="mp4a.40.2"')).toBe(false);
    expect(isDolbyAudioMimeType('video/mp4; codecs="avc1.64002a"')).toBe(false);
  });

  it('parses fMP4 mdhd timescale (v0 & v1) and moof/tfdt/mdat media segments accurately', () => {
    const initV0 = buildInitSegment(48000, 0);
    expect(parseFmp4InitSegment(initV0)?.timescale).toBe(48000);

    const initV1 = buildInitSegment(90000, 1);
    expect(parseFmp4InitSegment(initV1)?.timescale).toBe(90000);

    const rawAudio = new Uint8Array([0x0b, 0x77, 0x01, 0x02, 0x03, 0x04]);
    const media = buildMediaSegment(144000, rawAudio, 1);
    const frags = parseFmp4MediaFragments(media);
    expect(frags).toHaveLength(1);
    expect(frags[0].baseMediaDecodeTime).toBe(144000);
    expect(Array.from(frags[0].payload)).toEqual([0x0b, 0x77, 0x01, 0x02, 0x03, 0x04]);
  });

  it('downmixes 5.1 WAV-ordered Dolby channels to stereo preserving center dialogue without clipping', () => {
    const fl = new Float32Array([0.5, 0.8]);
    const fr = new Float32Array([0.2, 0.8]);
    const fc = new Float32Array([0.6, 0.9]);
    const lfe = new Float32Array([0.4, 0.4]);
    const bl = new Float32Array([0.1, 0.5]);
    const br = new Float32Array([0.1, 0.5]);

    const stereo = downmixWavChannelsToStereo([fl, fr, fc, lfe, bl, br], 2);
    expect(stereo).toHaveLength(2);
    // Peak limiting keeps samples strictly within [-1, 1]
    for (const ch of stereo) {
      for (let i = 0; i < ch.length; i++) {
        expect(Math.abs(ch[i])).toBeLessThanOrEqual(1.0);
      }
    }
    // Center dialogue energy shows up in both left and right channels
    expect(stereo[0][0]).toBeGreaterThan(0.5);
    expect(stereo[1][0]).toBeGreaterThan(0.3);
  });

  it('initializes the real @audio/decode-eac3 WASM module cleanly in Node', async () => {
    const mod = await import('@audio/decode-eac3');
    const dec = await mod.decoder();
    expect(typeof dec.decode).toBe('function');
    const emptyRes = dec.decode(new Uint8Array([0, 1, 2, 3]));
    expect(emptyRes.channelData).toEqual([]);
    dec.free();
  });

  it('drives DolbyVirtualSourceBuffer appendBuffer/buffered/remove lifecycle and suppresses false AC3/EAC3 fallback banner', async () => {
    const fakeMediaSource = new EventTarget() as unknown as MediaSource;
    const mockDecoder: Eac3DecoderInstance = {
      errors: 0,
      decode: () => ({
        sampleRate: 48000,
        channelData: [new Float32Array(4800), new Float32Array(4800)], // 0.1s stereo
      }),
      flush: () => ({ sampleRate: 0, channelData: [] }),
      free: () => undefined,
    };

    const sb = new DolbyVirtualSourceBuffer({
      mediaSource: fakeMediaSource,
      mimeType: 'audio/mp4; codecs="ec-3"',
      createDecoder: async () => mockDecoder,
      resolveVideoElement: () => null,
    });

    const waitUpdateEnd = () =>
      new Promise<void>((resolve) => {
        sb.addEventListener('updateend', () => resolve(), { once: true });
      });

    const p1 = waitUpdateEnd();
    sb.appendBuffer(buildInitSegment(1000, 0));
    await p1;

    const p2 = waitUpdateEnd();
    sb.appendBuffer(buildMediaSegment(5000, new Uint8Array([0x0b, 0x77, 1, 2]), 0));
    await p2;

    expect(sb.getDecodedChunkCount()).toBe(1);
    expect(sb.buffered.length).toBe(1);
    expect(sb.buffered.start(0)).toBeCloseTo(5.0, 2);
    expect(sb.buffered.end(0)).toBeCloseTo(5.1, 2);

    const p3 = waitUpdateEnd();
    sb.remove(0, 10);
    await p3;
    expect(sb.buffered.length).toBe(0);

    sb.dispose();

    // When Dolby software bridge is active, AC3/EAC3 no longer trigger the unsupported banner, while DTS still does
    expect(
      detectUnsupportedCodecs({
        videoCodec: 'avc1.64002a',
        audioCodec: 'ec-3',
        dolbySoftwareDecodeAvailable: true,
      }).unsupported
    ).toBe(false);

    const dtsRes = detectUnsupportedCodecs({
      videoCodec: 'avc1.64002a',
      audioCodec: 'dtsc',
      dolbySoftwareDecodeAvailable: true,
    });
    expect(dtsRes.unsupported).toBe(true);
    expect(dtsRes.detectedCodecs).toContain('DTS');
  });
});
