/**
 * Integration: the routes a Nitro server runs, against a live database
 * (opt-in) in an empty database of its own. Real Nitro builds on real hosts
 * are compat/nitro/smoke.mjs; this covers what the smoke cannot see.
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set (repo-root .env is auto-loaded).
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineCollection, field } from "@usegraft/core";
import { createDb, type DbHandle } from "@usegraft/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGraftNitro } from "./nitro-runtime";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TIMEOUT = 60_000;

const posts = defineCollection({
  name: "posts",
  description: "Posts.",
  fields: { title: field.string() },
});
const project = { collections: { posts }, content: { source: "database" } };
const health = () => ({ req: new Request("https://cms.example.com/healthz") });

describe.skipIf(!runIntegration)("a Nitro server (live)", () => {
  const url = process.env.DATABASE_URL as string;
  const name = `graft_it_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let admin: DbHandle;

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    admin = createDb(url);
    await admin.sql.unsafe(`create database ${name}`);
  }, TIMEOUT);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await admin.sql.unsafe(`drop database if exists ${name} with (force)`);
    await admin.close();
  }, TIMEOUT);

  it(
    "recovers once the database it could not reach at the start is there",
    async () => {
      const graft = createGraftNitro({ project, host: "function", gitSha: "abc123" });
      vi.stubEnv("DATABASE_URL", "");
      expect(await (await graft.handle(health())).json()).toMatchObject({
        error: "ENV_VAR_MISSING",
        details: { variable: "DATABASE_URL" },
      });

      vi.stubEnv("DATABASE_URL", Object.assign(new URL(url), { pathname: `/${name}` }).toString());
      const answers = await Promise.all([graft.handle(health()), graft.handle(health())]);
      for (const answer of answers) {
        expect(await answer.json()).toMatchObject({ ok: true, collections: 1, gitSha: "abc123" });
      }
      await graft.close();
      const open = await admin.sql<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${name}
      `;
      expect(open[0]?.count).toBe(0);
    },
    TIMEOUT,
  );
});
