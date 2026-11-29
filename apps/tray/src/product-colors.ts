import product from "../../../design/product-colors.json";

/** Shared native product colours. Source: design/product-colors.json. */
export const PRODUCT = product;
export const DARK = product.dark;
export const TRAY_PALETTE = {
  card: DARK.background,
  border: DARK.raised,
  text: DARK.text,
  muted: DARK.muted,
  active: DARK.surface,
  offline: DARK.muted,
  accent: DARK.selection,
  track: DARK.border,
  knob: DARK.text,
  service: DARK.accent,
} as const;
