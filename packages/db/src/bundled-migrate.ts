/**
 * Apply the shipped schema migrations from data rather than from drizzle/.
 *
 * `runMigrations` reads the SQL files beside the package, which a Cloudflare
 * Worker cannot: it has no filesystem. This applies the same migrations, kept
 * in src/bundled-migrations.ts, and writes the same ledger rows drizzle's
 * migrator writes, so either way of migrating sees the other's work.
 *
 * Everything runs in one transaction behind a transaction-scoped advisory
 * lock. Two Worker isolates that start at once both call this: the second
 * waits, then finds nothing pending. A transaction lock, not a session lock,
 * because a pooler in transaction mode (Hyperdrive, PgBouncer) can hand each
 * statement outside a transaction to a different connection.
 */
import { GraftError } from "@usegraft/contracts";
import type postgres from "postgres";
import { BUNDLED_MIGRATIONS } from "./bundled-migrations";

export interface BundledMigration {
  /** The journal tag, such as `0000_happy_kang`. */
  tag: string;
  /** The journal's `when`: drizzle records it as the ledger's `created_at`. */
  when: number;
  /** SHA-256 of the SQL file, as drizzle's migrator computes it. */
  hash: string;
  /** The file split on drizzle's statement breakpoints. */
  statements: string[];
}

/**
 * One key for every caller, `runMigrations` included: `hashtext` is stable, so
 * the lock is the same across versions.
 */
export const SCHEMA_MIGRATION_LOCK = "graft-schema-migrations";

/**
 * Apply every bundled migration newer than the database's last one. Returns
 * the tags it applied, in order; an empty list means the schema was current.
 */
export async function runBundledMigrations(
  sql: postgres.Sql,
  migrations: readonly BundledMigration[] = BUNDLED_MIGRATIONS,
): Promise<string[]> {
  try {
    return await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${SCHEMA_MIGRATION_LOCK}))`;
      // Checked first rather than `if not exists`, which logs a notice on every start.
      const [ledger] = await tx<Array<{ found: string | null }>>`
        select to_regclass('drizzle.__drizzle_migrations')::text as found
      `;
      if (!ledger?.found) {
        await tx`create schema if not exists drizzle`;
        await tx`create table drizzle.__drizzle_migrations (
          id serial primary key,
          hash text not null,
          created_at bigint
        )`;
      }
      // drizzle's rule: everything newer than the last applied migration runs.
      const [last] = await tx<Array<{ created_at: string | number | null }>>`
        select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1
      `;
      const after = last?.created_at == null ? -1 : Number(last.created_at);
      const applied: string[] = [];
      for (const migration of migrations) {
        if (migration.when <= after) continue;
        for (const statement of migration.statements) {
          if (statement.trim() !== "") await tx.unsafe(statement);
        }
        await tx`
          insert into drizzle.__drizzle_migrations (hash, created_at)
          values (${migration.hash}, ${migration.when})
        `;
        applied.push(migration.tag);
      }
      return applied;
    });
  } catch (error) {
    if (error instanceof GraftError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new GraftError({
      code: "MIGRATION_FAILED",
      message: `Schema migration failed: ${message}`,
      fix: "Check that the database credential may create tables in this database (the operator credential, not a hardened runtime role: `graft harden` withholds DDL). The whole run is one transaction, so nothing was applied and the next start tries again.",
    });
  }
}
