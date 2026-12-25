// SPDX-License-Identifier: Apache-2.0

/**
 * URL liveness + off-domain redirect checks for helpline source/website URLs.
 */

import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isOffDomainRedirect } from "./registrable-domain.js";

export interface UrlHealthResult {
  country: string;
  record_id: string;
  field: string;
  url: string;
  ok: boolean;
  status?: number;
  final_url?: string;
  error?: string;
  /** Set when the final URL's registrable domain differs from the original */
  off_domain_redirect?: boolean;
}

export interface UrlHealthReport {
  checked_at: string;
  results: UrlHealthResult[];
  summary: {
    total: number;
    ok: number;
    failed: number;
    off_domain_redirects: number;
  };
}

export interface HealthCheckOptions {
  dataDir: string;
  timeoutMs?: number;
  retries?: number;
  country?: string | null;
  fetchImpl?: typeof fetch;
}

interface HelplineFileShape {
  country?: string;
  records?: Array<{
    id?: string;
    website?: string;
    source?: string;
    contacts?: Array<{ url?: string }>;
  }>;
}

interface UrlTarget {
  country: string;
  record_id: string;
  field: string;
  url: string;
}

export async function runUrlHealthCheck(
  options: HealthCheckOptions,
): Promise<UrlHealthReport> {
  const timeoutMs = options.timeoutMs ?? 15000;
  const retries = options.retries ?? 2;
  const fetchImpl = options.fetchImpl ?? fetch;
  const targets = collectUrlTargets(options.dataDir, options.country ?? null);

  const results: UrlHealthResult[] = [];
  for (const target of targets) {
    results.push(await checkOneUrl(target, fetchImpl, timeoutMs, retries));
  }

  const failed = results.filter((r) => !r.ok).length;
  const offDomain = results.filter((r) => r.off_domain_redirect === true).length;

  return {
    checked_at: new Date().toISOString(),
    results,
    summary: {
      total: results.length,
      ok: results.length - failed,
      failed,
      off_domain_redirects: offDomain,
    },
  };
}

function collectUrlTargets(dataDir: string, countryFilter: string | null): UrlTarget[] {
  if (!existsSync(dataDir)) return [];

  const countries = readdirSync(dataDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((cc) => countryFilter === null || cc === countryFilter.toLowerCase())
    .sort();

  const targets: UrlTarget[] = [];

  for (const cc of countries) {
    const filePath = join(dataDir, cc, "helplines.json");
    if (!existsSync(filePath)) continue;

    let data: HelplineFileShape;
    try {
      data = JSON.parse(readFileSync(filePath, "utf8")) as HelplineFileShape;
    } catch {
      continue;
    }

    const country = (data.country ?? cc).toUpperCase();
    for (const record of data.records ?? []) {
      const id = record.id ?? "unknown";
      if (typeof record.website === "string" && record.website.length > 0) {
        targets.push({ country, record_id: id, field: "website", url: record.website });
      }
      if (typeof record.source === "string" && record.source.length > 0) {
        targets.push({ country, record_id: id, field: "source", url: record.source });
      }
      for (const [i, contact] of (record.contacts ?? []).entries()) {
        if (typeof contact.url === "string" && contact.url.length > 0) {
          targets.push({
            country,
            record_id: id,
            field: `contacts[${i}].url`,
            url: contact.url,
          });
        }
      }
    }
  }

  return targets;
}

async function checkOneUrl(
  target: UrlTarget,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  retries: number,
): Promise<UrlHealthResult> {
  let lastError = "unknown error";

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      try {
        response = await fetchImpl(target.url, {
          method: "GET",
          redirect: "follow",
          signal: controller.signal,
          headers: { "User-Agent": "open-helplines-health-check/1.0" },
        });
      } finally {
        clearTimeout(timer);
      }

      const finalUrl = response.url || target.url;
      const offDomain = isOffDomainRedirect(target.url, finalUrl);
      const ok = response.ok && !offDomain;

      const result: UrlHealthResult = {
        country: target.country,
        record_id: target.record_id,
        field: target.field,
        url: target.url,
        ok,
        status: response.status,
        final_url: finalUrl,
      };
      if (offDomain) {
        result.off_domain_redirect = true;
        result.error = `Off-domain redirect: ${target.url} → ${finalUrl}`;
      } else if (!response.ok) {
        result.error = `HTTP ${response.status}`;
      }
      return result;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    country: target.country,
    record_id: target.record_id,
    field: target.field,
    url: target.url,
    ok: false,
    error: lastError,
  };
}
