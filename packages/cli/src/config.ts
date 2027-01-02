/**
 * Project discovery: find and load a user's graft.config, and resolve the env.
 *
 * The config is user-owned TypeScript loaded at runtime (by Node, or by jiti
 * for a file Node can't take), so the CLI works against the same file agents
 * and humans edit — no build step, no codegen. The
 * config contract: export `collections` (a record of defineCollection results)
 * and optionally `contentDir` (relative to the config file; defaults to "content").
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { configFromModule, type ProjectConfig } from "./config-module";
import { findProjectEnvFile } from "./env-file";

export const CONFIG_FILENAMES = [
  "graft.config.ts",
  "graft.config.mts",
  "graft.config.js",
  "graft.config.mjs",
] as const;

export * from "./config-module";

/** Walk up from `cwd` to the first directory containing a graft.config. */
export function findConfig(cwd: string): string {
  let dir = resolve(cwd);
  for (;;) {
    for (const name of CONFIG_FILENAMES) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new GraftError({
    code: "CONFIG_NOT_FOUND",
    message: `No graft.config.{ts,js} found in ${resolve(cwd)} or any parent directory.`,
    fix: "cd into a Graft project, or scaffold one here with `graft init`.",
  });
}

export async function loadConfig(configPath: string): Promise<ProjectConfig> {
  let mod: Record<string, unknown>;
  try {
    mod = await importModule(configPath);
  } catch (error) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `Failed to load ${configPath}: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Fix the error in graft.config.ts. It must be importable and export `collections` (a record of defineCollection results).",
    });
  }

  return configFromModule(mod, configPath);
}

/** Node's loader, then jiti, whose error is the one worth reporting: it reads everything. */
async function importModule(configPath: string): Promise<Record<string, unknown>> {
  try {
    const { importConfig } = await import("./native-config");
    return await importConfig(configPath);
  } catch {
    const { createJiti } = await import("jiti");
    // moduleCache off so `graft dev` reloads pick up config edits; the transform
    // cache (fsCache) stays on — it is keyed by content, so edits still invalidate.
    return createJiti(configPath, { moduleCache: false }).import(configPath);
  }
}

/**
 * Load the nearest .env walking up from `startDir` (repo-root .env in the
 * monorepo case). Existing environment variables win over file values.
 */
export function loadProjectEnv(startDir: string): void {
  const file = findProjectEnvFile(startDir);
  if (!file) return;
  try {
    process.loadEnvFile(file);
  } catch {
    /* unreadable file — rely on the ambient environment */
  }
}

export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url) return url;
  throw new GraftError({
    code: "ENV_VAR_MISSING",
    message: "DATABASE_URL is not set.",
    fix: "Add DATABASE_URL=postgres://… to the project's .env (any parent directory works) or export it in the environment.",
    details: { variable: "DATABASE_URL" },
  });
}
