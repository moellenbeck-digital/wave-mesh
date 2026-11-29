import { expect, test } from "bun:test";
import { ProfileStatus, Status } from "@wave/ipc";
import { directoryRows } from "../src/management-view.ts";
import { menuFor } from "../src/view.ts";

const profile = ProfileStatus.parse({
  id: "wave-one",
  controlUrl: "https://control.example",
  state: "up",
  peers: [
    {
      hostname: "Cluster",
      dnsName: "cluster.team.example",
      ipv4: "10.64.0.2",
      ipv6: "",
      via: "relay",
      services: [
        {
          name: "Dashboard",
          dnsName: "dash.team.example",
          ipv4: "10.64.0.3",
          url: "https://dash.team.example:8443/path",
        },
      ],
    },
    { hostname: "Laptop", dnsName: "laptop.team.example", ipv4: "10.64.0.4", ipv6: "", via: "idle" },
  ],
});

test("directory searches hosts and service URLs and preserves exact server-provided addresses", () => {
  const rows = directoryRows(profile, "services", "cluster", new Set());
  expect(rows).toHaveLength(1);
  expect(rows[0]?.url).toBe("https://dash.team.example:8443/path");
  expect(rows[0]?.copy).toBe(rows[0]?.url);
  expect(rows[0]?.status).toBe("Via relay");
  expect(directoryRows(profile, "services", "absent", new Set())).toHaveLength(0);
  expect(directoryRows(profile, "services", "8443", new Set())).toHaveLength(1);
});

test("only populated devices expand; search reveals a matching service without changing expansion state", () => {
  const expanded = new Set<string>();
  const rows = directoryRows(profile, "devices", "", expanded);
  expect(rows).toHaveLength(2);
  expect(rows[0]?.deviceKey).toBe("wave-one/10.64.0.2");
  expect(rows[1]?.deviceKey).toBeUndefined();
  expect(directoryRows(profile, "devices", "dashboard", expanded)).toHaveLength(2);
  expect(expanded.size).toBe(0);
  expanded.add(rows[0]?.deviceKey ?? "");
  expect(directoryRows(profile, "devices", "", expanded)).toHaveLength(3);
});

test("stale and disconnected views do not present cached paths as current reachability", () => {
  expect(directoryRows(profile, "services", "", new Set(), true)[0]?.status).toBe("Reachability unknown");
  expect(directoryRows({ ...profile, state: "stopped" }, "services", "", new Set())[0]?.status).toBe(
    "Disconnected",
  );
});

test("compact menu contains connection actions without a duplicate device directory", () => {
  const status = Status.parse({ profiles: [profile] });
  expect(menuFor(status).some((entry) => entry.label?.includes("Cluster"))).toBe(true);
  const menu = menuFor(status, { compact: true });
  expect(menu.some((entry) => entry.label?.includes("Cluster"))).toBe(false);
  expect(menu.some((entry) => entry.label === "Disconnect")).toBe(true);
});

test("quiet and unconfirmed paths do not imply an ongoing connection attempt", () => {
  const rows = directoryRows(profile, "devices", "", new Set());
  expect(rows[1]?.status).toBe("No traffic");
  const unknown = {
    ...profile,
    peers: profile.peers.map((p) => ({ ...p, via: null, lastHandshakeSecondsAgo: null })),
  };
  expect(directoryRows(unknown, "services", "", new Set())[0]?.status).toBe("No confirmed path");
});
