/**
 * Where a page sends the browser back to after a detour: a path on this site
 * and nothing else, so a crafted link cannot bounce the user off it.
 *
 * `//evil.example` is a protocol-relative URL, `/\\evil.example` is the same
 * to a browser, and a tab or newline is dropped before the address is read --
 * so a backslash anywhere and every control character are refused. The same
 * rule as the control server's `routes/next.ts`; the two have to stay alike.
 */
export const safeNext = (value: string | undefined): string | undefined =>
  value !== undefined && SAME_SITE_PATH.test(value) ? value : undefined;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is being refused
const SAME_SITE_PATH = /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/;
