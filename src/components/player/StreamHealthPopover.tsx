import React, { useMemo } from 'react';
import { Activity, X } from 'lucide-react';
import type { StreamTelemetrySnapshot } from '../../shared/types/playback';

export interface StreamHealthSample {
  ts: number;
  bitrateKbps: number;
  bufferedSec: number;
  fps: number;
  droppedFrames: number;
}

export interface SparklineGeometry {
  linePoints: string;
  areaPoints: string;
  lastX: number;
  lastY: number;
  min: number;
  max: number;
  avg: number;
  latest: number;
}

export function formatBitrateLabel(kbps: number): string {
  if (!Number.isFinite(kbps) || kbps <= 0) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

/**
 * Builds SVG polyline and filled area coordinates for a rolling stream bitrate sparkline.
 */
export function buildSparklinePath(
  values: number[],
  width: number,
  height: number
): SparklineGeometry {
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  if (clean.length === 0 || width <= 0 || height <= 0) {
    return {
      linePoints: '',
      areaPoints: '',
      lastX: 0,
      lastY: height,
      min: 0,
      max: 0,
      avg: 0,
      latest: 0,
    };
  }

  const positive = clean.filter((v) => v > 0);
  const min = positive.length > 0 ? Math.min(...positive) : 0;
  const max = positive.length > 0 ? Math.max(...positive) : 0;
  const avg =
    positive.length > 0
      ? Math.round(positive.reduce((acc, v) => acc + v, 0) / positive.length)
      : 0;
  const latest = clean[clean.length - 1] ?? 0;

  const padTop = 6;
  const padBottom = 6;
  const usableH = Math.max(4, height - padTop - padBottom);
  const ceiling = max > 0 ? Math.max(max * 1.12, 500) : 1000;

  const coords: Array<[number, number]> = clean.map((val, idx) => {
    const x =
      clean.length === 1 ? width : (idx / Math.max(1, clean.length - 1)) * width;
    const ratio = max > 0 ? Math.max(0, Math.min(1, val / ceiling)) : 0;
    const y = padTop + (1 - ratio) * usableH;
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  });

  if (coords.length === 1) {
    coords.unshift([0, coords[0][1]]);
  }

  const linePoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const firstX = coords[0][0];
  const [lastX, lastY] = coords[coords.length - 1];
  const areaPoints = `${firstX},${height} ${linePoints} ${lastX},${height}`;

  return {
    linePoints,
    areaPoints,
    lastX,
    lastY,
    min,
    max,
    avg,
    latest,
  };
}

export interface StreamHealthPopoverProps {
  telemetry: StreamTelemetrySnapshot;
  samples: StreamHealthSample[];
  onClose: () => void;
}

export const StreamHealthPopover: React.FC<StreamHealthPopoverProps> = ({
  telemetry,
  samples,
  onClose,
}) => {
  const spark = useMemo(
    () =>
      buildSparklinePath(
        samples.map((s) => s.bitrateKbps),
        288,
        62
      ),
    [samples]
  );

  const bufferedSec = Number.isFinite(telemetry.bufferedSec) ? Math.max(0, telemetry.bufferedSec) : 0;
  const bufferPct = Math.max(0, Math.min(100, Math.round((bufferedSec / 15) * 100)));

  const healthStatus = telemetry.paused
    ? { label: 'Paused', dot: 'bg-slate-400', text: 'text-slate-300' }
    : bufferedSec >= 3.5
      ? { label: 'Healthy', dot: 'bg-emerald-400', text: 'text-emerald-300' }
      : bufferedSec >= 1.2
        ? { label: 'Low Buffer', dot: 'bg-amber-400', text: 'text-amber-300' }
        : { label: 'Buffering', dot: 'bg-rose-400', text: 'text-rose-300' };

  const bufferBarColor =
    bufferedSec >= 3.5
      ? 'bg-emerald-400'
      : bufferedSec >= 1.2
        ? 'bg-amber-400'
        : 'bg-rose-400';

  const engineLabel =
    telemetry.engine === 'mpv-embedded'
      ? 'MPV HW'
      : telemetry.engine.toUpperCase();

  const dropPct =
    telemetry.totalFrames > 0 && telemetry.droppedFrames > 0
      ? ` (${((telemetry.droppedFrames / telemetry.totalFrames) * 100).toFixed(2)}%)`
      : '';

  return (
    <div
      data-mpv-overlay="true"
      onClick={(e) => e.stopPropagation()}
      className="absolute top-14 right-4 z-30 rounded-2xl bg-[#0a0f1d] p-[2px] shadow-2xl pointer-events-auto"
    >
      <div className="w-[320px] rounded-[14px] border border-white/15 bg-[#0f172a] p-3.5 text-slate-100">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-4 h-4 shrink-0" style={{ color: 'var(--accent-light)' }} />
            <span className="text-xs font-semibold tracking-wide text-white">Stream Health</span>
            <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono font-bold text-cyan-300">
              {engineLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${healthStatus.text}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${healthStatus.dot}`} />
              {healthStatus.label}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              aria-label="Close Stream Health"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Bitrate Sparkline */}
        <div className="mt-3">
          <div className="flex items-baseline justify-between mb-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Bitrate ({Math.max(1, samples.length)}s window)
            </span>
            <span className="text-xs font-mono font-bold text-white">
              {formatBitrateLabel(telemetry.bitrateKbps || spark.latest)}
            </span>
          </div>
          <div className="rounded-xl bg-[#090f1d] border border-white/10 px-2 py-1.5">
            {spark.max > 0 ? (
              <svg
                viewBox="0 0 288 62"
                className="w-full h-[62px] block overflow-visible"
                aria-label="Live bitrate sparkline"
              >
                <defs>
                  <linearGradient id="vtxBitrateFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.38" />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <line x1="0" y1="16" x2="288" y2="16" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <line x1="0" y1="34" x2="288" y2="34" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <line x1="0" y1="52" x2="288" y2="52" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                <polygon points={spark.areaPoints} fill="url(#vtxBitrateFill)" />
                <polyline
                  points={spark.linePoints}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                <circle cx={spark.lastX} cy={spark.lastY} r="3" fill="#7dd3fc" />
              </svg>
            ) : (
              <div className="h-[62px] flex items-center justify-center text-[11px] text-slate-500 font-mono">
                Sampling bitrate telemetry…
              </div>
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mt-1">
            <span>Avg: {formatBitrateLabel(spark.avg)}</span>
            <span>Peak: {formatBitrateLabel(spark.max)}</span>
          </div>
        </div>

        {/* Buffer Ahead Bar */}
        <div className="mt-3">
          <div className="flex items-center justify-between text-[10px] mb-1">
            <span className="font-semibold uppercase tracking-wider text-slate-400">
              Buffer Ahead
            </span>
            <span className="font-mono font-semibold text-slate-200">
              {bufferedSec.toFixed(1)}s
            </span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${bufferBarColor}`}
              style={{ width: `${Math.max(bufferedSec > 0 ? 4 : 0, bufferPct)}%` }}
            />
          </div>
        </div>

        {/* Compact 2x2 Metrics */}
        <div className="grid grid-cols-2 gap-2 mt-3">
          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Video</div>
            <div className="text-xs font-mono font-semibold text-white truncate mt-0.5">
              {telemetry.resolutionLabel || '—'}
              {telemetry.fps > 0 ? ` · ${telemetry.fps}fps` : ''}
            </div>
          </div>
          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Dropped</div>
            <div
              className={`text-xs font-mono font-semibold truncate mt-0.5 ${
                telemetry.droppedFrames > 0 ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              {telemetry.droppedFrames}
              {dropPct}
            </div>
          </div>
          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Video Codec</div>
            <div className="text-xs font-mono text-slate-200 truncate mt-0.5">
              {telemetry.videoCodec || '—'}
            </div>
          </div>
          <div className="rounded-lg bg-white/5 border border-white/10 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Audio Codec</div>
            <div className="text-xs font-mono text-slate-200 truncate mt-0.5">
              {telemetry.audioCodec || '—'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
