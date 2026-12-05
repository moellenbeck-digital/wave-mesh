/**
 * Where a browser is sent back to after a detour through the login, the wave
 * form or the device approval.
 *
 * Only relative paths, so a crafted link cannot bounce the user off-site --
 * `//evil.example` is a protocol-relative URL and would leave the server
 * without ever looking like it. One copy, because three routes carry a `next`
 * through and a check that drifts in one of them is a redirect to anywhere.
 *
 * A backslash anywhere is refused as well, and so is every control character:
 * browsers read `/\evil.example` exactly as they read `//evil.example`, and
 * drop a tab or a newline before they look -- `/<tab>/evil.example` is the
 * same address a third way.
 */
export const safeNext = (value: string | undefined): string | undefined =>
  value !== undefined && SAME_SITE_PATH.test(value) ? value : undefined;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is being refused
const SAME_SITE_PATH = /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/;
