/**
 * Database client — a Drizzle handle over postgres-js.
 *
 * Connection options are derived from the URL so the same code targets Neon
 * (managed, TLS + PgBouncer pooler) and self-hosted Postgres (docker, no TLS).
 */
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Schema = typeof schema;
export type Database = PostgresJsDatabase<Schema>;

export interface DbHandle {
  db: Database;
  sql: ReturnType<typeof postgres>;
  close(): Promise<void>;
}

function isNeonUrl(url: string): boolean {
  return /\.neon\.tech/.test(url);
}

/** postgres-js options derived from the connection URL. */
export function pgOptions(url: string) {
  const requiresSsl = isNeonUrl(url) || /sslmode=require/.test(url);
  return {
    // Neon requires TLS; local docker Postgres does not.
    ssl: (requiresSsl ? "require" : false) as "require" | false,
    // Neon's pooler (PgBouncer, transaction mode) can't use prepared statements.
    prepare: !isNeonUrl(url),
  };
}

/** Pool settings a host may tighten. Left out, postgres-js opens up to ten connections, as queries need them, and keeps them. */
export interface PoolOptions {
  /** The most connections this client opens. */
  max?: number;
  /** Close a connection nobody has used for this many seconds. */
  idle_timeout?: number;
}

/** Create a Drizzle client (and the underlying postgres-js connection) for a URL. */
export function createDb(url: string, pool: PoolOptions = {}): DbHandle {
  const sql = postgres(url, { ...pgOptions(url), ...pool });
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end() };
}

type Sql = ReturnType<typeof postgres>;
type QueryOptions = NonNullable<Parameters<Sql["unsafe"]>[2]>;
/** What a transaction or savepoint resolves to. */
type ScopeResult = ReturnType<Sql["begin"]>;
type OpenScope = (...args: unknown[]) => ScopeResult;
type ScopeBody = (tx: Queryable) => ScopeResult;

/** The parts of a postgres.js client or transaction that `preparedUnsafe` rewires. */
interface Queryable {
  unsafe: Sql["unsafe"];
  begin?: Sql["begin"];
  savepoint?: postgres.TransactionSql["savepoint"];
}

/**
 * Make `sql.unsafe` prepare its statements, here and in every transaction and
 * savepoint opened from `sql`. Drizzle sends each query through `unsafe`, which
 * postgres.js leaves unprepared; see `createHyperdriveDb` for why that matters.
 */
function preparedUnsafe(sql: Queryable): void {
  const unsafe = sql.unsafe.bind(sql);
  const prepared = (query: string, args?: unknown, options?: QueryOptions) =>
    // postgres.js reads a non-array second argument as the options.
    Array.isArray(args) || args === undefined
      ? unsafe(query, args ?? [], { prepare: true, ...options })
      : // SAFETY: the branch's test: a defined second argument that is not an array.
        unsafe(query, [], { prepare: true, ...(args as QueryOptions) });
  // SAFETY: same parameters and result as postgres.js's own `unsafe`, which it calls.
  sql.unsafe = prepared as Sql["unsafe"];
  for (const name of ["begin", "savepoint"] as const) {
    // SAFETY: both methods take an optional name or options, then the body.
    const open = sql[name] as OpenScope | undefined;
    if (typeof open !== "function") continue;
    const scoped = (...args: unknown[]) =>
      open.apply(
        sql,
        args.map((arg) =>
          typeof arg === "function"
            ? (tx: Queryable) => {
                preparedUnsafe(tx);
                // SAFETY: the only function either method takes is the body.
                return (arg as ScopeBody)(tx);
              }
            : arg,
        ),
      );
    // SAFETY: forwards every argument to postgres.js's own method, which it calls.
    sql[name] = scoped as never;
  }
}

/**
 * A Drizzle client for a Cloudflare Worker, over a Hyperdrive binding's
 * connection string. Create one per request and close it when the request is
 * done: a Worker cannot reuse a connection across requests, and Hyperdrive
 * keeps the pool to the database, so a new client costs no new connection.
 *
 * The options are Hyperdrive's advice for postgres.js. Hyperdrive pools in
 * transaction mode and needs prepared statements: an unprepared query with
 * parameters makes postgres.js ask for the parameter types first, which pins
 * a pooled connection and can hang. Drizzle sends every query unprepared, so
 * this client prepares them (`preparedUnsafe`).
 */
export function createHyperdriveDb(connectionString: string): DbHandle {
  const sql = postgres(connectionString, {
    // Workers allow six outbound connections per request.
    max: 5,
    // Graft's schema declares no custom types: skip the round trip that looks them up.
    fetch_types: false,
    prepare: true,
  });
  preparedUnsafe(sql);
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end({ timeout: 5 }) };
}
