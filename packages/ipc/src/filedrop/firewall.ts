import { profileName, type Status } from "../protocol.ts";

/** A firewall of this machine that keeps other devices' files out, and what lets them in. */
export interface ReceiveBlock {
  tool: string;
  /** The waves it concerns, as they are shown. */
  waves: string[];
  /** One line for a terminal, for all of them. */
  command: string;
}

/** What the daemon found per wave (`filedropFirewall`), as one thing to say and one line to run. */
export function receiveBlock(status: Status | null): ReceiveBlock | null {
  const blocked = (status?.profiles ?? []).flatMap((profile) =>
    profile.state === "up" && profile.filedropFirewall
      ? [{ wave: profileName(profile), ...profile.filedropFirewall }]
      : [],
  );
  const [first] = blocked;
  if (!first) return null;
  return {
    tool: first.tool,
    waves: blocked.map((block) => block.wave),
    command: joinCommands(blocked.map((block) => block.command)),
  };
}

/**
 * The commands of several interfaces as one line. firewalld's are chains that
 * share steps -- creating the zone twice fails and would end the chain there --
 * so each step stays once, and the reload comes after all of them.
 */
export function joinCommands(commands: string[]): string {
  const steps = [...new Set(commands.flatMap((command) => command.split(" && ")))];
  const isReload = (step: string) => step.endsWith(" --reload");
  return [...steps.filter((step) => !isReload(step)), ...steps.filter(isReload)].join(" && ");
}
