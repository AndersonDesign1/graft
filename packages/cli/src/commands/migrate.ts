/**
 * graft migrate — run content + data migrations, dry-run by default.
 *
 * Migrations are code: migrations/<seq>-<name>.ts files default-exporting a
 * defineContentMigration (rewrites MDX files, then compiles — the change lands
 * as a reviewable git commit) or defineDataMigration (transforms data_records
 * rows in one transaction). The filename stem is the migration's identity in
 * the migrations_applied ledger; files run in name order. A content migration
 * also leaves a marker, migrations/<id>.applied, to commit with the files it
 * rewrote: the ledger belongs to one database, and the files are shared by
 * every database the project has. Dry-run costs
 * nothing and shows exactly what --apply would do — apply is the operator's
 * explicit consent, the CLI-side analogue of `graft approve`.
 */
import { existsSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ContentChangeEvent } from "@usegraft/compiler";
import { GraftError } from "@usegraft/contracts";
import {
  runContentMigration,
  type AnyContentMigration,
  type ContentMigrationReport,
} from "@usegraft/content-migrations";
import { runDataMigration, type AnyDataMigration, type DataMigrationReport } from "@usegraft/core";
import { createJiti } from "jiti";
import { findConfig, loadConfig, loadProjectEnv, requireDatabaseUrl } from "../config";
import { assertGitSourced } from "../content-source";

export type AnyMigration = AnyContentMigration | AnyDataMigration;

export interface DiscoveredMigration {
  /** Ledger identity: the file name stem (renaming a file makes a new migration). */
  id: string;
  file: string;
  migration: AnyMigration;
}

export interface MigrateCommandOptions {
  cwd: string;
  branchId?: string;
  /** Run the pending migrations. Defaults to false — report what would happen. */
  apply?: boolean;
}

export interface MigrationOutcome {
  id: string;
  kind: "content" | "data";
  collection: string;
  description: string;
  report: Omit<ContentMigrationReport, "previous"> | DataMigrationReport;
}

export interface MigrateCommandResult {
  applied: string[];
  pending: MigrationOutcome[];
  /** True when `pending` was executed rather than dry-run. */
  didApply: boolean;
}

/** Load every migrations/<name>.ts in name order via jiti (user-owned TS, no build). */
export async function discoverMigrations(migrationsDir: string): Promise<DiscoveredMigration[]> {
  if (!existsSync(migrationsDir) || !statSync(migrationsDir).isDirectory()) return [];

  const files = readdirSync(migrationsDir)
    .filter((name) => /\.(ts|mts|js|mjs)$/.test(name))
    .sort()
    .map((name) => join(migrationsDir, name));

  const jiti = createJiti(migrationsDir, { moduleCache: false });
  const discovered: DiscoveredMigration[] = [];
  for (const file of files) {
    const id = basename(file).replace(/\.(ts|mts|js|mjs)$/, "");
    let mod: Record<string, unknown>;
    try {
      mod = (await jiti.import(file)) as Record<string, unknown>;
    } catch (error) {
      throw new GraftError({
        code: "MIGRATION_FAILED",
        message: `Migration file ${basename(file)} failed to load: ${error instanceof Error ? error.message : String(error)}`,
        fix: "Fix the error in the file. It must be importable and default-export defineContentMigration(…) or defineDataMigration(…).",
        details: { file },
      });
    }
    const migration = mod.default as AnyMigration | undefined;
    if (
      !migration ||
      (migration.kind !== "content" && migration.kind !== "data") ||
      typeof migration.transform !== "function"
    ) {
      throw new GraftError({
        code: "MIGRATION_FAILED",
        message: `${basename(file)} does not default-export a migration.`,
        fix: `Add \`export default defineContentMigration({ … })\` (from "@usegraft/content-migrations") or \`export default defineDataMigration({ … })\` (from "@usegraft/core").`,
        details: { file, exports: Object.keys(mod) },
      });
    }
    discovered.push({ id, file, migration });
  }
  return discovered;
}

/** Committed next to a content migration once the files hold its changes. */
function markerPath(file: string): string {
  return file.replace(/\.(ts|mts|js|mjs)$/, ".applied");
}

/**
 * Leave the marker. A warning rather than an error when it can't be written:
 * the migration itself is done, or was done by an earlier run.
 */
function writeMarker(file: string): boolean {
  const marker = markerPath(file);
  try {
    writeFileSync(
      marker,
      "The files in this commit already hold this migration's changes, so `graft migrate` won't make them again on another database. Commit this file with them.\n",
    );
    return true;
  } catch (error) {
    console.warn(
      `Could not write ${marker}: ${error instanceof Error ? error.message : String(error)}. Without it, \`graft migrate --apply\` on another database would change the files again. Create the file by hand and commit it.`,
    );
    return false;
  }
}

export async function migrateCommand(
  options: MigrateCommandOptions,
): Promise<MigrateCommandResult> {
  loadProjectEnv(options.cwd);
  const config = await loadConfig(findConfig(options.cwd));
  const branchId = options.branchId ?? "main";

  const migrations = await discoverMigrations(config.migrationsDir);
  if (migrations.length === 0) {
    console.log(
      `No migrations found in ${config.migrationsDir}.\n` +
        `Author one as migrations/0001-<name>.ts default-exporting defineContentMigration or defineDataMigration.`,
    );
    return { applied: [], pending: [], didApply: false };
  }

  const url = requireDatabaseUrl();
  const [
    { compile, notifyContentChange, resolveGitSha, revalidateWebhookFromEnv, writingContent },
    {
      createDb,
      listAppliedMigrations,
      recordAppliedMigration,
      resolveBranchHandle,
      scopeWriteBranch,
      withMigrationLock,
    },
  ] = await Promise.all([import("@usegraft/compiler"), import("@usegraft/db")]);
  // Before any connection opens, so a bad GRAFT_REVALIDATE_URL stops the run.
  const onContentChange = revalidateWebhookFromEnv();
  const control = createDb(url);
  // Overlay branches (and unregistered ids) run against the shared DB under
  // their branch_id; a neon branch runs against its own database.
  const branch = await resolveBranchHandle(control.db, branchId, { databaseUrl: url });
  const writeBranch = scopeWriteBranch(branch.scope);

  // Each applied content migration's compile, sent to the app once the lock is released.
  const contentChanges: ContentChangeEvent[] = [];
  const run = async (): Promise<MigrateCommandResult> => {
    const appliedRows = await listAppliedMigrations(branch.db, writeBranch);
    const appliedIds = new Set(appliedRows.map((row) => row.migrationId));
    const applied = migrations.filter((m) => appliedIds.has(m.id)).map((m) => m.id);
    const pending = migrations.filter((m) => !appliedIds.has(m.id));

    if (applied.length > 0) {
      console.log(`Already applied on "${branchId}": ${applied.join(", ")}`);
    }
    if (options.apply && config.content.source !== "database") {
      // Applied before markers existed, or by a run that could not leave one.
      const marked = migrations.filter(
        ({ id, file, migration }) =>
          appliedIds.has(id) &&
          migration.kind === "content" &&
          !existsSync(markerPath(file)) &&
          writeMarker(file),
      );
      if (marked.length > 0) {
        console.log(
          `Marked as already in the files: ${marked.map((m) => m.id).join(", ")}. Commit the new .applied files, so another database doesn't change the content again.`,
        );
      }
    }
    if (pending.length === 0) {
      console.log("Nothing pending — the branch is up to date.");
      return { applied, pending: [], didApply: false };
    }

    const gitSha = resolveGitSha(config.projectDir);
    const outcomes: MigrationOutcome[] = [];
    const changedRows = new Map<string, Record<string, unknown>>();

    for (const { id, file, migration } of pending) {
      const label = `${id} [${migration.kind}] ${migration.collection.name} — ${migration.description}`;

      if (migration.kind === "content") {
        assertGitSourced(
          config,
          `content migration ${id}, which rewrites the files,`,
          "Run graft pull, make the change in the files, check them with graft check, then graft push.",
        );
        const rewrite = async () => {
          // The files were already rewritten, on another database or by a run
          // that stopped before its ledger row. Only this database has to catch up.
          const inFiles = existsSync(markerPath(file));
          const report: ContentMigrationReport = inFiles
            ? {
                collection: migration.collection.name,
                files: [],
                changed: 0,
                unchanged: 0,
                applied: options.apply === true,
                previous: [],
              }
            : await runContentMigration({
                contentDir: config.contentDir,
                migration,
                apply: options.apply,
              });
          if (!options.apply) return { inFiles, report };
          if (!inFiles) writeMarker(file);
          // Compile before the ledger row: an applied content migration is only
          // real once the rewritten files validate and project cleanly.
          const compiled = await compile({
            db: branch.db,
            contentDir: config.contentDir,
            collections: config.collections,
            mdxTrust: config.mdxTrust,
            branchId: writeBranch,
            gitSha,
          }).catch((error: unknown) => {
            // Back to the files as they were. The next run starts from them, and
            // on rewritten ones it would make the same change twice.
            if (!inFiles) {
              for (const { file: path, raw } of report.previous) writeFileSync(path, raw);
              rmSync(markerPath(file), { force: true });
            }
            throw error;
          });
          return { inFiles, report, compiled };
        };
        // In turn with Studio and a local MCP server: a save between the read
        // and the write of a file would be lost.
        const { inFiles, report, compiled } = options.apply
          ? await writingContent(config.contentDir, rewrite)
          : await rewrite();
        if (compiled) {
          contentChanges.push({
            branch: writeBranch,
            gitSha: compiled.gitSha,
            changes: compiled.changes,
          });
          await recordAppliedMigration(branch.db, {
            branchId: writeBranch,
            migrationId: id,
            kind: "content",
            collection: migration.collection.name,
            docCount: report.changed,
            gitSha,
          });
          console.log(
            `applied ${label}\n  ${inFiles ? "already in the files" : `${report.changed} file(s) rewritten, ${report.unchanged} unchanged`}; compiled: +${compiled.changes.added.length} ~${compiled.changes.changed.length} -${compiled.changes.removed.length}`,
          );
        } else {
          console.log(
            `pending ${label}\n  ${inFiles ? "already in the files; would compile and record it" : `would rewrite ${report.changed} file(s) (${report.unchanged} unchanged)`}`,
          );
        }
        // The files' old text is for undoing a failed run. --json prints this.
        const { previous: _previous, ...summary } = report;
        outcomes.push({
          id,
          kind: "content",
          collection: migration.collection.name,
          description: migration.description,
          report: summary,
        });
      } else {
        const report = await runDataMigration({
          db: branch.db,
          migration,
          migrationId: id,
          branchId: writeBranch,
          gitSha,
          apply: options.apply,
          earlier: changedRows,
        });
        console.log(
          options.apply
            ? `applied ${label}\n  ${report.changed} row(s) updated, ${report.unchanged} unchanged`
            : `pending ${label}\n  would update ${report.changed} of ${report.rows} row(s)`,
        );
        outcomes.push({
          id,
          kind: "data",
          collection: migration.collection.name,
          description: migration.description,
          report,
        });
      }
    }

    if (!options.apply) {
      console.log(`\nDry run — nothing was written. Run \`graft migrate --apply\` to execute.`);
    } else {
      console.log(
        `\n${outcomes.length} migration(s) applied. Commit the changes, with any new migrations/*.applied file — git is the version history.`,
      );
    }
    return { applied, pending: outcomes, didApply: options.apply === true };
  };

  try {
    // A dry run reads the ledger without the lock. --apply reads it only once
    // the lock is held, so a run that had to wait skips what the other applied.
    if (!options.apply) return await run();
    try {
      return await withMigrationLock(branch.db, writeBranch, run, {
        onWait: () =>
          // A merge into this branch holds the same lock, so name both.
          console.log(
            `A migration or merge is running on "${branchId}"; waiting for it to finish…`,
          ),
      });
    } finally {
      // After the lock is released: a slow revalidate route must not hold up
      // the next migration or merge on this branch. In `finally` because each
      // applied migration commits its compile and ledger row as it goes, so a
      // later one throwing leaves the earlier ones live, and a rerun skips
      // them. notifyContentChange never throws, so the migration's own error
      // is the one that propagates.
      for (const change of contentChanges) await notifyContentChange(onContentChange, change);
    }
  } finally {
    await branch.close();
    await control.close();
  }
}
