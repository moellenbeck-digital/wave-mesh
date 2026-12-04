import { expect, test } from "bun:test";
import { profileStatusFromSnapshot, Request } from "../src/protocol.ts";

/** @t183 `login` names the wave the approval page should preselect. */

test("@t183 login takes an optional waveId", () => {
  const withWave = Request.parse({
    command: "login",
    controlUrl: "http://c.example",
    newWave: true,
    waveId: "w_abc",
  });
  expect(withWave).toMatchObject({ command: "login", waveId: "w_abc" });

  const without = Request.parse({ command: "login", controlUrl: "http://c.example" });
  expect(without).toEqual({ command: "login", controlUrl: "http://c.example" });
});

test("@t183 a waveId that is not a string is refused", () => {
  expect(Request.safeParse({ command: "login", controlUrl: "http://c.example", waveId: 7 }).success).toBe(
    false,
  );
});

test("@t183 the status carries the wave only when there is one", () => {
  const base = { controlUrl: "http://c.example", state: "waiting-for-approval" as const };
  expect(profileStatusFromSnapshot(undefined, { ...base, waveId: "w_abc" }).waveId).toBe("w_abc");
  expect(profileStatusFromSnapshot(undefined, base).waveId).toBeUndefined();
});
