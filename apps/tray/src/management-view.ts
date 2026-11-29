import { type ProfileStatus, pathWords, profileKeyOf } from "@wave/ipc";
import { managementWords } from "./management-messages.ts";
import { locale } from "./messages.ts";

export interface DirectoryRow {
  key: string;
  title: string;
  detail: string;
  status: string;
  host?: string;
  copy: string;
  url?: string;
  deviceKey?: string;
  expanded?: boolean;
}

/** Only daemon-provided URLs; no guessed scheme, port or service health. */
export function directoryRows(
  profile: ProfileStatus | undefined,
  view: "services" | "devices",
  query: string,
  expanded: ReadonlySet<string>,
  stale = false,
): DirectoryRow[] {
  if (!profile) return [];
  const words = managementWords();
  const wave = profileKeyOf(profile);
  const needle = query.trim().toLocaleLowerCase();
  const nodes = [
    ...(profile.self ? [{ ...profile.self, own: true, via: null, lastHandshakeSecondsAgo: null }] : []),
    ...profile.peers.map((p) => ({ ...p, own: false })),
  ];
  return nodes.flatMap((node) => {
    const deviceKey = `${wave}/${node.ipv4}`;
    const path = pathWords(node, locale());
    const status = stale
      ? words.unknownReachability
      : profile.state !== "up"
        ? words.disconnected
        : node.own
          ? words.localDevice
          : words.pathStatus[path.kind];
    const host = node.own ? `${node.hostname} (${words.localDevice})` : node.hostname;
    const matches = (s: string) => !needle || s.toLocaleLowerCase().includes(needle);
    const hostMatches = matches(`${host} ${node.dnsName} ${node.ipv4}`);
    const services = node.services.filter((s) => hostMatches || matches(`${s.name} ${s.url} ${s.ipv4}`));
    const rows = services.map(
      (service): DirectoryRow => ({
        key: `${deviceKey}/${service.url}`,
        title: service.name,
        host,
        detail: `${service.url}\n${host} · ${node.ipv4}`,
        status,
        copy: service.url,
        ...(/^https?:\/\//i.test(service.url) ? { url: service.url } : {}),
      }),
    );
    if (view === "services") return rows;
    if (!hostMatches && !services.length) return [];
    const isExpanded = expanded.has(deviceKey) || (!!needle && services.length > 0);
    return [
      {
        key: deviceKey,
        title: host,
        host: node.ipv4,
        detail: `${node.dnsName}\n${node.ipv4} · ${words.serviceCount(node.services.length)}`,
        status,
        copy: node.dnsName || node.ipv4,
        ...(node.services.length ? { deviceKey, expanded: isExpanded } : {}),
      },
      ...(isExpanded ? rows : []),
    ];
  });
}
