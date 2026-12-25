// SPDX-License-Identifier: Apache-2.0

/**
 * Lightweight registrable-domain (eTLD+1) helper for redirect hijack detection.
 *
 * Intentionally avoids a full Public Suffix List dependency — covers the
 * multi-part TLDs that appear in this registry's helpline URLs.
 */

/** Common multi-part public suffixes relevant to covered countries */
const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "or.jp",
  "ne.jp",
  "go.jp",
  "ac.jp",
  "com.br",
  "org.br",
  "net.br",
  "gov.br",
  "com.cn",
  "com.mx",
  "org.mx",
  "gob.mx",
  "com.ph",
  "gov.ph",
  "co.id",
  "go.id",
  "co.in",
  "org.in",
  "co.kr",
  "or.kr",
  "go.kr",
  "co.nz",
  "org.nz",
  "com.bd",
  "org.bd",
]);
/**
 * Extract the registrable domain (eTLD+1) from a hostname.
 *
 * @example
 * registrableDomain("www.example.com") // "example.com"
 * registrableDomain("chat.cvv.org.br") // "cvv.org.br"
 * registrableDomain("sub.talksuicide.ca") // "talksuicide.ca"
 */
export function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  // Strip port if present
  const withoutPort = host.split(":")[0] ?? host;
  const parts = withoutPort.split(".").filter(Boolean);

  if (parts.length <= 1) return withoutPort;

  if (parts.length >= 3) {
    const lastTwo = parts.slice(-2).join(".");
    if (MULTI_PART_TLDS.has(lastTwo)) {
      return parts.slice(-3).join(".");
    }
  }

  return parts.slice(-2).join(".");
}

/**
 * True when `finalUrl` lands on a different registrable domain than `originalUrl`.
 * Same-site redirects (www ↔ apex, http ↔ https, path changes) are fine.
 */
export function isOffDomainRedirect(originalUrl: string, finalUrl: string): boolean {
  try {
    const from = registrableDomain(new URL(originalUrl).hostname);
    const to = registrableDomain(new URL(finalUrl).hostname);
    return from !== "" && to !== "" && from !== to;
  } catch {
    return false;
  }
}
