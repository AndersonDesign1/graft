/**
 * graft merge — fold a branch back into its target, dry-run by default.
 *
 * Content is git-authoritative (top invariant), so merging content is a git
 * merge of the authored files followed by a recompile of the target — this
 * command does NOT touch git. Run it from a working tree that already contains
 * the merged content (and the branch's migrations/ files). What it does do:
 *
 *   1. Replay the migrations ledger: every migration applied on the branch but
 *      not the target. Data migrations run for real against the target's rows
 *      (updates + ledger row in one transaction, before any branch rows move);
 *      content migrations only record a ledger row — their file rewrites are
 *      already in the git tree being compiled.
 *   2. Catch the branch's rows up: a data migration that ran on the target
 *      after the branch was created never saw the rows the branch made, and
 *      the target won't run it again, so it runs on the branch first.
 *   3. Apply data deltas: move the branch's data_records rows onto the target
 *      (a branch's rows are exactly the rows created on it — data reads are
 *      exact-branch until the tombstone/inheritance decision lands).
 *   4. Recompile: project the working tree into the target's content_index.
 *
 * `--apply` is the operator's consent, same contract as `graft migrate`.
 */
import { basename } from "node:path";
import type { ContentChangeEvent } from "@usegraft/compiler";
import { GraftError } from "@usegraft/contracts";
import type { ChangeSet, MigrationAppliedRow } from "@usegraft/db";
import { findConfig, loadConfig, loadProjectEnv, requireDatabaseUrl } from "../config";
import { assertGitSourced } from "../content-source";
import { discoverMigrations } from "./migrate";

export interface MergeCommandOptions {
  cwd: string;
  /** The branch being merged (the source). */
  branch: string;
  /** The merge target. Defaults to "main". */
  into?: string;
  /** Execute the merge. Defaults to false — report the plan. */
  apply?: boolean;
  /** For branch rows that may already have a newer migration's shape. Without it they stop the merge. */
  unclearRows?: string;
}

export interface MergeCommandResult {
  /** Ledger ids replayed onto the target (in file order). */
  replayed: string[];
  /** The target's data migrations run on the branch's rows before they moved. */
  caughtUp: string[];
  /** Ids of branch rows that could be in either shape, so --unclear-rows decides. */
  unclearRows: string[];
  /** data_records rows moved (dry-run: rows that would move). */
  dataMoved: number;
  /** The recompile's ChangeSet (apply only). */
  compiled?: ChangeSet;
  didApply: boolean;
}

/**
 * The ledger rows the branch has that the target lacks, in migration-id
 * (= file) order — the replay plan. Pure so it is unit-testable.
 */
export function pendingLedgerRows(
  branchRows: MigrationAppliedRow[],
  targetRows: MigrationAppliedRow[],
): MigrationAppliedRow[] {
  const applied = new Set(targetRows.map((row) => row.migrationId));
  return branchRows
    .filter((row) => !applied.has(row.migrationId))
    .sort((a, b) => a.migrationId.localeCompare(b.migrationId));
}

export async function mergeCommand(options: MergeCommandOptions): Promise<MergeCommandResult> {
  const into = options.into ?? "main";

  // Topology guards run before any config/db work.
  if (options.branch === into) {
    throw new GraftError({
      code: "BRANCH_INVALID",
      message: `Cannot merge "${options.branch}" into itself.`,
      fix: "Pass the preview branch as the argument and the target via --into (default: main).",
      details: { branch: options.branch, into },
    });
  }
  if (options.branch === "main") {
    throw new GraftError({
      code: "BRANCH_INVALID",
      message: "main is the root of the topology and cannot be merged into another branch.",
      fix: "Merge preview branches into main (graft merge <branch>), not the other way around.",
      details: { branch: options.branch, into },
    });
  }

  const { unclearRows } = options;
  if (unclearRows !== undefined && unclearRows !== "migrate" && unclearRows !== "keep") {
    throw new GraftError({
      code: "USAGE_INVALID",
      message: `--unclear-rows takes migrate or keep, not "${unclearRows}".`,
      fix: "Pass --unclear-rows migrate to run the migration on those rows, or --unclear-rows keep to leave them as they are.",
      details: { unclearRows },
    });
  }

  loadProjectEnv(options.cwd);
  const config = await loadConfig(findConfig(options.cwd));
  // A merge recompiles the git-merged working tree into the target, and in a
  // database-sourced project that tree is not the content.
  assertGitSourced(
    config,
    "merging a branch's files",
    "Content in the database has no branch merge: make the change on the target branch instead, with graft studio --branch <target> or graft mcp --branch <target>.",
  );
  const url = requireDatabaseUrl();

  const [
    { compile, notifyContentChange, resolveGitSha, revalidateWebhookFromEnv },
    {
      createDb,
      getBranch,
      listAppliedMigrations,
      recordAppliedMigration,
      countBranchRows,
      dataCollections,
      moveDataRecords,
      copyDataRecords,
      resolveBranchHandle,
      scopeWriteBranch,
      withMigrationLock,
    },
    { runDataMigration },
  ] = await Promise.all([
    import("@usegraft/compiler"),
    import("@usegraft/db"),
    import("@usegraft/core"),
  ]);
  // Before any connection opens, so a bad GRAFT_REVALIDATE_URL stops the merge.
  const onContentChange = revalidateWebhookFromEnv();
  const control = createDb(url);

  // Merging requires both ends registered (no tolerant fallback here — a typo
  // must not silently merge into a fresh overlay id).
  const branch = await getBranch(control.db, options.branch).catch(async (e) => {
    await control.close();
    throw e;
  });
  await getBranch(control.db, into).catch(async (e) => {
    await control.close();
    throw e;
  });

  // Each end resolves to its own connection + scope: overlay ends share the
  // control db; a neon end is its own database whose rows live under "main".
  const src = await resolveBranchHandle(control.db, options.branch, { databaseUrl: url });
  const target = await resolveBranchHandle(control.db, into, { databaseUrl: url });
  const srcWrite = scopeWriteBranch(src.scope);
  const targetWrite = scopeWriteBranch(target.scope);
  const sameDb = src.scope.kind === "overlay" && target.scope.kind === "overlay";

  // The target's recompile, sent to the app once both locks are released.
  let mergedChange: ContentChangeEvent | undefined;
  const run = async (): Promise<MergeCommandResult> => {
    const [branchLedger, targetLedger] = await Promise.all([
      listAppliedMigrations(src.db, srcWrite),
      listAppliedMigrations(target.db, targetWrite),
    ]);
    const pending = pendingLedgerRows(branchLedger, targetLedger);

    // Every pending ledger id must have its migrations/<id>.ts present — for
    // data migrations to run, and for content migrations as the cheap proxy
    // that the git merge (which carries both the migration file and the
    // rewritten content) actually happened.
    const discovered = await discoverMigrations(config.migrationsDir);
    const byId = new Map(discovered.map((m) => [m.id, m]));
    // Only those applied after the branch was created: its rows are the ones
    // created on it, and by then the older migrations were part of the schema.
    const collectionsWithRows = new Set(await dataCollections(src.db, srcWrite));
    const catchUp = pendingLedgerRows(targetLedger, branchLedger).filter(
      (row) =>
        row.kind === "data" &&
        row.appliedAt > branch.createdAt &&
        collectionsWithRows.has(row.collection),
    );
    const missing = [...pending, ...catchUp].filter((row) => !byId.has(row.migrationId));
    if (missing.length > 0) {
      throw new GraftError({
        code: "MIGRATION_FAILED",
        message: `This merge needs ${missing.length} migration(s) with no file in ${basename(config.migrationsDir)}/: ${missing.map((row) => row.migrationId).join(", ")}.`,
        fix: "git-merge the branch first. The merged tree must contain both branches' migrations/ files (and their rewritten content) before `graft merge` replays the ledger.",
        details: { missing: missing.map((row) => row.migrationId) },
      });
    }

    const gitSha = resolveGitSha(config.projectDir);
    const replayed: string[] = [];

    // The branch's own rows first. If one of them stops the merge, the target
    // hasn't been touched.
    const caughtUp: string[] = [];
    const unclear = new Set<string>();
    const branchRows = new Map<string, Record<string, unknown>>();
    const targetRows = new Map<string, Record<string, unknown>>();
    for (const row of catchUp) {
      const migration = byId.get(row.migrationId)?.migration;
      if (migration?.kind !== "data") continue;
      const report = await runDataMigration({
        db: src.db,
        migration,
        migrationId: row.migrationId,
        branchId: srcWrite,
        gitSha,
        apply: options.apply,
        // The branch's code may have had the new shape for a while: the Git
        // merge brings it, and the migration file, before this runs.
        mixedShapes: unclearRows ?? "stop",
        earlier: branchRows,
      });
      const either = report.unclear ?? [];
      for (const id of either) unclear.add(id);
      console.log(
        options.apply
          ? `ran ${row.migrationId} on "${options.branch}" before moving its rows — ${report.changed} updated, ${report.unchanged} unchanged`
          : `would run ${row.migrationId} on "${options.branch}" before moving its rows — ${report.changed} of ${report.rows} row(s)`,
      );
      if (either.length > 0 && !unclearRows) {
        console.log(
          `  ${either.length} of them may already have the new shape: ${either.join(", ")}\n  --apply stops there until you add --unclear-rows migrate or --unclear-rows keep`,
        );
      }
      caughtUp.push(row.migrationId);
    }

    // Replay BEFORE moving data rows: the branch's rows were already migrated
    // on the branch, so only the target's pre-existing rows need transforming.
    for (const row of pending) {
      const entry = byId.get(row.migrationId);
      if (!entry) continue; // unreachable — missing ids rejected above
      const { migration } = entry;
      const label = `${row.migrationId} [${row.kind}] ${row.collection}`;

      if (migration.kind === "data") {
        const report = await runDataMigration({
          db: target.db,
          migration,
          migrationId: row.migrationId,
          branchId: targetWrite,
          gitSha,
          apply: options.apply,
          earlier: targetRows,
        });
        console.log(
          options.apply
            ? `replayed ${label} — ${report.changed} row(s) updated on "${into}", ${report.unchanged} unchanged`
            : `would replay ${label} — ${report.changed} of ${report.rows} row(s) on "${into}"`,
        );
      } else if (options.apply) {
        // Content rewrites arrive via the git merge; the recompile below
        // projects them. Recording the ledger row is what stops the target
        // from re-running the codemod.
        await recordAppliedMigration(target.db, {
          branchId: targetWrite,
          migrationId: row.migrationId,
          kind: "content",
          collection: row.collection,
          docCount: row.docCount,
          gitSha,
        });
        console.log(`recorded ${label} — content arrived via the git merge`);
      } else {
        console.log(`would record ${label} — content arrives via the git merge`);
      }
      replayed.push(row.migrationId);
    }
    if (pending.length === 0) console.log(`Ledger: nothing to replay on "${into}".`);

    // Data deltas. Same database (overlay → overlay): move the rows by
    // rewriting branch_id. Different databases (a neon end): additively copy
    // them — a neon fork started with empty operational data, so everything
    // it holds is branch-created.
    const counts = await countBranchRows(src.db, srcWrite);
    const verb = sameDb ? "move" : "copy";
    let dataMoved = counts.data;
    if (options.apply && counts.data > 0) {
      dataMoved = sameDb
        ? await moveDataRecords(control.db, { from: options.branch, into })
        : await copyDataRecords(src.db, target.db, {
            fromBranch: srcWrite,
            intoBranch: targetWrite,
          });
      console.log(
        `${verb === "move" ? "moved" : "copied"} ${dataMoved} data_records row(s) from "${options.branch}" onto "${into}"`,
      );
    } else {
      console.log(
        counts.data > 0
          ? `would ${verb} ${counts.data} data_records row(s) from "${options.branch}" onto "${into}"`
          : `Data: "${options.branch}" owns no data_records rows.`,
      );
    }

    // Recompile the (git-merged) working tree into the target.
    let compiled: ChangeSet | undefined;
    if (options.apply) {
      const result = await compile({
        db: target.db,
        contentDir: config.contentDir,
        collections: config.collections,
        mdxTrust: config.mdxTrust,
        branchId: targetWrite,
        gitSha,
      });
      compiled = result.changes;
      console.log(
        `recompiled "${into}": +${compiled.added.length} ~${compiled.changed.length} -${compiled.removed.length} (${compiled.unchanged} unchanged)`,
      );
      mergedChange = { branch: targetWrite, gitSha: result.gitSha, changes: compiled };
      console.log(
        `\nMerge complete. Drop the branch when you're done with it: graft branch drop ${options.branch}`,
      );
    } else {
      console.log(`would recompile the working tree into "${into}"`);
      console.log(
        `\nDry run — nothing was written. git-merge the branch's commits first if you haven't, then run \`graft merge ${options.branch} --apply\`.`,
      );
    }

    return {
      replayed,
      caughtUp,
      unclearRows: [...unclear],
      dataMoved,
      compiled,
      didApply: options.apply === true,
    };
  };

  try {
    // --apply writes the target's ledger and reads the source's, so it holds the
    // `graft migrate --apply` lock on both branches and reads both ledgers inside
    // them: a migration cannot land on the source between its ledger snapshot
    // and the rows moving. The locks are taken in registry-name order (two Neon
    // forks both write "main", each in its own database), so two
    // merges running in opposite directions cannot each hold one and wait on
    // the other.
    if (!options.apply) return await run();
    const [first, second] = [
      { db: src.db, branch: srcWrite, name: options.branch },
      { db: target.db, branch: targetWrite, name: into },
    ].sort((a, b) => a.name.localeCompare(b.name));
    const waitFor = (name: string) => () =>
      console.log(`A migration or merge is running on "${name}"; waiting for it to finish…`);
    try {
      return await withMigrationLock(
        first.db,
        first.branch,
        () => withMigrationLock(second.db, second.branch, run, { onWait: waitFor(second.name) }),
        { onWait: waitFor(first.name) },
      );
    } finally {
      // After the locks are released: a slow revalidate route must not hold up
      // a migration or merge waiting on either branch. In `finally` so a
      // recompile that landed is announced even if something after it threw.
      // notifyContentChange never throws, so that error still propagates.
      if (mergedChange) {
        const refresh = await notifyContentChange(onContentChange, mergedChange);
        if (refresh?.ok) console.log(`told the app to refresh "${into}"`);
      }
    }
  } finally {
    await src.close();
    await target.close();
    await control.close();
  }
}
