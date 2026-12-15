import { type Pointer, ptr, toArrayBuffer } from "bun:ffi";
import { DARK } from "./product-colors.ts";
import { gdi32, type Handle, user32 } from "./win32.ts";
import { wide } from "./win32-layout.ts";
import { wordmarkDarkBgra, wordmarkHeight, wordmarkWidth } from "./wordmark-data.ts";

const rgb = (hex: string): number => {
  const value = Number.parseInt(hex.slice(1), 16);
  return ((value & 255) << 16) | (value & 0xff00) | (value >>> 16);
};
const rect = (left: number, top: number, right: number, bottom: number): Uint8Array => {
  const result = new Uint8Array(16);
  const data = new DataView(result.buffer);
  [left, top, right, bottom].forEach((n, i) => {
    data.setInt32(i * 4, Math.round(n), true);
  });
  return result;
};

/** How an owner-drawn BUTTON looks. The native control keeps focus, keyboard
 * handling and its accessible name; only the pixels are ours. */
export type ButtonLook = "nav" | "nav-action" | "segment" | "toggle" | "primary" | "danger" | "action";
/** A rounded field frame, in device pixels. */
export type Frame = { x: number; y: number; w: number; h: number };

type Palette = Record<
  | "background"
  | "sidebar"
  | "surface"
  | "raised"
  | "border"
  | "text"
  | "fieldText"
  | "muted"
  | "accent"
  | "selection"
  | "onSelection"
  | "actionFill"
  | "onAction"
  | "danger",
  number
>;

const DT = { center: 0x1, vcenter: 0x4, single: 0x20, noPrefix: 0x800, ellipsis: 0x8000 };
const RADIUS = 7;

/** Owns brushes and pens, never changes global system colours. HIGHCONTRAST
 * wins even when enabled while this window is open: every colour then comes
 * from the system, the shapes stay. */
export class ManagementTheme {
  private brushes = new Map<number, Handle>();
  private pens = new Map<string, Handle>();
  highContrast = true;
  private colors!: Palette;
  constructor() {
    this.refresh();
  }
  refresh(): void {
    const data = new Uint8Array(16); // HIGHCONTRASTW, both supported 64-bit ABIs.
    new DataView(data.buffer).setUint32(0, 16, true);
    this.highContrast =
      !user32.symbols.SystemParametersInfoW(0x42, 16, ptr(data), 0) ||
      !!(new DataView(data.buffer).getUint32(4, true) & 1);
    const sys = (index: number) => user32.symbols.GetSysColor(index);
    this.colors = this.highContrast
      ? {
          background: sys(15),
          sidebar: sys(15),
          surface: sys(5),
          raised: sys(15),
          border: sys(8),
          text: sys(18),
          fieldText: sys(8),
          muted: sys(17),
          accent: sys(26),
          selection: sys(13),
          onSelection: sys(14),
          actionFill: sys(13),
          onAction: sys(14),
          danger: sys(18),
        }
      : {
          background: rgb(DARK.background),
          sidebar: rgb(DARK.sidebar),
          surface: rgb(DARK.surface),
          raised: rgb(DARK.raised),
          border: rgb(DARK.border),
          text: rgb(DARK.text),
          fieldText: rgb(DARK.text),
          muted: rgb(DARK.muted),
          accent: rgb(DARK.accent),
          selection: rgb(DARK.selection),
          onSelection: rgb(DARK.onSelection),
          actionFill: rgb(DARK.actionFill),
          onAction: rgb(DARK.onAction),
          danger: rgb(DARK.danger),
        };
  }
  private brush(color: number): Handle {
    let brush = this.brushes.get(color);
    if (!brush) {
      brush = gdi32.symbols.CreateSolidBrush(color);
      this.brushes.set(color, brush);
    }
    return brush;
  }
  private pen(color: number, width: number): Handle {
    const key = `${color}/${width}`;
    let pen = this.pens.get(key);
    if (!pen) {
      pen = gdi32.symbols.CreatePen(0, width, color);
      this.pens.set(key, pen);
    }
    return pen;
  }
  /** A filled rounded rectangle; `border` defaults to the fill, i.e. none. */
  private round(
    dc: Handle,
    l: number,
    t: number,
    r: number,
    b: number,
    radius: number,
    fill: number | null,
    border: number | null = fill,
    width = 1,
  ): void {
    // NULL_BRUSH / NULL_PEN are stock objects: selected, never deleted.
    gdi32.symbols.SelectObject(dc, fill === null ? gdi32.symbols.GetStockObject(5) : this.brush(fill));
    gdi32.symbols.SelectObject(
      dc,
      border === null ? gdi32.symbols.GetStockObject(8) : this.pen(border, width),
    );
    const d = Math.round(radius * 2);
    gdi32.symbols.RoundRect(dc, Math.round(l), Math.round(t), Math.round(r), Math.round(b), d, d);
  }
  private text(dc: Handle, text: string, bounds: Uint8Array, color: number, flags: number): void {
    gdi32.symbols.SetBkMode(dc, 1);
    gdi32.symbols.SetTextColor(dc, color);
    user32.symbols.DrawTextW(dc, ptr(wide(text)), -1, ptr(bounds), flags);
  }

  /** Window background: work area, sidebar, and a rounded frame around each
   * borderless field — the frame is what GTK and AppKit draw around theirs. */
  background(hwnd: Handle, dc: Handle, scale: number, frames: Frame[]): void {
    const c = this.colors;
    const bounds = new Uint8Array(16);
    user32.symbols.GetClientRect(hwnd, ptr(bounds));
    const height = new DataView(bounds.buffer).getInt32(12, true);
    user32.symbols.FillRect(dc, ptr(bounds), this.brush(c.background));
    user32.symbols.FillRect(dc, ptr(rect(0, 0, 240 * scale, height)), this.brush(c.sidebar));
    if (this.highContrast)
      user32.symbols.FillRect(dc, ptr(rect(240 * scale - 1, 0, 240 * scale, height)), this.brush(c.border));
    for (const f of frames)
      this.round(dc, f.x, f.y, f.x + f.w, f.y + f.h, RADIUS * scale, c.surface, c.border, 1);
  }

  /** WM_CTLCOLOR*: colours for native statics, edits and lists. */
  control(
    dc: Handle,
    surface: "sidebar" | "background" | "field",
    muted: boolean,
    disabled: boolean,
  ): bigint {
    const c = this.colors;
    const fill = surface === "field" ? c.surface : surface === "sidebar" ? c.sidebar : c.background;
    gdi32.symbols.SetTextColor(dc, disabled || muted ? c.muted : surface === "field" ? c.fieldText : c.text);
    gdi32.symbols.SetBkColor(dc, fill);
    return BigInt(this.brush(fill) ?? 0);
  }

  button(
    dataPointer: bigint,
    look: ButtonLook,
    text: string,
    checked: boolean,
    font: Handle,
    scale: number,
  ): void {
    const c = this.colors;
    const data = new DataView(toArrayBuffer(Number(dataPointer) as Pointer, 0, 64));
    const dc = Number(data.getBigUint64(32, true)) as Pointer;
    const state = data.getUint32(16, true);
    const disabled = !!(state & 4),
      pressed = !!(state & 1),
      focused = !!(state & 0x10) && !(state & 0x200);
    const l = data.getInt32(40, true),
      t = data.getInt32(44, true),
      r = data.getInt32(48, true),
      b = data.getInt32(52, true);
    const radius = RADIUS * scale;
    const saved = gdi32.symbols.SaveDC(dc);
    try {
      const sidebar = look === "nav" || look === "nav-action";
      user32.symbols.FillRect(dc, ptr(rect(l, t, r, b)), this.brush(sidebar ? c.sidebar : c.background));
      gdi32.symbols.SelectObject(dc, font);
      const edge = this.highContrast ? c.border : undefined;
      let ink = c.text;
      let flags = DT.single | DT.vcenter | DT.noPrefix | DT.ellipsis;
      let textBounds = rect(l + 12 * scale, t, r - 12 * scale, b);
      if (look === "nav" || look === "nav-action") {
        if (checked) this.round(dc, l, t, r, b, radius, c.selection);
        ink = checked ? c.onSelection : look === "nav-action" ? c.accent : c.text;
      } else if (look === "toggle") {
        const size = Math.round(18 * scale),
          top = Math.round(t + (b - t - size) / 2);
        if (checked) {
          this.round(dc, l, top, l + size, top + size, 4 * scale, c.selection);
          const mark = new Int32Array([
            Math.round(l + size * 0.24),
            Math.round(top + size * 0.52),
            Math.round(l + size * 0.42),
            Math.round(top + size * 0.7),
            Math.round(l + size * 0.76),
            Math.round(top + size * 0.32),
          ]);
          gdi32.symbols.SelectObject(dc, this.pen(c.onSelection, Math.max(2, Math.round(2 * scale))));
          gdi32.symbols.Polyline(dc, ptr(mark), 3);
        } else this.round(dc, l, top, l + size, top + size, 4 * scale, c.surface, c.border);
        textBounds = rect(l + size + 10 * scale, t, r, b);
      } else {
        const fill =
          look === "segment"
            ? checked
              ? c.selection
              : c.raised
            : look === "primary" && !disabled
              ? c.actionFill
              : pressed
                ? c.actionFill
                : c.raised;
        this.round(dc, l, t, r, b, radius, fill, edge ?? fill);
        ink =
          (look === "segment" && checked) || fill === c.actionFill
            ? fill === c.actionFill
              ? c.onAction
              : c.onSelection
            : look === "danger"
              ? c.danger
              : c.text;
        flags |= DT.center;
      }
      this.text(dc, text, textBounds, disabled ? c.muted : ink, flags);
      if (focused) {
        const inset = 1 * scale;
        this.round(
          dc,
          l + inset,
          t + inset,
          r - inset,
          b - inset,
          radius,
          null,
          c.accent,
          Math.round(2 * scale),
        );
      }
    } finally {
      gdi32.symbols.RestoreDC(dc, saved);
    }
  }

  /** One row of the owner-drawn directory: name above, state and host below,
   * split where GTK splits the same text. */
  listItem(dataPointer: bigint, items: { text: string }[], font: Handle, scale: number): void {
    const c = this.colors;
    const data = new DataView(toArrayBuffer(Number(dataPointer) as Pointer, 0, 64));
    const dc = Number(data.getBigUint64(32, true)) as Pointer;
    const index = data.getInt32(8, true),
      state = data.getUint32(16, true);
    const l = data.getInt32(40, true),
      t = data.getInt32(44, true),
      r = data.getInt32(48, true),
      b = data.getInt32(52, true);
    const selected = !!(state & 1);
    const saved = gdi32.symbols.SaveDC(dc);
    try {
      const item = items[index];
      user32.symbols.FillRect(
        dc,
        ptr(rect(l, t, r, b)),
        this.brush(selected && item ? c.selection : c.surface),
      );
      if (!item) return;
      if (!selected)
        user32.symbols.FillRect(
          dc,
          ptr(rect(l + 12 * scale, b - 1, r - 12 * scale, b)),
          this.brush(c.raised),
        );
      gdi32.symbols.SelectObject(dc, font);
      const split = item.text.indexOf(" · ");
      const title = split < 0 ? item.text : item.text.slice(0, split);
      const rest = split < 0 ? "" : item.text.slice(split + 3);
      const middle = Math.round((t + b) / 2);
      const flags = DT.single | DT.noPrefix | DT.ellipsis;
      this.text(
        dc,
        title,
        rect(l + 12 * scale, t, r - 12 * scale, middle),
        selected ? c.onSelection : c.fieldText,
        flags | 0x8,
      );
      this.text(
        dc,
        rest,
        rect(l + 12 * scale, middle, r - 12 * scale, b),
        selected ? c.onSelection : c.muted,
        flags,
      );
      if (state & 0x10 && !(state & 0x200))
        this.round(dc, l + 1, t + 1, r - 1, b - 1, 4 * scale, null, c.accent, Math.max(1, Math.round(scale)));
    } finally {
      gdi32.symbols.RestoreDC(dc, saved);
    }
  }

  wordmark(dataPointer: bigint, font: Handle): void {
    const data = new DataView(toArrayBuffer(Number(dataPointer) as Pointer, 0, 64));
    const dc = Number(data.getBigUint64(32, true)) as Pointer;
    const left = data.getInt32(40, true),
      top = data.getInt32(44, true);
    const width = data.getInt32(48, true) - left,
      height = data.getInt32(52, true) - top;
    const bounds = rect(left, top, left + width, top + height);
    const saved = gdi32.symbols.SaveDC(dc);
    try {
      user32.symbols.FillRect(dc, ptr(bounds), this.brush(this.colors.sidebar));
      if (this.highContrast) {
        gdi32.symbols.SelectObject(dc, font);
        this.text(dc, "wavemesh", bounds, this.colors.text, DT.single | DT.vcenter | DT.noPrefix);
      } else {
        const info = new Uint8Array(40);
        const header = new DataView(info.buffer);
        header.setUint32(0, 40, true);
        header.setInt32(4, wordmarkWidth, true);
        header.setInt32(8, -wordmarkHeight, true);
        header.setUint16(12, 1, true);
        header.setUint16(14, 32, true);
        // StretchDIBits does not blend alpha. Composite the transparent artwork
        // against this control's actual surface, including anti-aliased edges.
        const pixels = Buffer.from(wordmarkDarkBgra, "base64");
        const background = Number.parseInt(DARK.sidebar.slice(1), 16);
        const channels = [background & 255, (background >> 8) & 255, background >> 16];
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = (pixels[i + 3] ?? 0) / 255;
          for (let channel = 0; channel < 3; channel++)
            pixels[i + channel] = Math.round(
              (pixels[i + channel] ?? 0) * alpha + (channels[channel] ?? 0) * (1 - alpha),
            );
          pixels[i + 3] = 255;
        }
        const factor = Math.min(width / wordmarkWidth, height / wordmarkHeight);
        const w = Math.round(wordmarkWidth * factor),
          h = Math.round(wordmarkHeight * factor);
        // HALFTONE: the default stretch mode drops pixel rows and the letters fray.
        gdi32.symbols.SetStretchBltMode(dc, 4);
        gdi32.symbols.StretchDIBits(
          dc,
          left,
          top + Math.round((height - h) / 2),
          w,
          h,
          0,
          0,
          wordmarkWidth,
          wordmarkHeight,
          ptr(pixels),
          ptr(info),
          0,
          0x00cc0020,
        );
      }
    } finally {
      gdi32.symbols.RestoreDC(dc, saved);
    }
  }
  destroy(): void {
    for (const brush of this.brushes.values()) if (brush) gdi32.symbols.DeleteObject(brush);
    for (const pen of this.pens.values()) if (pen) gdi32.symbols.DeleteObject(pen);
    this.brushes.clear();
    this.pens.clear();
  }
}
