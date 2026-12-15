import { CString, type JSCallback, type Pointer, ptr } from "bun:ffi";
import {
  ALIGN,
  CSS_PRIORITY,
  connect,
  connectKey,
  cstr,
  gdk,
  glib,
  gobject,
  gtk,
  KEY_ESCAPE,
  need,
  ORIENTATION,
  POLICY,
  pumpEvents,
  setClipboard,
} from "./gtk.ts";
import type { ManagementController } from "./management.ts";
import { type DesktopControl, DesktopManagement, SIDEBAR } from "./management-desktop.ts";
import { managementWords } from "./management-messages.ts";
import type { ManagementWindow } from "./management-window.ts";
import { DARK, PRODUCT } from "./product-colors.ts";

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
/** Controls GTK places in its fixed header or replaces with its own title label. */
const HEADER = new Set([
  "wave-label",
  "wave",
  "connection",
  "toggle",
  "nav:7",
  "refresh",
  "heading",
  "settings-title",
]);
const box = (vertical = true, spacing = 10) =>
  need(gtk.symbols.gtk_box_new(vertical ? ORIENTATION.vertical : ORIENTATION.horizontal, spacing), "box");
const addClass = (widget: Pointer, name: string) => gtk.symbols.gtk_widget_add_css_class(widget, cstr(name));
function pad(widget: Pointer, n: number) {
  gtk.symbols.gtk_widget_set_margin_start(widget, n);
  gtk.symbols.gtk_widget_set_margin_end(widget, n);
  gtk.symbols.gtk_widget_set_margin_top(widget, n);
  gtk.symbols.gtk_widget_set_margin_bottom(widget, n);
}
function label(text = ""): Pointer {
  const w = need(gtk.symbols.gtk_label_new(cstr(text)), "label");
  gtk.symbols.gtk_label_set_xalign(w, 0);
  gtk.symbols.gtk_label_set_wrap(w, true);
  gtk.symbols.gtk_label_set_wrap_mode(w, 2); // PANGO_WRAP_WORD_CHAR, including long DNS names
  gtk.symbols.gtk_label_set_max_width_chars(w, 65);
  return w;
}
function strings(values: string[]) {
  const buffers = values.map(cstr);
  const pointers = new BigUint64Array([...buffers.map((b) => BigInt(ptr(b))), 0n]);
  return { buffers, pointers };
}
type Widget = {
  widget: Pointer;
  control: Pointer;
  spec: DesktopControl;
  callbacks: JSCallback[];
  items: { key: string; text: string }[];
  rows: { widget: Pointer; label: Pointer }[];
};
type Region = { box: Pointer; signature: string; widgets: Map<string, Widget>; rows: Pointer[] };

/** One ordinary, persistent GTK window on X11 and Wayland, never a layer-shell
 * overlay. GTK owns resizing, focus, text editing, scrolling and accessibility.
 * Reconcile by control identity; daemon pushes do not rebuild forms or lists. */
export class GtkManagementWindow implements ManagementWindow {
  private readonly window: Pointer;
  private readonly presentation: DesktopManagement;
  private readonly sidebar: Region;
  private readonly header: Region;
  private readonly body: Region;
  private readonly result: Pointer;
  private readonly title: Pointer;
  private readonly callbacks: JSCallback[] = [];
  private readonly provider: Pointer;
  private readonly pump: ReturnType<typeof setInterval>;
  private copiedUntil = 0;
  private copiedTimer?: ReturnType<typeof setTimeout>;
  private queued = false;
  private renderTimer?: ReturnType<typeof setTimeout>;
  private applying = false;
  private destroyed = false;

  constructor(
    private readonly model: ManagementController,
    openUrl: (url: string) => void,
  ) {
    glib.symbols.g_set_prgname(cstr("wavemesh"));
    if (!gtk.symbols.gtk_init_check()) throw new Error("GTK could not connect to a display");
    this.presentation = new DesktopManagement(
      model,
      openUrl,
      (text) => {
        setClipboard(text);
        this.copiedUntil = Date.now() + 1800;
        if (this.copiedTimer) clearTimeout(this.copiedTimer);
        this.copiedTimer = setTimeout(() => {
          this.copiedUntil = 0;
          this.update();
        }, 1800);
        gtk.symbols.gtk_label_set_text(this.result, cstr(managementWords("linux").copied));
      },
      "linux",
    );
    this.window = need(gtk.symbols.gtk_window_new(), "management window");
    addClass(this.window, "wave-management");
    gtk.symbols.gtk_window_set_title(this.window, cstr("wavemesh"));
    gtk.symbols.gtk_window_set_default_size(this.window, 1040, 700);
    gtk.symbols.gtk_widget_set_size_request(this.window, 780, 480);
    gtk.symbols.gtk_window_set_hide_on_close(this.window, true);
    this.provider = need(gtk.symbols.gtk_css_provider_new(), "style provider");
    gtk.symbols.gtk_css_provider_load_from_data(this.provider, cstr(CSS), -1);
    gtk.symbols.gtk_style_context_add_provider_for_display(
      gdk.symbols.gdk_display_get_default(),
      this.provider,
      CSS_PRIORITY,
    );
    const root = box(false, 0);
    gtk.symbols.gtk_window_set_child(this.window, root);
    const sidebar = box();
    addClass(sidebar, "sidebar");
    gtk.symbols.gtk_widget_set_size_request(sidebar, 212, -1);
    gtk.symbols.gtk_widget_set_hexpand(sidebar, false);
    gtk.symbols.gtk_box_append(root, sidebar);
    this.sidebar = { box: sidebar, signature: "", widgets: new Map(), rows: [] };
    const main = box(true, 12);
    pad(main, 24);
    gtk.symbols.gtk_widget_set_hexpand(main, true);
    gtk.symbols.gtk_box_append(root, main);
    const header = box(true, 12);
    gtk.symbols.gtk_box_append(main, header);
    this.header = { box: header, signature: "", widgets: new Map(), rows: [] };
    this.title = label();
    addClass(this.title, "heading");
    gtk.symbols.gtk_box_append(main, this.title);
    const scroller = need(gtk.symbols.gtk_scrolled_window_new(), "content scroller");
    gtk.symbols.gtk_scrolled_window_set_policy(scroller, POLICY.never, POLICY.automatic);
    gtk.symbols.gtk_widget_set_vexpand(scroller, true);
    const body = box(true, 14);
    // Leave room for native keyboard-focus outlines at the scrolling edge.
    pad(body, 4);
    gtk.symbols.gtk_scrolled_window_set_child(scroller, body);
    gtk.symbols.gtk_box_append(main, scroller);
    this.body = { box: body, signature: "", widgets: new Map(), rows: [] };
    this.result = label();
    addClass(this.result, "result");
    gtk.symbols.gtk_label_set_selectable(this.result, true);
    gtk.symbols.gtk_box_append(main, this.result);
    const keys = need(gtk.symbols.gtk_event_controller_key_new(), "keyboard controller");
    gtk.symbols.gtk_widget_add_controller(this.window, keys);
    this.callbacks.push(
      connectKey(keys, (key, modifiers) => {
        if (key === KEY_ESCAPE) {
          gtk.symbols.gtk_widget_set_visible(this.window, false);
          return true;
        }
        if (modifiers & 4 && (key === 102 || key === 70)) {
          const search = this.body.widgets.get("search");
          if (search) return !!gtk.symbols.gtk_widget_grab_focus(search.control);
        }
        return false;
      }),
    );
    this.pump = setInterval(pumpEvents, 30);
  }

  open(): void {
    if (this.destroyed) return;
    this.render();
    gtk.symbols.gtk_window_present(this.window);
  }
  update(): void {
    if (this.destroyed || this.queued || !gtk.symbols.gtk_widget_get_visible(this.window)) return;
    this.queued = true;
    // A timer runs after the native signal stack has returned. A microtask can
    // dispose the clicked/focused widget while GTK is still dispatching it.
    this.renderTimer = setTimeout(() => {
      this.renderTimer = undefined;
      this.queued = false;
      if (!this.destroyed && gtk.symbols.gtk_widget_get_visible(this.window)) this.render();
    });
  }
  private activate(id: string) {
    if (this.applying) return;
    if (id.startsWith("nav:") || id.startsWith("share:")) this.copiedUntil = 0;
    const widget = [this.sidebar, this.header, this.body]
      .flatMap((r) => [...r.widgets.values()])
      .find((w) => w.spec.id === id);
    if (widget?.spec.enabled === false) return;
    void this.presentation
      .activate(id)
      .catch((error: unknown) => console.error(error))
      .finally(() => this.update());
    this.update();
  }
  private change(id: string, value: string) {
    if (this.applying) return;
    if (id === "wave") this.copiedUntil = 0;
    this.presentation.change(id, value);
    this.update();
  }
  private render() {
    if (this.applying) return;
    this.applying = true;
    try {
      const words = managementWords("linux");
      const specs = this.presentation.controls(1040, 820);
      const section = this.model.section;
      const side = specs.filter((s) => s.x < SIDEBAR);
      for (const s of side) if (s.id === "nav:0" && section === 7) s.value = "true";
      this.reconcile(
        this.sidebar,
        side.map((s) => [s]),
      );
      for (const spec of specs)
        if (spec.id.startsWith("share:")) {
          spec.kind = "check";
          spec.value = String(Number(spec.id.slice(6)) === section);
        }
      const byId = new Map(specs.map((s) => [s.id, s]));
      if (section === 7) {
        const back = byId.get("nav:7");
        if (back) {
          back.id = "nav:0";
          back.text = words.backToDirectory;
        }
      }
      const header =
        section === 5
          ? []
          : [
              [byId.get("wave-label"), byId.get("wave")],
              [byId.get("connection")],
              [byId.get("toggle"), byId.get("nav:7"), byId.get("refresh")],
            ].map((row) => row.filter((s): s is DesktopControl => !!s));
      if (section === 5 && byId.get("refresh")) header.push([byId.get("refresh") as DesktopControl]);
      this.reconcile(this.header, header);
      const titles: Record<number, string> = {
        0: words.navigation[0] ?? "",
        1: words.addWave,
        2: words.navigation[1] ?? "",
        3: words.certificates,
        4: words.navigation[1] ?? "",
        5: words.navigation[3] ?? "",
        6: words.navigation[2] ?? "",
        7: words.details,
      };
      gtk.symbols.gtk_label_set_text(this.title, cstr(titles[section] ?? ""));
      const reviewing = section === 2 && !!this.model.publicationReview;
      const content = specs.filter(
        (s) =>
          s.x >= SIDEBAR &&
          // By identity, not position: the header and the title are GTK's own.
          !HEADER.has(s.id) &&
          s.id !== "result" &&
          (!reviewing ||
            s.id.startsWith("share:") ||
            ["review-summary", "publish", "cancel-review"].includes(s.id)),
      );
      if (reviewing) gtk.symbols.gtk_label_set_text(this.title, cstr(words.publishReview));
      const rows: DesktopControl[][] = [];
      for (const spec of content.sort((a, b) => a.y - b.y || a.x - b.x)) {
        const row = rows.at(-1);
        if (row && Math.abs((row[0]?.y ?? 0) - spec.y) <= 4) row.push(spec);
        else rows.push([spec]);
      }
      for (const row of rows) row.sort((a, b) => a.x - b.x);
      this.reconcile(this.body, rows);
      gtk.symbols.gtk_label_set_text(
        this.result,
        cstr(Date.now() < this.copiedUntil ? words.copied : (byId.get("result")?.text ?? "")),
      );
    } finally {
      this.applying = false;
    }
  }
  private clear(region: Region) {
    this.releaseFocus(region.box);
    for (const row of region.rows) gtk.symbols.gtk_box_remove(region.box, row);
    for (const w of region.widgets.values()) for (const cb of w.callbacks) cb.close();
    region.rows = [];
    region.widgets.clear();
  }
  private releaseFocus(parent: Pointer) {
    const focused = gtk.symbols.gtk_window_get_focus(this.window);
    if (focused && (focused === parent || gtk.symbols.gtk_widget_is_ancestor(focused, parent))) {
      gtk.symbols.gtk_window_set_focus(this.window, null);
    }
  }
  private reconcile(region: Region, rows: DesktopControl[][]) {
    const signature = JSON.stringify(rows.map((r) => r.map((s) => [s.id, s.kind])));
    if (region.signature !== signature) {
      this.clear(region);
      region.signature = signature;
      for (const specs of rows) {
        const row = box(false, 10);
        gtk.symbols.gtk_box_append(region.box, row);
        region.rows.push(row);
        for (const spec of specs) {
          const w = this.create(spec);
          region.widgets.set(spec.id, w);
          gtk.symbols.gtk_box_append(row, w.widget);
          gtk.symbols.gtk_widget_set_hexpand(w.widget, true);
          if (spec.id.endsWith("-label")) {
            gtk.symbols.gtk_widget_set_hexpand(w.widget, false);
            gtk.symbols.gtk_widget_set_size_request(w.widget, 145, -1);
          }
        }
      }
    }
    for (const row of rows)
      for (const spec of row) {
        const w = region.widgets.get(spec.id);
        if (w) this.apply(w, spec);
      }
    // Associate visible labels with native entry/dropdown controls.
    for (const [id, w] of region.widgets)
      if (id.endsWith("-label")) {
        const target = region.widgets.get(id.slice(0, -6));
        if (target) gtk.symbols.gtk_label_set_mnemonic_widget(w.control, target.control);
      }
  }
  private create(spec: DesktopControl): Widget {
    let control: Pointer;
    if (spec.kind === "edit") control = need(gtk.symbols.gtk_entry_new(), "entry");
    else if (spec.kind === "choice")
      control = need(gtk.symbols.gtk_drop_down_new_from_strings(ptr(new BigUint64Array([0n]))), "dropdown");
    else if (spec.kind === "list") control = need(gtk.symbols.gtk_list_box_new(), "list");
    else if (spec.kind === "check")
      control =
        spec.id.startsWith("nav:") || spec.id.startsWith("share:") || spec.id.startsWith("mode-")
          ? need(gtk.symbols.gtk_toggle_button_new(), "navigation")
          : need(gtk.symbols.gtk_check_button_new_with_label(cstr(spec.text)), "checkbox");
    else if (spec.kind === "button") control = need(gtk.symbols.gtk_button_new(), "button");
    else control = label();
    let widget = control;
    if (spec.kind === "list") {
      widget = need(gtk.symbols.gtk_scrolled_window_new(), "list scroller");
      gtk.symbols.gtk_scrolled_window_set_child(widget, control);
      gtk.symbols.gtk_scrolled_window_set_policy(widget, POLICY.never, POLICY.automatic);
      gtk.symbols.gtk_widget_set_size_request(widget, -1, 210);
    }
    const w: Widget = { widget, control, spec, callbacks: [], items: [], rows: [] };
    gtk.symbols.gtk_widget_set_name(control, cstr(spec.id));
    if (spec.kind === "edit")
      w.callbacks.push(
        connect(control, "changed", 2, () => {
          const value = gtk.symbols.gtk_editable_get_text(control);
          this.change(w.spec.id, value ? String(new CString(value)) : "");
        }),
      );
    else if (spec.kind === "choice")
      w.callbacks.push(
        connect(control, "notify::selected", 3, () => {
          const index = gtk.symbols.gtk_drop_down_get_selected(control);
          this.change(w.spec.id, w.items[index]?.key ?? "");
        }),
      );
    else if (spec.kind === "list")
      w.callbacks.push(
        connect(control, "row-selected", 3, () => {
          const row = gtk.symbols.gtk_list_box_get_selected_row(control);
          const index = row ? gtk.symbols.gtk_list_box_row_get_index(row) : -1;
          this.change(w.spec.id, w.items[index]?.key ?? "");
        }),
      );
    else if (spec.kind === "button" || spec.kind === "check") {
      const toggle =
        spec.kind === "check" &&
        !spec.id.startsWith("nav:") &&
        !spec.id.startsWith("share:") &&
        !spec.id.startsWith("mode-");
      w.callbacks.push(connect(control, toggle ? "toggled" : "clicked", 2, () => this.activate(w.spec.id)));
    }
    if (["publish", "join", "save-private", "certificate-request", "save-update", "open"].includes(spec.id))
      addClass(control, "primary");
    if (["remove", "leave"].includes(spec.id)) addClass(control, "danger");
    if (spec.id === "brand") addClass(control, "brand");
    if (spec.kind === "text") gtk.symbols.gtk_label_set_selectable(control, true);
    if (spec.id.endsWith("help") || ["scope", "diag-scope"].includes(spec.id)) addClass(control, "muted");
    if (
      spec.kind === "check" &&
      !spec.id.startsWith("nav:") &&
      !spec.id.startsWith("share:") &&
      !spec.id.startsWith("mode-")
    )
      gtk.symbols.gtk_widget_set_halign(widget, ALIGN.start);
    gtk.symbols.gtk_widget_set_valign(widget, ALIGN.center);
    return w;
  }
  private apply(w: Widget, spec: DesktopControl) {
    w.spec = spec;
    gtk.symbols.gtk_widget_set_sensitive(w.control, spec.enabled !== false);
    gtk.symbols.gtk_widget_set_tooltip_text(w.control, cstr(spec.text));
    if (spec.kind === "edit") {
      const current = gtk.symbols.gtk_editable_get_text(w.control);
      if (String(new CString(current)) !== spec.text)
        gtk.symbols.gtk_editable_set_text(w.control, cstr(spec.text));
    } else if (spec.kind === "choice") {
      const items = spec.items ?? [];
      if (JSON.stringify(items) !== JSON.stringify(w.items)) {
        const values = strings(items.map((i) => i.text));
        gtk.symbols.gtk_string_list_splice(
          gtk.symbols.gtk_drop_down_get_model(w.control),
          0,
          w.items.length,
          ptr(values.pointers),
        );
        w.items = items;
      }
      const selected = items.findIndex((i) => i.key === spec.value);
      gtk.symbols.gtk_drop_down_set_selected(w.control, selected < 0 ? 0xffffffff : selected);
    } else if (spec.kind === "list") {
      const items = spec.items ?? [];
      if (JSON.stringify(items.map((i) => i.key)) !== JSON.stringify(w.items.map((i) => i.key))) {
        this.releaseFocus(w.control);
        for (const row of w.rows) gtk.symbols.gtk_list_box_remove(w.control, row.widget);
        w.rows = items.map(() => {
          const row = need(gtk.symbols.gtk_list_box_row_new(), "list row");
          const text = label();
          gtk.symbols.gtk_list_box_row_set_child(row, text);
          gtk.symbols.gtk_list_box_append(w.control, row);
          return { widget: row, label: text };
        });
      }
      w.items = items;
      gtk.symbols.gtk_widget_set_size_request(w.widget, -1, Math.min(240, Math.max(60, items.length * 58)));
      items.forEach((item, i) => {
        const row = w.rows[i];
        if (row) gtk.symbols.gtk_label_set_text(row.label, cstr(item.text.replace(" · ", "\n")));
      });
      gtk.symbols.gtk_list_box_select_row(
        w.control,
        w.rows[items.findIndex((i) => i.key === spec.value)]?.widget ?? null,
      );
    } else if (spec.kind === "check") {
      if (spec.id.startsWith("nav:") || spec.id.startsWith("share:") || spec.id.startsWith("mode-")) {
        gtk.symbols.gtk_button_set_label(w.control, cstr(spec.text));
        if (spec.id.startsWith("nav:")) {
          const child = gtk.symbols.gtk_button_get_child(w.control);
          if (child) gtk.symbols.gtk_label_set_xalign(child, 0);
        }
        gtk.symbols.gtk_toggle_button_set_active(w.control, spec.value === "true");
      } else {
        gtk.symbols.gtk_check_button_set_label(w.control, cstr(spec.text));
        gtk.symbols.gtk_check_button_set_active(w.control, spec.value === "true");
      }
    } else if (spec.kind === "button") gtk.symbols.gtk_button_set_label(w.control, cstr(spec.text));
    else if (spec.id === "brand")
      gtk.symbols.gtk_label_set_markup(
        w.control,
        cstr(
          `<span foreground="${PRODUCT.wordmark.dark}">wave</span><span foreground="${PRODUCT.brand}">mesh</span>`,
        ),
      );
    else gtk.symbols.gtk_label_set_text(w.control, cstr(spec.text));
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this.pump);
    if (this.renderTimer) clearTimeout(this.renderTimer);
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    gtk.symbols.gtk_window_destroy(this.window);
    for (const region of [this.sidebar, this.header, this.body])
      for (const w of region.widgets.values()) for (const cb of w.callbacks) cb.close();
    for (const cb of this.callbacks) cb.close();
    gtk.symbols.gtk_style_context_remove_provider_for_display(
      gdk.symbols.gdk_display_get_default(),
      this.provider,
    );
    gobject.symbols.g_object_unref(this.provider);
  }
}
