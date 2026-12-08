/**
 * Limits how often one node may make its whole wave do work.
 *
 * A few things a device says about itself -- its endpoints, what its tunnel
 * can do, whether it holds its filter -- end in a signed netmap for every
 * device in the wave, and each of those wakes every phone in it. One device
 * flipping a flag in a loop would otherwise set the pace for all the others.
 *
 * Limited is not dropped. What a node said last is what has to hold in the
 * end: a `capabilities` message thrown away would leave one end of a pair
 * hybrid and the other not, which is a tunnel that never comes up. So a change
 * past the budget is kept -- the latest per kind, an older one it replaces was
 * never going to be the final state -- and applied when the window is over.
 *
 * In this process only, like the hub it serves and the login throttle.
 */
export class NodeChangeLimiter {
  private readonly nodes = new Map<string, Entry>();
  private sweptAt = 0;

  constructor(
    /** Changes one node may push to its wave per window. */
    private readonly limit = 10,
    private readonly windowMs = 60 * 1000,
    private readonly now: () => number = () => Date.now(),
    /** Only the tests replace it, to flush without waiting a minute. */
    private readonly schedule: (run: () => void, ms: number) => void = (run, ms) => {
      // Not a reason to keep a process alive that is otherwise done.
      const timer = setTimeout(run, ms);
      (timer as { unref?: () => void }).unref?.();
    },
  ) {}

  /**
   * Takes one unit of the node's budget, for a change that cannot be put off
   * (it is answered in the same request). False when there is none left.
   */
  take(nodeId: string): boolean {
    const entry = this.entry(nodeId);
    if (entry.count >= this.limit) return false;
    entry.count++;
    return true;
  }

  /**
   * Applies a change now if the node has budget, later if it has not.
   *
   * `apply` says whether it moved anything for the wave; only that counts.
   * The same state again -- a node republishing what it published -- costs
   * the wave nothing and the node none of its budget.
   */
  async run(nodeId: string, kind: string, apply: () => Promise<boolean>): Promise<void> {
    const entry = this.entry(nodeId);
    // Something of this kind already waits: this one takes its place rather
    // than overtaking it, or the older state would be applied last.
    if (entry.pending.has(kind) || entry.count >= this.limit) {
      entry.pending.set(kind, apply);
      this.flushLater(nodeId, entry);
      return;
    }
    // Counted before the work, in one synchronous step: messages sent together
    // would otherwise all find the budget where the first one did.
    entry.count++;
    await inTurn(entry, async () => {
      let changed = true;
      try {
        changed = await apply();
      } finally {
        if (!changed && entry.count > 0) entry.count--;
      }
    });
  }

  /** How many changes wait for their window; for the tests. */
  pendingCount(nodeId: string): number {
    return this.nodes.get(nodeId)?.pending.size ?? 0;
  }

  private entry(nodeId: string): Entry {
    const now = this.now();
    this.sweep(now);
    let entry = this.nodes.get(nodeId);
    if (!entry || (entry.resetAt <= now && entry.pending.size === 0)) {
      entry = {
        count: 0,
        resetAt: now + this.windowMs,
        pending: new Map(),
        scheduled: false,
        // Carried over: a change of the old window may still be running.
        tail: entry?.tail ?? Promise.resolve(),
      };
      this.nodes.set(nodeId, entry);
    }
    return entry;
  }

  private flushLater(nodeId: string, entry: Entry): void {
    if (entry.scheduled) return;
    entry.scheduled = true;
    this.schedule(() => void this.flush(nodeId, entry), Math.max(0, entry.resetAt - this.now()));
  }

  private async flush(nodeId: string, entry: Entry): Promise<void> {
    const waiting = [...entry.pending.values()];
    // A fresh window, which what is applied now is the start of: a node that
    // keeps toggling gets one netmap out per kind and window, not a free run.
    const next: Entry = {
      count: 0,
      resetAt: this.now() + this.windowMs,
      pending: new Map(),
      scheduled: false,
      tail: entry.tail,
    };
    if (this.nodes.get(nodeId) === entry) this.nodes.set(nodeId, next);
    for (const apply of waiting) {
      try {
        await inTurn(next, async () => {
          if (await apply()) next.count++;
        });
      } catch (error) {
        // Nobody awaits a timer; thrown from here it would be an unhandled
        // rejection, and that ends the server for every wave on it.
        console.error(`could not apply a delayed change of node ${nodeId}:`, error);
      }
    }
  }

  /** Forgets nodes whose window is over, at most once per window. */
  private sweep(now: number): void {
    if (now - this.sweptAt < this.windowMs) return;
    this.sweptAt = now;
    for (const [nodeId, entry] of this.nodes) {
      if (entry.resetAt <= now && entry.pending.size === 0) this.nodes.delete(nodeId);
    }
  }
}

interface Entry {
  count: number;
  resetAt: number;
  /** The latest change per kind that did not fit into the window. */
  pending: Map<string, () => Promise<boolean>>;
  scheduled: boolean;
  /** The last change of this node that was started; the next one runs after it. */
  tail: Promise<void>;
}

/**
 * Runs one node's changes one after the other.
 *
 * The socket's handler is not awaited, so two messages sent together are two
 * handlers running at once: both read the stored state, and which one writes
 * last is not which one was said last. For a flag whose final value is the
 * whole point, the order they arrived in has to be the order they apply in.
 */
function inTurn(entry: Entry, work: () => Promise<void>): Promise<void> {
  const done = entry.tail.then(work);
  // The chain must survive a change that threw; whoever awaits `done` hears it.
  entry.tail = done.catch(() => {});
  return done;
}

/**
 * What a device says about itself, made safe to keep and to show.
 *
 * These strings end up in `wave-admin devices` -- a terminal -- and in the
 * browser. A device can send whatever it likes, so control characters go (ESC
 * would let it repaint an operator's terminal, NUL is refused by Postgres and
 * would throw in the message handler) and the length is bounded.
 */
export function deviceText(value: string, max: number): string {
  let cleaned = "";
  let kept = 0;
  for (const char of value) {
    if (kept >= max) break;
    if (isControl(char.codePointAt(0) ?? 0)) continue;
    cleaned += char;
    kept++;
  }
  return cleaned.trim();
}

/**
 * C0, DEL and C1, and the separators and bidi controls that rewrite how a
 * line reads without being visible in it. By code point rather than a regular
 * expression: the characters in question are the ones no source file should
 * contain.
 */
const isControl = (code: number): boolean =>
  code <= 0x1f ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0x2028 ||
  code === 0x2029 ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);
