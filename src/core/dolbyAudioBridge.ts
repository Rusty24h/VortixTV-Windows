/**
 * Built-in Dolby Digital (AC-3) & Dolby Digital Plus (E-AC-3) Audio Bridge for Electron/Chromium.
 *
 * Standard Electron builds omit Dolby AC-3/E-AC-3 from Chromium's MediaSource pipeline, causing
 * IPTV channels such as Sky Sports RAW (`ec-3`) to play video silently. This module intercepts
 * `audio/mp4; codecs="ac-3"` / `"ec-3"` SourceBuffers on `MediaSource` (used by mpegts.js,
 * hls.js, and shaka-player), extracts the raw frames + exact fMP4 `tfdt` timestamps, decodes them
 * in-process with `@audio/decode-eac3` (WASM FFmpeg eac3/ac3 decoder), and plays clock-locked PCM
 * through WebAudio synchronized to the owning `<video>` element.
 *
 * Zero server-side FFmpeg, zero changes to `localProxy.ts`, zero duplicate IPTV connections.
 */

import { getGlobalAudioEffects } from './audioEffects';

export interface Eac3DecoderInstance {
  decode(data: Uint8Array | ArrayBuffer): { channelData: Float32Array[]; sampleRate: number };
  flush(): { channelData: Float32Array[]; sampleRate: number };
  free(): void;
  errors: number;
}

export interface ParsedFmp4Init {
  timescale: number;
  defaultSampleDuration: number;
  defaultSampleSize: number;
}

export interface ParsedFmp4AudioFragment {
  baseMediaDecodeTime: number | null;
  totalDurationTicks: number;
  payload: Uint8Array;
}

const DOLBY_AUDIO_MIME_RE =
  /^audio\/(?:mp4|aac|ac3|eac3)\b.*codecs\s*=\s*["']?\s*(?:ac-?3|ec-?3|eac-?3)\s*["']?/i;

const SQRT1_2 = Math.SQRT1_2;
const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'mvex', 'moof', 'traf']);

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}

interface Mp4Box {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

function iterateBoxes(bytes: Uint8Array, start: number, end: number): Mp4Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Mp4Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos);
    const type = readFourCC(bytes, pos + 4);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = Number(view.getBigUint64(pos + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) break;
    out.push({ type, start: pos, headerSize, end: pos + size });
    pos += size;
  }
  return out;
}

/**
 * Extracts `mdhd.timescale` and `trex` defaults from an fMP4 init segment (`ftyp` + `moov`).
 */
export function parseFmp4InitSegment(data: Uint8Array): ParsedFmp4Init | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let timescale = 0;
  let defaultSampleDuration = 0;
  let defaultSampleSize = 0;

  const walk = (start: number, end: number) => {
    for (const box of iterateBoxes(data, start, end)) {
      const contentStart = box.start + box.headerSize;
      if (box.type === 'mdhd') {
        const version = data[contentStart];
        if (version === 1 && contentStart + 24 <= box.end) {
          timescale = view.getUint32(contentStart + 20);
        } else if (version === 0 && contentStart + 16 <= box.end) {
          timescale = view.getUint32(contentStart + 12);
        }
      } else if (box.type === 'trex') {
        if (contentStart + 20 <= box.end) {
          defaultSampleDuration = view.getUint32(contentStart + 12);
          defaultSampleSize = view.getUint32(contentStart + 16);
        }
      } else if (CONTAINER_BOXES.has(box.type)) {
        walk(contentStart, box.end);
      }
    }
  };

  walk(0, data.byteLength);
  if (timescale > 0) {
    return { timescale, defaultSampleDuration, defaultSampleSize };
  }
  return null;
}

/**
 * Extracts all `moof` + `mdat` fragment pairs from an fMP4 media segment buffer.
 */
export function parseFmp4MediaFragments(
  data: Uint8Array,
  defaultSampleDuration = 0
): ParsedFmp4AudioFragment[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const topBoxes = iterateBoxes(data, 0, data.byteLength);
  const fragments: ParsedFmp4AudioFragment[] = [];

  let pendingDecodeTime: number | null = null;
  let pendingDurationTicks = 0;

  for (const box of topBoxes) {
    const contentStart = box.start + box.headerSize;
    if (box.type === 'moof') {
      pendingDecodeTime = null;
      pendingDurationTicks = 0;
      let trafDefaultDuration = defaultSampleDuration;

      for (const child of iterateBoxes(data, contentStart, box.end)) {
        if (child.type !== 'traf') continue;
        for (const tbox of iterateBoxes(data, child.start + child.headerSize, child.end)) {
          const tStart = tbox.start + tbox.headerSize;
          if (tbox.type === 'tfhd' && tStart + 8 <= tbox.end) {
            const flags =
              (data[tStart + 1] << 16) | (data[tStart + 2] << 8) | data[tStart + 3];
            let p = tStart + 8;
            if (flags & 0x000001) p += 8; // base_data_offset
            if (flags & 0x000002) p += 4; // sample_description_index
            if (flags & 0x000008 && p + 4 <= tbox.end) {
              trafDefaultDuration = view.getUint32(p);
              p += 4;
            }
          } else if (tbox.type === 'tfdt' && tStart + 8 <= tbox.end) {
            const version = data[tStart];
            if (version === 1 && tStart + 12 <= tbox.end) {
              pendingDecodeTime = Number(view.getBigUint64(tStart + 4));
            } else {
              pendingDecodeTime = view.getUint32(tStart + 4);
            }
          } else if (tbox.type === 'trun' && tStart + 8 <= tbox.end) {
            const flags =
              (data[tStart + 1] << 16) | (data[tStart + 2] << 8) | data[tStart + 3];
            const sampleCount = view.getUint32(tStart + 4);
            let p = tStart + 8;
            if (flags & 0x000001) p += 4; // data_offset
            if (flags & 0x000004) p += 4; // first_sample_flags
            const hasDur = Boolean(flags & 0x000100);
            const hasSize = Boolean(flags & 0x000200);
            const hasFlags = Boolean(flags & 0x000400);
            const hasCto = Boolean(flags & 0x000800);
            let durSum = 0;
            for (let s = 0; s < sampleCount; s++) {
              if (hasDur && p + 4 <= tbox.end) {
                durSum += view.getUint32(p);
                p += 4;
              } else {
                durSum += trafDefaultDuration;
              }
              if (hasSize) p += 4;
              if (hasFlags) p += 4;
              if (hasCto) p += 4;
            }
            pendingDurationTicks += durSum;
          }
        }
      }
    } else if (box.type === 'mdat') {
      const payload = data.subarray(contentStart, box.end);
      if (payload.byteLength > 0) {
        fragments.push({
          baseMediaDecodeTime: pendingDecodeTime,
          totalDurationTicks: pendingDurationTicks,
          payload,
        });
      }
      pendingDecodeTime = null;
      pendingDurationTicks = 0;
    }
  }

  return fragments;
}

/**
 * Downmixes multi-channel WAV-ordered PCM (FL, FR, FC, LFE, BL, BR, SL, SR) cleanly
 * to stereo using ITU-R BS.775 coefficients with soft peak limiting to preserve dialogue clarity.
 */
export function downmixWavChannelsToStereo(
  channelData: Float32Array[],
  maxOutputChannels = 2
): Float32Array[] {
  const nch = channelData.length;
  if (nch <= 0) return [];
  if (nch <= maxOutputChannels) return channelData;

  const len = channelData[0].length;
  const left = new Float32Array(len);
  const right = new Float32Array(len);

  if (nch === 3) {
    // FL, FR, FC
    const [fl, fr, fc] = channelData;
    for (let i = 0; i < len; i++) {
      left[i] = fl[i] + SQRT1_2 * fc[i];
      right[i] = fr[i] + SQRT1_2 * fc[i];
    }
  } else if (nch === 4) {
    // FL, FR, BL, BR
    const [fl, fr, bl, br] = channelData;
    for (let i = 0; i < len; i++) {
      left[i] = fl[i] + SQRT1_2 * bl[i];
      right[i] = fr[i] + SQRT1_2 * br[i];
    }
  } else if (nch === 5) {
    // FL, FR, FC, BL, BR
    const [fl, fr, fc, bl, br] = channelData;
    for (let i = 0; i < len; i++) {
      left[i] = fl[i] + SQRT1_2 * fc[i] + SQRT1_2 * bl[i];
      right[i] = fr[i] + SQRT1_2 * fc[i] + SQRT1_2 * br[i];
    }
  } else if (nch >= 6) {
    // 5.1: FL, FR, FC, LFE, BL, BR (+ optional SL, SR for 7.1)
    const [fl, fr, fc, , bl, br, sl, sr] = channelData;
    for (let i = 0; i < len; i++) {
      let l = fl[i] + SQRT1_2 * fc[i] + SQRT1_2 * bl[i];
      let r = fr[i] + SQRT1_2 * fc[i] + SQRT1_2 * br[i];
      if (sl && sr) {
        l += 0.5 * sl[i];
        r += 0.5 * sr[i];
      }
      left[i] = l;
      right[i] = r;
    }
  }

  // Gentle peak normalization if downmix exceeded full scale (avoids digital clipping)
  let peak = 1.0;
  for (let i = 0; i < len; i++) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  if (peak > 1.0) {
    const scale = 0.98 / peak;
    for (let i = 0; i < len; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }

  return [left, right];
}

export function isDolbyAudioMimeType(mime: string): boolean {
  return DOLBY_AUDIO_MIME_RE.test(String(mime || '').trim());
}

interface DecodedPcmChunk {
  startSec: number;
  endSec: number;
  sampleRate: number;
  channelData: Float32Array[];
  audioBuffer: AudioBuffer | null;
}

class VirtualTimeRanges implements TimeRanges {
  private readonly ranges: Array<[number, number]>;

  constructor(ranges: Array<[number, number]>) {
    this.ranges = ranges;
  }

  public get length(): number {
    return this.ranges.length;
  }

  public start(index: number): number {
    if (index < 0 || index >= this.ranges.length) {
      throw new DOMException('Index out of bounds', 'IndexSizeError');
    }
    return this.ranges[index][0];
  }

  public end(index: number): number {
    if (index < 0 || index >= this.ranges.length) {
      throw new DOMException('Index out of bounds', 'IndexSizeError');
    }
    return this.ranges[index][1];
  }
}

type DecoderFactory = () => Promise<Eac3DecoderInstance>;

let defaultDecoderLoader: DecoderFactory | null = null;
function getDefaultDecoderFactory(): DecoderFactory {
  if (!defaultDecoderLoader) {
    defaultDecoderLoader = async () => {
      const mod = await import('@audio/decode-eac3');
      return (await mod.decoder()) as Eac3DecoderInstance;
    };
  }
  return defaultDecoderLoader;
}

export interface DolbyAudioRuntimeStats {
  active: boolean;
  buffersCreated: number;
  activeBuffers: number;
  decodedChunks: number;
  scheduledNodes: number;
  lastSampleRate: number;
  lastInputChannels: number;
  lastAudioContextState: string;
  lastError: string;
}

const runtimeStats: DolbyAudioRuntimeStats = {
  active: false,
  buffersCreated: 0,
  activeBuffers: 0,
  decodedChunks: 0,
  scheduledNodes: 0,
  lastSampleRate: 0,
  lastInputChannels: 0,
  lastAudioContextState: 'uninitialized',
  lastError: '',
};

export function getDolbyAudioRuntimeStats(): DolbyAudioRuntimeStats {
  return { ...runtimeStats };
}

const registeredVideos = new Set<HTMLVideoElement>();
const mediaSourceToBlobUrl = new WeakMap<MediaSource, string>();
const blobUrlToMediaSource = new Map<string, MediaSource>();
const activeVirtualBuffers = new WeakSet<object>();

export function registerDolbyVideoElement(video: HTMLVideoElement | null): void {
  if (!video) return;
  registeredVideos.add(video);
}

export function unregisterDolbyVideoElement(video: HTMLVideoElement | null): void {
  if (!video) return;
  registeredVideos.delete(video);
}

function findVideoForMediaSource(ms: MediaSource): HTMLVideoElement | null {
  const blobUrl = mediaSourceToBlobUrl.get(ms);
  if (blobUrl) {
    for (const v of registeredVideos) {
      if (v.currentSrc === blobUrl || v.src === blobUrl) {
        return v;
      }
    }
    if (typeof document !== 'undefined') {
      const videos = document.querySelectorAll('video');
      for (let i = 0; i < videos.length; i++) {
        const v = videos[i];
        if (v.currentSrc === blobUrl || v.src === blobUrl) {
          return v;
        }
      }
    }
  }
  // Single-video fallback if registered
  if (registeredVideos.size === 1) {
    return Array.from(registeredVideos)[0];
  }
  return null;
}

export interface DolbyVirtualSourceBufferOptions {
  mediaSource: MediaSource;
  mimeType: string;
  createDecoder?: DecoderFactory;
  resolveVideoElement?: () => HTMLVideoElement | null;
}

/**
 * Spec-compatible virtual MSE `SourceBuffer` for AC-3 / E-AC-3 audio tracks.
 */
export class DolbyVirtualSourceBuffer extends EventTarget {
  public mode: AppendMode = 'segments';
  public timestampOffset = 0;
  public appendWindowStart = 0;
  public appendWindowEnd = Infinity;

  public onupdatestart: ((this: SourceBuffer, ev: Event) => unknown) | null = null;
  public onupdate: ((this: SourceBuffer, ev: Event) => unknown) | null = null;
  public onupdateend: ((this: SourceBuffer, ev: Event) => unknown) | null = null;
  public onerror: ((this: SourceBuffer, ev: Event) => unknown) | null = null;
  public onabort: ((this: SourceBuffer, ev: Event) => unknown) | null = null;

  private _updating = false;
  private _disposed = false;
  private readonly mediaSource: MediaSource;
  private readonly createDecoder: DecoderFactory;
  private readonly resolveVideoElement: () => HTMLVideoElement | null;

  private timescale = 48000;
  private defaultSampleDuration = 0;
  private chunks: DecodedPcmChunk[] = [];
  private lastDecodedEndSec = 0;
  private decodedCount = 0;

  private decoderPromise: Promise<Eac3DecoderInstance> | null = null;
  private decoderInstance: Eac3DecoderInstance | null = null;

  private videoEl: HTMLVideoElement | null = null;
  private videoListeners: Array<{ event: string; fn: EventListener }> = [];
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private lastNightModeApplied = false;
  private activeNodes = new Set<AudioBufferSourceNode>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  private anchorVideoTime = 0;
  private anchorAudioTime = 0;
  private hasAnchor = false;
  private scheduledUntilSec = -1;

  constructor(opts: DolbyVirtualSourceBufferOptions) {
    super();
    this.mediaSource = opts.mediaSource;
    this.createDecoder = opts.createDecoder ?? getDefaultDecoderFactory();
    this.resolveVideoElement =
      opts.resolveVideoElement ?? (() => findVideoForMediaSource(this.mediaSource));

    // Pre-warm WASM decoder asynchronously immediately
    runtimeStats.buffersCreated += 1;
    runtimeStats.activeBuffers += 1;
    this.ensureDecoder().catch((err) => {
      runtimeStats.lastError = err instanceof Error ? err.message : String(err);
    });

    this.mediaSource.addEventListener('sourceclose', () => {
      this.dispose();
    });

    this.tryAttachVideo();
    if (typeof setInterval !== 'undefined') {
      this.tickTimer = setInterval(() => {
        this.schedulerTick();
      }, 40);
    }
  }

  public get updating(): boolean {
    return this._updating;
  }

  public get buffered(): TimeRanges {
    if (this.chunks.length === 0) {
      return new VirtualTimeRanges([]);
    }
    const merged: Array<[number, number]> = [];
    for (const c of this.chunks) {
      if (merged.length === 0) {
        merged.push([c.startSec, c.endSec]);
      } else {
        const last = merged[merged.length - 1];
        if (c.startSec <= last[1] + 0.12) {
          if (c.endSec > last[1]) last[1] = c.endSec;
        } else {
          merged.push([c.startSec, c.endSec]);
        }
      }
    }
    return new VirtualTimeRanges(merged);
  }

  public getDecodedChunkCount(): number {
    return this.decodedCount;
  }

  public appendBuffer(data: BufferSource | ArrayBufferView): void {
    if (this._disposed) return;
    if (this._updating) {
      throw new DOMException(
        'This SourceBuffer is still processing an update.',
        'InvalidStateError'
      );
    }

    const rawBytes =
      data instanceof ArrayBuffer
        ? new Uint8Array(data.slice(0))
        : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));

    this._updating = true;
    this.emitEvent('updatestart');

    void this.processAppendAsync(rawBytes);
  }

  public remove(start: number, end: number): void {
    if (this._disposed) return;
    if (this._updating) {
      throw new DOMException(
        'This SourceBuffer is still processing an update.',
        'InvalidStateError'
      );
    }

    this._updating = true;
    this.emitEvent('updatestart');

    queueMicrotask(() => {
      if (this._disposed) return;
      this.chunks = this.chunks.filter((c) => c.endSec <= start || c.startSec >= end);
      this._updating = false;
      this.emitEvent('update');
      this.emitEvent('updateend');
    });
  }

  public abort(): void {
    if (this._disposed) return;
    this.stopScheduledAudio();
    if (this.decoderInstance) {
      try {
        this.decoderInstance.flush();
      } catch {
        // ignore
      }
    }
    if (this._updating) {
      this._updating = false;
      this.emitEvent('abort');
      this.emitEvent('updateend');
    }
  }

  public changeType(_mimeType: string): void {
    // Allow seamless bitrate/track switches
  }

  public dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._updating = false;
    runtimeStats.activeBuffers = Math.max(0, runtimeStats.activeBuffers - 1);

    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    this.stopScheduledAudio();
    this.detachVideoListeners();
    this.videoEl = null;
    this.chunks = [];

    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // ignore
      }
      this.gainNode = null;
    }

    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      void ctx.close().catch(() => undefined);
    }

    if (this.decoderInstance) {
      try {
        this.decoderInstance.free();
      } catch {
        // ignore
      }
      this.decoderInstance = null;
    }
  }

  private emitEvent(
    type: 'updatestart' | 'update' | 'updateend' | 'error' | 'abort'
  ): void {
    const ev = new Event(type);
    const handler = this[`on${type}`];
    if (typeof handler === 'function') {
      try {
        handler.call(this as unknown as SourceBuffer, ev);
      } catch {
        // ignore callback errors
      }
    }
    this.dispatchEvent(ev);
  }

  private ensureDecoder(): Promise<Eac3DecoderInstance> {
    if (this.decoderInstance) {
      return Promise.resolve(this.decoderInstance);
    }
    if (!this.decoderPromise) {
      this.decoderPromise = this.createDecoder().then((dec) => {
        if (this._disposed) {
          dec.free();
          throw new Error('DolbyVirtualSourceBuffer disposed');
        }
        this.decoderInstance = dec;
        return dec;
      });
    }
    return this.decoderPromise;
  }

  private async processAppendAsync(bytes: Uint8Array): Promise<void> {
    try {
      // 1. Check for init segment (moov -> mdhd.timescale)
      const init = parseFmp4InitSegment(bytes);
      if (init) {
        this.timescale = init.timescale;
        this.defaultSampleDuration = init.defaultSampleDuration;
      }

      // 2. Parse any moof + mdat media fragments
      const fragments = parseFmp4MediaFragments(bytes, this.defaultSampleDuration);
      if (fragments.length > 0) {
        const dec = await this.ensureDecoder();
        if (this._disposed) return;

        for (const frag of fragments) {
          const decoded = dec.decode(frag.payload);
          if (!decoded.channelData.length || !decoded.sampleRate) continue;

          const sampleCount = decoded.channelData[0].length;
          const durationSec = sampleCount / decoded.sampleRate;
          if (durationSec <= 0) continue;

          let startSec: number;
          if (frag.baseMediaDecodeTime !== null && this.timescale > 0) {
            startSec = frag.baseMediaDecodeTime / this.timescale + this.timestampOffset;
          } else {
            startSec = this.lastDecodedEndSec;
          }

          // Snap tiny <= 35ms segment boundary jitter for gapless click-free live audio
          if (
            this.chunks.length > 0 &&
            Math.abs(startSec - this.lastDecodedEndSec) <= 0.035
          ) {
            startSec = this.lastDecodedEndSec;
          }

          const endSec = startSec + durationSec;
          this.lastDecodedEndSec = endSec;
          this.decodedCount += 1;
          runtimeStats.decodedChunks += 1;
          runtimeStats.lastSampleRate = decoded.sampleRate;
          runtimeStats.lastInputChannels = decoded.channelData.length;

          const maxOut = this.audioCtx?.destination?.maxChannelCount || 2;
          const mixed = downmixWavChannelsToStereo(
            decoded.channelData,
            Math.min(2, maxOut)
          );

          this.chunks.push({
            startSec,
            endSec,
            sampleRate: decoded.sampleRate,
            channelData: mixed,
            audioBuffer: null,
          });
        }

        // Enforce rolling memory ceiling (~60s max decoded PCM in RAM)
        const nowVideo = this.videoEl ? this.videoEl.currentTime : 0;
        const trimBefore = nowVideo > 25 ? nowVideo - 25 : -1;
        if (trimBefore > 0 && this.chunks.length > 40) {
          this.chunks = this.chunks.filter((c) => c.endSec >= trimBefore);
        } else if (this.chunks.length > 240) {
          this.chunks.splice(0, this.chunks.length - 180);
        }

        // Schedule right away if video is already playing
        this.schedulerTick();
      }

      if (this._disposed) return;
      this._updating = false;
      this.emitEvent('update');
      this.emitEvent('updateend');
    } catch (err) {
      runtimeStats.lastError = err instanceof Error ? err.message : String(err);
      if (this._disposed) return;
      this._updating = false;
      this.emitEvent('error');
      this.emitEvent('updateend');
    }
  }

  private tryAttachVideo(): boolean {
    if (this.videoEl && this.videoEl.isConnected) return true;
    const found = this.resolveVideoElement();
    if (!found) return false;
    this.detachVideoListeners();
    this.videoEl = found;

    const bind = (event: string, fn: EventListener) => {
      found.addEventListener(event, fn);
      this.videoListeners.push({ event, fn });
    };

    bind('playing', () => {
      this.resumeAudioContext();
      this.syncGainFromVideo();
      this.schedulerTick();
    });
    bind('pause', () => {
      this.stopScheduledAudio();
    });
    bind('waiting', () => {
      this.stopScheduledAudio();
    });
    bind('seeking', () => {
      this.stopScheduledAudio();
    });
    bind('seeked', () => {
      this.stopScheduledAudio();
      this.schedulerTick();
    });
    bind('ended', () => {
      this.stopScheduledAudio();
    });
    bind('emptied', () => {
      this.stopScheduledAudio();
    });
    bind('volumechange', () => {
      this.syncGainFromVideo();
    });
    bind('ratechange', () => {
      this.stopScheduledAudio();
      this.schedulerTick();
    });

    this.syncGainFromVideo();
    return true;
  }

  private detachVideoListeners(): void {
    if (this.videoEl) {
      for (const { event, fn } of this.videoListeners) {
        this.videoEl.removeEventListener(event, fn);
      }
    }
    this.videoListeners = [];
  }

  private ensureAudioContext(): AudioContext | null {
    if (this._disposed) return null;
    if (this.audioCtx) return this.audioCtx;
    const AudioCtxCtor =
      typeof window !== 'undefined'
        ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!AudioCtxCtor) return null;

    const ctx = new AudioCtxCtor();
    const gain = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -28;
    comp.knee.value = 24;
    comp.ratio.value = 10;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    gain.connect(ctx.destination);
    this.audioCtx = ctx;
    this.gainNode = gain;
    this.compressorNode = comp;
    this.lastNightModeApplied = false;
    this.syncGainFromVideo();
    return ctx;
  }

  private resumeAudioContext(): void {
    const ctx = this.ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  private syncGainFromVideo(): void {
    if (!this.gainNode || !this.videoEl || !this.audioCtx) return;
    const { nightMode, volumeGain } = getGlobalAudioEffects();
    if (this.compressorNode && nightMode !== this.lastNightModeApplied) {
      this.lastNightModeApplied = nightMode;
      try {
        this.gainNode.disconnect();
        this.compressorNode.disconnect();
      } catch {
        // ignore
      }
      if (nightMode) {
        this.gainNode.connect(this.compressorNode);
        this.compressorNode.connect(this.audioCtx.destination);
      } else {
        this.gainNode.connect(this.audioCtx.destination);
      }
    }
    const nightBoost = nightMode ? 1.3 : 1.0;
    const volBoost = Math.max(1, Math.min(2.0, volumeGain || 1));
    const base = this.videoEl.muted ? 0 : Math.max(0, Math.min(1, this.videoEl.volume));
    this.gainNode.gain.value = base * nightBoost * volBoost;
  }

  private stopScheduledAudio(): void {
    for (const node of this.activeNodes) {
      try {
        node.onended = null;
        node.stop();
        node.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    this.activeNodes.clear();
    this.hasAnchor = false;
    this.scheduledUntilSec = -1;
  }

  private schedulerTick(): void {
    if (this._disposed) return;
    if (!this.tryAttachVideo() || !this.videoEl) return;

    const video = this.videoEl;
    if (video.paused || video.ended || video.readyState < 2 || this.chunks.length === 0) {
      if (this.activeNodes.size > 0) {
        this.stopScheduledAudio();
      }
      return;
    }

    const ctx = this.ensureAudioContext();
    if (!ctx || !this.gainNode) return;
    runtimeStats.lastAudioContextState = ctx.state;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    this.syncGainFromVideo();

    const rate = video.playbackRate > 0 ? video.playbackRate : 1;
    const { delayMs } = getGlobalAudioEffects();
    const delaySec = Math.max(-0.5, Math.min(2.0, delayMs / 1000));
    const videoNow = Math.max(0, video.currentTime - delaySec);
    const audioNow = ctx.currentTime;

    // Check clock drift against video element; hard re-anchor if drift exceeds 85ms
    if (this.hasAnchor) {
      const expectedVideoNow =
        this.anchorVideoTime + (audioNow - this.anchorAudioTime) * rate;
      const driftSec = Math.abs(expectedVideoNow - videoNow);
      if (driftSec > 0.085) {
        this.stopScheduledAudio();
      }
    }

    if (!this.hasAnchor) {
      this.anchorVideoTime = videoNow;
      this.anchorAudioTime = audioNow + 0.025;
      this.hasAnchor = true;
      this.scheduledUntilSec = videoNow;
    }

    const lookaheadEnd = videoNow + 0.45 * rate;
    for (const chunk of this.chunks) {
      if (chunk.endSec <= this.scheduledUntilSec + 0.002) continue;
      if (chunk.startSec > lookaheadEnd) break;
      if (chunk.endSec <= videoNow) continue;

      if (!chunk.audioBuffer) {
        const chCount = chunk.channelData.length;
        const frames = chunk.channelData[0].length;
        const ab = ctx.createBuffer(chCount, frames, chunk.sampleRate);
        for (let c = 0; c < chCount; c++) {
          ab.getChannelData(c).set(chunk.channelData[c]);
        }
        chunk.audioBuffer = ab;
      }

      const playStartMediaSec = Math.max(chunk.startSec, this.scheduledUntilSec);
      const offsetInChunk = Math.max(0, playStartMediaSec - chunk.startSec);
      const remainingDur = chunk.endSec - playStartMediaSec;
      if (remainingDur <= 0.004) {
        this.scheduledUntilSec = Math.max(this.scheduledUntilSec, chunk.endSec);
        continue;
      }

      let startAudioTime =
        this.anchorAudioTime + (playStartMediaSec - this.anchorVideoTime) / rate;
      if (startAudioTime < ctx.currentTime) {
        // Catch up cleanly without negative AudioContext start
        const lateBy = (ctx.currentTime - startAudioTime) * rate;
        const adjOffset = offsetInChunk + lateBy;
        const adjDur = chunk.endSec - chunk.startSec - adjOffset;
        if (adjDur <= 0.004) {
          this.scheduledUntilSec = Math.max(this.scheduledUntilSec, chunk.endSec);
          continue;
        }
        startAudioTime = ctx.currentTime + 0.005;
        this.scheduleNode(ctx, chunk.audioBuffer, startAudioTime, adjOffset, adjDur, rate);
      } else {
        this.scheduleNode(ctx, chunk.audioBuffer, startAudioTime, offsetInChunk, remainingDur, rate);
      }

      this.scheduledUntilSec = Math.max(this.scheduledUntilSec, chunk.endSec);
    }
  }

  private scheduleNode(
    ctx: AudioContext,
    buffer: AudioBuffer,
    when: number,
    offset: number,
    duration: number,
    rate: number
  ): void {
    if (!this.gainNode) return;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = rate;
    node.connect(this.gainNode);
    this.activeNodes.add(node);
    node.onended = () => {
      this.activeNodes.delete(node);
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    };
    node.start(when, offset, duration);
    runtimeStats.scheduledNodes += 1;
    runtimeStats.lastAudioContextState = ctx.state;
  }
}

let polyfillInstalled = false;
let polyfillActive = false;

export function isDolbyAudioBridgeActive(): boolean {
  return polyfillActive;
}

/**
 * Installs the MSE AC-3 / E-AC-3 software audio bridge when the host Chromium runtime
 * lacks native Dolby Digital / Dolby Digital Plus decoding. Safe to call multiple times.
 */
export function installDolbyAudioBridge(): boolean {
  if (polyfillInstalled) return polyfillActive;
  polyfillInstalled = true;

  if (
    typeof window === 'undefined' ||
    typeof MediaSource === 'undefined' ||
    typeof MediaSource.isTypeSupported !== 'function'
  ) {
    polyfillActive = false;
    return false;
  }

  const nativeIsTypeSupported = MediaSource.isTypeSupported.bind(MediaSource);

  // If the OS/Chromium build already supports both AC-3 and E-AC-3 natively, no polyfill needed
  const nativeAc3 = nativeIsTypeSupported('audio/mp4; codecs="ac-3"');
  const nativeEac3 = nativeIsTypeSupported('audio/mp4; codecs="ec-3"');
  if (nativeAc3 && nativeEac3) {
    polyfillActive = false;
    return false;
  }

  // Wrap URL.createObjectURL / revokeObjectURL so each MediaSource resolves to its owning <video>
  const nativeCreateObjectURL = URL.createObjectURL.bind(URL);
  const nativeRevokeObjectURL = URL.revokeObjectURL.bind(URL);

  URL.createObjectURL = (obj: Blob | MediaSource): string => {
    const url = nativeCreateObjectURL(obj);
    if (obj instanceof MediaSource) {
      mediaSourceToBlobUrl.set(obj, url);
      blobUrlToMediaSource.set(url, obj);
    }
    return url;
  };

  URL.revokeObjectURL = (url: string): void => {
    blobUrlToMediaSource.delete(url);
    nativeRevokeObjectURL(url);
  };

  MediaSource.isTypeSupported = (mimeType: string): boolean => {
    if (nativeIsTypeSupported(mimeType)) return true;
    if (isDolbyAudioMimeType(mimeType)) return true;
    return false;
  };

  const nativeAddSourceBuffer = MediaSource.prototype.addSourceBuffer;
  const nativeRemoveSourceBuffer = MediaSource.prototype.removeSourceBuffer;

  MediaSource.prototype.addSourceBuffer = function patchedAddSourceBuffer(
    this: MediaSource,
    mimeType: string
  ): SourceBuffer {
    if (!nativeIsTypeSupported(mimeType) && isDolbyAudioMimeType(mimeType)) {
      const virtualSb = new DolbyVirtualSourceBuffer({
        mediaSource: this,
        mimeType,
      });
      activeVirtualBuffers.add(virtualSb);
      return virtualSb as unknown as SourceBuffer;
    }
    return nativeAddSourceBuffer.call(this, mimeType);
  };

  MediaSource.prototype.removeSourceBuffer = function patchedRemoveSourceBuffer(
    this: MediaSource,
    sourceBuffer: SourceBuffer
  ): void {
    if (sourceBuffer && activeVirtualBuffers.has(sourceBuffer as unknown as object)) {
      (sourceBuffer as unknown as DolbyVirtualSourceBuffer).dispose();
      return;
    }
    return nativeRemoveSourceBuffer.call(this, sourceBuffer);
  };

  // Pre-warm WASM decoder in the background so first Dolby channel tune is instant
  void getDefaultDecoderFactory()()
    .then((dec) => dec.free())
    .catch(() => undefined);

  polyfillActive = true;
  runtimeStats.active = true;
  (window as unknown as { __vortixDolbyStats?: () => DolbyAudioRuntimeStats }).__vortixDolbyStats =
    getDolbyAudioRuntimeStats;
  return true;
}
