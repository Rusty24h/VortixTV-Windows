export interface Win32Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Win32CompositorApi {
  readonly available: boolean;
  readNativeHandle(handleBuffer: Buffer): bigint | null;
  findMpvWindowByPid(pid: number): bigint | null;
  attachOwnerAndToolWindow(hwnd: bigint, ownerHwnd: bigint): boolean;
  showAndPosition(hwnd: bigint, rect: Win32Rect): boolean;
  hideWindow(hwnd: bigint): boolean;
  applyOverlayCutouts(hwnd: bigint, width: number, height: number, cutouts: Win32Rect[]): boolean;
}

const GWL_EXSTYLE = -20;
const GWLP_HWNDPARENT = -8;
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
const RGN_DIFF = 4;

interface LoadedWin32Fns {
  EnumWindows: (cb: unknown, lParam: number) => number;
  EnumWindowsProc: unknown;
  GetWindowThreadProcessId: (hwnd: bigint, outPid: Uint32Array) => number;
  GetClassNameW: (hwnd: bigint, buf: Uint16Array, maxCount: number) => number;
  IsWindow: (hwnd: bigint) => number;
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
      GetWindowLongPtrW,
      SetWindowLongPtrW,
      SetWindowPos,
      ShowWindow,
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
    };
  }

  return {
    available: true,
    readNativeHandle: readNativeWindowHandleBuffer,

    findMpvWindowByPid(pid: number): bigint | null {
      if (!pid || pid <= 0) return null;
      let mpvExactHwnd: bigint | null = null;
      let fallbackHwnd: bigint | null = null;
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
          if (clsName.toLowerCase() === 'mpv') {
            mpvExactHwnd = hwnd;
            return 0; // stop enumeration
          }
          if (!fallbackHwnd && !/ime|ctfmon|msctf/i.test(clsName)) {
            fallbackHwnd = hwnd;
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
      return mpvExactHwnd ?? fallbackHwnd;
    },

    attachOwnerAndToolWindow(hwnd: bigint, ownerHwnd: bigint): boolean {
      if (hwnd <= 0n || ownerHwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        // Attach owner so MPV stays locked in Z-order directly above VortixTV and never floats over other apps
        fns.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, ownerHwnd);
        // Hide MPV from Taskbar & Alt+Tab by setting WS_EX_TOOLWINDOW and clearing WS_EX_APPWINDOW
        const curEx = BigInt(fns.GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
        const nextEx = (curEx | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
        if (nextEx !== curEx) {
          fns.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, nextEx);
          fns.SetWindowPos(
            hwnd,
            0n,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
          );
        }
        return true;
      } catch {
        return false;
      }
    },

    showAndPosition(hwnd: bigint, rect: Win32Rect): boolean {
      if (hwnd <= 0n || !fns.IsWindow(hwnd)) return false;
      try {
        fns.ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        const ok = fns.SetWindowPos(
          hwnd,
          0n,
          Math.round(rect.x),
          Math.round(rect.y),
          Math.max(64, Math.round(rect.width)),
          Math.max(48, Math.round(rect.height)),
          SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW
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
