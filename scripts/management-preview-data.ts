import { Status } from "../packages/ipc/src/index.ts";

/** Deterministic load fixture; never contains real identities or credentials. */
export const previewStatus = Status.parse({
  daemon: {
    version: "UI PREVIEW",
    platform: process.arch,
    capabilities: ["private-services", "service-probe"],
  },
  profiles: [
    {
      id: "preview-one",
      label: "PREVIEW · team.example",
      controlUrl: "https://control.example",
      state: "up",
      self: { hostname: "Windows-PC", dnsName: "pc.team.example", ipv4: "10.64.0.2", ipv6: "", services: [] },
      peers: Array.from({ length: 100 }, (_, i) => ({
        hostname: `Device ${i + 1}`,
        dnsName: `device-${i}.team.example`,
        ipv4: `10.65.0.${i + 1}`,
        ipv6: "",
        via: i % 2 ? "idle" : "relay",
        services: Array.from({ length: 3 }, (_, j) => ({
          name: `Service ${i + 1}/${j + 1}`,
          dnsName: `service-${i}-${j}.team.example`,
          ipv4: `10.65.0.${i + 1}`,
          url: `https://service-${i}-${j}.team.example`,
        })),
      })),
      events: ["netmap v123: 100 peer(s), 0 changed, 0 removed (applied in 12ms)"],
    },
    {
      id: "preview-two",
      label: "PREVIEW · family.example",
      controlUrl: "https://control.example",
      state: "stopped",
    },
  ],
});
