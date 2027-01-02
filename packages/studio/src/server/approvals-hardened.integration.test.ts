/**
 * Integration: deciding an approval from Studio when Studio runs under the
 * hardened runtime role, which can file and consume approvals but has no
 * UPDATE on them. Studio says who can decide instead of failing with a
 * Postgres permission error.
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDb,
  createDbApprovalStore,
  hardenRuntimeRole,
  runMigrations,
  type DbHandle,
} from "@usegraft/core/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApprovalList } from "../types";
import { createStudioApiHandler } from "../api";

try {
  const here = fileURLToPath(new URL(".", import.meta.url));
  process.loadEnvFile(resolve(here, "../../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TIMEOUT = 60_000;
const ORIGIN = "http://localhost";
const DECIDE = ["studio:read", "approvals:decide"];

describe.skipIf(!runIntegration)("deciding approvals under the runtime role (integration)", () => {
  let admin: DbHandle;
  let owner: DbHandle | undefined;
  let runtime: DbHandle | undefined;
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  const name = `graft_it_${suffix}`;
  const role = `graft_rt_${suffix}`;
  let asRuntime: ReturnType<typeof createStudioApiHandler>;
  let asOwner: ReturnType<typeof createStudioApiHandler>;

  beforeAll(async () => {
    const url = process.env.DATABASE_URL as string;
    admin = createDb(url);
    try {
      await admin.sql.unsafe(`create database ${name}`);
    } catch (error) {
      if (process.env.CI) throw error;
      return; // this role can't create a database: every test skips
    }
    const scratch = new URL(url);
    scratch.pathname = `/${name}`;
    await runMigrations(scratch.toString());
    owner = createDb(scratch.toString());
    await owner.sql.unsafe(`create role ${role} login password 'rt-secret'`);
    await owner.sql.unsafe(`grant ${role} to current_user`);
    await hardenRuntimeRole(owner.db, role);

    const login = new URL(scratch);
    login.username = role;
    login.password = "rt-secret";
    runtime = createDb(login.toString());

    const contentDir = mkdtempSync(join(tmpdir(), "graft-approvals-"));
    const authenticate = () => ({
      kind: "human" as const,
      id: "ana",
      name: "Ana",
      scopes: DECIDE,
    });
    asRuntime = createStudioApiHandler({
      db: runtime.db,
      collections: {},
      contentDir,
      authenticate,
    });
    asOwner = createStudioApiHandler({ db: owner.db, collections: {}, contentDir, authenticate });
  }, TIMEOUT);

  afterAll(async () => {
    await runtime?.close();
    await owner?.close();
    await admin.sql.unsafe(`drop database if exists ${name} with (force)`);
    await admin.sql.unsafe(`drop role if exists ${role}`);
    await admin.close();
  }, TIMEOUT);

  async function call<T = any>(on: typeof asRuntime, method: string, path: string, body?: unknown) {
    const response = await on(
      new Request(`${ORIGIN}/api/studio/v1${path}`, {
        method,
        headers: { "content-type": "application/json", origin: ORIGIN },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    return { status: response.status, json: (await response.json()) as T };
  }

  async function fileRequest(): Promise<string> {
    return createDbApprovalStore(runtime!.db).request({
      branch: "main",
      functionName: "delete_content",
      input: { collection: "products", slug: "hat" },
      inputCanonical: `{"collection":"products","slug":"hat"}`,
      requestedByKind: "agent",
      requestedById: "agent-1",
      correlationId: randomUUID(),
    });
  }

  it(
    "names the operator command when the credential cannot decide",
    async (ctx) => {
      if (!runtime) return ctx.skip();
      const id = await fileRequest();
      const decided = await call(asRuntime, "POST", `/approvals/${id}/decide`, {
        decision: "approved",
      });
      expect(decided.json).toMatchObject({ error: "APPROVAL_NEEDS_OPERATOR" });
      expect(decided.status).toBe(403);
      expect(decided.json.fix).toContain(`graft approve ${id}`);
      expect(decided.json.fix).toContain("DATABASE_URL");
    },
    TIMEOUT,
  );

  it(
    "tells the inbox whether this credential can decide",
    async (ctx) => {
      if (!runtime || !owner) return ctx.skip();
      await fileRequest();
      const hardened = await call<ApprovalList>(asRuntime, "GET", "/approvals");
      expect(hardened.json.cannotDecide).toBe("database-login");
      expect(hardened.json.approvals.length).toBeGreaterThan(0);
      const operator = await call<ApprovalList>(asOwner, "GET", "/approvals");
      expect(operator.json.cannotDecide).toBeNull();
    },
    TIMEOUT,
  );

  it(
    "still decides under the operator credential",
    async (ctx) => {
      if (!runtime || !owner) return ctx.skip();
      const id = await fileRequest();
      const decided = await call(asOwner, "POST", `/approvals/${id}/decide`, {
        decision: "approved",
      });
      expect([decided.status, decided.json.status]).toEqual([200, "approved"]);
    },
    TIMEOUT,
  );
});
