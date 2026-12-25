import { encode } from 'uqr';

export const QR_MAX_UTF8_BYTES = 2953;

export interface QrRenderResult {
  ok: boolean;
  byteLength: number;
  maxBytes: number;
  size?: number;
  version?: number;
  /** Optimized single SVG path combining all dark QR modules (zero dangerouslySetInnerHTML). */
  pathData?: string;
  /** Standalone downloadable SVG markup with white quiet-zone background. */
  svgMarkup?: string;
  error?: string;
}

/**
 * Encodes a string (such as a VTX1: sync code) into an ISO/IEC 18004 scannable QR code
 * using low error-correction (ECC L, up to 2,953 UTF-8 bytes) and builds a single-path SVG.
 */
export function buildQrCodeSvg(text: string): QrRenderResult {
  const input = String(text || '').trim();
  const byteLength = new TextEncoder().encode(input).length;
  if (!input) {
    return {
      ok: false,
      byteLength: 0,
      maxBytes: QR_MAX_UTF8_BYTES,
      error: 'Sync code is empty.',
    };
  }
  if (byteLength > QR_MAX_UTF8_BYTES) {
    return {
      ok: false,
      byteLength,
      maxBytes: QR_MAX_UTF8_BYTES,
      error: `Sync code (${byteLength.toLocaleString()} bytes) exceeds maximum QR capacity (${QR_MAX_UTF8_BYTES.toLocaleString()} bytes). Use Compact QR (Profiles & Theme) instead.`,
    };
  }

  try {
    const qr = encode(input, { ecc: 'L', border: 2 });
    const { size, version, data } = qr;
    const cmds: string[] = [];
    for (let y = 0; y < size; y++) {
      const row = data[y];
      let x = 0;
      while (x < size) {
        if (!row[x]) {
          x++;
          continue;
        }
        const startX = x;
        while (x < size && row[x]) x++;
        const runLen = x - startX;
        cmds.push(`M${startX} ${y}h${runLen}v1h-${runLen}z`);
      }
    }
    const pathData = cmds.join('');
    const svgMarkup =
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">` +
      `<rect width="${size}" height="${size}" fill="#ffffff"/>` +
      `<path d="${pathData}" fill="#0a0f1d"/>` +
      `</svg>`;
    return {
      ok: true,
      byteLength,
      maxBytes: QR_MAX_UTF8_BYTES,
      size,
      version,
      pathData,
      svgMarkup,
    };
  } catch (err) {
    return {
      ok: false,
      byteLength,
      maxBytes: QR_MAX_UTF8_BYTES,
      error: err instanceof Error ? err.message : 'Failed to encode QR code.',
    };
  }
}
