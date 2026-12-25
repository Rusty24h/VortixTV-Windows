export interface Win32Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
}

export interface Win32ClientScreenRect extends Win32Rect {
  dpi: number;
}

export interface Win32CompositorApi {
  readonly available: boolean;
  readNativeHandle(handleBuffer: Buffer): bigint | null;
  findMpvWindowByPid(pid: number): bigint | null;
  attachOwnerAndToolWindow(hwnd: bigint, ownerHwnd: bigint): boolean;
  showAndPosition(hwnd: bigint, rect: Win32Rect, opts?: { topmost?: boolean }): boolean;
  setTopmost?(hwnd: bigint, topmost: boolean): boolean;
  hideWindow(hwnd: bigint): boolean;
  applyOverlayCutouts(hwnd: bigint, width: number, height: number, cutouts: Win32Rect[]): boolean;
  getClientScreenRect?(hwnd: bigint): Win32ClientScreenRect | null;
  getWindowRect?(hwnd: bigint): Win32Rect | null;
}

const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const HWND_TOPMOST = -1n;
const HWND_NOTOPMOST = -2n;
const WS_POPUP = 0x80000000n;
const WS_CAPTION = 0x00c00000n;
const WS_THICKFRAME = 0x00040000n;
const WS_MINIMIZEBOX = 0x00020000n;
const WS_MAXIMIZEBOX = 0x00010000n;
const WS_SYSMENU = 0x00080000n;
const WS_BORDER = 0x00800000n;
const WS_DLGFRAME = 0x00400000n;
const WS_FRAME_BITS =
  WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU | WS_BORDER | WS_DLGFRAME;
const WS_EX_TOOLWINDOW = 0x00000080n;
const WS_EX_APPWINDOW = 0x00040000n;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const SWP_SHOWWINDOW = 0x0040;
const SWP_ASYNCWINDOWPOS = 0x4000;
const SW_HIDE = 0;
const SW_SHOWNOACTIVATE = 4;
const SW_RESTORE = 9;
const RGN_DIFF = 4;

interface LoadedWin32Fns {
  FindWindowExW: (
    hwndParent: bigint,
    hwndChildAfter: bigint,
    clsName: string | null,
    winName: string | null
  ) => bigint;
  GetWindowThreadProcessId: (hwnd: bigint, outPid: Uint32Array) => number;
  IsWindow: (hwnd: bigint) => number;
  IsIconic: (hwnd: bigint) => number;
  GetWindowLongPtrW: (hwnd: bigint, idx: number) => bigint;
  SetWindowLongPtrW: (hwnd: bigint, idx: number, val: bigint) => bigint;
  SetWindowPos: (
    hwnd: bigint,
    hwndInsertAfter: bigint,
    x: number,
    y: number,
    cx: number,
    cy: number,
    flags: number
  ) => number;
  ShowWindowAsync: (hwnd: bigint, cmdShow: number) => number;
  GetClientRect: (hwnd: bigint, outRect: Int32Array) => number;
  GetWindowRect: (hwnd: bigint, outRect: Int32Array) => number;
  ClientToScreen: (hwnd: bigint, inOutPoint: Int32Array) => number;
  GetDpiForWindow?: (hwnd: bigint) => number;
  SetWindowRgn: (hwnd: bigint, hrgn: unknown, redraw: number) => number;
  CreateRectRgn: (x1: number, y1: number, x2: number, y2: number) => unknown;
  CreateRoundRectRgn: (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    wEllipse: number,
    hEllipse: number
  ) => unknown;
  ExtCreateRegion?: (lpx: unknown, nCount: number, lpData: Buffer) => unknown;
  CombineRgn: (dest: unknown, src1: unknown, src2: unknown, mode: number) => number;
  DeleteObject: (obj: unknown) => number;
}

/**
 * Builds a Win32 RGNDATA (RDH_RECTANGLES) buffer for an exact scanline-rasterized
 * rounded rectangle matching Chromium's analytical circle equation (dx^2 + dy^2 <= r^2).
 * Unlike GDI CreateRoundRectRgn, this has 0px right/bottom off-by-one clipping and
 * 0px polygon corner error across all radii and DPI scales.
 */
export function buildRoundedRectRgnData(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rawRadius: number
): Buffer | null {
  const rectW = x2 - x1;
  const rectH = y2 - y1;
  if (rectW <= 0 || rectH <= 0) return null;
  const r = Math.min(rawRadius, rectW / 2, rectH / 2);
  if (r <= 0.5) return null;

  const bandRows = Math.min(Math.ceil(r), Math.floor(rectH / 2));
  const rects: Array<[number, number, number, number]> = [];
  const pushRow = (lx: number, top: number, rx: number, bottom: number) => {
    if (rx <= lx || bottom <= top) return;
    const prev = rects[rects.length - 1];
    if (prev && prev[0] === lx && prev[2] === rx && prev[3] === top) {
      prev[3] = bottom;
    } else {
      rects.push([lx, top, rx, bottom]);
    }
  };

  for (let i = 0; i < bandRows; i++) {
    const dy = r - (i + 0.5);
    const inset =
      dy > 0 ? Math.max(0, Math.ceil(r - 0.5 - Math.sqrt(Math.max(0, r * r - dy * dy)))) : 0;
    pushRow(x1 + inset, y1 + i, x2 - inset, y1 + i + 1);
  }

  const midTop = y1 + bandRows;
  const midBot = y2 - bandRows;
  if (midBot > midTop) {
    pushRow(x1, midTop, x2, midBot);
  }

  for (let i = 0; i < bandRows; i++) {
    const y = y2 - bandRows + i;
    const dy = r - (y2 - y - 0.5);
    const inset =
      dy > 0 ? Math.max(0, Math.ceil(r - 0.5 - Math.sqrt(Math.max(0, r * r - dy * dy)))) : 0;
    pushRow(x1 + inset, y, x2 - inset, y + 1);
  }

  if (rects.length === 0) return null;
  let boundL = rects[0][0];
  let boundT = rects[0][1];
  let boundR = rects[0][2];
  let boundB = rects[0][3];
  for (let i = 1; i < rects.length; i++) {
    const [l, t, ri, b] = rects[i];
    if (l < boundL) boundL = l;
    if (t < boundT) boundT = t;
    if (ri > boundR) boundR = ri;
    if (b > boundB) boundB = b;
  }

  const n = rects.length;
  const buf = Buffer.alloc(32 + n * 16);
  buf.writeUInt32LE(32, 0); // dwSize
  buf.writeUInt32LE(1, 4); // iType = RDH_RECTANGLES
  buf.writeUInt32LE(n, 8); // nCount
  buf.writeUInt32LE(n * 16, 12); // nRgnSize
  buf.writeInt32LE(boundL, 16); // rcBound.left
  buf.writeInt32LE(boundT, 20); // rcBound.top
  buf.writeInt32LE(boundR, 24); // rcBound.right
  buf.writeInt32LE(boundB, 28); // rcBound.bottom
  for (let k = 0; k < n; k++) {
    const off = 32 + k * 16;
    const [l, t, ri, b] = rects[k];
    buf.writeInt32LE(l, off);
    buf.writeInt32LE(t, off + 4);
    buf.writeInt32LE(ri, off + 8);
    buf.writeInt32LE(b, off + 12);
  }
  return buf;
}

let cachedFns: LoadedWin32Fns | null | undefined;

function loadWin32Fns(): LoadedWin32Fns | null {
  if (cachedFns !== undefined) return cachedFns;
  if (process.platform !== 'win32') {
    cachedFns = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi') as {
      load: (dll: string) => { func: (sig: string) => unknown };
    };
    const user32 = koffi.load('user32.dll');
    const gdi32 = koffi.load('gdi32.dll');

    // Use callback-free FindWindowExW (never EnumWindows + koffi.register) so Windows cannot
    // raise STATUS_FATAL_USER_CALLBACK_EXCEPTION (0xc000041d) across FFI trampolines.
    const FindWindowExW = user32.func(
      'uintptr_t __stdcall FindWindowExW(uintptr_t hWndParent, uintptr_t hWndChildAfter, str16 lpszClass, str16 lpszWindow)'
    ) as LoadedWin32Fns['FindWindowExW'];
    const GetWindowThreadProcessId = user32.func(
      'uint32_t __stdcall GetWindowThreadProcessId(uintptr_t hwnd, _Out_ uint32_t *lpdwProcessId)'
    ) as LoadedWin32Fns['GetWindowThreadProcessId'];
    const IsWindow = user32.func('int __stdcall IsWindow(uintptr_t hwnd)') as LoadedWin32Fns['IsWindow'];
    const IsIconic = user32.func('int __stdcall IsIconic(uintptr_t hwnd)') as LoadedWin32Fns['IsIconic'];
    const GetWindowLongPtrW = user32.func(
      'intptr_t __stdcall GetWindowLongPtrW(uintptr_t hwnd, int nIndex)'
    ) as LoadedWin32Fns['GetWindowLongPtrW'];
    const SetWindowLongPtrW = user32.func(
      'intptr_t __stdcall SetWindowLongPtrW(uintptr_t hwnd, int nIndex, intptr_t dwNewLong)'
    ) as LoadedWin32Fns['SetWindowLongPtrW'];
    const SetWindowPos = user32.func(
      'int __stdcall SetWindowPos(uintptr_t hwnd, intptr_t hwndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)'
    ) as LoadedWin32Fns['SetWindowPos'];
    const ShowWindowAsync = user32.func(
      'int __stdcall ShowWindowAsync(uintptr_t hwnd, int nCmdShow)'
    ) as LoadedWin32Fns['ShowWindowAsync'];
    const GetClientRect = user32.func(
      'int __stdcall GetClientRect(uintptr_t hwnd, _Out_ int32_t *lpRect)'
    ) as LoadedWin32Fns['GetClientRect'];
    const GetWindowRect = user32.func(
      'int __stdcall GetWindowRect(uintptr_t hwnd, _Out_ int32_t *lpRect)'
    ) as LoadedWin32Fns['GetWindowRect'];
    const ClientToScreen = user32.func(
      'int __stdcall ClientToScreen(uintptr_t hwnd, _Inout_ int32_t *lpPoint)'
    ) as LoadedWin32Fns['ClientToScreen'];
    let GetDpiForWindow: LoadedWin32Fns['GetDpiForWindow'];
    try {
      GetDpiForWindow = user32.func(
        'uint32_t __stdcall GetDpiForWindow(uintptr_t hwnd)'
      ) as LoadedWin32Fns['GetDpiForWindow'];
    } catch {
      GetDpiForWindow = undefined;
    }
    const SetWindowRgn = user32.func(
      'int __stdcall SetWindowRgn(uintptr_t hwnd, void *hRgn, int bRedraw)'
    ) as LoadedWin32Fns['SetWindowRgn'];
    const CreateRectRgn = gdi32.func(
      'void * __stdcall CreateRectRgn(int x1, int y1, int x2, int y2)'
    ) as LoadedWin32Fns['CreateRectRgn'];
    const CreateRoundRectRgn = gdi32.func(
      'void * __stdcall CreateRoundRectRgn(int x1, int y1, int x2, int y2, int wEllipse, int hEllipse)'
    ) as LoadedWin32Fns['CreateRoundRectRgn'];
    let ExtCreateRegion: LoadedWin32Fns['ExtCreateRegion'];
    try {
      ExtCreateRegion = gdi32.func(
        'void * __stdcall ExtCreateRegion(void *lpx, uint32_t nCount, uint8_t *lpData)'
      ) as LoadedWin32Fns['ExtCreateRegion'];
    } catch {
      ExtCreateRegion = undefined;
    }
    const CombineRgn = gdi32.func(
      'int __stdcall CombineRgn(void *hrgnDst, void *hrgnSrc1, void *hrgnSrc2, int iMode)'
    ) as LoadedWin32Fns['CombineRgn'];
    const DeleteObject = gdi32.func(
      'int __stdcall DeleteObject(void *ho)'
    ) as LoadedWin32Fns['DeleteObject'];

    cachedFns = {
      FindWindowExW,
      GetWindowThreadProcessId,
      IsWindow,
      IsIconic,
      GetWindowLongPtrW,
      SetWindowLongPtrW,
      SetWindowPos,
      ShowWindowAsync,
      GetClientRect,
      GetWindowRect,
      ClientToScreen,
      GetDpiForWindow,
      SetWindowRgn,
      CreateRectRgn,
      CreateRoundRectRgn,
      ExtCreateRegion,
      CombineRgn,
      DeleteObject,
    };
    return cachedFns;
  } catch {
    cachedFns = null;
    return null;
  }
}

export function readNativeWindowHandleBuffer(buf: Buffer | null | undefined): bigint | null {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 4) return null;
  try {
    if (buf.length >= 8) {
      const val = buf.readBigUInt64LE(0);
      return val > 0n ? val : null;
    }
    const val = BigInt(buf.readUInt32LE(0));
    return val > 0n ? val : null;
  } catch {
    return null;
  }
}

export function createWin32WindowCompositor(): Win32CompositorApi {
  const fns = loadWin32Fns();
  if (!fns) {
    return {
      available: false,
      readNativeHandle: readNativeWindowHandleBuffer,
      findMpvWindowByPid: () => null,
      attachOwnerAndToolWindow: () => false,
      showAndPosition: () => false,
      setTopmost: () => false,
      hideWindow: () => false,
      applyOverlayCutouts: () => false,
      getClientScreenRect: () => null,
      getWindowRect: () => null,
    };
  }

  return {
    available: true,
    readNativeHandle: readNativeWindowHandleBuffer,

    findMpvWindowByPid(pid: number): bigint | null {
      if (!pid || pid <= 0) return null;
      const pidOut = new Uint32Array(1);
      try {
        let cursor = 0n;
        // Strictly match ONLY the actual D3D11 video window (class === 'mpv') via FindWindowExW.
        // Zero native callbacks -> immune to 0xc000041d callback crashes.
        for (let guard = 0; guard < 64; guard++) {
          const found = BigInt(fns.FindWindowExW(0n, cursor, 'mpv', null));
          if (found <= 0n || found === cursor) break;
          cursor = found;
          pidOut[0] = 0;
          fns.GetWindowThreadProcessId(found, pidOut);
          if (pidOut[0] === pid) {
            return found;
          }
        }
      } catch {
        // ignore lookup errors
      }
      return null;
    },

    attachOwnerAndToolWindow(hwnd: bigint, _ownerHwnd: bigint): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        // CRITICAL: Never set GWLP_HWNDPARENT across different processes (mpv.exe -> VortixTV.exe).
        // Cross-process ownership implicitly calls Win32 AttachThreadInput, corrupting Windows TSF/IME
        // (msctf.dll / imm32.dll) and causing 0xc000041d / 0xc0000005 crashes during episode switches.
        // Instead, strip frame chrome + hide from Taskbar/Alt-Tab via WS_EX_TOOLWINDOW and manage
        // Z-order asynchronously via SetWindowPos(HWND_TOPMOST/HWND_NOTOPMOST, SWP_ASYNCWINDOWPOS).
        const curStyle = BigInt(fns.GetWindowLongPtrW(hwnd, GWL_STYLE));
        const nextStyle = (curStyle & ~WS_FRAME_BITS) | WS_POPUP;
        if (nextStyle !== curStyle) {
          fns.SetWindowLongPtrW(hwnd, GWL_STYLE, nextStyle);
        }

        const curEx = BigInt(fns.GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
        const nextEx = (curEx | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
        if (nextEx !== curEx) {
          fns.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, nextEx);
        }

        fns.SetWindowPos(
          hwnd,
          0n,
          0,
          0,
          0,
          0,
          SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_ASYNCWINDOWPOS
        );
        return true;
      } catch {
        return false;
      }
    },

    showAndPosition(hwnd: bigint, rect: Win32Rect, opts?: { topmost?: boolean }): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        // Asynchronous show/restore prevents cross-process synchronous WM_ACTIVATE re-entrancy
        if (fns.IsIconic(hwnd)) {
          fns.ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
          if (fns.IsIconic(hwnd)) {
            fns.ShowWindowAsync(hwnd, SW_RESTORE);
          }
        } else {
          fns.ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
        }
        const zOrder = opts?.topmost === false ? HWND_NOTOPMOST : HWND_TOPMOST;
        const ok = fns.SetWindowPos(
          hwnd,
          zOrder,
          Math.round(rect.x),
          Math.round(rect.y),
          Math.max(64, Math.round(rect.width)),
          Math.max(48, Math.round(rect.height)),
          SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS
        );
        return Boolean(ok);
      } catch {
        return false;
      }
    },

    setTopmost(hwnd: bigint, topmost: boolean): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        const ok = fns.SetWindowPos(
          hwnd,
          topmost ? HWND_TOPMOST : HWND_NOTOPMOST,
          0,
          0,
          0,
          0,
          SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS
        );
        return Boolean(ok);
      } catch {
        return false;
      }
    },

    hideWindow(hwnd: bigint): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        fns.SetWindowPos(
          hwnd,
          HWND_NOTOPMOST,
          0,
          0,
          0,
          0,
          SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS
        );
        fns.ShowWindowAsync(hwnd, SW_HIDE);
        return true;
      } catch {
        return false;
      }
    },

    getClientScreenRect(hwnd: bigint): Win32ClientScreenRect | null {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return null;
      try {
        const cr = new Int32Array(4);
        const pt = new Int32Array(2);
        if (!fns.GetClientRect(hwnd, cr)) return null;
        if (!fns.ClientToScreen(hwnd, pt)) return null;
        const width = cr[2] - cr[0];
        const height = cr[3] - cr[1];
        if (width <= 0 || height <= 0) return null;
        const dpi = fns.GetDpiForWindow ? fns.GetDpiForWindow(hwnd) || 96 : 96;
        return { x: pt[0], y: pt[1], width, height, dpi };
      } catch {
        return null;
      }
    },

    getWindowRect(hwnd: bigint): Win32Rect | null {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return null;
      try {
        const wr = new Int32Array(4);
        if (!fns.GetWindowRect(hwnd, wr)) return null;
        return { x: wr[0], y: wr[1], width: wr[2] - wr[0], height: wr[3] - wr[1] };
      } catch {
        return null;
      }
    },

    applyOverlayCutouts(hwnd: bigint, width: number, height: number, cutouts: Win32Rect[]): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      const w = Math.max(64, Math.round(width));
      const h = Math.max(48, Math.round(height));
      try {
        if (!cutouts.length) {
          return Boolean(fns.SetWindowRgn(hwnd, null, 1));
        }
        const baseRgn = fns.CreateRectRgn(0, 0, w, h);
        if (!baseRgn) return false;

        for (const c of cutouts) {
          const x1 = Math.floor(c.x);
          const y1 = Math.floor(c.y);
          const x2 = Math.ceil(c.x + c.width);
          const y2 = Math.ceil(c.y + c.height);
          // Skip cutouts completely outside the MPV window bounds
          if (x2 <= 0 || y2 <= 0 || x1 >= w || y1 >= h || x2 - x1 <= 0 || y2 - y1 <= 0) continue;
          const rad = Math.max(0, Number(c.radius) || 0);
          let hole: unknown = null;
          if (rad > 0.5) {
            if (fns.ExtCreateRegion) {
              const rgnData = buildRoundedRectRgnData(x1, y1, x2, y2, rad);
              if (rgnData) {
                hole = fns.ExtCreateRegion(null, rgnData.length, rgnData);
              }
            }
            if (!hole) {
              const ellipse = Math.max(1, Math.round(rad * 2) - 1);
              hole = fns.CreateRoundRectRgn(x1, y1, x2 + 1, y2 + 1, ellipse, ellipse);
            }
          } else {
            hole = fns.CreateRectRgn(
              Math.max(0, x1),
              Math.max(0, y1),
              Math.min(w, x2),
              Math.min(h, y2)
            );
          }
          if (hole) {
            fns.CombineRgn(baseRgn, baseRgn, hole, RGN_DIFF);
            fns.DeleteObject(hole);
          }
        }

        const applied = Boolean(fns.SetWindowRgn(hwnd, baseRgn, 1));
        if (!applied) {
          fns.DeleteObject(baseRgn);
        }
        return applied;
      } catch {
        return false;
      }
    },
  };
}
