/**
 * @usegraft/core/db
 * Postgres + Drizzle client and schema. The Phase 4 branching abstraction lives in
 * ./branch: `resolveBranchScope` + overlay-aware `readContent`/`searchContent`.
 */
export * from "./accounts";
export * from "./studio-data";
export * from "./approvals";
export * from "./audit";
export * from "./branch";
export * from "./bundled-migrate";
export { BUNDLED_MIGRATIONS } from "./bundled-migrations";
export * from "./client";
export * from "./compilations";
export * from "./content";
export * from "./diff";
export * from "./harden";
export * from "./ledger";
export * from "./migrate";
export * from "./neon";
export * from "./project";
export * from "./reader";
export * from "./revisions";
export * from "./schema";
export * from "./search";
export * from "./static";
export * from "./file-lock";

// Re-export the query operators consumers need, so downstream packages (core/client,
// functions) never depend on drizzle-orm directly — one drizzle version, owned here.
export { and, asc, count, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
