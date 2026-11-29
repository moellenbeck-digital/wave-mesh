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

/** Owns brushes, never changes global system colours. HIGHCONTRAST wins even
 * when enabled while this window is open. Standard controls retain semantics. */
export class ManagementTheme {
  private brushes = new Map<string, Handle>();
  highContrast = true;
  constructor() {
    this.refresh();
  }
  refresh(): void {
    const data = new Uint8Array(16); // HIGHCONTRASTW, both supported 64-bit ABIs.
    new DataView(data.buffer).setUint32(0, 16, true);
    this.highContrast =
      !user32.symbols.SystemParametersInfoW(0x42, 16, ptr(data), 0) ||
      !!(new DataView(data.buffer).getUint32(4, true) & 1);
  }
  private brush(hex: string): Handle {
    let brush = this.brushes.get(hex);
    if (!brush) {
      brush = gdi32.symbols.CreateSolidBrush(rgb(hex));
      this.brushes.set(hex, brush);
    }
    return brush;
  }
  background(hwnd: Handle, dc: Handle, scale: number): void {
    const bounds = new Uint8Array(16);
    user32.symbols.GetClientRect(hwnd, ptr(bounds));
    user32.symbols.FillRect(
      dc,
      ptr(bounds),
      this.highContrast ? user32.symbols.GetSysColorBrush(15) : this.brush(DARK.background),
    );
    if (!this.highContrast) {
      const height = new DataView(bounds.buffer).getInt32(12, true);
      user32.symbols.FillRect(dc, ptr(rect(0, 0, 240 * scale, height)), this.brush(DARK.sidebar));
    }
  }
  control(dc: Handle, sidebar: boolean, field: boolean, disabled: boolean): bigint {
    const color = field ? DARK.surface : sidebar ? DARK.sidebar : DARK.background;
    gdi32.symbols.SetTextColor(dc, rgb(disabled ? DARK.muted : DARK.text));
    gdi32.symbols.SetBkColor(dc, rgb(color));
    return BigInt(this.brush(color) ?? 0);
  }
  button(dataPointer: bigint, text: string, font: Handle, scale: number): void {
    const data = new DataView(toArrayBuffer(Number(dataPointer) as Pointer, 0, 64));
    const dc = Number(data.getBigUint64(32, true)) as Pointer;
    const state = data.getUint32(16, true);
    const disabled = !!(state & 4),
      pressed = !!(state & 1);
    const bounds = new Uint8Array(data.buffer.slice(40, 56));
    const saved = gdi32.symbols.SaveDC(dc);
    try {
      const fill = this.highContrast
        ? user32.symbols.GetSysColorBrush(15)
        : this.brush(pressed ? DARK.actionFill : DARK.raised);
      user32.symbols.FillRect(dc, ptr(bounds), fill);
      if (this.highContrast)
        user32.symbols.DrawFrameControl(
          dc,
          ptr(bounds),
          4,
          0x10 | (disabled ? 0x100 : 0) | (pressed ? 0x200 : 0),
        );
      gdi32.symbols.SelectObject(dc, font);
      gdi32.symbols.SetBkMode(dc, 1);
      gdi32.symbols.SetTextColor(
        dc,
        this.highContrast
          ? user32.symbols.GetSysColor(disabled ? 17 : 18)
          : rgb(disabled ? DARK.muted : pressed ? DARK.onAction : DARK.accent),
      );
      // Native BUTTON still owns keyboard/click handling and its accessible name.
      user32.symbols.DrawTextW(dc, ptr(wide(text)), -1, ptr(bounds), 0x8825);
      if (state & 0x10 && !(state & 0x200)) {
        const r = new DataView(bounds.buffer),
          inset = Math.round(3 * scale);
        const focus = rect(
          r.getInt32(0, true) + inset,
          r.getInt32(4, true) + inset,
          r.getInt32(8, true) - inset,
          r.getInt32(12, true) - inset,
        );
        user32.symbols.DrawFocusRect(dc, ptr(focus));
      }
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
      if (this.highContrast) {
        user32.symbols.FillRect(dc, ptr(bounds), user32.symbols.GetSysColorBrush(15));
        gdi32.symbols.SelectObject(dc, font);
        gdi32.symbols.SetBkMode(dc, 1);
        gdi32.symbols.SetTextColor(dc, user32.symbols.GetSysColor(18));
        user32.symbols.DrawTextW(dc, ptr(wide("wavemesh")), -1, ptr(bounds), 0x8825);
      } else {
        user32.symbols.FillRect(dc, ptr(bounds), this.brush(DARK.sidebar));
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
    this.brushes.clear();
  }
}
