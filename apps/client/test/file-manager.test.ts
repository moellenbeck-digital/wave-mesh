import { describe, expect, test } from "bun:test";
import {
  dolphinServiceMenu,
  fileManagerScript,
  finderWorkflowDocument,
  finderWorkflowInfo,
  nemoAction,
  planFileManager,
  windowsVerb,
} from "../src/file-manager.ts";
import { planInstall } from "../src/install.ts";

/**
 * "Send with wave" in the file manager (#230). What is written is checked as
 * text -- none of these file managers runs here; a person accepts it on each.
 */

describe("Linux", () => {
  const binary = "/usr/local/bin/wave";
  const home = "/home/robin";

  test("Dolphin, Nemo, Nautilus and Caja each get an entry that runs `wave send -- <files>`", () => {
    const plan = planFileManager({ platform: "linux", binary, home });
    expect(plan.files.map((file) => file.path)).toEqual([
      "/home/robin/.local/share/kio/servicemenus/wave-send.desktop",
      "/home/robin/.local/share/nemo/actions/wave-send.nemo_action",
      "/home/robin/.local/share/nautilus/scripts/Send with wave",
      "/home/robin/.config/caja/scripts/Send with wave",
    ]);
    expect(dolphinServiceMenu(binary)).toContain('Exec="/usr/local/bin/wave" send -- %F');
    expect(nemoAction(binary)).toContain('Exec="/usr/local/bin/wave" send -- %F');
    expect(dolphinServiceMenu(binary)).toContain("Name[de]=Mit wave senden");
  });

  test("Dolphin only shows a service menu that is executable; the scripts must be too", () => {
    const plan = planFileManager({ platform: "linux", binary, home });
    const mode = (name: string) => plan.files.find((file) => file.path.includes(name))?.mode;
    expect(mode("wave-send.desktop")).toBe(0o755);
    expect(mode("nautilus")).toBe(0o755);
    expect(mode("caja")).toBe(0o755);
    expect(mode("nemo")).toBe(0o644);
  });

  test("the script reads the selection from the file manager's variable, one path per line", () => {
    const script = fileManagerScript(binary, "NAUTILUS_SCRIPT_SELECTED_FILE_PATHS");
    expect(script).toContain("$NAUTILUS_SCRIPT_SELECTED_FILE_PATHS");
    expect(script).toContain(`exec '/usr/local/bin/wave' send -- "$@"`);
    // Run it for real with a selection of awkward names.
    const run = Bun.spawnSync(
      ["sh", "-c", script.replace("exec '/usr/local/bin/wave'", "exec printf '[%s]'")],
      {
        env: { ...process.env, NAUTILUS_SCRIPT_SELECTED_FILE_PATHS: '/tmp/a b.txt\n/tmp/it\'s "x".pdf\n' },
      },
    );
    expect(run.stdout.toString()).toBe('[send][--][/tmp/a b.txt][/tmp/it\'s "x".pdf]');
  });

  test("a path with a quote does not break out of the script or the Exec line", () => {
    const hostile = '/opt/we\'ird "dir"/wave';
    expect(fileManagerScript(hostile, "V")).toContain(`exec '/opt/we'\\''ird "dir"/wave' send`);
    expect(dolphinServiceMenu(hostile)).toContain('Exec="/opt/we\'ird \\"dir\\"/wave" send -- %F');
  });

  test("nothing without a home to put it in", () => {
    expect(planFileManager({ platform: "linux", binary })).toMatchObject({ files: [], commands: [] });
  });
});

describe("macOS", () => {
  test("a Quick Action for the Finder that runs `wave send -- <files>`", () => {
    const plan = planFileManager({ platform: "darwin", binary: "/usr/local/bin/wave", home: "/Users/robin" });
    expect(plan.files.map((file) => file.path)).toEqual([
      "/Users/robin/Library/Services/Send with wave.workflow/Contents/Info.plist",
      "/Users/robin/Library/Services/Send with wave.workflow/Contents/document.wflow",
    ]);
    const info = finderWorkflowInfo();
    expect(info).toContain("<string>com.apple.finder</string>");
    expect(info).toContain("<string>Send with wave</string>");
    expect(info).toContain("runWorkflowAsService");
    const document = finderWorkflowDocument("/usr/local/bin/wave");
    expect(document).toContain(
      `exec &apos;/usr/local/bin/wave&apos; send -- "$@"`.replace("&apos;", "'").replace("&apos;", "'"),
    );
    expect(document).toContain("com.apple.Automator.servicesMenu");
    expect(document).toContain("<integer>1</integer>"); // the selection comes in as arguments
  });

  test("a binary path with markup in it stays text", () => {
    expect(finderWorkflowDocument("/a&b/<wave>")).toContain("/a&amp;b/&lt;wave&gt;");
  });
});

describe("Windows", () => {
  test("a verb on every file for all users, through the console-less copy", () => {
    const { add, remove } = windowsVerb("C:\\Program Files\\wave\\wave-tray.exe");
    const joined = add.map((command) => command.join(" "));
    expect(joined[0]).toContain("HKLM\\Software\\Classes\\*\\shell\\wave.send /ve /d Send with wave");
    expect(add.at(-1)).toEqual([
      "reg.exe",
      "add",
      "HKLM\\Software\\Classes\\*\\shell\\wave.send\\command",
      "/ve",
      "/d",
      '"C:\\Program Files\\wave\\wave-tray.exe" send -- "%1"',
      "/f",
    ]);
    expect(remove).toEqual([["reg.exe", "delete", "HKLM\\Software\\Classes\\*\\shell\\wave.send", "/f"]]);
  });
});

describe("in the install", () => {
  test("Linux with a tray writes the entries and hands the person's directories back", () => {
    const plan = planInstall({
      platform: "linux",
      binaryPath: "/usr/local/bin/wave",
      user: "robin",
      userHome: "/home/robin",
      userId: 1000,
      passwdPath: "/nonexistent",
      groupPath: "/nonexistent",
    });
    const paths = plan.files.map((file) => file.path);
    expect(paths).toContain("/home/robin/.local/share/kio/servicemenus/wave-send.desktop");
    const chowned = (plan.optional ?? [])
      .filter((command) => command[0] === "chown")
      .map((command) => command.at(-1));
    expect(chowned).toContain("/home/robin/.local/share/kio");
    expect(chowned).toContain("/home/robin/.local/share/kio/servicemenus/wave-send.desktop");
    // Down from the home directory -- which may have been made by root if it
    // was missing -- but never the home directory itself.
    expect(chowned).toContain("/home/robin/.local/share");
    expect(chowned).not.toContain("/home/robin");
  });

  test("--no-tray leaves the file manager alone too", () => {
    const plan = planInstall({
      platform: "linux",
      binaryPath: "/usr/local/bin/wave",
      user: "robin",
      userHome: "/home/robin",
      noTray: true,
    });
    expect(plan.files.map((file) => file.path).join("\n")).not.toContain("wave-send");
  });

  test("Windows registers the verb for wave-tray.exe, and says so where the install can fail", () => {
    const plan = planInstall({
      platform: "win32",
      binaryPath: "C:\\Program Files\\wave\\wave.exe",
      user: "robin",
    });
    const registry = (plan.optional ?? []).filter((command) => command[0] === "reg.exe");
    expect(registry.length).toBe(4);
    expect(registry.at(-1)?.at(-2)).toBe('"C:\\Program Files\\wave\\wave-tray.exe" send -- "%1"');
  });
});
