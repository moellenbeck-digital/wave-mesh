import { posix } from "node:path";

/**
 * "Send with wave" in the file manager (#230): one entry in the context menu
 * of a file that runs `wave send -- <files>`, which asks where to send it.
 *
 * The same shape as the rest of the install: what lands on disk is built by
 * pure functions, so it can be read and tested without a Finder, a Windows
 * Explorer or a Dolphin. None of them has been *run* here -- the file-manager
 * side of this ticket is accepted by a person on each system.
 *
 * - Linux: per-user files for the file managers that have a file-based menu:
 *   Dolphin (KDE service menu), Nautilus and Caja (scripts), Nemo (action).
 *   Thunar keeps all its custom actions in one XML file the user edits by
 *   hand; merging into it is not something an installer should do, so it is
 *   left out, and the note says so.
 * - macOS: a Finder Quick Action (an Automator workflow in ~/Library/Services).
 * - Windows: the context menu verb of every file, for all users, in the
 *   registry -- through `wave-tray.exe`, the copy that opens no console.
 */

export const MENU_LABEL = "Send with wave";
export const MENU_LABEL_DE = "Mit wave senden";

export interface FileManagerPlan {
  files: Array<{ path: string; content: string; mode?: number }>;
  commands: string[][];
  /** What `uninstall` runs; files in `files` are removed by the caller. */
  removal: string[][];
  notes: string[];
}

const empty = (): FileManagerPlan => ({ files: [], commands: [], removal: [], notes: [] });

/** One argument for a .desktop `Exec`: double quotes, and the characters the spec escapes. */
const desktopArg = (value: string): string =>
  `"${value.replace(/[\\"`$]/g, (c) => `\\${c}`).replace(/%/g, "%%")}"`;

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export function dolphinServiceMenu(binary: string): string {
  return `[Desktop Entry]
Type=Service
ServiceTypes=KonqPopupMenu/Plugin
MimeType=all/allfiles;
Actions=waveSend;
X-KDE-Priority=TopLevel
X-KDE-StartupNotify=false

[Desktop Action waveSend]
Name=${MENU_LABEL}
Name[de]=${MENU_LABEL_DE}
Icon=network-wired
Exec=${desktopArg(binary)} send -- %F
`;
}

export function nemoAction(binary: string): string {
  return `[Nemo Action]
Name=${MENU_LABEL}
Name[de]=${MENU_LABEL_DE}
Comment=Send the selected files to another device in your wave
Exec=${desktopArg(binary)} send -- %F
Icon-Name=network-wired
Selection=NotNone
Extensions=any;
Quote=double
`;
}

/**
 * Nautilus and Caja hand the selection to a script as newline-separated paths
 * in an environment variable, not as arguments.
 */
export function fileManagerScript(binary: string, variable: string): string {
  return `#!/bin/sh
# ${MENU_LABEL}: asks which device of your waves should get the selected files.
[ -n "$${variable}" ] || exit 0
set --
while IFS= read -r file; do
  [ -n "$file" ] && set -- "$@" "$file"
done <<EOF_FILES
$${variable}
EOF_FILES
[ "$#" -gt 0 ] || exit 0
exec ${shellQuote(binary)} send -- "$@"
`;
}

/** The workflow of a Quick Action: Finder passes the selection as arguments to a shell script. */
export function finderWorkflowInfo(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSBackgroundColorName</key>
			<string>background</string>
			<key>NSIconName</key>
			<string>NSActionTemplate</string>
			<key>NSMenuItem</key>
			<dict>
				<key>default</key>
				<string>${MENU_LABEL}</string>
			</dict>
			<key>NSMessage</key>
			<string>runWorkflowAsService</string>
			<key>NSRequiredContext</key>
			<dict>
				<key>NSApplicationIdentifier</key>
				<string>com.apple.finder</string>
			</dict>
			<key>NSSendFileTypes</key>
			<array>
				<string>public.item</string>
			</array>
		</dict>
	</array>
</dict>
</plist>
`;
}

const xml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function finderWorkflowDocument(binary: string): string {
  const script = `exec ${shellQuote(binary)} send -- "$@"`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key>
	<string>523</string>
	<key>AMApplicationVersion</key>
	<string>2.10</string>
	<key>AMDocumentVersion</key>
	<string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Optional</key>
					<true/>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>AMActionVersion</key>
				<string>2.0.3</string>
				<key>AMApplication</key>
				<array>
					<string>Automator</string>
				</array>
				<key>AMParameterProperties</key>
				<dict>
					<key>COMMAND_STRING</key>
					<dict/>
					<key>CheckedForUserDefaultShell</key>
					<dict/>
					<key>inputMethod</key>
					<dict/>
					<key>shell</key>
					<dict/>
					<key>source</key>
					<dict/>
				</dict>
				<key>AMProvides</key>
				<dict>
					<key>Container</key>
					<string>List</string>
					<key>Types</key>
					<array>
						<string>com.apple.cocoa.string</string>
					</array>
				</dict>
				<key>ActionBundlePath</key>
				<string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key>
				<string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key>
					<string>${xml(script)}</string>
					<key>CheckedForUserDefaultShell</key>
					<true/>
					<key>inputMethod</key>
					<integer>1</integer>
					<key>shell</key>
					<string>/bin/sh</string>
					<key>source</key>
					<string></string>
				</dict>
				<key>BundleIdentifier</key>
				<string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key>
				<string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key>
				<false/>
				<key>CanShowWhenRun</key>
				<true/>
				<key>Category</key>
				<array>
					<string>AMCategoryUtilities</string>
				</array>
				<key>Class Name</key>
				<string>RunShellScriptAction</string>
				<key>InputUUID</key>
				<string>3E2A8E5C-7B0D-4C0F-9A55-0B1B6E6A1A01</string>
				<key>Keywords</key>
				<array>
					<string>Shell</string>
					<string>Script</string>
				</array>
				<key>OutputUUID</key>
				<string>8F0D3B44-52A1-4E8B-8F55-3F1C8E5C2B02</string>
				<key>UUID</key>
				<string>B7C4E2A1-9D3F-4A66-8E21-6C5D0F7A3C03</string>
				<key>UnlocalizedApplications</key>
				<array>
					<string>Automator</string>
				</array>
				<key>arguments</key>
				<dict/>
				<key>isViewVisible</key>
				<integer>1</integer>
				<key>location</key>
				<string>309.000000:253.000000</string>
				<key>nibPath</key>
				<string>/System/Library/Automator/Run Shell Script.action/Contents/Resources/Base.lproj/main.nib</string>
			</dict>
			<key>isViewVisible</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>connectors</key>
	<dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key>
		<dict/>
		<key>applicationPaths</key>
		<array/>
		<key>inputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>outputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>presentationMode</key>
		<integer>15</integer>
		<key>processesInput</key>
		<integer>0</integer>
		<key>serviceInputTypeIdentifier</key>
		<string>com.apple.Automator.fileSystemObject</string>
		<key>serviceOutputTypeIdentifier</key>
		<string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key>
		<integer>0</integer>
		<key>systemImageName</key>
		<string>NSActionTemplate</string>
		<key>useAutomaticInputType</key>
		<integer>0</integer>
		<key>workflowTypeIdentifier</key>
		<string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
`;
}

export const WINDOWS_VERB_KEY = "HKLM\\Software\\Classes\\*\\shell\\wave.send";

/** The registry commands for the Explorer entry. `command` is what runs; `%1` is the file. */
export function windowsVerb(runner: string): { add: string[][]; remove: string[][] } {
  const command = `"${runner}" send -- "%1"`;
  return {
    add: [
      ["reg.exe", "add", WINDOWS_VERB_KEY, "/ve", "/d", MENU_LABEL, "/f"],
      ["reg.exe", "add", WINDOWS_VERB_KEY, "/v", "MUIVerb", "/d", MENU_LABEL, "/f"],
      ["reg.exe", "add", WINDOWS_VERB_KEY, "/v", "Icon", "/d", runner, "/f"],
      ["reg.exe", "add", `${WINDOWS_VERB_KEY}\\command`, "/ve", "/d", command, "/f"],
    ],
    remove: [["reg.exe", "delete", WINDOWS_VERB_KEY, "/f"]],
  };
}

export interface FileManagerOptions {
  platform: NodeJS.Platform;
  binary: string;
  /** The person's home directory; none where the install knows no account. */
  home?: string;
  /** Windows: the console-less copy, when the install writes it. */
  windowsRunner?: string;
}

/** What to put where so that files can be sent from the file manager. */
export function planFileManager(options: FileManagerOptions): FileManagerPlan {
  const plan = empty();
  const { platform, binary, home } = options;

  if (platform === "linux" && home) {
    const share = posix.join(home, ".local/share");
    plan.files.push(
      {
        path: posix.join(share, "kio/servicemenus/wave-send.desktop"),
        content: dolphinServiceMenu(binary),
        mode: 0o755,
      },
      {
        path: posix.join(share, "nemo/actions/wave-send.nemo_action"),
        content: nemoAction(binary),
        mode: 0o644,
      },
      {
        path: posix.join(share, "nautilus/scripts", MENU_LABEL),
        content: fileManagerScript(binary, "NAUTILUS_SCRIPT_SELECTED_FILE_PATHS"),
        mode: 0o755,
      },
      {
        path: posix.join(home, ".config/caja/scripts", MENU_LABEL),
        content: fileManagerScript(binary, "CAJA_SCRIPT_SELECTED_FILE_PATHS"),
        mode: 0o755,
      },
    );
    plan.notes.push(
      `"${MENU_LABEL}" is in the context menu of Dolphin, Nautilus (under Scripts), Nemo and Caja. ` +
        "Thunar keeps its custom actions in one file of yours; add one with the command: wave send -- %F",
    );
  }

  if (platform === "darwin" && home) {
    const bundle = posix.join(home, "Library/Services", `${MENU_LABEL}.workflow`, "Contents");
    plan.files.push(
      { path: posix.join(bundle, "Info.plist"), content: finderWorkflowInfo(), mode: 0o644 },
      { path: posix.join(bundle, "document.wflow"), content: finderWorkflowDocument(binary), mode: 0o644 },
    );
    plan.notes.push(
      `"${MENU_LABEL}" is a Quick Action in the Finder's context menu. If it is missing, switch it on under ` +
        "System Settings > Keyboard > Keyboard Shortcuts > Services > Files and Folders.",
    );
  }

  if (platform === "win32") {
    const verb = windowsVerb(options.windowsRunner ?? binary);
    plan.commands.push(...verb.add);
    plan.removal.push(...verb.remove);
    plan.notes.push(
      `"${MENU_LABEL}" is in the Explorer context menu of a file (in "Show more options" on Windows 11). ` +
        "With several files selected Explorer starts it once per file.",
    );
  }
  return plan;
}
