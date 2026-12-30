import { CSS_PRIORITY, cstr, gdk, gobject, gtk, need } from "./gtk.ts";
import { DARK } from "./product-colors.ts";

// Scoped: GTK providers are display-global; legacy cards and unrelated windows
// must not inherit management styling. Native focus and selection remain intact.
const CSS = `
window.wave-management { background: ${DARK.background}; color: ${DARK.text}; font-size: 14px; }
.wave-management label { color: ${DARK.text}; }
.wave-management .sidebar { background: ${DARK.sidebar}; padding: 20px 14px; }
.wave-management .brand { font-size: 25px; font-weight: 600; margin-bottom: 22px; }
.wave-management .heading { font-size: 21px; font-weight: 600; margin-top: 8px; margin-bottom: 4px; }
.wave-management .muted { color: ${DARK.muted}; font-size: 12px; }
.wave-management button { background: ${DARK.raised}; color: ${DARK.text}; border: 1px solid transparent; box-shadow: none; padding: 7px 12px; border-radius: 7px; }
.wave-management button:hover { border-color: ${DARK.muted}; }
.wave-management button:checked { background: ${DARK.selection}; color: ${DARK.onSelection}; }
.wave-management button:checked label { color: ${DARK.onSelection}; }
.wave-management button.primary { background: ${DARK.actionFill}; color: ${DARK.onAction}; }
.wave-management button.danger { color: ${DARK.danger}; }
.wave-management button:disabled { opacity: 0.45; }
.wave-management button:focus-visible, .wave-management entry:focus-within, .wave-management row:focus-visible { outline: 2px solid ${DARK.accent}; outline-offset: 2px; }
.wave-management entry:disabled { opacity: 0.55; }
.wave-management entry, .wave-management dropdown > button { background: ${DARK.surface}; color: ${DARK.text}; border: 1px solid ${DARK.border}; }
.wave-management entry { padding: 7px; border-radius: 7px; }
.wave-management list { background: ${DARK.background}; color: ${DARK.text}; }
.wave-management list row { padding: 12px; border-bottom: 1px solid ${DARK.raised}; }
.wave-management list row:selected { background: ${DARK.selection}; color: ${DARK.onSelection}; }
.wave-management list row:selected label { color: ${DARK.onSelection}; }
.wave-management checkbutton { color: ${DARK.text}; }
.wave-management .sidebar button { background: transparent; }
.wave-management .sidebar button:checked { background: ${DARK.selection}; }
.wave-management .result { color: ${DARK.accent}; }
`;

/**
 * Styles every window of class `wave-management`: the main window and the
 * device picker of "Send file…". Returns what takes the style away again; each
 * window brings its own, because `wave send` has a picker and no main window.
 */
export function addManagementStyle(): () => void {
  const display = gdk.symbols.gdk_display_get_default();
  const provider = need(gtk.symbols.gtk_css_provider_new(), "style provider");
  gtk.symbols.gtk_css_provider_load_from_data(provider, cstr(CSS), -1);
  gtk.symbols.gtk_style_context_add_provider_for_display(display, provider, CSS_PRIORITY);
  return () => {
    gtk.symbols.gtk_style_context_remove_provider_for_display(display, provider);
    gobject.symbols.g_object_unref(provider);
  };
}
