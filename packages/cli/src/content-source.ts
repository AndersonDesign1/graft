/**
 * What a project's content source decides for the CLI: which store a writing
 * surface mounts, and which commands have nothing to act on.
 */
import { GraftError } from "@usegraft/core/contracts";
import type { ContentStore, MirrorResult } from "@usegraft/core/compiler";
import type { Database } from "@usegraft/core/db";
import type { ProjectConfig } from "./config";

/**
 * The database store for a database-sourced project, or undefined when the
 * files in git are the source and today's stores apply.
 */
export async function databaseStoreFor(
  config: ProjectConfig,
  db: Database,
  branchId: string,
  /** Where the deploy hooks are kept: the project's own database, not a branch's. */
  workspaceDb: Database = db,
  /**
   * Whether a deploy hook may call this machine (localhost). Only for a
   * process that runs on the operator's own machine: a loopback bind, or the
   * stdio MCP server. Anywhere else a hook is held to public addresses.
   */
  allowLoopbackHooks = false,
): Promise<ContentStore | undefined> {
  if (config.content.source !== "database") return undefined;
  const { DatabaseStore, fireDeployHooks } = await import("@usegraft/core/compiler");
  const mirror =
    config.content.mirror?.mode === "each" ? await mirrorFor(config, db, branchId) : undefined;
  return new DatabaseStore({
    db,
    branchId,
    collections: config.collections,
    mdxTrust: config.mdxTrust,
    // After every publish: the git mirror when it runs per publish, then the
    // deploy hooks, so a site that caches pages hears that they changed.
    onPublished: async (paths) => {
      await mirror?.();
      await fireDeployHooks(
        workspaceDb,
        { event: "publish", branch: branchId, paths },
        { allowLoopback: allowLoopbackHooks },
      );
    },
  });
}

/**
 * A function that commits what was published since the last run, when the
 * project mirrors to git and a repository is configured. Warns once and
 * returns undefined when the repository variables are missing, because the
 * content is live either way and the mirror is a record.
 */
export async function mirrorFor(
  config: ProjectConfig,
  db: Database,
  branchId: string,
): Promise<(() => Promise<MirrorResult>) | undefined> {
  if (config.content.source !== "database" || !config.content.mirror) return undefined;
  const { githubStoreFromEnv, mirrorToGit } = await import("@usegraft/core/compiler");
  const github = githubStoreFromEnv({
    contentDir: config.contentDir,
    projectRoot: config.projectDir,
  });
  if (!github) {
    console.warn(
      "graft: content.mirror is set, but GRAFT_GITHUB_REPO is not, so nothing is mirrored to git. Set it and GRAFT_GITHUB_TOKEN (or the GitHub App variables).",
    );
    return undefined;
  }
  const via = config.content.mirror.via ?? "commit";
  return async () => {
    const result = await mirrorToGit({ db, github, branchId, via });
    if (result.status === "mirrored") {
      // stderr: under `graft mcp`, stdout is the protocol stream.
      console.error(
        `graft: mirrored ${result.paths.length} change(s) to git${result.commit ? `: ${result.commit.url}` : ""}`,
      );
    }
    return result;
  };
}

/**
 * For `mode: "batch"` under a long-running server: mirror every
 * `everyMinutes` (default 60). Returns a stop function.
 */
export async function startMirrorSchedule(
  config: ProjectConfig,
  db: Database,
  branchId: string,
): Promise<() => void> {
  if (config.content.mirror?.mode !== "batch") return () => {};
  const run = await mirrorFor(config, db, branchId);
  if (!run) return () => {};
  const minutes = config.content.mirror.everyMinutes ?? 60;
  const timer = setInterval(() => {
    run().catch((error: unknown) => {
      console.error(`graft: mirror: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, minutes * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

/** Refuse a command that reads or rewrites files, in a project whose files are not the source. */
export function assertGitSourced(config: ProjectConfig, what: string, fix: string): void {
  if (config.content.source !== "database") return;
  throw new GraftError({
    code: "CONTENT_SOURCE_MISMATCH",
    message: `This project keeps its content in the database, so ${what} has nothing to act on.`,
    fix,
    details: { source: config.content.source },
  });
}
