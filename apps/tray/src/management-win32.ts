import { JSCallback, type Pointer, ptr, toArrayBuffer } from "bun:ffi";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAND_COLOUR, markPixmap } from "./icon.ts";
import type { ManagementController } from "./management.ts";
import { type DesktopControl, DesktopManagement, SIDEBAR } from "./management-desktop.ts";
import { type ButtonLook, type Frame, ManagementTheme } from "./management-win32-theme.ts";
import type { ManagementWindow } from "./management-window.ts";
import {
  defWindowProc,
  dwmapi,
  gdi32,
  type Handle,
  iconFromPixmap,
  kernel32,
  messageFilters,
  user32,
  uxtheme,
  WND_PROC_SIGNATURE,
} from "./win32.ts";
import {
  CF_UNICODETEXT,
  GMEM_MOVEABLE,
  IDC_ARROW,
  SM_CXICON,
  SM_CXSMICON,
  wide,
  windowClass,
} from "./win32-layout.ts";

const CHILD = 0x40000000,
  VISIBLE = 0x10000000,
  TABSTOP = 0x10000,
  VSCROLL = 0x200000;
/** Fields get a frame painted by the parent and sit borderless inside it. */
const FRAMED = new Set(["edit", "text", "list"]);
const PRIMARY = new Set(["publish", "join", "save-private", "certificate-request", "save-update", "open"]);
const MUTED = (id: string) => id.endsWith("help") || id === "scope" || id === "diag-scope";
const HEADING = new Set(["heading", "settings-title"]);
/** Height of a directory row: name and, below it, state and host. */
const LIST_ROW = 54;

const MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><dependency><dependentAssembly>
<assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
</dependentAssembly></dependency></assembly>`;
let visualStyles: boolean | undefined;
/**
 * Common Controls 6, without a manifest in the executable. bun.exe carries
 * none, so CreateWindowEx hands out the Windows 95 controls: sunken frames,
 * a grey arrow box on the combo box, light scroll bars that no dark theme
 * reaches. An activation context made from a manifest file and left active on
 * this — the only — UI thread makes the same class names resolve to version 6,
 * which is what SetWindowTheme's dark themes need. Failing that, the window
 * still works with the old controls.
 */
function enableVisualStyles(): boolean {
  if (visualStyles !== undefined) return visualStyles;
  try {
    const file = join(tmpdir(), "wavemesh-common-controls.manifest");
    writeFileSync(file, MANIFEST);
    const source = wide(file);
    const context = new Uint8Array(56); // ACTCTXW
    const data = new DataView(context.buffer);
    data.setUint32(0, 56, true);
    data.setBigUint64(8, BigInt(ptr(source)), true);
    const handle = kernel32.symbols.CreateActCtxW(ptr(context));
    // A failed context is INVALID_HANDLE_VALUE, which ActivateActCtx refuses.
    const cookie = new BigUint64Array(1);
    visualStyles = !!handle && !!kernel32.symbols.ActivateActCtx(handle, ptr(cookie));
  } catch {
    visualStyles = false;
  }
  return visualStyles;
}
const WM_COMMAND = 0x111,
  WM_SIZE = 5,
  WM_CLOSE = 0x10,
  WM_SETFONT = 0x30,
  WM_SETICON = 0x80;
const CB = { add: 0x143, reset: 0x14b, selected: 0x147, select: 0x14e };
const LB = { add: 0x180, reset: 0x184, selected: 0x188, select: 0x186, top: 0x18e, setTop: 0x197 };
/** What an owner-drawn BUTTON stands for, from its id: the presentation is
 * shared with GTK and names controls, not styles. */
function look(spec: DesktopControl): ButtonLook {
  if (spec.x < SIDEBAR) return spec.kind === "check" ? "nav" : "nav-action";
  if (spec.kind === "check") return /^(mode-|share:)/.test(spec.id) ? "segment" : "toggle";
  if (PRIMARY.has(spec.id)) return "primary";
  if (spec.id === "remove" || spec.id === "leave") return "danger";
  return "action";
}

/** Where the native control sits inside its row: fields leave room for the
 * frame the window paints around them, and text for its padding. */
function inset(spec: DesktopControl): { x: number; y: number; w: number; h: number } {
  const { x, y, w, h } = spec;
  // A 15-point Segoe UI line is about 20 points tall.
  if (spec.kind === "edit") return { x: x + 10, y: y + (h - 20) / 2, w: w - 20, h: 20 };
  if (spec.kind === "text") return { x: x + 10, y: y + 7, w: w - 14, h: h - 14 };
  if (spec.kind === "list") return { x: x + 4, y: y + 4, w: w - 8, h: h - 8 };
  return spec;
}

let nextWindow = 0;
type Widget = { hwnd: Handle; number: number; spec: DesktopControl; items: string; scrollBar?: boolean };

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
  private headingFont: Handle = null;
  private readonly icons: Handle[] = [];
  private frames: Frame[] = [];
  private framesSignature = "";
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
    enableVisualStyles();
    this.callback = new JSCallback((hwnd: Handle, message: number, wp: bigint, lp: bigint) => {
      if (message === 0x1a || message === 0x15 || message === 0x31a) {
        this.theme.refresh();
        // Not on WM_THEMECHANGED (0x31a): SetWindowTheme sends exactly that.
        if (message !== 0x31a) this.applyDarkMode();
        user32.symbols.InvalidateRect(hwnd, null, true);
        for (const widget of this.widgets.values()) user32.symbols.InvalidateRect(widget.hwnd, null, true);
      }
      if (message === 0x14) {
        this.theme.background(hwnd, Number(wp) as Pointer, this.scale, this.frames);
        return 1n;
      }
      if (message === 0x2c && lp) {
        // WM_MEASUREITEM arrives inside CreateWindowEx, before the list is in
        // `widgets`; the only owner-drawn fixed-height control is the list.
        const measure = new DataView(toArrayBuffer(Number(lp) as Pointer, 0, 24));
        if (measure.getUint32(0, true) === 2) {
          measure.setUint32(16, Math.round(LIST_ROW * this.scale), true);
          return 1n;
        }
      }
      if (message === 0x2b && lp) {
        const id = this.numbers.get(Number(wp));
        const widget = id ? this.widgets.get(id) : undefined;
        if (widget?.spec.id === "brand") {
          this.theme.wordmark(lp, this.font);
          return 1n;
        }
        if (widget?.spec.kind === "button" || widget?.spec.kind === "check") {
          this.theme.button(
            lp,
            look(widget.spec),
            widget.spec.text,
            widget.spec.value === "true",
            this.font,
            this.scale,
          );
          return 1n;
        }
        if (widget?.spec.kind === "list") {
          this.theme.listItem(lp, widget.spec.items ?? [], this.font, this.scale);
          return 1n;
        }
      }
      if (message >= 0x133 && message <= 0x138) {
        const widget = [...this.widgets.values()].find((w) => w.hwnd === Number(lp));
        const kind = widget?.spec.kind ?? "";
        // 0x134 without a widget is the drop-down list of a combo box.
        const field = FRAMED.has(kind) || kind === "choice" || message === 0x134;
        return this.theme.control(
          Number(wp) as Pointer,
          field ? "field" : (widget?.spec.x ?? SIDEBAR) < SIDEBAR ? "sidebar" : "background",
          !!widget && MUTED(widget.spec.id),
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
    const font = (size: number, weight: number) =>
      gdi32.symbols.CreateFontW(
        -Math.round(size * this.scale),
        0,
        0,
        0,
        weight,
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
    this.font = font(15, 400);
    this.headingFont = font(21, 600);
    this.applyDarkMode();
    // The taskbar shows the window's icon, not the one of the .exe, and a
    // window without one gets a blank sheet. In the brand colour: this is the
    // application, the tunnel's state is the tray icon's to show.
    for (const [kind, metric, fallback] of [
      [0, SM_CXSMICON, 16],
      [1, SM_CXICON, 32],
    ] as const) {
      const size = user32.symbols.GetSystemMetrics(metric) || fallback;
      const icon = iconFromPixmap(markPixmap(BRAND_COLOUR, size));
      if (!icon) continue;
      this.icons.push(icon);
      user32.symbols.SendMessageW(this.hwnd, WM_SETICON, kind, BigInt(icon));
    }
    // WM_CHANGEUISTATE / UIS_INITIALIZE: focus rings follow the last input,
    // shown after Tab and hidden after a click, as in GTK and AppKit.
    user32.symbols.SendMessageW(this.hwnd, 0x127, 0x10003n, 0);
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

  /** Dark title bar and dark native parts (scroll bars, combo box), unless
   * high contrast asks for the system's own colours. */
  private applyDarkMode(): void {
    if (!this.hwnd) return;
    const dark = !this.theme.highContrast;
    // DWMWA_USE_IMMERSIVE_DARK_MODE (20, Windows 10 20H1 and later).
    dwmapi.symbols.DwmSetWindowAttribute(this.hwnd, 20, ptr(new Uint32Array([dark ? 1 : 0])), 4);
    this.setTheme(this.hwnd, "DarkMode_Explorer");
    for (const widget of this.widgets.values()) this.themeWidget(widget);
  }
  private setTheme(hwnd: Handle, name: string): void {
    // A null theme name restores the default; the dark ones exist from 1809 on.
    uxtheme.symbols.SetWindowTheme(hwnd, this.theme.highContrast ? null : ptr(wide(name)), null);
  }
  private themeWidget(widget: Widget): void {
    if (widget.spec.kind === "choice") this.setTheme(widget.hwnd, "DarkMode_CFD");
    else if (widget.spec.kind === "list" || widget.spec.kind === "text")
      this.setTheme(widget.hwnd, "DarkMode_Explorer");
  }

  /** Device-pixel rectangle of a control, inset into its row. */
  private place(spec: DesktopControl): [number, number, number, number] {
    const inner = inset(spec);
    return [
      Math.round(inner.x * this.scale),
      Math.round(inner.y * this.scale),
      Math.round(inner.w * this.scale),
      // A combo box's height includes its closed drop-down list.
      Math.round((spec.kind === "choice" ? inner.h + 220 : inner.h) * this.scale),
    ];
  }

  /** A scroll bar only where the text is longer than its box: the dark one
   * still shows its arrows when there is nothing to scroll. */
  private fitScrollBar(widget: Widget): void {
    const lines = Number(user32.symbols.SendMessageW(widget.hwnd, 0xba, 0, 0)); // EM_GETLINECOUNT
    const visible = Math.floor((inset(widget.spec).h * this.scale) / (20 * this.scale));
    const needed = lines > visible;
    if (needed === widget.scrollBar) return;
    widget.scrollBar = needed;
    user32.symbols.ShowScrollBar(widget.hwnd, 1, needed);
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
              : kind === "label"
                ? // SS_NOPREFIX: "Geräte & Dienste" is not a mnemonic. One-line
                  // labels are centred vertically on the row and end in an ellipsis.
                  0x80 | (spec.h <= 34 ? 0x200 | 0x4000 : 0)
                : kind === "button" || kind === "check"
                  ? // BS_OWNERDRAW, checkboxes and segments included: the
                    // native ones keep the system's light colours on a dark
                    // window. The BUTTON keeps keyboard, click and its name.
                    0xb
                  : kind === "edit"
                    ? 0x80 // ES_AUTOHSCROLL
                    : kind === "text"
                      ? VSCROLL | 0x804 | 0x40 // read-only, multi-line, auto-vscroll
                      : kind === "choice"
                        ? 0x200003 // drop-down list
                        : kind === "list"
                          ? // LBS_NOTIFY | OWNERDRAWFIXED | HASSTRINGS | NOINTEGRALHEIGHT
                            VSCROLL | 0x1 | 0x10 | 0x40 | 0x100
                          : 0);
          const number = this.nextControl++;
          // Created where it belongs: a control made small and moved there
          // takes its first painted pixel along, a white dot at each label.
          const [left, top, width, height] = this.place(spec);
          const hwnd = user32.symbols.CreateWindowExW(
            0,
            ptr(wide(className)),
            ptr(wide(spec.text.replace(/(?<!\r)\n/g, "\r\n"))),
            style >>> 0,
            left,
            top,
            width,
            height,
            this.hwnd,
            number as Pointer,
            this.instance,
            null,
          );
          if (!hwnd) throw new Error(`Could not create native control: ${spec.id}`);
          const font = HEADING.has(spec.id) ? this.headingFont : this.font;
          user32.symbols.SendMessageW(hwnd, WM_SETFONT, font ?? 0, 1);
          widget = { hwnd, number, spec, items: "" };
          this.widgets.set(spec.id, widget);
          this.numbers.set(number, spec.id);
          this.themeWidget(widget);
          if (kind === "choice")
            // CB_SETITEMHEIGHT for the selection field: the combo box is as
            // tall as its field plus a frame, and should match a 34-point row.
            user32.symbols.SendMessageW(
              hwnd,
              0x153,
              0xffffffffffffffffn,
              BigInt(Math.round((spec.h - 8) * this.scale)),
            );
        } else if (spec.text !== widget.spec.text && spec.kind !== "choice" && spec.kind !== "list") {
          user32.symbols.SetWindowTextW(widget.hwnd, ptr(wide(spec.text.replace(/(?<!\r)\n/g, "\r\n"))));
        }
        // Owner-drawn: a new state is only seen once the button repaints.
        if (
          !created &&
          (spec.kind === "button" || spec.kind === "check") &&
          (spec.value !== widget.spec.value || spec.text !== widget.spec.text)
        )
          user32.symbols.InvalidateRect(widget.hwnd, null, false);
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
        if (created || spec.enabled !== widget.spec.enabled)
          user32.symbols.EnableWindow(hwnd, spec.enabled !== false);
        if (
          !created &&
          (spec.x !== widget.spec.x ||
            spec.y !== widget.spec.y ||
            spec.w !== widget.spec.w ||
            spec.h !== widget.spec.h)
        ) {
          const [left, top, width, height] = this.place(spec);
          user32.symbols.MoveWindow(hwnd, left, top, width, height, true);
        }
        widget.spec = spec;
        if (spec.kind === "text") this.fitScrollBar(widget);
      }
      this.frames = specs
        .filter((s) => FRAMED.has(s.kind))
        .map((s) => ({
          x: Math.round(s.x * this.scale),
          y: Math.round(s.y * this.scale),
          w: Math.round(s.w * this.scale),
          h: Math.round(s.h * this.scale),
        }));
      // Frames belong to the window background: repaint it when they move,
      // not on every status push.
      const signature = JSON.stringify(this.frames);
      if (signature !== this.framesSignature) {
        this.framesSignature = signature;
        user32.symbols.InvalidateRect(this.hwnd, null, true);
      }
      if (lostFocus) {
        const focus = specs.find(
          (s) => s.x >= SIDEBAR && s.kind !== "label" && s.kind !== "text" && s.enabled !== false,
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
    if (this.headingFont) gdi32.symbols.DeleteObject(this.headingFont);
    for (const icon of this.icons) user32.symbols.DestroyIcon(icon);
    user32.symbols.UnregisterClassW(ptr(this.className), this.instance);
    this.callback.close();
    this.theme.destroy();
  }
}
