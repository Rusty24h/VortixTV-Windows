/**
 * Web Audio Night Mode (DynamicsCompressorNode) & Audio Sync Delay (DelayNode) pipeline
 * for HTML5 `<video>` playback, cleanly synchronized with the Dolby WASM audio bridge.
 */

interface VideoAudioGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  delay: DelayNode;
  compressor: DynamicsCompressorNode;
  makeupGain: GainNode;
  nightMode: boolean;
  delayMs: number;
}

const videoGraphMap = new WeakMap<HTMLVideoElement, VideoAudioGraph>();

let globalNightMode = false;
let globalAudioDelayMs = 0;

export function getGlobalAudioEffects(): { nightMode: boolean; delayMs: number } {
  return { nightMode: globalNightMode, delayMs: globalAudioDelayMs };
}

function wireGraph(graph: VideoAudioGraph): void {
  try {
    graph.source.disconnect();
    graph.delay.disconnect();
    graph.compressor.disconnect();
    graph.makeupGain.disconnect();
  } catch {
    // ignore disconnect errors
  }

  const delaySec = Math.max(0, Math.min(2.0, graph.delayMs / 1000));
  graph.delay.delayTime.value = delaySec;

  let head: AudioNode = graph.source;
  if (delaySec > 0.001) {
    head.connect(graph.delay);
    head = graph.delay;
  }

  if (graph.nightMode) {
    head.connect(graph.compressor);
    graph.compressor.connect(graph.makeupGain);
    graph.makeupGain.connect(graph.ctx.destination);
  } else {
    head.connect(graph.ctx.destination);
  }
}

/**
 * Applies Night Mode dynamic compression and Audio Sync Delay (`±ms`) to an HTMLVideoElement.
 * Avoids attaching an AudioContext until Night Mode or Delay is actually turned on (so untouched
 * playback uses zero extra overhead).
 */
export function applyVideoAudioEffects(
  video: HTMLVideoElement | null,
  opts: { nightMode: boolean; delayMs: number }
): void {
  const clampedDelay = Math.max(-500, Math.min(2000, Math.round(opts.delayMs || 0)));
  globalNightMode = Boolean(opts.nightMode);
  globalAudioDelayMs = clampedDelay;

  if (!video || typeof window === 'undefined') return;
  const existing = videoGraphMap.get(video);

  // Lazy-init AudioContext only when Night Mode or positive delay is enabled (or already attached)
  if (!existing && !globalNightMode && clampedDelay <= 0) {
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

      graph = {
        ctx,
        source,
        delay,
        compressor,
        makeupGain,
        nightMode: globalNightMode,
        delayMs: clampedDelay,
      };
      videoGraphMap.set(video, graph);
    } catch {
      return;
    }
  }

  graph.nightMode = globalNightMode;
  graph.delayMs = clampedDelay;
  wireGraph(graph);

  if (graph.ctx.state === 'suspended') {
    void graph.ctx.resume().catch(() => undefined);
  }
}
