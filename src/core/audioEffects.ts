/**
 * Web Audio Night Mode (DynamicsCompressorNode), Audio Sync Delay (DelayNode), and Software
 * Volume Boost (up to 200% via GainNode) pipeline for HTML5 `<video>` playback, cleanly
 * synchronized with the Dolby WASM audio bridge.
 */

interface VideoAudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  delay: DelayNode;
  compressor: DynamicsCompressorNode;
  makeupGain: GainNode;
  boostGain: GainNode;
  nightMode: boolean;
  delayMs: number;
  volumeGain: number;
}

const videoGraphMap = new WeakMap<HTMLVideoElement, VideoAudioGraph>();

let globalNightMode = false;
let globalAudioDelayMs = 0;
let globalVolumeGain = 1;

export function getGlobalAudioEffects(): {
  nightMode: boolean;
  delayMs: number;
  volumeGain: number;
} {
  return {
    nightMode: globalNightMode,
    delayMs: globalAudioDelayMs,
    volumeGain: globalVolumeGain,
  };
}

function wireGraph(graph: VideoAudioGraph): void {
  try {
    graph.source.disconnect();
    graph.delay.disconnect();
    graph.compressor.disconnect();
    graph.makeupGain.disconnect();
    graph.boostGain.disconnect();
  } catch {
    // ignore disconnect errors
  }

  const delaySec = Math.max(0, Math.min(2.0, graph.delayMs / 1000));
  graph.delay.delayTime.value = delaySec;
  graph.boostGain.gain.value = Math.max(0, Math.min(2.0, graph.volumeGain));

  let head: AudioNode = graph.source;
  if (delaySec > 0.001) {
    head.connect(graph.delay);
    head = graph.delay;
  }

  if (graph.nightMode) {
    head.connect(graph.compressor);
    graph.compressor.connect(graph.makeupGain);
    head = graph.makeupGain;
  }

  head.connect(graph.boostGain);
  graph.boostGain.connect(graph.ctx.destination);
}

/**
 * Applies Night Mode dynamic compression, Audio Sync Delay (`±ms`), and Software Volume Boost
 * (`1.0`..`2.0` for 100%..200%) to an HTMLVideoElement.
 * Avoids attaching an AudioContext until Night Mode, positive delay, or >100% boost is actually
 * enabled (so untouched 0..100% playback uses zero extra overhead).
 */
export function applyVideoAudioEffects(
  video: HTMLVideoElement | null,
  opts: { nightMode?: boolean; delayMs?: number; volumeGain?: number }
): void {
  if (typeof opts.nightMode === 'boolean') {
    globalNightMode = opts.nightMode;
  }
  if (typeof opts.delayMs === 'number' && Number.isFinite(opts.delayMs)) {
    globalAudioDelayMs = Math.max(-500, Math.min(2000, Math.round(opts.delayMs)));
  }
  if (typeof opts.volumeGain === 'number' && Number.isFinite(opts.volumeGain)) {
    globalVolumeGain = Math.max(0, Math.min(2.0, opts.volumeGain));
  }

  if (!video || typeof window === 'undefined') return;
  const existing = videoGraphMap.get(video);

  // Lazy-init AudioContext only when Night Mode, positive delay, or >100% boost is active
  if (!existing && !globalNightMode && globalAudioDelayMs <= 0 && globalVolumeGain <= 1.001) {
    return;
  }

  let graph = existing;
  if (!graph) {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return;

    try {
      const ctx = new AudioCtxCtor();
      const source = ctx.createMediaElementSource(video);
      const delay = ctx.createDelay(2.5);
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -28;
      compressor.knee.value = 24;
      compressor.ratio.value = 10;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.25;
      const makeupGain = ctx.createGain();
      makeupGain.gain.value = 1.35;
      const boostGain = ctx.createGain();
      boostGain.gain.value = globalVolumeGain;

      graph = {
        ctx,
        source,
        delay,
        compressor,
        makeupGain,
        boostGain,
        nightMode: globalNightMode,
        delayMs: globalAudioDelayMs,
        volumeGain: globalVolumeGain,
      };
      videoGraphMap.set(video, graph);
    } catch {
      return;
    }
  }

  graph.nightMode = globalNightMode;
  graph.delayMs = globalAudioDelayMs;
  graph.volumeGain = globalVolumeGain;
  wireGraph(graph);

  if (graph.ctx.state === 'suspended') {
    void graph.ctx.resume().catch(() => undefined);
  }
}
