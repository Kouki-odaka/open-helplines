// SPDX-License-Identifier: Apache-2.0

/**
 * Rebuild data/index.json from per-country helplines.json files.
 */

import { readdirSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import type { CountryIndex, GlobalIndex } from "../types/helpline.js";

/** ISO 3166-1 alpha-2 → English display name for currently covered countries */
const COUNTRY_NAMES: Record<string, string> = {
  AU: "Australia",
  BD: "Bangladesh",
  BR: "Brazil",
  CA: "Canada",
  CN: "China",
  DE: "Germany",
  EG: "Egypt",
  FR: "France",
  GB: "United Kingdom",
  ID: "Indonesia",
  IN: "India",
  JP: "Japan",
  KR: "South Korea",
  MX: "Mexico",
  NG: "Nigeria",
  NZ: "New Zealand",
  PH: "Philippines",
  PK: "Pakistan",
  RU: "Russia",
  TR: "Turkey",
  UA: "Ukraine",
  US: "United States",
  VN: "Vietnam",
  ZA: "South Africa",
};

export interface BuildIndexOptions {
  dataDir: string;
  outputPath: string;
  schemaVersion?: string;
  now?: Date;
}

export function buildGlobalIndex(options: BuildIndexOptions): GlobalIndex {
  const now = options.now ?? new Date();
  const schemaVersion = options.schemaVersion ?? "1.0.0";
  const countries: CountryIndex[] = [];
  let totalRecords = 0;

  if (existsSync(options.dataDir)) {
    const dirs = readdirSync(options.dataDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();

    for (const dirName of dirs) {
      const relativePath = `data/countries/${dirName}/helplines.json`;
      const filePath = join(options.dataDir, dirName, "helplines.json");
      if (!existsSync(filePath)) continue;

      let data: { country?: string; records?: Array<{ verified_at?: string }> };
      try {
        data = JSON.parse(readFileSync(filePath, "utf8")) as typeof data;
      } catch {
        continue;
      }

      const records = data.records ?? [];
      if (records.length === 0) continue;

      const countryCode = (data.country ?? dirName).toUpperCase();
      const latestVerified = records
        .map((r) => r.verified_at)
        .filter((d): d is string => typeof d === "string")
        .sort()
        .at(-1);

      countries.push({
        country: countryCode,
        name: COUNTRY_NAMES[countryCode] ?? countryCode,
        data_files: [relativePath],
        record_count: records.length,
        updated_at: latestVerified
          ? `${latestVerified}T00:00:00Z`
          : now.toISOString(),
      });
      totalRecords += records.length;
    }
  }

  return {
    schema_version: schemaVersion,
    generated_at: now.toISOString(),
    countries,
    total_records: totalRecords,
  };
}

export function writeGlobalIndex(options: BuildIndexOptions): GlobalIndex {
  const index = buildGlobalIndex(options);
  const payload = {
    $schema: "../schemas/helpline.schema.json#/$defs/GlobalIndex",
    ...index,
  };
  mkdirSync(dirname(options.outputPath), { recursive: true });
  writeFileSync(options.outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return index;
}
