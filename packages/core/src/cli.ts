// SPDX-License-Identifier: Apache-2.0

/**
 * CLI entry point for @open-helplines/core.
 *
 * Commands:
 *   validate [--country <cc>] [--schema <path>] [--output json]
 *   health-check [--all-countries] [--country <cc>] [--timeout <ms>] [--retries <n>] [--output json]
 *   stale-check [--max-age-days <n>] [--output json]
 *   build-index [--output <path>]
 *
 * Exit codes:
 *   0   success (or health-check with failures still exits 0 when used informationally)
 *   1   validation / unexpected errors
 */

import { readdirSync, existsSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { loadHelplineFile } from "./validator/loader.js";
import { ValidatorChain } from "./validator/validator-chain.js";
import { SchemaValidator, validateHelplineFileRoot } from "./validator/validators/schema-validator.js";
import type { ValidationError } from "./validator/types.js";
import { runUrlHealthCheck } from "./health/url-health.js";
import { runStaleCheck } from "./health/stale-check.js";
import { writeGlobalIndex } from "./health/build-index.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_DATA_DIR = "data/countries";
const DEFAULT_SCHEMA_PATH = "schemas/helpline.schema.json";
const DEFAULT_INDEX_PATH = "data/index.json";
const HELPLINES_FILE = "helplines.json";

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

interface CliArgs {
  command: string;
  country: string | null;
  schemaPath: string | null;
  outputJson: boolean;
  allCountries: boolean;
  timeoutMs: number;
  retries: number;
  maxAgeDays: number;
  outputPath: string | null;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);
  const command = args[0] ?? "";
  let country: string | null = null;
  let schemaPath: string | null = null;
  let outputJson = false;
  let allCountries = false;
  let timeoutMs = 15000;
  let retries = 2;
  let maxAgeDays = 180;
  let outputPath: string | null = null;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--country" && args[i + 1] !== undefined) {
      country = args[++i] ?? null;
    } else if (arg === "--schema" && args[i + 1] !== undefined) {
      schemaPath = args[++i] ?? null;
    } else if (arg === "--output" && args[i + 1] !== undefined) {
      const next = args[++i];
      if (next === "json") {
        outputJson = true;
      } else if (next !== undefined) {
        outputPath = next;
      }
    } else if (arg === "--all-countries") {
      allCountries = true;
    } else if (arg === "--timeout" && args[i + 1] !== undefined) {
      timeoutMs = Number(args[++i]);
    } else if (arg === "--retries" && args[i + 1] !== undefined) {
      retries = Number(args[++i]);
    } else if (arg === "--max-age-days" && args[i + 1] !== undefined) {
      maxAgeDays = Number(args[++i]);
    }
  }

  return {
    command,
    country,
    schemaPath,
    outputJson,
    allCountries,
    timeoutMs,
    retries,
    maxAgeDays,
    outputPath,
  };
}

// ---------------------------------------------------------------------------
// CLI router
// ---------------------------------------------------------------------------

const cliArgs = parseArgs();

if (cliArgs.command === "validate") {
  runValidate(cliArgs);
} else if (cliArgs.command === "health-check") {
  void runHealthCheck(cliArgs);
} else if (cliArgs.command === "stale-check") {
  runStale(cliArgs);
} else if (cliArgs.command === "build-index") {
  runBuildIndex(cliArgs);
} else {
  console.error(`Unknown command: ${cliArgs.command || "(none)"}`);
  console.error(
    "Usage: node dist/cli.js <validate|health-check|stale-check|build-index> [options]",
  );
  process.exit(1);
}

// ---------------------------------------------------------------------------
// validate command
// ---------------------------------------------------------------------------

interface ValidationReport {
  country: string;
  status: "pass" | "fail" | "skip";
  records_checked: number;
  errors: ValidationError[];
  warnings: ValidationError[];
}

function runValidate(args: CliArgs): void {
  const repoRoot = findRepoRoot();
  const dataDir = join(repoRoot, DEFAULT_DATA_DIR);
  const schemaPath = args.schemaPath
    ? resolve(args.schemaPath)
    : join(repoRoot, DEFAULT_SCHEMA_PATH);

  if (!existsSync(schemaPath)) {
    console.error(`Schema not found: ${schemaPath}`);
    process.exit(1);
  }

  const chain = new ValidatorChain().add(new SchemaValidator(schemaPath));

  const allCountries = readdirSync(dataDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const targetCountries = args.country !== null ? [args.country] : allCountries;

  const reports: ValidationReport[] = targetCountries.map((cc) =>
    buildReport(cc, dataDir, chain, schemaPath),
  );

  const failCount = reports.filter((r) => r.status === "fail").length;

  if (args.outputJson) {
    emitJson(reports, args.country);
  } else {
    emitText(reports);
  }

  process.exit(failCount > 0 ? 1 : 0);
}

// ---------------------------------------------------------------------------
// health-check command
// ---------------------------------------------------------------------------

async function runHealthCheck(args: CliArgs): Promise<void> {
  const repoRoot = findRepoRoot();
  const dataDir = join(repoRoot, DEFAULT_DATA_DIR);

  const report = await runUrlHealthCheck({
    dataDir,
    timeoutMs: Number.isFinite(args.timeoutMs) ? args.timeoutMs : 15000,
    retries: Number.isFinite(args.retries) ? args.retries : 2,
    country: args.allCountries ? null : args.country,
  });

  if (args.outputJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const r of report.results) {
      const flag = r.ok ? "OK" : "FAIL";
      const detail = r.off_domain_redirect
        ? `OFF-DOMAIN → ${r.final_url}`
        : r.error ?? String(r.status ?? "");
      console.log(`[${flag}] ${r.country}/${r.record_id} ${r.field}: ${r.url} ${detail}`);
    }
    console.log(
      `\nHealth check: ${report.summary.ok}/${report.summary.total} ok, ` +
        `${report.summary.failed} failed, ` +
        `${report.summary.off_domain_redirects} off-domain redirect(s)`,
    );
  }

  // Informational: exit 0 so weekly/CI bulkhead jobs can parse JSON even with failures
  process.exit(0);
}

// ---------------------------------------------------------------------------
// stale-check command
// ---------------------------------------------------------------------------

function runStale(args: CliArgs): void {
  const repoRoot = findRepoRoot();
  const dataDir = join(repoRoot, DEFAULT_DATA_DIR);
  const report = runStaleCheck({
    dataDir,
    maxAgeDays: Number.isFinite(args.maxAgeDays) ? args.maxAgeDays : 180,
  });

  if (args.outputJson) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const entry of report.stale) {
      console.log(
        `[STALE] ${entry.country}/${entry.record_id}: verified_at=${entry.verified_at} (${entry.age_days} days)`,
      );
    }
    console.log(`\nStale check: ${report.stale.length} entry(entries) older than ${report.max_age_days} days`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------
// build-index command
// ---------------------------------------------------------------------------

function runBuildIndex(args: CliArgs): void {
  const repoRoot = findRepoRoot();
  const dataDir = join(repoRoot, DEFAULT_DATA_DIR);
  const outputPath = args.outputPath
    ? resolve(args.outputPath)
    : join(repoRoot, DEFAULT_INDEX_PATH);

  const index = writeGlobalIndex({ dataDir, outputPath });
  console.log(
    `Wrote ${outputPath}: ${index.countries.length} countries, ${index.total_records} records`,
  );
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Per-country report
// ---------------------------------------------------------------------------

function buildReport(
  country: string,
  dataDir: string,
  chain: ValidatorChain,
  schemaPath: string,
): ValidationReport {
  const filePath = join(dataDir, country, HELPLINES_FILE);

  if (!existsSync(filePath)) {
    return { country, status: "skip", records_checked: 0, errors: [], warnings: [] };
  }

  const loaded = loadHelplineFile(filePath);
  if (!loaded.ok) {
    return {
      country,
      status: "fail",
      records_checked: 0,
      errors: loaded.errors,
      warnings: [],
    };
  }

  const rootErrors = validateHelplineFileRoot(schemaPath, loaded.value);
  if (rootErrors.length > 0) {
    return { country, status: "fail", records_checked: 0, errors: rootErrors, warnings: [] };
  }

  const records = loaded.value.records;
  const results = chain.validateBatch(records);

  const allErrors: ValidationError[] = [];
  const allWarnings: ValidationError[] = [];

  results.forEach((result, idx) => {
    const id = records[idx]?.id ?? `record[${idx}]`;
    result.errors.forEach((e) => allErrors.push({ ...e, path: `/${id}${e.path}` }));
    result.warnings.forEach((w) => allWarnings.push({ ...w, path: `/${id}${w.path}` }));
  });

  return {
    country,
    status: allErrors.length > 0 ? "fail" : "pass",
    records_checked: records.length,
    errors: allErrors,
    warnings: allWarnings,
  };
}

// ---------------------------------------------------------------------------
// Output formatters
// ---------------------------------------------------------------------------

function emitText(reports: ValidationReport[]): void {
  let totalErrors = 0;
  let totalRecords = 0;

  for (const r of reports) {
    totalRecords += r.records_checked;
    if (r.status === "pass") {
      console.log(`[PASS] ${r.country}: ${r.records_checked} record(s)`);
    } else if (r.status === "skip") {
      console.log(`[SKIP] ${r.country}: no data file`);
    } else {
      r.errors.forEach((e) => {
        console.error(`[FAIL] ${r.country}${e.path}: ${e.message}`);
        totalErrors++;
      });
    }
    r.warnings.forEach((w) => console.warn(`[WARN] ${r.country}${w.path}: ${w.message}`));
  }

  const passCount = reports.filter((r) => r.status === "pass").length;
  const skipCount = reports.filter((r) => r.status === "skip").length;
  console.log(
    `\nValidation complete: ${passCount} passed, ${skipCount} skipped, ` +
      `${totalRecords} records checked, ${totalErrors} error(s)`,
  );
}

function emitJson(reports: ValidationReport[], singleCountry: string | null): void {
  if (singleCountry !== null && reports.length === 1) {
    const report = reports[0];
    if (report !== undefined) {
      const outPath = `validation-${singleCountry}.json`;
      writeFileSync(outPath, JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
    }
  } else {
    console.log(JSON.stringify(reports, null, 2));
  }
}

// ---------------------------------------------------------------------------
// Repo root detection
// ---------------------------------------------------------------------------

function findRepoRoot(): string {
  let dir = resolve(__dirname);
  for (let i = 0; i < 10; i++) {
    if (existsSync(join(dir, DEFAULT_SCHEMA_PATH))) return dir;
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}
