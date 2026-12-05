import type { SharedPierConfig } from "../env.ts";
import { buildProvider, type DnsMode } from "./credentials.ts";

/**
 * The zone of the shared pier belongs to the server, not to a wave: its records
 * -- the wildcard of every wave's random zone, and the dns-01 challenges for
 * names under it -- are written with the server's own token
 * (`WAVE_SHARED_PIER_DNS_*`), never with a wave's. Which one a name needs is
 * decided by the name alone, here.
 */
export const underSharedDomain = (name: string, config: SharedPierConfig | undefined): boolean => {
  if (!config) return false;
  const lower = name.toLowerCase().replace(/^\*\./, "");
  return lower === config.domain || lower.endsWith(`.${config.domain}`);
};

/**
 * Whether a wave's own suffix would sit in the shared pier's zone: the domain
 * itself or anything below it.
 *
 * A wave must not have such a suffix. Its devices' own names would then be
 * names under the server's zone, and a zone only the server writes would be
 * one a wave gets certificates in -- for the random zone of another wave, if
 * that is the suffix it picked.
 *
 * A suffix *above* the domain is left alone: an operator whose shared pier is
 * `pier.example.com` may well run a wave on `example.com`. The one name of
 * such a wave that falls into the zone -- a device called `pier` -- is caught
 * where certificates are asked for (certs/issue.ts).
 */
export const overlapsSharedDomain = (suffix: string, domain: string | undefined): boolean => {
  if (!domain) return false;
  const lower = suffix.toLowerCase();
  return lower === domain || lower.endsWith(`.${domain}`);
};

export const sharedPierMode = (config: SharedPierConfig, http?: typeof fetch): DnsMode => ({
  kind: "automatic",
  provider: buildProvider(config.provider, config.token, http),
});
