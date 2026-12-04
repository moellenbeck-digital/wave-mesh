/**
 * The arguments of an `admin.ts` command split into words and flags.
 *
 * Both `--flag=value` and `--flag value` are read, because the usage text shows
 * the second and the older commands only ever accepted the first. A flag
 * without a value (`--reusable`) is the empty string. Anything not starting
 * with `--` is a positional word, in the order typed.
 */
export function parseArgs(args: readonly string[]): { positional: string[]; flags: Map<string, string> } {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const entry = args[i] ?? "";
    if (!entry.startsWith("--")) {
      positional.push(entry);
      continue;
    }
    const [flag = "", inline] = entry.split(/=(.*)/s);
    if (inline !== undefined) {
      flags.set(flag, inline);
      continue;
    }
    // The next word is the value unless it is itself a flag.
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(flag, next);
      i++;
    } else {
      flags.set(flag, "");
    }
  }
  return { positional, flags };
}
