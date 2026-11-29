import { expect, test } from "bun:test";
import { ProfileStatus } from "@wave/ipc";
import { diagnosticView, summarizeEvents } from "../src/diagnostics-view.ts";

const map = (version: number, ms = 190) =>
  `netmap v${version}: 14 peer(s), 0 changed, 0 removed (applied in ${ms}ms)`;
test("routine updates collapse without swallowing changes or errors between them", () => {
  const change = "netmap v3: 14 peer(s), 1 changed, 0 removed (applied in 199ms)";
  const events = [map(1), map(2, 188), "connection refused", change, map(4)];
  const summary = summarizeEvents(events);
  expect(summary).toHaveLength(4);
  expect(summary[0]).toContain("2 network map updates");
  expect(summary[0]).toContain("188 ms");
  expect(summary[1]).toBe("connection refused");
  expect(summary[2]).toBe(change);
  expect(events).toHaveLength(5);
});

test("duplicates must be adjacent; unknown formats and changed peer counts survive", () => {
  expect(summarizeEvents(["error", "error", "ready", "error"])).toEqual([
    "2 consecutive occurrences: error",
    "ready",
    "error",
  ]);
  expect(
    summarizeEvents([map(1), map(2).replace("14 peer", "15 peer"), "netmap: unknown format"]),
  ).toHaveLength(3);
  expect(summarizeEvents([])).toEqual([]);
});

const profile = ProfileStatus.parse({
  id: "one",
  controlUrl: "https://control.example",
  state: "up",
  events: [map(1), map(2)],
  peers: ["relay", "idle", null].map((via, i) => ({
    hostname: `device-${i}`,
    dnsName: `device-${i}.example`,
    ipv4: `10.64.0.${i}`,
    ipv6: "",
    via,
  })),
});

test("diagnostics distinguish idle and unconfirmed paths and export unmodified source events", () => {
  const view = diagnosticView(profile, { unavailable: false, receivedAt: 0, version: "1.0.0" });
  expect(view.rows[2]?.[1]).toBe("0 direct · 1 via relay · 1 without traffic · 1 unconfirmed");
  expect(view.rows[4]?.[1]).not.toBe("Not available"); // Epoch zero is a valid receipt time.
  expect(view.report).toContain(profile.events.join("\n"));
  expect(view.report).not.toContain("2 network map updates");
  expect(view.report).toContain("Individual events have no timestamps");
});

test("disconnected IPC and stale tunnel measurements never produce current path claims", () => {
  const offline = diagnosticView(profile, { unavailable: true, receivedAt: null });
  expect(offline.rows[1]?.[1]).toBe("Reachability unknown");
  expect(offline.rows[2]?.[1]).toBe("Reachability unknown");
  const stale = diagnosticView(
    { ...profile, wireguardUpdatedAt: 0 },
    { unavailable: false, receivedAt: 20_000, now: 20_000 },
  );
  expect(stale.rows[2]?.[1]).toBe("WireGuard measurements are out of date");
  const empty = diagnosticView(undefined, { unavailable: true, receivedAt: null });
  expect(empty.report).toContain("No events available");
  expect(empty.rows[1]?.[1]).not.toBe("Connected");
});
