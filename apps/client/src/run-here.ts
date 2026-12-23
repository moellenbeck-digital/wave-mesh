/**
 * The end of `wave up` without a daemon: this process is the tunnel, so when
 * WireGuard's process ends, it has to say why and end with a failure -- not sit
 * there reporting a tunnel that carries nothing.
 */

export interface TunnelLoss {
  /** Settles once WireGuard's process has ended unexpectedly. */
  lost: Promise<void>;
  /** The `onTunnelLost` callback of the engine. */
  report: (message: string) => void;
  /** Why, once reported. */
  message: () => string | undefined;
}

export function tunnelLoss(): TunnelLoss {
  let message: string | undefined;
  let signal: () => void = () => {};
  const lost = new Promise<void>((resolve) => {
    signal = resolve;
  });
  return {
    lost,
    report: (why) => {
      message = why;
      signal();
    },
    message: () => message,
  };
}

/**
 * Stops the tunnel and gives the exit code: 0 for an end the person asked for,
 * 1 -- with the reason on stderr -- for a tunnel that was lost.
 */
export async function finishRun(
  tunnel: { stop(): Promise<void> },
  loss: TunnelLoss,
  error: (message: string) => void = console.error,
): Promise<number> {
  await tunnel.stop();
  const why = loss.message();
  if (why === undefined) return 0;
  error(why);
  return 1;
}

/**
 * Whether a command that would run the tunnel in this process has to be refused
 * without the service. On Windows wireguard-go needs LocalSystem, which not even
 * an elevated prompt is: going ahead only led through the whole enrolment to an
 * EPERM on the run directory. `--no-daemon` never asks this -- it is somebody
 * saying they know.
 */
export function tunnelNeedsService(
  command: string | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform === "win32" && (command === "login" || command === "up");
}
