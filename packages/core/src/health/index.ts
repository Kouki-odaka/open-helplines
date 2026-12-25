// SPDX-License-Identifier: Apache-2.0

export { registrableDomain, isOffDomainRedirect } from "./registrable-domain.js";
export {
  runUrlHealthCheck,
  type UrlHealthResult,
  type UrlHealthReport,
  type HealthCheckOptions,
} from "./url-health.js";
export {
  runStaleCheck,
  type StaleEntry,
  type StaleCheckReport,
  type StaleCheckOptions,
} from "./stale-check.js";
export {
  buildGlobalIndex,
  writeGlobalIndex,
  type BuildIndexOptions,
} from "./build-index.js";
