/**
 * Integration: data migration apply loop against a live database (opt-in).
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set (repo-root .env is auto-loaded).
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, dataRecords, listAppliedMigrations, type DbHandle } from "@usegraft/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defineCollection } from "./collection";
import { defineDataMigration, runDataMigration } from "./data-migrations";
import { field } from "./field";
import { updateRecord } from "./records";

const here = fileURLToPath(new URL(".", import.meta.url));

try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TEST_TIMEOUT = 30_000;
const BRANCH = "core-dm-it";

const submissions = defineCollection({
  name: "submissions",
  authority: "db-authoritative",
  fields: { email: field.string() },
});

const lowercaseEmail = defineDataMigration({
  collection: submissions,
  description: "Normalize emails to lowercase",
  transform: ({ data }) => ({ email: (data.email as string).toLowerCase() }),
});

describe.skipIf(!runIntegration)("data migration apply loop (live)", () => {
  let handle: DbHandle;

  beforeAll(async () => {
    handle = createDb(process.env.DATABASE_URL as string);
    await handle.sql`delete from data_records where branch_id = ${BRANCH}`;
    await handle.sql`delete from migrations_applied where branch_id = ${BRANCH}`;
    await handle.db.insert(dataRecords).values([
      { branchId: BRANCH, collection: "submissions", data: { email: "ADA@Example.com" } },
      { branchId: BRANCH, collection: "submissions", data: { email: "grace@lower.case" } },
    ]);
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await handle.sql`delete from data_records where branch_id = ${BRANCH}`;
    await handle.sql`delete from migrations_applied where branch_id = ${BRANCH}`;
    await handle.close();
  }, TEST_TIMEOUT);

  it(
    "dry-run reports, apply updates rows + writes the ledger atomically",
    async () => {
      const dry = await runDataMigration({
        db: handle.db,
        migration: lowercaseEmail,
        migrationId: "0002-lowercase",
        branchId: BRANCH,
      });
      expect(dry).toMatchObject({ rows: 2, changed: 1, unchanged: 1, applied: false });
      expect(await listAppliedMigrations(handle.db, BRANCH)).toHaveLength(0);

      const applied = await runDataMigration({
        db: handle.db,
        migration: lowercaseEmail,
        migrationId: "0002-lowercase",
        branchId: BRANCH,
        gitSha: "it-sha",
        apply: true,
      });
      expect(applied).toMatchObject({ changed: 1, applied: true });

      const rows = await handle.sql`
        select data->>'email' as email from data_records
        where branch_id = ${BRANCH} order by data->>'email'
      `;
      expect(rows.map((r) => r.email)).toEqual(["ada@example.com", "grace@lower.case"]);

      const ledger = await listAppliedMigrations(handle.db, BRANCH);
      expect(ledger).toHaveLength(1);
      expect(ledger[0]).toMatchObject({
        migrationId: "0002-lowercase",
        kind: "data",
        collection: "submissions",
        docCount: 1,
        gitSha: "it-sha",
      });
    },
    TEST_TIMEOUT,
  );

  it(
    "a second apply of the same id loses the ledger unique race",
    async () => {
      const error = await runDataMigration({
        db: handle.db,
        migration: lowercaseEmail,
        migrationId: "0002-lowercase",
        branchId: BRANCH,
        apply: true,
      }).catch((e) => e);
      // Drizzle wraps the driver error; unique_violation is Postgres code 23505.
      const cause = (error as { cause?: { code?: string } }).cause;
      expect(cause?.code).toBe("23505");
    },
    TEST_TIMEOUT,
  );

  it(
    "keeps an update the app makes to a row while it is being migrated",
    async () => {
      const [row] = await handle.db
        .insert(dataRecords)
        .values({ branchId: BRANCH, collection: "submissions", data: { email: "OLD@x.test" } })
        .returning();
      const id = row?.id ?? "";
      const ctx = {
        db: handle.db,
        branch: BRANCH,
        actor: { kind: "human" as const, id: "ana", scopes: [] },
        correlationId: "during-migration",
      };
      let update: Promise<unknown> | undefined;
      /** Until the update has landed, or is waiting for the migration to end. */
      const landedOrWaiting = async (landed: Promise<unknown>) => {
        let done = false;
        void landed.then(() => (done = true));
        while (!done) {
          const [waiting] = await handle.sql`select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'
              and query ilike '%data_records%'`;
          if (waiting) return;
          await handle.sql`select pg_sleep(0.01)`;
        }
      };
      await runDataMigration({
        db: handle.db,
        migration: defineDataMigration({
          collection: submissions,
          description: "Lowercase, while the app is running",
          transform: async ({ data }) => {
            if (data.email === "OLD@x.test") {
              update = updateRecord(ctx, submissions, id, { email: "new@x.test" });
              await landedOrWaiting(update);
            }
            return { email: String(data.email).toLowerCase() };
          },
        }),
        migrationId: "0003-while-running",
        branchId: BRANCH,
        apply: true,
      });
      await update;
      const [after] = await handle.sql`select data->>'email' as email from data_records
        where id = ${id}`;
      expect(after?.email).toBe("new@x.test");
    },
    TEST_TIMEOUT,
  );
});
