import { describe, expect, test } from "bun:test";
import { openCommand, webUrl } from "../src/open-url.ts";

/**
 * The links the tray opens come from the control server and the netmap, and
 * the first of them is opened without a click.
 */

describe("what counts as a link", () => {
  test("a web address, in the parser's own spelling", () => {
    expect(webUrl("https://wave.example.com/machine/authorize?request=r_1")).toBe(
      "https://wave.example.com/machine/authorize?request=r_1",
    );
    expect(webUrl("http://127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080/x");
    expect(webUrl('https://x.example/a b"c')).toBe("https://x.example/a%20b%22c");
  });

  test("nothing else: no other scheme, no credentials, no junk", () => {
    for (const target of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "ms-msdt:/id PCWDiagnostic",
      "\\\\attacker\\share\\x.exe",
      "C:\\Windows\\System32\\calc.exe",
      "calc.exe",
      "https://user:secret@wave.example.com/",
      "",
      "not a url",
    ]) {
      expect(webUrl(target)).toBeNull();
      expect(openCommand(target, "win32")).toBeNull();
      expect(openCommand(target, "linux")).toBeNull();
      expect(openCommand(target, "darwin")).toBeNull();
    }
  });
});

describe("the command that opens it", () => {
  const hostile = "https://x.example/?a&calc.exe&%COMSPEC%";

  test("on Windows no shell reads the link a second time", () => {
    const command = openCommand(hostile, "win32", { SystemRoot: "C:\\Windows" });
    expect(command).toEqual(["C:\\Windows\\System32\\rundll32.exe", "url.dll,FileProtocolHandler", hostile]);
    expect(command?.join(" ")).not.toContain("cmd");
  });

  test("elsewhere the link is one argument to the system's opener", () => {
    expect(openCommand(hostile, "darwin")).toEqual(["/usr/bin/open", hostile]);
    expect(openCommand(hostile, "linux")).toEqual(["xdg-open", hostile]);
  });
});
