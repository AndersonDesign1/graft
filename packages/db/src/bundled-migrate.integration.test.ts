/**
 * Integration: the bundled migrations against a live server (opt-in), in two
 * empty databases of their own. One is migrated from data, the other by
 * drizzle's migrator from drizzle/, and each method must accept the other's
 * work. Run with: RUN_INTEGRATION=1 and DATABASE_URL set.
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runBundledMigrations } from "./bundled-migrate";
import { BUNDLED_MIGRATIONS } from "./bundled-migrations";
import { createHyperdriveDb, pgOptions, type DbHandle } from "./client";
import { runMigrations } from "./migrate";

const here = fileURLToPath(new URL(".", import.meta.url));
try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TIMEOUT = 60_000;
const ALL = BUNDLED_MIGRATIONS.map((migration) => migration.tag);

describe.skipIf(!runIntegration)("runBundledMigrations (live)", () => {
  const url = process.env.DATABASE_URL as string;
  const admin = runIntegration ? postgres(url, { ...pgOptions(url), max: 1 }) : undefined;
  const names = [1, 2, 3].map(() => `graft_it_${randomUUID().replace(/-/g, "").slice(0, 12)}`);
  const urlOf = (name: string) => Object.assign(new URL(url), { pathname: `/${name}` }).toString();
  const handles: DbHandle[] = [];

  beforeAll(async () => {
    for (const name of names) await admin?.unsafe(`create database ${name}`);
  }, TIMEOUT);
  afterAll(async () => {
    for (const handle of handles) await handle.close();
    for (const name of names) await admin?.unsafe(`drop database if exists ${name} with (force)`);
    await admin?.end();
  }, TIMEOUT);

  it(
    "applies every migration once, even when two callers start together",
    async () => {
      const handle = createHyperdriveDb(urlOf(names[0] as string));
      handles.push(handle);
      const runs = await Promise.all([
        runBundledMigrations(handle.sql),
        runBundledMigrations(handle.sql),
      ]);
      expect(runs.flat()).toEqual(ALL);
      expect(await runBundledMigrations(handle.sql)).toEqual([]);
      expect((await runMigrations(urlOf(names[0] as string))).applied).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "writes the ledger drizzle's migrator writes",
    async () => {
      expect((await runMigrations(urlOf(names[1] as string))).applied).toEqual(ALL);
      const handle = createHyperdriveDb(urlOf(names[1] as string));
      handles.push(handle);
      expect(await runBundledMigrations(handle.sql)).toEqual([]);
      const ledger = (db: DbHandle) =>
        db.sql`select hash, created_at::text as created_at from drizzle.__drizzle_migrations order by id`;
      expect(await ledger(handles[0] as DbHandle)).toEqual(await ledger(handle));
    },
    TIMEOUT,
  );

  it(
    "lets every way of migrating start together on an empty database",
    async () => {
      const fresh = urlOf(names[2] as string);
      const handle = createHyperdriveDb(fresh);
      handles.push(handle);
      const runs = await Promise.all([
        runMigrations(fresh).then((run) => run.applied),
        runMigrations(fresh).then((run) => run.applied),
        runBundledMigrations(handle.sql),
      ]);
      expect(runs.flat()).toEqual(ALL);
    },
    TIMEOUT,
  );
});
