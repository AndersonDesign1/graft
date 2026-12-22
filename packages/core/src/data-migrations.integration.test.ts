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
    "tells rows in the new shape from old ones, and asks about the rest",
    async () => {
      // A hundred times the price is what running this twice would give.
      const prices = defineCollection({
        name: "prices",
        authority: "db-authoritative",
        fields: { label: field.string(), cents: field.number() },
      });
      const toCents = defineDataMigration({
        collection: prices,
        description: "Prices in cents, name renamed to label",
        transform: ({ data }) => ({
          label: (data.name ?? (data.dollars === undefined ? undefined : data.label)) as string,
          cents: ((data.dollars ?? data.cents) as number) * 100,
        }),
      });
      const add = async (data: Record<string, unknown>) => {
        const [row] = await handle.db
          .insert(dataRecords)
          .values({ branchId: BRANCH, collection: "prices", data })
          .returning();
        return row?.id ?? "";
      };
      const old = await add({ name: "Old", dollars: 5 });
      const written = await add({ label: "New", cents: 700 });
      const run = { db: handle.db, migration: toCents, migrationId: "0009", branchId: BRANCH };
      // Without mixedShapes every row is an old one, and the new one fails.
      await expect(runDataMigration({ ...run, apply: true })).rejects.toMatchObject({
        code: "MIGRATION_FAILED",
      });
      // Reading what only an old row has can also throw.
      const strict = defineDataMigration({
        collection: prices,
        description: "The same, for a name that is always there",
        transform: ({ data }) => ({
          label: (data.name as string).trim(),
          cents: (data.dollars as number) * 100,
        }),
      });
      expect(
        await runDataMigration({ ...run, migration: strict, mixedShapes: "stop" }),
      ).toMatchObject({ changed: 1, unchanged: 1, unclear: [] });
      // This one fits the schema and would still change: it could be either.
      const either = await add({ name: "Either", label: "Either", cents: 9 });
      const stop = { ...run, mixedShapes: "stop" } as const;
      expect(await runDataMigration(stop)).toMatchObject({ unclear: [either], unchanged: 1 });
      await expect(runDataMigration({ ...stop, apply: true })).rejects.toMatchObject({
        code: "MIGRATION_FAILED",
        details: { rows: [either] },
      });
      expect(await runDataMigration({ ...run, mixedShapes: "keep", apply: true })).toMatchObject({
        changed: 1,
        unchanged: 2,
      });
      const rows = await handle.db.select().from(dataRecords);
      const data = (id: string) => rows.find((row) => row.id === id)?.data;
      expect(data(old)).toEqual({ label: "Old", cents: 500 });
      expect(data(written)).toEqual({ label: "New", cents: 700 });
      expect(data(either)).toEqual({ name: "Either", label: "Either", cents: 9 });
    },
    TEST_TIMEOUT,
  );

  it(
    "previews a migration on what the ones before it would leave",
    async () => {
      const people = defineCollection({
        name: "people",
        authority: "db-authoritative",
        fields: { label: field.string() },
      });
      const rename = defineDataMigration({
        collection: people,
        description: "Rename name to label",
        transform: ({ data }) => ({ label: data.name as string }),
      });
      const shout = defineDataMigration({
        collection: people,
        description: "Uppercase the label",
        transform: ({ data }) => ({ label: (data.label as string).toUpperCase() }),
      });
      await handle.db
        .insert(dataRecords)
        .values({ branchId: BRANCH, collection: "people", data: { name: "Ada" } });
      const both = async (apply: boolean) => {
        const options = { db: handle.db, branchId: BRANCH, apply, mixedShapes: "stop" } as const;
        const earlier = new Map<string, Record<string, unknown>>();
        const run = { ...options, earlier };
        return [
          await runDataMigration({ ...run, migration: rename, migrationId: "0010" }),
          await runDataMigration({ ...run, migration: shout, migrationId: "0011" }),
        ];
      };
      // The row was old for the first one, so it is old for the second as well,
      // although it fits the schema by then.
      const expected = [
        { changed: 1, unclear: [] },
        { changed: 1, unclear: [] },
      ];
      expect(await both(false)).toMatchObject(expected);
      expect(await both(true)).toMatchObject(expected);
      const [row] = await handle.sql`select data from data_records
        where branch_id = ${BRANCH} and collection = 'people'`;
      expect(row?.data).toEqual({ label: "ADA" });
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
