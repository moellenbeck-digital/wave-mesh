import { dlopen, FFIType, ptr } from "bun:ffi";
import { andMaskFromPixmap, bgraFromPixmap, iconInfo } from "./win32-layout.ts";

/**
 * Just enough Win32 to put an icon in the notification area.
 *
 * The same shape as objc.ts and gtk.ts, and for the same reason: the platform
 * offers a C API and nothing else, so the binding is hand-written and kept in
 * one place. What the calls do with bytes lives next door in win32-layout.ts,
 * which is where the structures can be tested without a Windows machine.
 *
 * This module opens its libraries as it loads, so nothing may import it except
 * behind a platform check.
 */

const { ptr: P, i32, u32, u64, i64, u16, bool } = FFIType;

export const kernel32 = dlopen("kernel32.dll", {
  GetModuleHandleW: { args: [P], returns: P },

  // The clipboard takes a moveable block and owns it afterwards.
  GlobalAlloc: { args: [u32, u64], returns: P },
  GlobalLock: { args: [P], returns: P },
  GlobalUnlock: { args: [P], returns: bool },
  GlobalFree: { args: [P], returns: P },

  // Common Controls 6 for the management window, see management-win32.ts.
  CreateActCtxW: { args: [P], returns: P },
  ActivateActCtx: { args: [P, P], returns: bool },
});

export const user32 = dlopen("user32.dll", {
  RegisterClassExW: { args: [P], returns: u16 },
  CreateWindowExW: {
    // dwExStyle, className, windowName, dwStyle, x, y, w, h, parent, menu, instance, param
    args: [u32, P, P, u32, i32, i32, i32, i32, P, P, P, P],
    returns: P,
  },
  DefWindowProcW: { args: [P, u32, u64, i64], returns: i64 },
  DestroyWindow: { args: [P], returns: bool },
  UnregisterClassW: { args: [P, P], returns: bool },
  SendMessageW: { args: [P, u32, u64, i64], returns: i64 },
  SetWindowTextW: { args: [P, P], returns: bool },
  GetWindowTextLengthW: { args: [P], returns: i32 },
  GetWindowTextW: { args: [P, P, i32], returns: i32 },
  EnableWindow: { args: [P, bool], returns: bool },
  MoveWindow: { args: [P, i32, i32, i32, i32, bool], returns: bool },
  IsDialogMessageW: { args: [P, P], returns: bool },
  GetFocus: { args: [], returns: P },
  SetFocus: { args: [P], returns: P },
  IsChild: { args: [P, P], returns: bool },
  GetKeyState: { args: [i32], returns: i32 },
  GetDpiForWindow: { args: [P], returns: u32 },
  IsIconic: { args: [P], returns: bool },
  SetScrollInfo: { args: [P, i32, P, bool], returns: i32 },
  GetScrollInfo: { args: [P, i32, P], returns: bool },
  ShowScrollBar: { args: [P, i32, bool], returns: bool },

  PeekMessageW: { args: [P, P, u32, u32, u32], returns: bool },
  TranslateMessage: { args: [P], returns: bool },
  DispatchMessageW: { args: [P], returns: i64 },
  PostMessageW: { args: [P, u32, u64, i64], returns: bool },

  CreatePopupMenu: { args: [], returns: P },
  AppendMenuW: { args: [P, u32, u64, P], returns: bool },
  DestroyMenu: { args: [P], returns: bool },
  TrackPopupMenu: { args: [P, u32, i32, i32, i32, P, P], returns: i32 },

  GetCursorPos: { args: [P], returns: bool },
  LoadCursorW: { args: [P, P], returns: P },
  SetProcessDPIAware: { args: [], returns: bool },
  SetForegroundWindow: { args: [P], returns: bool },
  GetSystemMetrics: { args: [i32], returns: i32 },

  CreateIconIndirect: { args: [P], returns: P },
  DestroyIcon: { args: [P], returns: bool },

  // The window behind the icon: shown, placed, painted and clicked.
  ShowWindow: { args: [P, i32], returns: bool },
  IsWindowVisible: { args: [P], returns: bool },
  SetWindowPos: { args: [P, P, i32, i32, i32, i32, u32], returns: bool },
  SetWindowRgn: { args: [P, P, bool], returns: i32 },
  GetClientRect: { args: [P, P], returns: bool },
  InvalidateRect: { args: [P, P, bool], returns: bool },
  BeginPaint: { args: [P, P], returns: P },
  EndPaint: { args: [P, P], returns: bool },
  DrawFrameControl: { args: [P, P, u32, u32], returns: bool },
  DrawFocusRect: { args: [P, P], returns: bool },
  GetSysColor: { args: [i32], returns: u32 },
  GetSysColorBrush: { args: [i32], returns: P },
  FillRect: { args: [P, P, P], returns: i32 },
  DrawTextW: { args: [P, P, i32, P, u32], returns: i32 },
  SystemParametersInfoW: { args: [u32, u32, P, u32], returns: bool },
  GetDC: { args: [P], returns: P },
  ReleaseDC: { args: [P, P], returns: i32 },

  OpenClipboard: { args: [P], returns: bool },
  EmptyClipboard: { args: [], returns: bool },
  SetClipboardData: { args: [u32, P], returns: P },
  CloseClipboard: { args: [], returns: bool },
});

export const gdi32 = dlopen("gdi32.dll", {
  SetStretchBltMode: { args: [P, i32], returns: i32 },
  StretchDIBits: { args: [P, i32, i32, i32, i32, i32, i32, i32, i32, P, P, u32, u32], returns: i32 },
  CreateBitmap: { args: [i32, i32, u32, u32, P], returns: P },
  DeleteObject: { args: [P], returns: bool },

  // Drawing the card. Everything in the window is painted by hand, so this is
  // the whole of it: a memory bitmap to draw into, shapes, and text.
  CreateCompatibleDC: { args: [P], returns: P },
  CreateCompatibleBitmap: { args: [P, i32, i32], returns: P },
  SelectObject: { args: [P, P], returns: P },
  DeleteDC: { args: [P], returns: bool },
  BitBlt: { args: [P, i32, i32, i32, i32, P, i32, i32, u32], returns: bool },
  CreateSolidBrush: { args: [u32], returns: P },
  CreatePen: { args: [i32, i32, u32], returns: P },
  GetStockObject: { args: [i32], returns: P },
  RoundRect: { args: [P, i32, i32, i32, i32, i32, i32], returns: bool },
  Ellipse: { args: [P, i32, i32, i32, i32], returns: bool },
  Polyline: { args: [P, P, i32], returns: bool },
  CreateRoundRectRgn: { args: [i32, i32, i32, i32, i32, i32], returns: P },
  IntersectClipRect: { args: [P, i32, i32, i32, i32], returns: i32 },
  SelectClipRgn: { args: [P, P], returns: i32 },
  SaveDC: { args: [P], returns: i32 },
  RestoreDC: { args: [P, i32], returns: bool },
  SetTextColor: { args: [P, u32], returns: u32 },
  SetBkColor: { args: [P, u32], returns: u32 },
  SetBkMode: { args: [P, i32], returns: i32 },
  GetDeviceCaps: { args: [P, i32], returns: i32 },
  CreateFontW: {
    // height, width, escapement, orientation, weight, italic, underline,
    // strikeout, charset, outPrecision, clipPrecision, quality, pitch, face
    args: [i32, i32, i32, i32, i32, u32, u32, u32, u32, u32, u32, u32, u32, P],
    returns: P,
  },
});

export const shell32 = dlopen("shell32.dll", {
  Shell_NotifyIconW: { args: [u32, P], returns: bool },
});

// Both ship with every Windows that runs the tray (10 and later). The dark
// themes and the dark title bar are undocumented on older builds and then
// simply fail: the window stays usable, only lighter.
export const uxtheme = dlopen("uxtheme.dll", {
  SetWindowTheme: { args: [P, P, P], returns: i32 },
});
export const dwmapi = dlopen("dwmapi.dll", {
  DwmSetWindowAttribute: { args: [P, u32, P, u32], returns: i32 },
});

export type Handle = ReturnType<typeof user32.symbols.CreateWindowExW>;

/** One queue, shared with persistent modeless windows. A consumed message must
 * not also reach TranslateMessage/DispatchMessage. */
export const messageFilters = new Set<(message: Uint8Array) => boolean>();

/** The WndProc signature, for the JSCallback that implements it. */
export const WND_PROC_SIGNATURE = {
  args: [P, u32, u64, i64],
  returns: i64,
} as const;

export const defWindowProc = (hwnd: Handle, message: number, wParam: bigint, lParam: bigint): bigint =>
  BigInt(user32.symbols.DefWindowProcW(hwnd, message, wParam, lParam) ?? 0);

/**
 * An icon from two bitmaps.
 *
 * CreateIconIndirect copies both, so they have to be deleted afterwards --
 * otherwise every status push that changes the colour leaks two GDI objects,
 * and a process only gets ten thousand of them.
 */
export function iconFromPixmap(pixmap: { width: number; height: number; data: Uint8Array }): Handle {
  const colour = gdi32.symbols.CreateBitmap(
    pixmap.width,
    pixmap.height,
    1,
    32,
    ptr(bgraFromPixmap(pixmap.data)),
  );
  const mask = gdi32.symbols.CreateBitmap(
    pixmap.width,
    pixmap.height,
    1,
    1,
    ptr(andMaskFromPixmap(pixmap.data, pixmap.width, pixmap.height)),
  );
  const icon = user32.symbols.CreateIconIndirect(ptr(iconInfo(mask ?? 0, colour ?? 0)));
  gdi32.symbols.DeleteObject(colour);
  gdi32.symbols.DeleteObject(mask);
  return icon;
}
