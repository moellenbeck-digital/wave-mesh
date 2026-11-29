import { type ProfileStatus, pathKind, profileName, readNotice } from "@wave/ipc";
import { managementWords } from "./management-messages.ts";
import { locale, t } from "./messages.ts";
import { wireguardMeasurementsStale } from "./window-view.ts";

/** Group only consecutive identical lines or the known zero-change netmap message.
 * Changes, removals, errors and unknown formats remain intact, in source order. */
export function summarizeEvents(events: readonly string[]): string[] {
  const words = managementWords();
  const unchanged = /^netmap v\d+: (\d+) peer\(s\), 0 changed, 0 removed \(applied in (\d+(?:\.\d+)?)ms\)$/;
  const groups: { text: string; count: number; peers?: string; ms?: string }[] = [];
  for (const text of events) {
    const match = unchanged.exec(text);
    const previous = groups.at(-1);
    if (
      previous &&
      ((match && previous.peers === match[1]) || (!match && !previous.peers && previous.text === text))
    ) {
      previous.count++;
      previous.ms = match?.[2];
    } else groups.push({ text, count: 1, peers: match?.[1], ms: match?.[2] });
  }
  return groups.map((group) =>
    group.peers !== undefined && group.ms !== undefined
      ? words.unchangedMaps(group.count, group.peers, group.ms)
      : group.count > 1
        ? words.repeatedEvent(group.count, group.text)
        : group.text,
  );
}

export function diagnosticView(
  profile: ProfileStatus | undefined,
  input: { unavailable: boolean; receivedAt: number | null; version?: string; now?: number },
) {
  const words = managementWords();
  const counts = { direct: 0, relay: 0, idle: 0, loose: 0, none: 0 };
  for (const peer of profile?.peers ?? []) counts[pathKind(peer)]++;
  const rows: [string, string][] = [
    [words.localDaemon, input.unavailable ? words.daemonUnavailable : words.daemonReachable],
    [
      words.tunnel,
      !profile || input.unavailable ? words.unknownReachability : words.tunnelStates[profile.state],
    ],
    [
      words.paths,
      !profile || input.unavailable || profile.state !== "up"
        ? words.unknownReachability
        : wireguardMeasurementsStale(profile, input.now)
          ? t().staleWireguard
          : words.pathCounts(counts.direct, counts.relay, counts.idle, counts.loose + counts.none),
    ],
    [
      words.relayConnection,
      !profile?.relay || input.unavailable || profile.state !== "up"
        ? words.unknownReachability
        : profile.relay.connected
          ? words.connected
          : words.disconnected,
    ],
    [
      words.lastSnapshot,
      input.receivedAt === null
        ? words.unavailableValue
        : new Date(input.receivedAt).toLocaleString(locale() === "de" ? "de-DE" : "en-GB"),
    ],
  ];
  const notice = profile ? readNotice(profile, locale()) : null;
  const events = profile?.events ?? [];
  // Clipboard export always uses the original messages, irrespective of the UI toggle.
  const report = [
    `${words.wave}: ${profile ? profileName(profile) : words.unavailableValue}`,
    `${words.server}: ${profile?.controlUrl ?? words.unavailableValue}`,
    `${words.deviceName}: ${profile?.self?.hostname ?? words.unavailableValue}`,
    `${words.dnsName}: ${profile?.self?.dnsName ?? words.unavailableValue}`,
    `${words.ipv4}: ${profile?.self?.ipv4 || words.unavailableValue}`,
    `${words.ipv6}: ${profile?.self?.ipv6 || words.unavailableValue}`,
    `${words.currentVersion}: ${input.version ?? words.unavailableValue}`,
    ...rows.map(([key, value]) => `${key}: ${value}`),
    ...(notice ? [notice] : []),
    "",
    words.diagnosticScope,
    "",
    words.logs,
    words.eventScope,
    ...events,
    ...(events.length ? [] : [words.noEvents]),
  ].join("\n");
  return { rows, notice, events, report };
}
