import { CString, dlopen, FFIType, JSCallback, type Pointer, ptr } from "bun:ffi";
import { type FileDialogs, uniqueLabels } from "./filedrop-dialogs.ts";
import { cstr, glib, gobject, gtk, pumpEvents } from "./gtk.ts";

/**
 * The "Send file…" dialogs drawn with GTK itself, not a child process (#230).
 *
 * The tray already binds libgtk-4 for its window, and GTK ≥ 4.10 ships
 * GtkFileDialog and GtkAlertDialog -- both of which go through
 * xdg-desktop-portal on wlroots. So on a GTK desktop (Omarchy included) the
 * file picker needs no zenity or kdialog, and it is the compositor's own
 * native dialog rather than something we draw. Where GTK is older than 4.10 or
 * cannot reach a display, the symbols are absent or init fails, and
 * {@link createGtkFileDialogs} returns null so the zenity/kdialog path still
 * applies (see filedrop-dialogs.ts).
 *
 * The two rules from gtk.ts hold here too: GTK is called from one thread and
 * its main loop is stepped by hand. These dialogs are asynchronous
 * (GAsyncReadyCallback), so {@link runDialog} pumps the loop until the callback
 * fires -- which also makes this work in the short-lived `wave send` process,
 * where nothing else is pumping.
 */

const { ptr: P, i32, u32, void: V } = FFIType;

/**
 * GtkFileDialog and GtkAlertDialog live in the same shared object as the rest
 * of GTK, but only from 4.10. Loaded on its own, and tolerant of failure, so a
 * missing symbol degrades to the zenity fallback instead of breaking the whole
 * tray the way an added symbol in gtk.ts's main dlopen would.
 */
const dialogs = (() => {
  try {
    return dlopen("libgtk-4.so.1", {
      gtk_file_dialog_new: { args: [], returns: P },
      gtk_file_dialog_set_title: { args: [P, P], returns: V },
      gtk_file_dialog_open_multiple: { args: [P, P, P, P, P], returns: V },
      gtk_file_dialog_open_multiple_finish: { args: [P, P, P], returns: P },

      gtk_alert_dialog_new: { args: [P], returns: P },
      gtk_alert_dialog_set_message: { args: [P, P], returns: V },
      gtk_alert_dialog_set_detail: { args: [P, P], returns: V },
      gtk_alert_dialog_set_buttons: { args: [P, P], returns: V },
      gtk_alert_dialog_set_cancel_button: { args: [P, i32], returns: V },
      gtk_alert_dialog_set_default_button: { args: [P, i32], returns: V },
      gtk_alert_dialog_choose: { args: [P, P, P, P, P], returns: V },
      gtk_alert_dialog_choose_finish: { args: [P, P, P], returns: i32 },
    });
  } catch {
    return null;
  }
})();

/** g_file_get_path and the GListModel readers live in GIO, not GTK. */
const gio = (() => {
  try {
    return dlopen("libgio-2.0.so.0", {
      g_file_get_path: { args: [P], returns: P },
      g_list_model_get_n_items: { args: [P], returns: u32 },
      g_list_model_get_item: { args: [P, u32], returns: P },
    });
  } catch {
    return null;
  }
})();

let initialized: boolean | null = null;

/** True once GTK is loaded and connected to a display; checked once. */
function ready(): boolean {
  if (!dialogs || !gio) return false;
  if (initialized === null) {
    try {
      // Same app_id as the tray window, set before init in case this runs
      // first (it does in `wave send`, where there is no window).
      glib.symbols.g_set_prgname(cstr("wave-tray"));
      initialized = gtk.symbols.gtk_init_check();
    } catch {
      initialized = false;
    }
  }
  return initialized === true;
}

/**
 * Runs one asynchronous GTK dialog to its GAsyncReadyCallback, pumping the main
 * loop until it fires. The callback is kept alive for the whole wait and closed
 * only after it has returned -- closing it from inside its own call would be a
 * jump into freed memory, the same hazard gtk.ts warns about.
 */
function runDialog<T>(
  start: (callback: Pointer) => void,
  finish: (result: Pointer) => T,
  empty: T,
): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    let value = empty;
    const callback = new JSCallback(
      (_source: Pointer, result: Pointer) => {
        try {
          value = finish(result);
        } catch {
          value = empty;
        }
        settled = true;
      },
      { args: [P, P, P], returns: V },
    );
    start(callback.ptr as Pointer);
    const timer = setInterval(() => {
      pumpEvents();
      if (!settled) return;
      clearInterval(timer);
      callback.close();
      resolve(value);
    }, 16);
  });
}

/** Reads a GFile's local path, freeing what GIO hands back transfer-full. */
function pathOf(file: Pointer): string | null {
  const raw = gio?.symbols.g_file_get_path(file);
  if (!raw) return null;
  const path = new CString(raw as Pointer).toString();
  glib.symbols.g_free(raw as Pointer);
  return path === "" ? null : path;
}

/** The chosen files out of the GListModel open_multiple returns, each unref'd. */
function filesFrom(dialog: Pointer, result: Pointer): string[] {
  const model = dialogs?.symbols.gtk_file_dialog_open_multiple_finish(dialog, result, null);
  if (!model) return [];
  const out: string[] = [];
  const count = gio?.symbols.g_list_model_get_n_items(model as Pointer) ?? 0;
  for (let i = 0; i < count; i++) {
    const file = gio?.symbols.g_list_model_get_item(model as Pointer, i);
    if (!file) continue;
    const path = pathOf(file as Pointer);
    if (path) out.push(path);
    gobject.symbols.g_object_unref(file as Pointer);
  }
  gobject.symbols.g_object_unref(model as Pointer);
  return out;
}

/**
 * Sets the alert dialog's buttons from a NULL-terminated char* array. GTK
 * copies the strv on set (it is a G_TYPE_STRV property), so the backing buffers
 * only have to outlive this synchronous call.
 */
function setButtons(dialog: Pointer, labels: string[]): void {
  const bufs = labels.map((label) => cstr(label));
  const array = new BigUint64Array(labels.length + 1);
  for (let i = 0; i < bufs.length; i++) {
    const buf = bufs[i];
    if (buf) array[i] = BigInt(ptr(buf));
  }
  array[labels.length] = 0n;
  dialogs?.symbols.gtk_alert_dialog_set_buttons(dialog, ptr(array));
}

/**
 * The GTK implementation of {@link FileDialogs}, or null where GTK ≥ 4.10 is
 * not there to draw with -- the caller falls back to zenity/kdialog then.
 */
export function createGtkFileDialogs(cancel = "Cancel"): FileDialogs | null {
  if (!ready() || !dialogs) return null;
  return {
    async pickFiles(title) {
      const dialog = dialogs.symbols.gtk_file_dialog_new();
      if (!dialog) return [];
      dialogs.symbols.gtk_file_dialog_set_title(dialog, cstr(title));
      const chosen = await runDialog<string[]>(
        (callback) => dialogs.symbols.gtk_file_dialog_open_multiple(dialog, null, null, callback, null),
        (result) => filesFrom(dialog as Pointer, result),
        [],
      );
      gobject.symbols.g_object_unref(dialog);
      return chosen;
    },
    async pickTarget(title, body, labels) {
      const shown = uniqueLabels(labels);
      const dialog = dialogs.symbols.gtk_alert_dialog_new(null);
      if (!dialog) return null;
      // The device buttons, then Cancel as the last one. A dismissed dialog
      // (Escape, click away) reports the cancel button's index.
      const buttons = [...shown, cancel];
      const cancelIndex = buttons.length - 1;
      dialogs.symbols.gtk_alert_dialog_set_message(dialog, cstr(title));
      dialogs.symbols.gtk_alert_dialog_set_detail(dialog, cstr(body));
      setButtons(dialog as Pointer, buttons);
      dialogs.symbols.gtk_alert_dialog_set_cancel_button(dialog, cancelIndex);
      dialogs.symbols.gtk_alert_dialog_set_default_button(dialog, 0);
      const index = await runDialog<number>(
        (callback) => dialogs.symbols.gtk_alert_dialog_choose(dialog, null, null, callback, null),
        (result) => dialogs.symbols.gtk_alert_dialog_choose_finish(dialog, result, null),
        cancelIndex,
      );
      gobject.symbols.g_object_unref(dialog);
      // The cancel button or an error (-1) is "no device chosen".
      return index < 0 || index >= shown.length ? null : index;
    },
  };
}
