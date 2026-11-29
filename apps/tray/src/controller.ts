import { DAEMON_CLOSED, type Request, type Response, type Status } from "@wave/ipc";
import { t } from "./messages.ts";
import type { Unreachable } from "./view.ts";

/** UI state survives socket reconnects and never lives inside a native row. */
export class TrayController {
  status: Status | null = null;
  unreachable: Unreachable = "no-daemon";
  receivedAt: number | null = null;
  feedback: string | null = null;
  private feedbackTimer?: ReturnType<typeof setTimeout>;
  private updatingFrom?: string;
  readonly pending = new Map<string, Promise<Response>>();
  readonly errors = new Map<string, Response & { type: "error" }>();

  constructor(
    private readonly send: (request: Request, timeoutMs?: number) => Promise<Response>,
    private readonly changed: () => void,
  ) {}

  accept(status: Status): void {
    if (this.updatingFrom && status.daemon?.version && status.daemon.version !== this.updatingFrom) {
      this.errors.delete("device");
      this.updatingFrom = undefined;
    }
    this.status = status;
    this.unreachable = null;
    this.receivedAt = Date.now();
    this.changed();
  }

  disconnect(reason: Unreachable): void {
    this.unreachable = reason ?? "unreachable";
    // Retain the last snapshot so a reconnect does not erase the user's place.
    this.changed();
  }

  inform(text: string): void {
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.feedback = text;
    this.changed();
    this.feedbackTimer = setTimeout(() => {
      this.feedback = null;
      this.changed();
    }, 2000);
    this.feedbackTimer.unref();
  }

  execute(key: string, request: Request, timeoutMs?: number): Promise<Response> {
    const running = this.pending.get(key);
    if (running) return running;
    this.errors.delete(key);
    const work = Promise.resolve()
      .then(() => this.send(request, timeoutMs))
      .catch(
        (error: unknown): Response => ({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
          notice: null,
        }),
      )
      .then((response) => {
        if (
          request.command === "update" &&
          request.install &&
          response.type === "error" &&
          response.message === DAEMON_CLOSED
        ) {
          this.updatingFrom = this.status?.daemon?.version;
          response = { type: "error", message: t().updateConnectionClosed, notice: null };
        }
        if (response.type === "error") this.errors.set(key, response);
        this.pending.delete(key);
        this.changed();
        return response;
      });
    this.pending.set(key, work);
    this.changed();
    return work;
  }
}
