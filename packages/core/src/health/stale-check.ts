// SPDX-License-Identifier: Apache-2.0

/**
 * Flags helpline records whose verified_at is older than a max-age threshold.
 */

import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface StaleEntry {
  country: string;
  record_id: string;
  verified_at: string;
  age_days: number;
}

export interface StaleCheckReport {
  checked_at: string;
  max_age_days: number;
  stale: StaleEntry[];
}

export interface StaleCheckOptions {
  dataDir: string;
  maxAgeDays?: number;
  now?: Date;
}

export function runStaleCheck(options: StaleCheckOptions): StaleCheckReport {
  const maxAgeDays = options.maxAgeDays ?? 180;
  const now = options.now ?? new Date();
  const stale: StaleEntry[] = [];

  if (!existsSync(options.dataDir)) {
    return { checked_at: now.toISOString(), max_age_days: maxAgeDays, stale };
  }

  const countries = readdirSync(options.dataDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  for (const cc of countries) {
    const filePath = join(options.dataDir, cc, "helplines.json");
    if (!existsSync(filePath)) continue;

    let data: { country?: string; records?: Array<{ id?: string; verified_at?: string }> };
    try {
      data = JSON.parse(readFileSync(filePath, "utf8")) as typeof data;
    } catch {
      continue;
    }

    const country = (data.country ?? cc).toUpperCase();
    for (const record of data.records ?? []) {
      if (typeof record.verified_at !== "string") continue;
      const verified = Date.parse(`${record.verified_at}T00:00:00Z`);
      if (Number.isNaN(verified)) continue;
      const ageDays = Math.floor((now.getTime() - verified) / (1000 * 60 * 60 * 24));
      if (ageDays > maxAgeDays) {
        stale.push({
          country,
          record_id: record.id ?? "unknown",
          verified_at: record.verified_at,
          age_days: ageDays,
        });
      }
    }
  }

  return { checked_at: now.toISOString(), max_age_days: maxAgeDays, stale };
}
