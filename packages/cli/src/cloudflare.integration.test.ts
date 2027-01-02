/**
 * Integration: the Worker entry against a live database (opt-in), in an empty
 * database of its own, called the way the Workers runtime calls it. The
 * first request applies the schema; requests after it reuse the runtime with
 * their own connection.
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set (repo-root .env is auto-loaded).
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineCollection, defineFunction, field } from "@usegraft/core";
import { createDb, type DbHandle } from "@usegraft/core/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGraftWorker, type GraftWorkerEnv } from "./cloudflare";

const here = fileURLToPath(new URL(".", import.meta.url));
try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TIMEOUT = 60_000;

const posts = defineCollection({
  name: "posts",
  description: "Posts.",
  fields: { title: field.string({ description: "Title." }) },
});

const echo = defineFunction({
  name: "echo",
  kind: "query",
  public: true,
  input: { message: field.string() },
  handler: ({ input }) => ({ echoed: input.message }),
});

describe.skipIf(!runIntegration)("the Graft Worker (live)", () => {
  const url = process.env.DATABASE_URL as string;
  const name = `graft_it_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let admin: DbHandle;
  let databaseUrl: string;
  let env: GraftWorkerEnv;
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (promise: Promise<unknown>) => void pending.push(promise) };
  const worker = createGraftWorker({
    project: { collections: { posts }, content: { source: "database" } },
    studio: false,
  });

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    databaseUrl = Object.assign(new URL(url), { pathname: `/${name}` }).toString();
    env = { HYPERDRIVE: { connectionString: databaseUrl } };
    admin = createDb(url);
    await admin.sql.unsafe(`create database ${name}`);
  }, TIMEOUT);
  afterAll(async () => {
    await Promise.all(pending);
    await admin.sql.unsafe(`drop database if exists ${name} with (force)`);
    await admin.close();
  }, TIMEOUT);

  it(
    "migrates an empty database on the first request and serves from it",
    async () => {
      const first = await worker.fetch(new Request("https://cms.example.com/healthz"), env, ctx);
      expect(await first.json()).toMatchObject({ ok: true, branch: "main", collections: 1 });

      const check = createDb(databaseUrl);
      const ledger = await check.sql<Array<{ applied: number }>>`
        select count(*)::int as applied from drizzle.__drizzle_migrations
      `;
      await check.close();
      expect(ledger[0]?.applied).toBeGreaterThan(0);

      const documents = await worker.fetch(
        new Request("https://cms.example.com/api/content/v1/documents?collection=posts"),
        env,
        ctx,
      );
      expect(documents.status).toBe(200);
      expect(await documents.json()).toMatchObject({ rows: [] });
    },
    TIMEOUT,
  );

  it(
    "holds requests to GRAFT_MAX_BODY_BYTES, as graft serve does",
    async () => {
      process.env.GRAFT_MAX_BODY_BYTES = "64";
      try {
        const limited = createGraftWorker({
          project: {
            collections: { posts },
            functions: { echo },
            content: { source: "database" },
          },
          studio: false,
        });
        const call = (message: string) =>
          limited.fetch(
            new Request("https://cms.example.com/api/fn/echo", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ message }),
            }),
            env,
            ctx,
          );
        expect((await call("hi")).status).toBe(200);
        expect((await call("x".repeat(200))).status).toBe(413);
      } finally {
        delete process.env.GRAFT_MAX_BODY_BYTES;
      }
    },
    TIMEOUT,
  );

  it(
    "closes each request's connection once the request is done",
    async () => {
      await Promise.all(pending);
      const rows = await admin.sql<Array<{ open: number }>>`
        select count(*)::int as open from pg_stat_activity where datname = ${name}
      `;
      expect(rows?.[0]?.open).toBe(0);
    },
    TIMEOUT,
  );
});
