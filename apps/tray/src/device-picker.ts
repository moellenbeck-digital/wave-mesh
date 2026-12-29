import {
  type DialogCommand,
  POWERSHELL,
  type TargetWave,
  uniqueLabels,
  WINDOWS_OWNER,
} from "./filedrop-dialogs.ts";
import { DARK } from "./product-colors.ts";

/**
 * "Which device?" for macOS and Windows: the wave in a drop-down, its devices
 * in a list, in the colours of the main window -- what
 * filedrop-dialogs-gtk.ts draws on Linux.
 *
 * Still a child process, like every dialog in filedrop-dialogs.ts, and still
 * without anything to install: a WinForms form through PowerShell, an AppKit
 * window through osascript's JavaScript. All text goes in as JSON through the
 * environment, never into the script.
 *
 * Neither has been run on real hardware. So both print what was answered,
 * `picked:<index>` or `cancelled`, and silence means the window never worked:
 * the caller then asks with the plain list instead (see createFileDialogs).
 */
export function devicePickerCommand(
  platform: NodeJS.Platform,
  title: string,
  body: string,
  waves: TargetWave[],
  cancel: string,
): DialogCommand | null {
  if (platform !== "darwin" && platform !== "win32") return null;
  const names = uniqueLabels(waves.map((wave) => wave.name));
  const data = {
    waves: waves.map((wave, i) => {
      const labels = uniqueLabels(wave.devices.map((device) => device.label));
      return {
        name: names[i],
        devices: wave.devices.map((device, j) => ({ index: device.index, label: labels[j] })),
      };
    }),
    colors: DARK,
  };
  return {
    argv:
      platform === "darwin"
        ? ["osascript", "-l", "JavaScript", "-e", MACOS_PICKER]
        : POWERSHELL(WINDOWS_PICKER),
    env: {
      WAVE_DLG_TITLE: title,
      WAVE_DLG_BODY: body,
      WAVE_DLG_CANCEL: cancel,
      WAVE_DLG_DATA: JSON.stringify(data),
    },
  };
}

/** The chosen index, null for cancelled, undefined when the window gave no answer at all. */
export function parseDevicePick(stdout: string): number | null | undefined {
  const answer = stdout.trim();
  if (answer === "cancelled") return null;
  const picked = /^picked:(\d+)$/.exec(answer);
  return picked ? Number(picked[1]) : undefined;
}

// Sizes are for 96 dpi and scaled by the form (AutoScaleMode); the row height
// is not, so it comes from the font. Under high contrast every colour is the
// system's, as in the main window. The data is wrapped in an object because
// PowerShell 5.1 hands a top-level JSON array on as one single item.
const WINDOWS_PICKER = [
  "$ErrorActionPreference = 'Stop'",
  ...WINDOWS_OWNER,
  "[System.Windows.Forms.Application]::EnableVisualStyles()",
  "$data = ConvertFrom-Json $env:WAVE_DLG_DATA",
  "$contrast = [System.Windows.Forms.SystemInformation]::HighContrast",
  "function Color($name, $system) {",
  "  if ($contrast) { return [System.Drawing.SystemColors]::$system }",
  "  return [System.Drawing.ColorTranslator]::FromHtml($data.colors.$name)",
  "}",
  "$background = Color 'background' 'Control'; $text = Color 'text' 'ControlText'",
  "$surface = Color 'surface' 'Window'; $fieldText = Color 'text' 'WindowText'",
  "$raised = Color 'raised' 'Control'; $border = Color 'border' 'WindowFrame'",
  "$selection = Color 'selection' 'Highlight'; $onSelection = Color 'onSelection' 'HighlightText'",
  "$fill = Color 'actionFill' 'Highlight'; $onFill = Color 'onAction' 'HighlightText'",
  "$listBack = Color 'background' 'Window'",
  "$f = New-Object System.Windows.Forms.Form",
  "$f.SuspendLayout()",
  "$f.AutoScaleDimensions = New-Object System.Drawing.SizeF(96, 96); $f.AutoScaleMode = 'Dpi'",
  "$f.Text = $env:WAVE_DLG_TITLE; $f.TopMost = $true; $f.StartPosition = 'CenterScreen'",
  "$f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false; $f.ShowIcon = $false",
  "$f.BackColor = $background; $f.ForeColor = $text",
  "$f.Font = New-Object System.Drawing.Font('Segoe UI', 10)",
  "$f.ClientSize = New-Object System.Drawing.Size(480, 540)",
  "$h = New-Object System.Windows.Forms.Label",
  "$h.Text = $env:WAVE_DLG_TITLE; $h.UseMnemonic = $false; $h.SetBounds(24, 24, 432, 34)",
  "$h.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 15)",
  "$l = New-Object System.Windows.Forms.Label",
  "$l.Text = $env:WAVE_DLG_BODY; $l.UseMnemonic = $false; $l.AutoEllipsis = $true; $l.SetBounds(24, 64, 432, 40)",
  "$c = New-Object System.Windows.Forms.ComboBox",
  "$c.DropDownStyle = 'DropDownList'; $c.FlatStyle = 'Flat'; $c.DrawMode = 'OwnerDrawFixed'",
  "$c.BackColor = $surface; $c.ForeColor = $fieldText; $c.AccessibleName = 'Wave'",
  "$c.ItemHeight = $f.Font.Height + 6; $c.SetBounds(84, 110, 372, 30)",
  "$n = New-Object System.Windows.Forms.Label",
  "$n.Text = 'Wave'; $n.SetBounds(24, 115, 58, 24)",
  "$b = New-Object System.Windows.Forms.ListBox",
  "$b.BorderStyle = 'None'; $b.DrawMode = 'OwnerDrawFixed'; $b.IntegralHeight = $false",
  "$b.BackColor = $listBack; $b.ForeColor = $fieldText",
  "$b.ItemHeight = $f.Font.Height + 18",
  "$flags = [System.Windows.Forms.TextFormatFlags]'Left, VerticalCenter, SingleLine, EndEllipsis, NoPrefix'",
  // One handler for both: the drop-down's rows and the list's look the same.
  "$draw = {",
  "  param($control, $e)",
  "  if ($e.Index -lt 0) { return }",
  "  $on = ($e.State -band [System.Windows.Forms.DrawItemState]::Selected) -ne 0",
  "  $back = $control.BackColor; $ink = $control.ForeColor",
  "  if ($on) { $back = $selection; $ink = $onSelection }",
  "  $brush = New-Object System.Drawing.SolidBrush($back)",
  "  $e.Graphics.FillRectangle($brush, $e.Bounds); $brush.Dispose()",
  "  $r = $e.Bounds; $r.Inflate(-8, 0)",
  "  $line = [string]$control.Items[$e.Index]",
  "  [System.Windows.Forms.TextRenderer]::DrawText($e.Graphics, $line, $control.Font, $r, $ink, $flags)",
  "}",
  "$c.Add_DrawItem($draw); $b.Add_DrawItem($draw)",
  "$show = {",
  "  $b.BeginUpdate(); $b.Items.Clear()",
  "  foreach ($d in $data.waves[$c.SelectedIndex].devices) { [void]$b.Items.Add([string]$d.label) }",
  "  $b.EndUpdate()",
  "  if ($b.Items.Count -gt 0) { $b.SelectedIndex = 0 }",
  "}",
  "foreach ($w in $data.waves) { [void]$c.Items.Add([string]$w.name) }",
  "$c.Add_SelectedIndexChanged($show)",
  // The next arrow key belongs to the devices, not to the wave again.
  "$c.Add_DropDownClosed({ [void]$b.Focus() })",
  "$no = New-Object System.Windows.Forms.Button",
  "$no.Text = $env:WAVE_DLG_CANCEL; $no.DialogResult = 'Cancel'; $no.SetBounds(24, 476, 210, 40)",
  "$ok = New-Object System.Windows.Forms.Button",
  "$ok.Text = $env:WAVE_DLG_TITLE; $ok.DialogResult = 'OK'; $ok.SetBounds(246, 476, 210, 40)",
  "foreach ($button in @($no, $ok)) {",
  "  $button.FlatStyle = 'Flat'; $button.UseMnemonic = $false; $button.UseVisualStyleBackColor = $false",
  "  $button.BackColor = $raised; $button.ForeColor = $text; $button.FlatAppearance.BorderColor = $border",
  "}",
  "$ok.BackColor = $fill; $ok.ForeColor = $onFill; $ok.FlatAppearance.BorderColor = $fill",
  "$b.TabIndex = 0; $c.TabIndex = 1; $no.TabIndex = 2; $ok.TabIndex = 3",
  "$f.Controls.AddRange(@($h, $l, $b, $no, $ok))",
  "if ($data.waves.Count -gt 1) {",
  "  $f.Controls.AddRange(@($n, $c)); $b.SetBounds(24, 156, 432, 304)",
  "} else { $b.SetBounds(24, 112, 432, 348) }",
  "$f.AcceptButton = $ok; $f.CancelButton = $no",
  "$b.Add_DoubleClick({ $f.DialogResult = 'OK' })",
  "$f.ResumeLayout($false); $f.PerformLayout()",
  "$c.SelectedIndex = 0",
  // A combo box that is not on the form raises no event worth relying on.
  "& $show",
  // Decoration: where it cannot be had, the title bar stays light.
  "if (-not $contrast) { try {",
  `  $dwm = Add-Type -PassThru -Namespace WaveMesh -Name Dwm -MemberDefinition '[DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);'`,
  "  $dark = 1; [void]$dwm::DwmSetWindowAttribute($f.Handle, 20, [ref]$dark, 4)",
  "} catch {} }",
  "$answer = $f.ShowDialog($owner)",
  "if ($answer -eq 'OK' -and $b.SelectedIndex -ge 0) {",
  "  $device = @($data.waves[$c.SelectedIndex].devices)[$b.SelectedIndex]",
  "  [Console]::Out.WriteLine('picked:' + $device.index)",
  "} else { [Console]::Out.WriteLine('cancelled') }",
  "$owner.Close()",
];

// Frames, not Auto Layout: the window has one size. AppKit counts from the
// bottom. The rows are NSBoxes because those take an NSColor; a layer would
// need a CGColor, which JavaScript for Automation does not carry reliably.
const MACOS_PICKER = `
ObjC.import("Cocoa");
function run() {
  const env = $.NSProcessInfo.processInfo.environment;
  const read = (name) => ObjC.unwrap(env.objectForKey(name));
  const data = JSON.parse(read("WAVE_DLG_DATA"));
  const several = data.waves.length > 1;
  const color = (name) => {
    const value = parseInt(data.colors[name].slice(1), 16);
    return $.NSColor.colorWithSRGBRedGreenBlueAlpha((value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255, 1);
  };
  const box = (frame, fill) => {
    const view = $.NSBox.alloc.initWithFrame(frame);
    view.boxType = 4;
    view.titlePosition = 0;
    view.borderWidth = 0;
    view.fillColor = color(fill);
    return view;
  };
  const label = (text, frame, font) => {
    const view = $.NSTextField.alloc.initWithFrame(frame);
    view.stringValue = $(text);
    view.editable = false;
    view.selectable = false;
    view.bezeled = false;
    view.drawsBackground = false;
    view.font = font;
    view.textColor = color("text");
    return view;
  };

  const ROW = 38;
  const WIDTH = 432;
  let wave = 0;
  let picked = null;
  let rows = {};
  const devices = () => data.waves[wave].devices;
  const app = $.NSApplication.sharedApplication;
  const table = $.NSTableView.alloc.initWithFrame($.NSMakeRect(0, 0, WIDTH, 300));
  const paint = () => {
    const selected = Number(table.selectedRow);
    for (const key of Object.keys(rows)) {
      const on = Number(key) === selected;
      rows[key].box.fillColor = color(on ? "selection" : "background");
      rows[key].text.textColor = color(on ? "onSelection" : "text");
    }
  };
  const showWave = () => {
    rows = {};
    table.reloadData;
    table.selectRowIndexesByExtendingSelection($.NSIndexSet.indexSetWithIndex(0), false);
    table.scrollRowToVisible(0);
    paint();
  };

  ObjC.registerSubclass({
    name: "WaveDevicePicker",
    superclass: "NSObject",
    methods: {
      "numberOfRowsInTableView:": { types: ["long", ["id"]], implementation: () => devices().length },
      "tableView:viewForTableColumn:row:": {
        types: ["id", ["id", "id", "long"]],
        implementation: (_table, _column, at) => {
          const row = Number(at);
          const view = box($.NSMakeRect(0, 0, WIDTH, ROW), "background");
          const text = label(devices()[row].label, $.NSMakeRect(12, 9, WIDTH - 24, 20), $.NSFont.systemFontOfSize(13));
          text.cell.lineBreakMode = 5;
          view.addSubview(text);
          view.addSubview(box($.NSMakeRect(0, 0, WIDTH, 1), "raised"));
          rows[row] = { box: view, text };
          const on = Number(table.selectedRow) === row;
          view.fillColor = color(on ? "selection" : "background");
          text.textColor = color(on ? "onSelection" : "text");
          return view;
        },
      },
      "tableViewSelectionDidChange:": { types: ["void", ["id"]], implementation: () => paint() },
      "waveChanged:": {
        types: ["void", ["id"]],
        implementation: (sender) => {
          wave = Number(sender.indexOfSelectedItem);
          showWave();
          window.makeFirstResponder(table);
        },
      },
      "send:": {
        types: ["void", ["id"]],
        implementation: () => {
          const row = Number(table.selectedRow);
          if (row < 0) return;
          picked = devices()[row].index;
          app.stopModal;
        },
      },
      "cancel:": { types: ["void", ["id"]], implementation: () => { app.stopModal; } },
      "windowWillClose:": { types: ["void", ["id"]], implementation: () => { app.stopModal; } },
    },
  });
  const target = $.WaveDevicePicker.alloc.init;

  app.setActivationPolicy(1);
  const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0, 0, 480, 540), 3, 2, false);
  window.releasedWhenClosed = false;
  window.title = $(read("WAVE_DLG_TITLE"));
  window.appearance = $.NSAppearance.appearanceNamed("NSAppearanceNameDarkAqua");
  window.backgroundColor = color("background");
  window.level = 3;
  window.delegate = target;
  const content = window.contentView;
  content.addSubview(label(read("WAVE_DLG_TITLE"), $.NSMakeRect(22, 484, 436, 32), $.NSFont.boldSystemFontOfSize(21)));
  content.addSubview(label(read("WAVE_DLG_BODY"), $.NSMakeRect(22, 440, 436, 36), $.NSFont.systemFontOfSize(13)));

  if (several) {
    content.addSubview(label("Wave", $.NSMakeRect(22, 403, 50, 20), $.NSFont.systemFontOfSize(13)));
    const popup = $.NSPopUpButton.alloc.initWithFramePullsDown($.NSMakeRect(76, 398, 382, 28), false);
    for (const entry of data.waves) popup.addItemWithTitle($(entry.name));
    popup.target = target;
    popup.action = "waveChanged:";
    content.addSubview(popup);
  }

  const column = $.NSTableColumn.alloc.initWithIdentifier($("device"));
  column.width = WIDTH;
  table.addTableColumn(column);
  table.headerView = $();
  table.rowHeight = ROW;
  table.intercellSpacing = $.NSMakeSize(0, 0);
  table.backgroundColor = color("background");
  table.selectionHighlightStyle = -1;
  table.allowsEmptySelection = false;
  // From macOS 11, where the default style insets every row.
  if (table.respondsToSelector("setStyle:")) table.style = 4;
  table.dataSource = target;
  table.delegate = target;
  table.target = target;
  table.doubleAction = "send:";
  const scroll = $.NSScrollView.alloc.initWithFrame($.NSMakeRect(24, 80, WIDTH, several ? 304 : 346));
  scroll.hasVerticalScroller = true;
  scroll.autohidesScrollers = true;
  scroll.drawsBackground = false;
  scroll.documentView = table;
  content.addSubview(scroll);

  const button = (text, x, action, key) => {
    const view = $.NSButton.alloc.initWithFrame($.NSMakeRect(x, 24, 212, 32));
    view.title = $(text);
    view.bezelStyle = 1;
    view.target = target;
    view.action = action;
    view.keyEquivalent = $(key);
    content.addSubview(view);
    return view;
  };
  button(read("WAVE_DLG_CANCEL"), 22, "cancel:", "\\u001b");
  button(read("WAVE_DLG_TITLE"), 246, "send:", "\\r").bezelColor = color("actionFill");

  showWave();
  window.center;
  app.activateIgnoringOtherApps(true);
  window.makeKeyAndOrderFront($());
  window.makeFirstResponder(table);
  app.runModalForWindow(window);
  return picked === null ? "cancelled" : "picked:" + picked;
}
`;
