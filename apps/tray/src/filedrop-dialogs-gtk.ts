import { CString, dlopen, FFIType, JSCallback, type Pointer, ptr } from "bun:ffi";
import { type FileDialogs, type TargetWave, uniqueLabels } from "./filedrop-dialogs.ts";
import {
  connect,
  connectKey,
  cstr,
  ELLIPSIZE_MIDDLE,
  glib,
  gobject,
  gtk,
  KEY_ESCAPE,
  need,
  ORIENTATION,
  POLICY,
  pumpEvents,
} from "./gtk.ts";
import { addManagementStyle } from "./management-style-gtk.ts";

/**
 * The "Send file…" dialogs drawn with GTK itself, not a child process (#230).
 *
 * The tray already binds libgtk-4 for its window, so neither zenity nor kdialog
 * is needed: the file comes from GtkFileDialog (GTK 4.10, through
 * xdg-desktop-portal where there is one), the device from a small window with a
 * list. Not from GtkAlertDialog: that puts one button per device side by side,
 * and with 29 devices the window outgrew what the GPU takes as a surface.
 *
 * Where GTK is older or cannot reach a display, {@link createGtkFileDialogs}
 * returns null and zenity/kdialog still apply (see filedrop-dialogs.ts).
 *
 * Both dialogs pump the main loop themselves while they stand, because in the
 * short-lived `wave send` process nothing else does.
 */

const { ptr: P, u32, bool, void: V } = FFIType;

const PUMP_INTERVAL_MS = 16;
/** What fits the picker's width. */
const MAX_CHARS = 40;

/**
 * GtkFileDialog exists only from GTK 4.10. Loaded on its own, so a missing
 * symbol means the zenity fallback and not a tray without any window.
 */
const dialogs = (() => {
  try {
    return dlopen("libgtk-4.so.1", {
      gtk_file_dialog_new: { args: [], returns: P },
      gtk_file_dialog_set_title: { args: [P, P], returns: V },
      gtk_file_dialog_open_multiple: { args: [P, P, P, P, P], returns: V },
      gtk_file_dialog_open_multiple_finish: { args: [P, P, P], returns: P },

      gtk_list_box_set_activate_on_single_click: { args: [P, bool], returns: V },
      gtk_window_set_resizable: { args: [P, bool], returns: V },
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
      // The app_id of the management window, which lives in the same process
      // and is realised later: another name here would rename that one too.
      glib.symbols.g_set_prgname(cstr("wavemesh"));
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
    }, PUMP_INTERVAL_MS);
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

function textLabel(text: string): Pointer {
  // Plain text, never markup: device names come from other people's machines.
  const label = need(gtk.symbols.gtk_label_new(cstr(text)), "label");
  gtk.symbols.gtk_label_set_xalign(label, 0);
  gtk.symbols.gtk_label_set_ellipsize(label, ELLIPSIZE_MIDDLE);
  // An ellipsized label still asks for its whole text as natural width, and a
  // window of fixed size is as wide as what it holds asks for.
  gtk.symbols.gtk_label_set_max_width_chars(label, MAX_CHARS);
  return label;
}

const addClass = (widget: Pointer, name: string) => gtk.symbols.gtk_widget_add_css_class(widget, cstr(name));

function pad(widget: Pointer, size: number): void {
  gtk.symbols.gtk_widget_set_margin_top(widget, size);
  gtk.symbols.gtk_widget_set_margin_bottom(widget, size);
  gtk.symbols.gtk_widget_set_margin_start(widget, size);
  gtk.symbols.gtk_widget_set_margin_end(widget, size);
}

/** A drop-down does not ellipsize: a long name would widen the whole window. */
function shorten(text: string): string {
  const chars = [...text];
  const half = Math.floor((MAX_CHARS - 1) / 2);
  return chars.length <= MAX_CHARS ? text : `${chars.slice(0, half).join("")}…${chars.slice(-half).join("")}`;
}

/** A drop-down of these texts. GTK copies them, so they need to live only for the call. */
function dropDown(texts: string[]): Pointer {
  const buffers = texts.map(cstr);
  const strv = new BigUint64Array([...buffers.map((buffer) => BigInt(ptr(buffer))), 0n]);
  return need(gtk.symbols.gtk_drop_down_new_from_strings(ptr(strv)), "wave drop-down");
}

/**
 * The wave in a drop-down, its devices in a scrolling list below; with a single
 * wave there is nothing to choose and only the list. Null for Cancel, Escape
 * and a closed window.
 */
function pickDevice(
  title: string,
  body: string,
  waves: TargetWave[],
  cancel: string,
): Promise<number | null> {
  return new Promise((resolve) => {
    // undefined while the question stands. The handlers only record the answer:
    // the window and its callbacks go in the timer below, once GTK has returned
    // from the signal it was delivering.
    let answer: number | null | undefined;
    let destroyed = false;

    // The look of the main window, from the same stylesheet.
    const removeStyle = addManagementStyle();
    const window = need(gtk.symbols.gtk_window_new(), "device picker");
    addClass(window, "wave-management");
    gtk.symbols.gtk_window_set_title(window, cstr(title));
    // Fixed size is what makes a tiling compositor float it, like any dialog.
    dialogs?.symbols.gtk_window_set_resizable(window, false);

    const root = need(gtk.symbols.gtk_box_new(ORIENTATION.vertical, 12), "box");
    pad(root, 24);
    gtk.symbols.gtk_widget_set_size_request(root, 432, 492);
    gtk.symbols.gtk_window_set_child(window, root);
    const heading = textLabel(title);
    addClass(heading, "heading");
    gtk.symbols.gtk_box_append(root, heading);
    gtk.symbols.gtk_box_append(root, textLabel(body));

    const waveChoice =
      waves.length > 1 ? dropDown(uniqueLabels(waves.map((wave) => shorten(wave.name)))) : null;
    if (waveChoice) {
      const line = need(gtk.symbols.gtk_box_new(ORIENTATION.horizontal, 12), "box");
      const label = textLabel("Wave");
      gtk.symbols.gtk_label_set_mnemonic_widget(label, waveChoice);
      gtk.symbols.gtk_widget_set_hexpand(waveChoice, true);
      gtk.symbols.gtk_box_append(line, label);
      gtk.symbols.gtk_box_append(line, waveChoice);
      gtk.symbols.gtk_box_append(root, line);
    }

    const list = need(gtk.symbols.gtk_list_box_new(), "device list");
    // A single click only selects: it must not be enough to send a file.
    dialogs?.symbols.gtk_list_box_set_activate_on_single_click(list, false);
    // Every wave's rows are in the list from the start and only the chosen
    // wave's are visible, so changing it destroys no widget inside a signal.
    const rows = waves.flatMap((wave, waveIndex) => {
      const names = uniqueLabels(wave.devices.map((device) => device.label));
      return wave.devices.map((device, i) => {
        const widget = need(gtk.symbols.gtk_list_box_row_new(), "list row");
        const label = textLabel(names[i] ?? device.label);
        gtk.symbols.gtk_list_box_row_set_child(widget, label);
        gtk.symbols.gtk_list_box_append(list, widget);
        return { widget, waveIndex, target: device.index };
      });
    });
    let shownWave = -1;
    const showWave = (waveIndex: number) => {
      shownWave = waveIndex;
      for (const row of rows) gtk.symbols.gtk_widget_set_visible(row.widget, row.waveIndex === waveIndex);
      const first = rows.find((row) => row.waveIndex === waveIndex);
      if (!first) return;
      // Selected, so nothing of the previous wave stays chosen out of sight;
      // focused, so the list scrolls to it and Enter sends.
      gtk.symbols.gtk_list_box_select_row(list, first.widget);
      gtk.symbols.gtk_widget_grab_focus(first.widget);
    };
    const scroller = need(gtk.symbols.gtk_scrolled_window_new(), "scroller");
    gtk.symbols.gtk_scrolled_window_set_policy(scroller, POLICY.never, POLICY.automatic);
    gtk.symbols.gtk_widget_set_vexpand(scroller, true);
    gtk.symbols.gtk_scrolled_window_set_child(scroller, list);
    gtk.symbols.gtk_box_append(root, scroller);

    const buttons = need(gtk.symbols.gtk_box_new(ORIENTATION.horizontal, 12), "box");
    gtk.symbols.gtk_box_append(root, buttons);
    const button = (text: string): Pointer => {
      const widget = need(gtk.symbols.gtk_button_new(), "button");
      gtk.symbols.gtk_button_set_label(widget, cstr(text));
      gtk.symbols.gtk_widget_set_hexpand(widget, true);
      gtk.symbols.gtk_box_append(buttons, widget);
      return widget;
    };
    const no = button(cancel);
    const yes = button(title);
    addClass(yes, "primary");

    const choose = () => {
      const row = gtk.symbols.gtk_list_box_get_selected_row(list);
      if (!row || answer !== undefined) return;
      answer = rows[gtk.symbols.gtk_list_box_row_get_index(row)]?.target;
    };
    const dismiss = () => {
      if (answer === undefined) answer = null;
    };
    const keys = need(gtk.symbols.gtk_event_controller_key_new(), "keyboard controller");
    gtk.symbols.gtk_widget_add_controller(window, keys);
    const callbacks = [
      // Enter or a double click.
      connect(list, "row-activated", 3, choose),
      connect(yes, "clicked", 2, choose),
      connect(no, "clicked", 2, dismiss),
      connectKey(keys, (key) => {
        if (key !== KEY_ESCAPE) return false;
        dismiss();
        return true;
      }),
      connect(window, "destroy", 2, () => {
        destroyed = true;
        dismiss();
      }),
    ];

    showWave(0);
    gtk.symbols.gtk_window_present(window);

    const timer = setInterval(() => {
      pumpEvents();
      if (answer === undefined) {
        // Read here rather than on notify::selected: that fires while the
        // drop-down is still closing, and it would take the focus back.
        const chosen = waveChoice ? gtk.symbols.gtk_drop_down_get_selected(waveChoice) : 0;
        if (chosen !== shownWave && chosen < waves.length) showWave(chosen);
        return;
      }
      clearInterval(timer);
      if (!destroyed) gtk.symbols.gtk_window_destroy(window);
      removeStyle();
      pumpEvents();
      for (const callback of callbacks) callback.close();
      resolve(answer);
    }, PUMP_INTERVAL_MS);
  });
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
    pickTarget: (title, body, _labels, waves) => pickDevice(title, body, waves, cancel),
  };
}
