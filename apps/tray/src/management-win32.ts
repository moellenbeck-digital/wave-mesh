import { JSCallback, type Pointer, ptr, toArrayBuffer } from "bun:ffi";
import type { ManagementController } from "./management.ts";
import { type DesktopControl, DesktopManagement } from "./management-desktop.ts";
import { ManagementTheme } from "./management-win32-theme.ts";
import type { ManagementWindow } from "./management-window.ts";
import {
  defWindowProc,
  gdi32,
  type Handle,
  kernel32,
  messageFilters,
  user32,
  WND_PROC_SIGNATURE,
} from "./win32.ts";
import { CF_UNICODETEXT, GMEM_MOVEABLE, IDC_ARROW, wide, windowClass } from "./win32-layout.ts";

const CHILD = 0x40000000,
  VISIBLE = 0x10000000,
  TABSTOP = 0x10000,
  BORDER = 0x800000;
const WM_COMMAND = 0x111,
  WM_SIZE = 5,
  WM_CLOSE = 0x10,
  WM_SETFONT = 0x30;
const CB = { add: 0x143, reset: 0x14b, selected: 0x147, select: 0x14e };
const LB = { add: 0x180, reset: 0x184, selected: 0x188, select: 0x186, top: 0x18e, setTop: 0x197 };
let nextWindow = 0;
type Widget = { hwnd: Handle; number: number; spec: DesktopControl; items: string };

/** Standard Win32 controls own text entry, selection, scrolling and accessibility.
 * Closing hides this window; only destroy tears down its native resources. */
export class WindowsManagementWindow implements ManagementWindow {
  private readonly hwnd: Handle;
  private readonly callback: JSCallback;
  private readonly className = wide(`wave-management-${++nextWindow}`);
  private readonly instance = kernel32.symbols.GetModuleHandleW(null);
  private readonly widgets = new Map<string, Widget>();
  private readonly numbers = new Map<number, string>();
  private nextControl = 100;
  private readonly presentation: DesktopManagement;
  private font: Handle = null;
  private scale = 1;
  private rendering = false;
  private destroyed = false;
  private queued = false;
  private scroll = 0;
  private scrollMax = 0;
  private readonly theme = new ManagementTheme();

  constructor(model: ManagementController, openUrl: (url: string) => void) {
    this.presentation = new DesktopManagement(model, openUrl, (text) => this.copy(text));
    user32.symbols.SetProcessDPIAware();
    this.callback = new JSCallback((hwnd: Handle, message: number, wp: bigint, lp: bigint) => {
      if (message === 0x1a || message === 0x15 || message === 0x31a) {
        this.theme.refresh();
        user32.symbols.InvalidateRect(hwnd, null, true);
        for (const widget of this.widgets.values()) user32.symbols.InvalidateRect(widget.hwnd, null, true);
      }
      if (message === 0x14) {
        this.theme.background(hwnd, Number(wp) as Pointer, this.scale);
        return 1n;
      }
      if (message === 0x2b && lp) {
        const id = this.numbers.get(Number(wp));
        const widget = id ? this.widgets.get(id) : undefined;
        if (widget?.spec.id === "brand") {
          this.theme.wordmark(lp, this.font);
          return 1n;
        }
        if (widget?.spec.kind === "button") {
          this.theme.button(lp, widget.spec.text, this.font, this.scale);
          return 1n;
        }
      }
      if (message >= 0x133 && message <= 0x138 && !this.theme.highContrast) {
        const widget = [...this.widgets.values()].find((w) => w.hwnd === Number(lp));
        // Push-like checkboxes, combo selection and list selection keep native
        // state rendering. Their text remains available to assistive technology.
        return this.theme.control(
          Number(wp) as Pointer,
          (widget?.spec.x ?? 240) < 240,
          ["edit", "text", "choice", "list"].includes(widget?.spec.kind ?? "") || message === 0x134,
          widget?.spec.enabled === false,
        );
      }
      if (message === WM_CLOSE) {
        user32.symbols.ShowWindow(hwnd, 0);
        return 0n;
      }
      if (message === WM_SIZE) {
        this.schedule();
        return 0n;
      }
      if (message === 0x115 || message === 0x20a) {
        let position = this.scroll;
        const code = Number(wp) & 0xffff;
        if (message === 0x20a) position -= ((Number(wp) >> 16) / 120) * 60;
        else if (code === 0 || code === 2) position -= code === 0 ? 30 : 240;
        else if (code === 1 || code === 3) position += code === 1 ? 30 : 240;
        else if (code === 4 || code === 5) {
          const info = new Uint8Array(28);
          const data = new DataView(info.buffer);
          data.setUint32(0, 28, true);
          data.setUint32(4, 0x10, true);
          user32.symbols.GetScrollInfo(hwnd, 1, ptr(info));
          position = data.getInt32(24, true);
        } else if (code === 6) position = 0;
        else if (code === 7) position = this.scrollMax;
        this.scroll = Math.max(0, Math.min(this.scrollMax, position));
        this.schedule();
        return 0n;
      }
      if (message === 0x24 && lp) {
        const minmax = new DataView(toArrayBuffer(Number(lp) as Pointer, 0, 40));
        minmax.setInt32(24, Math.round(800 * this.scale), true);
        minmax.setInt32(28, Math.round(420 * this.scale), true);
        return 0n;
      }
      if (message === WM_COMMAND && !this.rendering) {
        const id = this.numbers.get(Number(wp) & 0xffff);
        const notification = (Number(wp) >>> 16) & 0xffff;
        if (id) {
          this.command(id, notification);
          return 0n;
        }
        if (Number(wp) === 2) {
          user32.symbols.ShowWindow(hwnd, 0);
          return 0n;
        }
        if (Number(wp) === 1) {
          const focused = [...this.widgets.values()].find((w) => w.hwnd === user32.symbols.GetFocus());
          if (focused && ["button", "check"].includes(focused.spec.kind)) this.command(focused.spec.id, 0);
          return 0n;
        }
      }
      return defWindowProc(hwnd, message, wp, lp);
    }, WND_PROC_SIGNATURE);
    const cls = windowClass({
      wndProc: this.callback.ptr ?? 0,
      instance: this.instance ?? 0,
      className: ptr(this.className),
      cursor: user32.symbols.LoadCursorW(null, IDC_ARROW as Pointer) ?? 0,
    });
    // COLOR_BTNFACE + 1: system/high-contrast colours rather than a fixed palette.
    new DataView(cls.buffer).setBigUint64(48, 16n, true);
    if (!user32.symbols.RegisterClassExW(ptr(cls))) {
      this.callback.close();
      throw new Error("Could not register Wave management window");
    }
    this.hwnd = user32.symbols.CreateWindowExW(
      0x10000,
      ptr(this.className),
      ptr(wide("wavemesh")),
      0x00cf0000 | 0x02200000,
      0x80000000 | 0,
      0x80000000 | 0,
      1120,
      900,
      null,
      null,
      this.instance,
      null,
    );
    if (!this.hwnd) {
      user32.symbols.UnregisterClassW(ptr(this.className), this.instance);
      this.callback.close();
      throw new Error("Could not create Wave management window");
    }
    this.scale = (user32.symbols.GetDpiForWindow(this.hwnd) || 96) / 96;
    this.font = gdi32.symbols.CreateFontW(
      -Math.round(15 * this.scale),
      0,
      0,
      0,
      400,
      0,
      0,
      0,
      1,
      0,
      0,
      5,
      0,
      ptr(wide("Segoe UI")),
    );
    user32.symbols.SetWindowPos(
      this.hwnd,
      null,
      0,
      0,
      Math.round(1120 * this.scale),
      Math.round(900 * this.scale),
      0x16,
    );
    messageFilters.add(this.filter);
  }

  private readonly filter = (message: Uint8Array): boolean => {
    if (this.destroyed || !user32.symbols.IsWindowVisible(this.hwnd)) return false;
    const bytes = new DataView(message.buffer, message.byteOffset, message.byteLength);
    const target = Number(bytes.getBigUint64(0, true)) as Pointer;
    if (target !== this.hwnd && !user32.symbols.IsChild(this.hwnd, target)) return false;
    if (
      bytes.getUint32(8, true) === 0x100 &&
      bytes.getBigUint64(16, true) === 70n &&
      user32.symbols.GetKeyState(0x11) & 0x8000
    ) {
      const search = this.widgets.get("search");
      if (search) user32.symbols.SetFocus(search.hwnd);
      return !!search;
    }
    const consumed = !!user32.symbols.IsDialogMessageW(this.hwnd, ptr(message));
    if (consumed) {
      const focused = [...this.widgets.values()].find((w) => w.hwnd === user32.symbols.GetFocus());
      if (focused) {
        const rect = new Uint8Array(16);
        user32.symbols.GetClientRect(this.hwnd, ptr(rect));
        const height = new DataView(rect.buffer).getInt32(12, true) / this.scale;
        const { y, h } = focused.spec;
        const change = y < 0 ? y : y + h > height ? y + h - height : 0;
        if (change) {
          this.scroll = Math.max(0, Math.min(this.scrollMax, this.scroll + change));
          this.schedule();
        }
      }
    }
    return consumed;
  };

  private schedule(): void {
    if (this.queued || this.destroyed) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.update();
    });
  }

  private command(id: string, notification: number): void {
    const widget = this.widgets.get(id);
    if (!widget) return;
    if (widget.spec.kind === "edit" && notification === 0x300) {
      const length = user32.symbols.GetWindowTextLengthW(widget.hwnd);
      const text = new Uint8Array((length + 1) * 2);
      const read = user32.symbols.GetWindowTextW(widget.hwnd, ptr(text), length + 1);
      const value = Buffer.from(text.subarray(0, read * 2)).toString("utf16le");
      widget.spec = { ...widget.spec, text: value };
      this.presentation.change(id, value);
    } else if ((widget.spec.kind === "choice" || widget.spec.kind === "list") && notification === 1) {
      const message = widget.spec.kind === "choice" ? CB.selected : LB.selected;
      const index = Number(user32.symbols.SendMessageW(widget.hwnd, message, 0, 0));
      this.presentation.change(id, widget.spec.items?.[index]?.key ?? "");
    } else if (["button", "check"].includes(widget.spec.kind) && notification === 0) {
      if (widget.spec.enabled === false) return;
      void this.presentation.activate(id).finally(() => this.schedule());
    } else return;
    this.schedule();
  }

  open(): void {
    if (this.destroyed) return;
    this.render();
    user32.symbols.ShowWindow(this.hwnd, user32.symbols.IsIconic(this.hwnd) ? 9 : 5);
    user32.symbols.SetForegroundWindow(this.hwnd);
  }
  update(): void {
    if (!this.destroyed && user32.symbols.IsWindowVisible(this.hwnd)) this.render();
  }

  private render(): void {
    if (this.rendering) return;
    this.rendering = true;
    try {
      const rect = new Uint8Array(16);
      user32.symbols.GetClientRect(this.hwnd, ptr(rect));
      const bytes = new DataView(rect.buffer);
      const viewport = bytes.getInt32(12, true) / this.scale;
      const contentHeight = Math.max(820, viewport);
      this.scrollMax = Math.max(0, contentHeight - viewport);
      this.scroll = Math.min(this.scroll, this.scrollMax);
      const scrollInfo = new Uint8Array(28);
      const scrollData = new DataView(scrollInfo.buffer);
      scrollData.setUint32(0, 28, true);
      scrollData.setUint32(4, 7, true);
      scrollData.setInt32(12, contentHeight - 1, true);
      scrollData.setUint32(16, viewport, true);
      scrollData.setInt32(20, this.scroll, true);
      user32.symbols.SetScrollInfo(this.hwnd, 1, ptr(scrollInfo), true);
      const specs = this.presentation
        .controls(bytes.getInt32(8, true) / this.scale, contentHeight)
        .map((spec) => ({ ...spec, y: spec.y - this.scroll }));
      const wanted = new Set(specs.map((s) => s.id));
      let lostFocus = false;
      for (const [id, widget] of this.widgets)
        if (!wanted.has(id)) {
          lostFocus ||= user32.symbols.GetFocus() === widget.hwnd;
          user32.symbols.DestroyWindow(widget.hwnd);
          this.widgets.delete(id);
          this.numbers.delete(widget.number);
        }
      for (const spec of specs) {
        let widget = this.widgets.get(spec.id);
        const created = !widget;
        if (!widget) {
          const kind = spec.kind;
          const className =
            kind === "label"
              ? "STATIC"
              : kind === "button" || kind === "check"
                ? "BUTTON"
                : kind === "choice"
                  ? "COMBOBOX"
                  : kind === "list"
                    ? "LISTBOX"
                    : "EDIT";
          const style =
            CHILD |
            VISIBLE |
            (kind === "label" ? 0 : TABSTOP) |
            (spec.id === "brand"
              ? 0xd // SS_OWNERDRAW; native static text retains its accessible name.
              : kind === "button"
                ? 0xb // BS_OWNERDRAW: retain a native accessible BUTTON.
                : kind === "check"
                  ? /^(nav:|mode-)/.test(spec.id)
                    ? 0x1002
                    : 3
                  : kind === "edit"
                    ? BORDER | 0x80
                    : kind === "text"
                      ? BORDER | 0x200000 | 0x804 | 0x40
                      : kind === "choice"
                        ? 0x200003
                        : kind === "list"
                          ? BORDER | 0x200001 | 0x100000
                          : 0);
          const number = this.nextControl++;
          const hwnd = user32.symbols.CreateWindowExW(
            0,
            ptr(wide(className)),
            ptr(wide(spec.text)),
            style >>> 0,
            0,
            0,
            1,
            1,
            this.hwnd,
            number as Pointer,
            this.instance,
            null,
          );
          if (!hwnd) throw new Error(`Could not create native control: ${spec.id}`);
          user32.symbols.SendMessageW(hwnd, WM_SETFONT, this.font ?? 0, 1);
          widget = { hwnd, number, spec, items: "" };
          this.widgets.set(spec.id, widget);
          this.numbers.set(number, spec.id);
        } else if (spec.text !== widget.spec.text && spec.kind !== "choice" && spec.kind !== "list") {
          user32.symbols.SetWindowTextW(widget.hwnd, ptr(wide(spec.text.replace(/(?<!\r)\n/g, "\r\n"))));
        }
        const hwnd = widget.hwnd;
        if (spec.items) {
          const commands = spec.kind === "choice" ? CB : LB;
          const signature = JSON.stringify(spec.items);
          if (signature !== widget.items) {
            const top = spec.kind === "list" ? Number(user32.symbols.SendMessageW(hwnd, LB.top, 0, 0)) : 0;
            user32.symbols.SendMessageW(hwnd, 0xb, 0, 0);
            user32.symbols.SendMessageW(hwnd, commands.reset, 0, 0);
            for (const item of spec.items)
              user32.symbols.SendMessageW(hwnd, commands.add, 0, ptr(wide(item.text)));
            if (spec.kind === "list") user32.symbols.SendMessageW(hwnd, LB.setTop, top, 0);
            user32.symbols.SendMessageW(hwnd, 0xb, 1, 0);
            user32.symbols.InvalidateRect(hwnd, null, true);
            widget.items = signature;
          }
          const index = spec.items.findIndex((i) => i.key === spec.value);
          if (Number(user32.symbols.SendMessageW(hwnd, commands.selected, 0, 0)) !== index)
            user32.symbols.SendMessageW(hwnd, commands.select, index < 0 ? 0xffffffffffffffffn : index, 0);
        }
        if (spec.kind === "check") user32.symbols.SendMessageW(hwnd, 0xf1, spec.value === "true" ? 1 : 0, 0);
        if (created || spec.enabled !== widget.spec.enabled)
          user32.symbols.EnableWindow(hwnd, spec.enabled !== false);
        const nativeHeight = spec.kind === "choice" ? spec.h + 220 : spec.h;
        if (
          created ||
          spec.x !== widget.spec.x ||
          spec.y !== widget.spec.y ||
          spec.w !== widget.spec.w ||
          spec.h !== widget.spec.h
        )
          user32.symbols.MoveWindow(
            hwnd,
            Math.round(spec.x * this.scale),
            Math.round(spec.y * this.scale),
            Math.round(spec.w * this.scale),
            Math.round(nativeHeight * this.scale),
            true,
          );
        widget.spec = spec;
      }
      if (lostFocus) {
        const focus = specs.find(
          (s) => s.x >= 240 && s.kind !== "label" && s.kind !== "text" && s.enabled !== false,
        );
        if (focus) user32.symbols.SetFocus(this.widgets.get(focus.id)?.hwnd ?? null);
      }
    } finally {
      this.rendering = false;
    }
  }

  private copy(text: string): void {
    if (!user32.symbols.OpenClipboard(this.hwnd)) return;
    let block: Handle = null;
    try {
      const bytes = wide(text);
      block = kernel32.symbols.GlobalAlloc(GMEM_MOVEABLE, bytes.length);
      const address = block ? kernel32.symbols.GlobalLock(block) : null;
      if (!address) return;
      new Uint8Array(toArrayBuffer(address, 0, bytes.length)).set(bytes);
      kernel32.symbols.GlobalUnlock(block);
      if (user32.symbols.EmptyClipboard() && user32.symbols.SetClipboardData(CF_UNICODETEXT, block))
        block = null;
    } finally {
      if (block) kernel32.symbols.GlobalFree(block);
      user32.symbols.CloseClipboard();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    messageFilters.delete(this.filter);
    user32.symbols.DestroyWindow(this.hwnd);
    this.widgets.clear();
    this.numbers.clear();
    if (this.font) gdi32.symbols.DeleteObject(this.font);
    user32.symbols.UnregisterClassW(ptr(this.className), this.instance);
    this.callback.close();
    this.theme.destroy();
  }
}
