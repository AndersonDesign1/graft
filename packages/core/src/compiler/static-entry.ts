/**
 * `@usegraft/core/compiler/static`: compiling and editing a static project's files,
 * with no MDX parser, no network code and no Postgres behind it. Loading the
 * root entry costs more than most commands take to run, so the CLI, and the
 * MCP tools it shares, import what they need from here. The parser loads on
 * the first body that has no cached scan.
 *
 * Everything here is also exported from the root entry.
 */
export * from "./parse";
export * from "./content-files";
export * from "./paths";
export * from "./validate";
export * from "./compile-static";
export * from "./in-turn";
export * from "./serialize";
export * from "./notify";
export * from "./review-rule";
export * from "./references";
export * from "./setup-status";
export * from "./store/types";
export { gitBlobSha } from "./store/blob";
export { assertDiscardable } from "./store/conflict";
export { FilesystemStore } from "./store/filesystem";
export { trimChar, withoutTrailingSlashes } from "./store/trim";
