/**
 * Integration: deciding an approval through the hardened runtime login, which
 * may file and spend approvals but has no UPDATE on them. The refusal names
 * who decides instead of passing Postgres's permission error on.
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set.
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canDecideApprovals, createDbApprovalStore, decideApproval } from "./approvals";
import { createDb, type DbHandle } from "./client";
import { hardenRuntimeRole } from "./harden";
import { createScratchDatabase, type ScratchDatabase } from "./scratch-database";

const here = fileURLToPath(new URL(".", import.meta.url));
try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const DATABASE_URL = process.env.DATABASE_URL ?? "";
const runIntegration = process.env.RUN_INTEGRATION === "1" && DATABASE_URL !== "";
const TIMEOUT = 60_000;
const OPERATOR = { kind: "human", id: "it-operator" } as const;

describe.skipIf(!runIntegration)("deciding approvals through the runtime login (live)", () => {
  let scratch: ScratchDatabase | null;
  let runtime: DbHandle | undefined;
  const role = `graft_rt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

  beforeAll(async () => {
    scratch = await createScratchDatabase(DATABASE_URL);
    if (!scratch) return;
    const owner = scratch.handle;
    await owner.sql.unsafe(`create role ${role} login password 'rt-secret'`);
    await owner.sql.unsafe(`grant ${role} to current_user`);
    await hardenRuntimeRole(owner.db, role);
    const login = new URL(scratch.url);
    login.username = role;
    login.password = "rt-secret";
    runtime = createDb(login.toString());
  }, TIMEOUT);

  afterAll(async () => {
    await runtime?.close();
    if (!scratch) return;
    await scratch.drop();
    // The role outlives its database; drop it through a fresh admin login.
    const cleanup = createDb(DATABASE_URL);
    await cleanup.sql.unsafe(`drop role if exists ${role}`);
    await cleanup.close();
  }, TIMEOUT);

  async function fileOne(db: DbHandle["db"]): Promise<string> {
    return createDbApprovalStore(db).request({
      branch: "main",
      functionName: "refundOrder",
      input: { id: "o-1" },
      inputCanonical: '{"id":"o-1"}',
      requestedByKind: "agent",
      requestedById: "it-agent",
      correlationId: randomUUID(),
    });
  }

  it("refuses with APPROVAL_NEEDS_OPERATOR, naming the command to run", async (ctx) => {
    if (!scratch || !runtime) return ctx.skip();
    const id = await fileOne(runtime.db);
    await expect(decideApproval(runtime.db, id, "approved", OPERATOR)).rejects.toMatchObject({
      code: "APPROVAL_NEEDS_OPERATOR",
      fix: expect.stringContaining(`graft approve ${id}`),
    });
    await expect(decideApproval(runtime.db, id, "denied", OPERATOR)).rejects.toMatchObject({
      code: "APPROVAL_NEEDS_OPERATOR",
      fix: expect.stringContaining(`graft deny ${id}`),
    });
    // The operator's login still decides it.
    const row = await decideApproval(scratch.handle.db, id, "approved", OPERATOR);
    expect(row?.status).toBe("approved");
  });

  it("says the runtime login cannot decide and the operator's can", async (ctx) => {
    if (!scratch || !runtime) return ctx.skip();
    expect(await canDecideApprovals(runtime.db)).toBe(false);
    expect(await canDecideApprovals(scratch.handle.db)).toBe(true);
  });
});
