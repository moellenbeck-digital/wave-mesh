import { basename } from "node:path";
import {
  type DaemonClient,
  downloadsDir,
  FILEDROP_ANSWER_TIMEOUT_MS,
  FiledropReceiver,
  type IncomingOffer,
  listenAddresses,
  type ReceiveEvent,
  receiveBlock,
  receiveContextFor,
  type SendFailure,
  type SendTarget,
  type Status,
  sendFile,
  sendTargets,
} from "@wave/ipc";
import type { FileDialogs, TargetWave } from "./filedrop-dialogs.ts";
import { t } from "./messages.ts";
import type { Notifier } from "./notify.ts";
import type { UpdatePrompt } from "./prompt.ts";

/**
 * Filedrop in the tray (#230): the receiving end that lives in the person's
 * session -- it writes into *their* Downloads and asks *them* -- and the
 * "Send file…" flow. The transfer itself is `@wave/ipc`'s; this is the part
 * that talks to a person.
 */

export interface FiledropDeps {
  /** The latest status of the daemon: who the peers are, whose they are, what the waves' addresses are. */
  status(): Status | null;
  prompt: UpdatePrompt | null;
  notifier: Notifier | null;
  dialogs: FileDialogs | null;
  log?(message: string): void;
  /** Overrides for tests. */
  port?: number;
  directory?: () => Promise<string>;
  answerTimeoutMs?: number;
}

export function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** What a failed send says, in the person's language. */
export function failureText(
  reason: SendFailure,
  what: string,
  to: string,
  detail?: string,
  words = t().filedrop,
): string {
  const f = words.failure;
  switch (reason) {
    case "declined":
      return f.declined(what, to);
    case "timeout":
      return f.timeout(what, to);
    case "offline":
      return f.offline(what, to);
    case "unreachable":
      return f.unreachable(what, to);
    case "no-receiver":
      return f.noReceiver(what, to);
    case "unknown-peer":
      return f.unknownPeer(what, to);
    case "busy":
      return f.busy(what, to);
    case "no-space":
      return f.noSpace(what, to);
    case "not-a-file":
      return f.notAFile(what);
    case "changed":
      return f.changed(what);
    default:
      return f.failed(what, to, detail ?? "");
  }
}

/** How a device is shown in the list: its name, the wave when there are several, and a mark when it is offline. */
export function targetLabel(target: SendTarget, several: boolean): string {
  const words = t().filedrop;
  return [
    target.hostname,
    several ? `(${target.waveLabel})` : "",
    target.online ? "" : `— ${words.offlineMark}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export class FiledropService {
  readonly receiver: FiledropReceiver;

  constructor(private readonly deps: FiledropDeps) {
    this.receiver = new FiledropReceiver({
      port: deps.port,
      lookup: (local, remote) => receiveContextFor(deps.status(), local, remote),
      directory: deps.directory ?? (() => downloadsDir()),
      ask: (offer, signal) => this.ask(offer, signal),
      onEvent: (event) => void this.report(event),
      answerTimeoutMs: deps.answerTimeoutMs,
      log: deps.log,
    });
  }

  /** Follows the daemon's status: one listener per wave that is up. */
  sync(status: Status | null): Promise<void> {
    return this.receiver.reconcile(listenAddresses(status));
  }

  /**
   * The question for another user's file. No way to ask (no notification
   * server, no dialog) is a "no": a file nobody was asked about is never taken.
   */
  private async ask(offer: IncomingOffer, signal: AbortSignal): Promise<boolean> {
    const words = t().filedrop;
    if (!this.deps.prompt) return false;
    return this.deps.prompt.ask(
      {
        title: words.incomingTitle(offer.from.hostname),
        body: words.incomingBody(offer.name, formatSize(offer.size), offer.from.hostname),
        install: words.accept,
        later: words.decline,
        timeoutMs: this.deps.answerTimeoutMs ?? FILEDROP_ANSWER_TIMEOUT_MS,
      },
      signal,
    );
  }

  /** For a tray without its window: the reason and the command, as a notification. */
  async explainBlocked(): Promise<void> {
    const block = receiveBlock(this.deps.status());
    if (!block) return;
    await this.deps.notifier?.show(
      t().receiveBlocked,
      `${t().receiveBlockedWhy(block.tool)}\n${block.command}`,
    );
  }

  private async report(event: ReceiveEvent): Promise<void> {
    const words = t().filedrop;
    if (event.type === "received") {
      await this.deps.notifier?.show(words.titleReceived, words.received(event.name, event.from.hostname));
    } else if (event.type === "failed") {
      const body =
        event.reason === "no-space"
          ? words.receiveNoSpace(event.name)
          : words.receiveFailed(event.name, event.from.hostname);
      await this.deps.notifier?.show(words.titleFailed, body);
    }
    // A refusal is the person's own doing; nothing to tell them again.
  }

  /**
   * "Send file…": which file (unless it is already known, as from a file
   * manager), to which device, then the transfers one after another, each
   * with its own result.
   */
  async send(files: string[] = [], toName?: string): Promise<boolean> {
    const words = t().filedrop;
    const say = (title: string, body: string) => this.deps.notifier?.show(title, body);
    const status = this.deps.status();
    if (!status) {
      await say(words.titleFailed, words.noDaemon);
      return false;
    }
    const targets = sendTargets(status);
    if (targets.length === 0) {
      await say(words.titleFailed, words.noTargets);
      return false;
    }

    // No dialog at all is not a cancelled one: nobody was asked, so say so.
    if (!this.deps.dialogs && (files.length === 0 || !toName)) {
      await say(words.titleFailed, words.noDialog);
      return false;
    }
    let chosen = files;
    if (chosen.length === 0) chosen = (await this.deps.dialogs?.pickFiles(words.pickFileTitle)) ?? [];
    if (chosen.length === 0) return false;
    const what = chosen.length === 1 ? basename(chosen[0] ?? "") : words.files(chosen.length);

    let target: SendTarget | undefined;
    if (toName) {
      target = findTarget(targets, toName);
    } else {
      const several = new Set(targets.map((candidate) => candidate.profileId)).size > 1;
      const index = await this.deps.dialogs?.pickTarget(
        words.pickTargetTitle,
        words.pickTargetBody(what),
        targets.map((candidate) => targetLabel(candidate, several)),
        targetWaves(targets),
      );
      target = index === null || index === undefined ? undefined : targets[index];
    }
    if (!target) return false;

    let allSent = true;
    for (const path of chosen) {
      const name = basename(path);
      const result = await sendFile({ host: target.address, path, online: target.online });
      if (result.ok) {
        await say(words.titleOk, words.sent(name, target.hostname));
      } else {
        allSent = false;
        await say(words.titleFailed, failureText(result.reason, name, target.hostname, result.detail));
      }
    }
    return allSent;
  }
}

/** The targets by wave, waves by name, devices in the order they came (online first). */
export function targetWaves(targets: SendTarget[]): TargetWave[] {
  const waves = new Map<string, TargetWave>();
  targets.forEach((target, index) => {
    const wave = waves.get(target.profileId) ?? { name: target.waveLabel, devices: [] };
    wave.devices.push({ index, label: targetLabel(target, false) });
    waves.set(target.profileId, wave);
  });
  return [...waves.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A device by the name it is listed under: its host name or its full wave name, any case. */
export function findTarget(targets: SendTarget[], name: string): SendTarget | undefined {
  const wanted = name.trim().toLowerCase();
  const matches = targets.filter(
    (candidate) => candidate.hostname.toLowerCase() === wanted || candidate.dnsName.toLowerCase() === wanted,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/** For `wave send`: the status over the control socket, once. */
export async function statusFrom(client: DaemonClient): Promise<Status | null> {
  const response = await client.request({ command: "status" }, 5000);
  return response.type === "status" ? response.status : null;
}
