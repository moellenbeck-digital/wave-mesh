import { homedir } from "node:os";
import { MACOS_ENV_HANDLER } from "./prompt.ts";

/**
 * The two questions of "Send file…" -- which file, and to whom -- as the
 * dialogs each platform has without installing anything:
 *
 * - macOS: `choose file` through osascript, the device in a window of our own
 *   (device-picker.ts), or `choose from list` should that not open.
 * - Linux: zenity, or kdialog where that is what the desktop has.
 * - Windows: an OpenFileDialog through PowerShell, the device likewise, or a
 *   small list form.
 *
 * Every dialog is a child process of its own, never the FFI of the tray: a
 * modal dialog on the thread that pumps the icon would freeze the icon for as
 * long as it stands. Text and the list of devices go in through the
 * environment, never spliced into a script -- device names come from other
 * people's machines. Builders and parsers are pure; only `runDialogs` spawns.
 */
export interface DialogCommand {
  argv: string[];
  env: Record<string, string>;
}

/** One wave of the device question: its name, and which of the labels are in it. */
export interface TargetWave {
  name: string;
  /** Per device its index into the labels, and what to call it once the wave is known. */
  devices: { index: number; label: string }[];
}

export interface FileDialogs {
  /** The files the person chose; empty when they cancelled. */
  pickFiles(title: string): Promise<string[]>;
  /**
   * The index of the chosen label, or null when they cancelled. A dialog that
   * can ask for the wave first uses `waves`; the child-process ones only know a
   * flat list and show the labels, which name the wave themselves.
   */
  pickTarget(title: string, body: string, labels: string[], waves: TargetWave[]): Promise<number | null>;
}

/** Looks a program up on the PATH, null if it is not there. */
export type Which = (program: string) => string | null;

/**
 * Labels that differ from one another: two devices of one name in two waves
 * would otherwise be one entry, and the answer is read back by its text.
 */
export function uniqueLabels(labels: string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return n === 1 ? label : `${label} (${n})`;
  });
}

const NEWLINE_SPLIT = /\r?\n/;

/** One path per line; blank lines are nothing. */
export const parsePickedFiles = (stdout: string): string[] =>
  stdout
    .split(NEWLINE_SPLIT)
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The label the dialog printed, as an index into the labels it was shown; "false" is osascript's cancel. */
export function parsePickedTarget(stdout: string, labels: string[]): number | null {
  const answer = stdout.replace(/\r?\n$/, "").trim();
  if (answer === "" || answer === "false") return null;
  const index = labels.indexOf(answer);
  return index < 0 ? null : index;
}

const PICK_FILES_MACOS = [
  'set picked to choose file with prompt (env("WAVE_DLG_TITLE")) with multiple selections allowed',
  'set out to ""',
  "repeat with f in picked",
  "set out to out & POSIX path of f & linefeed",
  "end repeat",
  "return out",
];

const PICK_TARGET_MACOS = [
  'set choices to paragraphs of (env("WAVE_DLG_ITEMS"))',
  'set picked to choose from list choices with title (env("WAVE_DLG_TITLE")) with prompt (env("WAVE_DLG_BODY")) without multiple selections allowed',
  'if picked is false then return ""',
  "return item 1 of picked",
];

const osascript = (lines: string[]): string[] => [
  "osascript",
  ...MACOS_ENV_HANDLER.flatMap((line) => ["-e", line]),
  ...lines.flatMap((line) => ["-e", line]),
];

export const POWERSHELL = (script: string[]): string[] => [
  "powershell.exe",
  "-NoProfile",
  "-NonInteractive",
  "-WindowStyle",
  "Hidden",
  "-Command",
  script.join("\n"),
];

// The process starts hidden, and a dialog of a hidden process opens behind
// everything; an owner form with TopMost brings it to the front.
export const WINDOWS_OWNER = [
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
  "$owner = New-Object System.Windows.Forms.Form",
  "$owner.TopMost = $true; $owner.ShowInTaskbar = $false",
  "$owner.StartPosition = 'Manual'; $owner.Location = New-Object System.Drawing.Point(-32000, -32000)",
  "$owner.Show()",
];

const PICK_FILES_WINDOWS = [
  ...WINDOWS_OWNER,
  "$d = New-Object System.Windows.Forms.OpenFileDialog",
  "$d.Title = $env:WAVE_DLG_TITLE; $d.Multiselect = $true; $d.CheckFileExists = $true",
  "if ($d.ShowDialog($owner) -eq 'OK') { $d.FileNames | ForEach-Object { [Console]::Out.WriteLine($_) } }",
  "$owner.Close()",
];

const PICK_TARGET_WINDOWS = [
  ...WINDOWS_OWNER,
  "$f = New-Object System.Windows.Forms.Form",
  "$f.Text = $env:WAVE_DLG_TITLE; $f.TopMost = $true; $f.StartPosition = 'CenterScreen'",
  "$f.FormBorderStyle = 'FixedDialog'; $f.MaximizeBox = $false; $f.MinimizeBox = $false",
  "$f.ClientSize = New-Object System.Drawing.Size(420, 300)",
  "$l = New-Object System.Windows.Forms.Label",
  "$l.Text = $env:WAVE_DLG_BODY; $l.SetBounds(12, 12, 396, 36)",
  "$b = New-Object System.Windows.Forms.ListBox",
  "$b.SetBounds(12, 52, 396, 190)",
  'foreach ($i in ($env:WAVE_DLG_ITEMS -split "`n")) { if ($i) { [void]$b.Items.Add($i) } }',
  "if ($b.Items.Count -gt 0) { $b.SelectedIndex = 0 }",
  "$ok = New-Object System.Windows.Forms.Button",
  "$ok.Text = 'OK'; $ok.DialogResult = 'OK'; $ok.SetBounds(228, 256, 84, 28)",
  "$no = New-Object System.Windows.Forms.Button",
  "$no.Text = $env:WAVE_DLG_CANCEL; $no.DialogResult = 'Cancel'; $no.SetBounds(324, 256, 84, 28)",
  "$f.Controls.AddRange(@($l, $b, $ok, $no)); $f.AcceptButton = $ok; $f.CancelButton = $no",
  "$b.Add_DoubleClick({ $f.DialogResult = 'OK'; $f.Close() })",
  "if ($f.ShowDialog($owner) -eq 'OK' -and $b.SelectedItem) { [Console]::Out.WriteLine($b.SelectedItem) }",
  "$owner.Close()",
];

export function pickFilesCommand(
  platform: NodeJS.Platform,
  title: string,
  which: Which,
  home: string = homedir(),
): DialogCommand | null {
  const env = { WAVE_DLG_TITLE: title };
  if (platform === "darwin") return { argv: osascript(PICK_FILES_MACOS), env };
  if (platform === "win32") return { argv: POWERSHELL(PICK_FILES_WINDOWS), env };
  if (which("zenity")) {
    return {
      argv: ["zenity", "--file-selection", "--multiple", "--separator=\n", "--title", title],
      env: {},
    };
  }
  if (which("kdialog")) {
    return {
      argv: ["kdialog", "--getopenfilename", home, "--multiple", "--separate-output", "--title", title],
      env: {},
    };
  }
  return null;
}

export function pickTargetCommand(
  platform: NodeJS.Platform,
  title: string,
  body: string,
  labels: string[],
  cancel: string,
  which: Which,
): DialogCommand | null {
  const env = {
    WAVE_DLG_TITLE: title,
    WAVE_DLG_BODY: body,
    WAVE_DLG_ITEMS: labels.join("\n"),
    WAVE_DLG_CANCEL: cancel,
  };
  if (platform === "darwin") return { argv: osascript(PICK_TARGET_MACOS), env };
  if (platform === "win32") return { argv: POWERSHELL(PICK_TARGET_WINDOWS), env };
  if (which("zenity")) {
    return {
      argv: [
        "zenity",
        "--list",
        "--title",
        title,
        "--text",
        body,
        "--column",
        title,
        "--hide-header",
        ...labels,
      ],
      env: {},
    };
  }
  if (which("kdialog")) {
    return {
      argv: ["kdialog", "--title", title, "--menu", body, ...labels.flatMap((label) => [label, label])],
      env: {},
    };
  }
  return null;
}

/** Runs one dialog and returns what it printed; a cancelled or failed one printed nothing. */
async function run(command: DialogCommand): Promise<string> {
  try {
    const proc = Bun.spawn(command.argv, {
      stdout: "pipe",
      stderr: "ignore",
      windowsHide: true,
      env: { ...process.env, ...command.env },
    });
    const [stdout] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return stdout;
  } catch (error) {
    console.error(`could not show a dialog: ${error instanceof Error ? error.message : error}`);
    return "";
  }
}

export function createFileDialogs(
  platform: NodeJS.Platform = process.platform,
  which: Which = (program) => Bun.which(program),
  cancel = "Cancel",
): FileDialogs | null {
  // Linux with neither zenity nor kdialog has nothing to draw with.
  if (platform === "linux" && !which("zenity") && !which("kdialog")) return null;
  return {
    async pickFiles(title) {
      const command = pickFilesCommand(platform, title, which);
      return command ? parsePickedFiles(await run(command)) : [];
    },
    async pickTarget(title, body, labels, waves) {
      // Loaded here: device-picker.ts builds on the pieces of this module.
      const { devicePickerCommand, parseDevicePick } = await import("./device-picker.ts");
      const picker = devicePickerCommand(platform, title, body, waves, cancel);
      if (picker) {
        const picked = parseDevicePick(await run(picker));
        if (picked !== undefined) return picked;
        console.error("the device window did not open; asking with the plain list");
      }
      const shown = uniqueLabels(labels);
      const command = pickTargetCommand(platform, title, body, shown, cancel, which);
      return command ? parsePickedTarget(await run(command), shown) : null;
    },
  };
}
