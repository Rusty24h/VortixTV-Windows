export interface Win32Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Win32ClientScreenRect extends Win32Rect {
  dpi: number;
}

export interface Win32CompositorApi {
  readonly available: boolean;
  readNativeHandle(handleBuffer: Buffer): bigint | null;
  findMpvWindowByPid(pid: number): bigint | null;
  attachOwnerAndToolWindow(hwnd: bigint, ownerHwnd: bigint): boolean;
  showAndPosition(hwnd: bigint, rect: Win32Rect): boolean;
  hideWindow(hwnd: bigint): boolean;
  applyOverlayCutouts(hwnd: bigint, width: number, height: number, cutouts: Win32Rect[]): boolean;
  getClientScreenRect?(hwnd: bigint): Win32ClientScreenRect | null;
  getWindowRect?(hwnd: bigint): Win32Rect | null;
}

const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const GWLP_HWNDPARENT = -8;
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
const SW_HIDE = 0;
const SW_SHOWNOACTIVATE = 4;
const SW_RESTORE = 9;
const RGN_DIFF = 4;

interface LoadedWin32Fns {
  EnumWindows: (cb: unknown, lParam: number) => number;
  EnumWindowsProc: unknown;
  GetWindowThreadProcessId: (hwnd: bigint, outPid: Uint32Array) => number;
  GetClassNameW: (hwnd: bigint, buf: Uint16Array, maxCount: number) => number;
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
  ShowWindow: (hwnd: bigint, cmdShow: number) => number;
  GetClientRect: (hwnd: bigint, outRect: Int32Array) => number;
  GetWindowRect: (hwnd: bigint, outRect: Int32Array) => number;
  ClientToScreen: (hwnd: bigint, inOutPoint: Int32Array) => number;
  GetDpiForWindow?: (hwnd: bigint) => number;
  SetWindowRgn: (hwnd: bigint, hrgn: unknown, redraw: number) => number;
  CreateRectRgn: (x1: number, y1: number, x2: number, y2: number) => unknown;
  CombineRgn: (dest: unknown, src1: unknown, src2: unknown, mode: number) => number;
  DeleteObject: (obj: unknown) => number;
  koffiRegister: (fn: (...args: unknown[]) => unknown, proto: unknown) => unknown;
  koffiUnregister: (cb: unknown) => void;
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
      proto: (sig: string) => unknown;
      pointer: (type: unknown) => unknown;
      register: (fn: (...args: unknown[]) => unknown, proto: unknown) => unknown;
      unregister: (cb: unknown) => void;
    };
    const user32 = koffi.load('user32.dll');
    const gdi32 = koffi.load('gdi32.dll');

    const EnumWindowsProc = koffi.proto('int __stdcall EnumWindowsProc(uintptr_t hwnd, intptr_t lParam)');
    const EnumWindowsProcPtr = koffi.pointer(EnumWindowsProc);
    const EnumWindows = user32.func('int __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)') as LoadedWin32Fns['EnumWindows'];
    const GetWindowThreadProcessId = user32.func(
      'uint32_t __stdcall GetWindowThreadProcessId(uintptr_t hwnd, _Out_ uint32_t *lpdwProcessId)'
    ) as LoadedWin32Fns['GetWindowThreadProcessId'];
    const GetClassNameW = user32.func(
      'int __stdcall GetClassNameW(uintptr_t hwnd, _Out_ uint16_t *lpClassName, int nMaxCount)'
    ) as LoadedWin32Fns['GetClassNameW'];
    const IsWindow = user32.func('int __stdcall IsWindow(uintptr_t hwnd)') as LoadedWin32Fns['IsWindow'];
    const IsIconic = user32.func('int __stdcall IsIconic(uintptr_t hwnd)') as LoadedWin32Fns['IsIconic'];
    const GetWindowLongPtrW = user32.func(
      'intptr_t __stdcall GetWindowLongPtrW(uintptr_t hwnd, int nIndex)'
    ) as LoadedWin32Fns['GetWindowLongPtrW'];
    const SetWindowLongPtrW = user32.func(
      'intptr_t __stdcall SetWindowLongPtrW(uintptr_t hwnd, int nIndex, intptr_t dwNewLong)'
    ) as LoadedWin32Fns['SetWindowLongPtrW'];
    const SetWindowPos = user32.func(
      'int __stdcall SetWindowPos(uintptr_t hwnd, uintptr_t hwndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)'
    ) as LoadedWin32Fns['SetWindowPos'];
    const ShowWindow = user32.func(
      'int __stdcall ShowWindow(uintptr_t hwnd, int nCmdShow)'
    ) as LoadedWin32Fns['ShowWindow'];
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
    const CombineRgn = gdi32.func(
      'int __stdcall CombineRgn(void *hrgnDst, void *hrgnSrc1, void *hrgnSrc2, int iMode)'
    ) as LoadedWin32Fns['CombineRgn'];
    const DeleteObject = gdi32.func(
      'int __stdcall DeleteObject(void *ho)'
    ) as LoadedWin32Fns['DeleteObject'];

    cachedFns = {
      EnumWindows,
      EnumWindowsProc: EnumWindowsProcPtr,
      GetWindowThreadProcessId,
      GetClassNameW,
      IsWindow,
      IsIconic,
      GetWindowLongPtrW,
      SetWindowLongPtrW,
      SetWindowPos,
      ShowWindow,
      GetClientRect,
      GetWindowRect,
      ClientToScreen,
      GetDpiForWindow,
      SetWindowRgn,
      CreateRectRgn,
      CombineRgn,
      DeleteObject,
      koffiRegister: koffi.register.bind(koffi),
      koffiUnregister: koffi.unregister.bind(koffi),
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
      let mpvExactHwnd: bigint | null = null;
      const pidOut = new Uint32Array(1);
      const clsBuf = new Uint16Array(64);

      let cb: unknown = null;
      try {
        cb = fns.koffiRegister((rawHwnd: unknown) => {
          const hwnd = typeof rawHwnd === 'bigint' ? rawHwnd : BigInt(Number(rawHwnd || 0));
          if (hwnd <= 0n) return 1;
          pidOut[0] = 0;
          fns.GetWindowThreadProcessId(hwnd, pidOut);
          if (pidOut[0] !== pid) return 1;

          const len = fns.GetClassNameW(hwnd, clsBuf, clsBuf.length);
          let clsName = '';
          if (len > 0) {
            clsName = Buffer.from(clsBuf.buffer, 0, len * 2).toString('utf16le');
          }
          // Strictly match ONLY the actual D3D11 video window (class === 'mpv').
          // Never match helper windows like 'mpv-smtc' or 'IME'.
          if (clsName.toLowerCase() === 'mpv') {
            mpvExactHwnd = hwnd;
            return 0; // stop enumeration
          }
          return 1;
        }, fns.EnumWindowsProc);
        fns.EnumWindows(cb, 0);
      } catch {
        // ignore enumeration errors
      } finally {
        if (cb) {
          try {
            fns.koffiUnregister(cb);
          } catch {
            // ignore
          }
        }
      }
      return mpvExactHwnd;
    },

    attachOwnerAndToolWindow(hwnd: bigint, ownerHwnd: bigint): boolean {
      if (hwnd <= 0n || ownerHwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        // Attach owner so MPV stays locked in Z-order directly above VortixTV and never floats over other apps
        fns.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, ownerHwnd);

        // Strip any border/caption styles so MPV's video area matches the exact target rectangle with 0px chrome
        const curStyle = BigInt(fns.GetWindowLongPtrW(hwnd, GWL_STYLE));
        const nextStyle = (curStyle & ~WS_FRAME_BITS) | WS_POPUP;
        if (nextStyle !== curStyle) {
          fns.SetWindowLongPtrW(hwnd, GWL_STYLE, nextStyle);
        }

        // Hide MPV completely from Windows Taskbar & Alt+Tab via WS_EX_TOOLWINDOW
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
          SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
        );
        return true;
      } catch {
        return false;
      }
    },

    showAndPosition(hwnd: bigint, rect: Win32Rect): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        // If MPV started minimized (WS_MINIMIZE), restore it cleanly without stealing keyboard focus
        if (fns.IsIconic(hwnd)) {
          fns.ShowWindow(hwnd, SW_SHOWNOACTIVATE);
          if (fns.IsIconic(hwnd)) {
            fns.ShowWindow(hwnd, SW_RESTORE);
          }
        } else {
          fns.ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        const ok = fns.SetWindowPos(
          hwnd,
          0n,
          Math.round(rect.x),
          Math.round(rect.y),
          Math.max(64, Math.round(rect.width)),
          Math.max(48, Math.round(rect.height)),
          SWP_NOACTIVATE | SWP_SHOWWINDOW
        );
        return Boolean(ok);
      } catch {
        return false;
      }
    },

    hideWindow(hwnd: bigint): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        fns.ShowWindow(hwnd, SW_HIDE);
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
          const x1 = Math.max(0, Math.min(w, Math.floor(c.x)));
          const y1 = Math.max(0, Math.min(h, Math.floor(c.y)));
          const x2 = Math.max(x1, Math.min(w, Math.ceil(c.x + c.width)));
          const y2 = Math.max(y1, Math.min(h, Math.ceil(c.y + c.height)));
          if (x2 - x1 <= 0 || y2 - y1 <= 0) continue;
          const hole = fns.CreateRectRgn(x1, y1, x2, y2);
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
