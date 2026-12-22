/**
 * Copying a database-sourced project's published content into git.
 *
 * Git is a record here, never a source (ADR 0007): the content is already
 * live when the mirror runs, so nothing the mirror does can change the site.
 * Each run compares every path's live version with what it last committed,
 * and sends the difference as one commit (or one pull request, merged at once
 * when the branch allows), so a day of publishing costs one or two CI runs
 * instead of one per publish.
 */
import type { Database } from "@usegraft/db";
import type { GitHubStore } from "./store/github/store";
import type { ReviewRequest } from "./store/types";

export type MirrorMode = "batch" | "each";

export interface MirrorConfig {
  /** `each`: after every publish. `batch`: on a schedule, or when asked. */
  mode: MirrorMode;
  /** How changes reach the branch. Default `commit`. */
  via?: "commit" | "pull-request";
  /** For `batch` under `graft serve`: minutes between runs. Default 60. */
  everyMinutes?: number;
}

export interface MirrorOptions {
  db: Database;
  github: GitHubStore;
  branchId?: string;
  via?: "commit" | "pull-request";
}

export type MirrorResult =
  | {
      status: "mirrored";
      paths: string[];
      commit: { sha: string; url: string } | null;
      review?: ReviewRequest;
      /** False when a pull request was opened and GitHub would not merge it yet. */
      merged: boolean;
    }
  | { status: "up-to-date" }
  /** Another process holds the mirror lock; it will commit these changes. */
  | { status: "busy" };

/** Commit whatever was published since the last run. */
export async function mirrorToGit(options: MirrorOptions): Promise<MirrorResult> {
  const branch = options.branchId ?? "main";
  const { liveVersions, mirroredVersions, withMirrorLock } = await import("@usegraft/db");
  /** What earlier rounds of this run sent, so one GitHub is holding is not sent forever. */
  const sent = new Map<string, string | null>();
  let result: MirrorResult | undefined;
  for (;;) {
    const round = await withMirrorLock(options.db, branch, (tx) => mirrorOnce(tx, branch, options));
    // Whoever holds the lock looks again once it lets go, as below.
    if (!round) return result ?? { status: "busy" };
    result = result ? combine(result, round.result) : round.result;
    for (const { path, version } of round.changed) sent.set(path, version);
    // A publish that landed while this held the lock was told "busy" and left
    // to this run. It committed before it asked, so it shows up here.
    const [live, mirrored] = await Promise.all([
      liveVersions(options.db, branch),
      mirroredVersions(options.db, branch),
    ]);
    const missed = outstanding(live, mirrored).filter(
      (path) => !sent.has(path) || sent.get(path) !== live.get(path),
    );
    if (missed.length === 0) return result;
  }
}

interface MirrorRound {
  result: Exclude<MirrorResult, { status: "busy" }>;
  changed: Array<{ path: string; version: string | null }>;
}

type MirrorTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Paths whose live version is not the one the mirror last committed, in order. */
function outstanding(
  live: ReadonlyMap<string, string | null>,
  mirrored: ReadonlyMap<string, string | null>,
): string[] {
  return (
    [...live.entries()]
      .filter(([path, version]) => mirrored.get(path) !== version)
      // A path never mirrored and deleted before the first run was never in git.
      .filter(([path, version]) => !(version === null && !mirrored.has(path)))
      .map(([path]) => path)
      .sort((a, b) => a.localeCompare(b))
  );
}

/** One pass over what is live, inside the mirror lock. */
async function mirrorOnce(
  tx: MirrorTx,
  branch: string,
  options: MirrorOptions,
): Promise<MirrorRound> {
  const { liveVersions, mirroredVersions, readHeads, recordMirrored } =
    await import("@usegraft/db");
  const mirrored = await mirroredVersions(tx, branch);
  const paths = outstanding(await liveVersions(tx, branch), mirrored);
  // Bytes, version and author come from this one read. A publish can land at
  // any moment, and a version read apart from its bytes would be recorded
  // against the wrong ones, which later reads as up to date.
  const changed = (await readHeads(tx, branch, { paths })).flatMap(({ path, published }) =>
    published && published.version !== mirrored.get(path)
      ? [{ path, raw: published.raw, version: published.version, who: published.actorName }]
      : [],
  );
  if (changed.length === 0) return { result: { status: "up-to-date" }, changed };

  const lines = changed.map(
    ({ path, version, who }) =>
      `- ${version === null ? "Delete" : "Update"} ${path}${who ? ` (${who})` : ""}`,
  );
  const message = [
    changed.length === 1
      ? `content: ${changed[0]?.version === null ? "delete" : "update"} ${changed[0]?.path}`
      : `content: ${changed.length} changes published in Graft`,
    "",
    "Published from the database. The site already serves these changes.",
    "",
    ...lines,
  ].join("\n");

  const committed = await options.github.commitFiles(
    changed.map(({ path, raw }) => ({ path, raw })),
    { message, via: options.via ?? "commit" },
  );
  // A pull request still waiting on checks or a review hasn't put anything
  // in git yet. Left unrecorded, the next run tries again, on the same
  // pull request.
  if (committed.merged) {
    await recordMirrored(
      tx,
      branch,
      changed.map(({ path, version }) => ({ path, version })),
      committed.commit?.sha ?? null,
    );
  }
  return {
    result: {
      status: "mirrored",
      paths: changed.map((c) => c.path),
      commit: committed.commit,
      merged: committed.merged,
      ...(committed.review ? { review: committed.review } : {}),
    },
    changed,
  };
}

/** Two rounds of one run as one result: every path, and the latest commit. */
function combine(before: MirrorResult, after: MirrorRound["result"]): MirrorResult {
  if (after.status !== "mirrored") return before;
  if (before.status !== "mirrored") return after;
  return { ...after, paths: [...new Set([...before.paths, ...after.paths])].sort() };
}
