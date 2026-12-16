/**
 * Integration: the db-backed audit + approval stores against a live database
 * (opt-in). Run with: RUN_INTEGRATION=1 and DATABASE_URL set (repo-root .env
 * is auto-loaded).
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { GraftError } from "@usegraft/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  APPROVAL_TTL_MS,
  MAX_OPEN_APPROVALS_PER_REQUESTER,
  decideApproval,
  createDbApprovalStore,
  listPendingApprovals,
} from "./approvals";
import { createDbAuditStore } from "./audit";
import { createDb, type DbHandle } from "./client";
import { hardenRuntimeRole } from "./harden";

const here = fileURLToPath(new URL(".", import.meta.url));

try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TEST_TIMEOUT = 30_000;
const BRANCH = "db-audit-it";
/** A verified operator identity — what every deciding surface derives. */
const OPERATOR = { kind: "human", id: "it-operator" } as const;

/** reserve + settle in one call — what `record` used to do in a single step. */
async function settleOne(
  store: ReturnType<typeof createDbAuditStore>,
  entry: Record<string, unknown>,
): Promise<void> {
  const { status, durationMs, ...reservation } = entry as {
    status: string;
    durationMs: number;
  } & Record<string, unknown>;
  const id = await store.reserve(reservation as never);
  await store.settle(id, { status, durationMs });
}

describe.skipIf(!runIntegration)("db-backed audit + approval stores (live)", () => {
  let handle: DbHandle;

  beforeAll(async () => {
    handle = createDb(process.env.DATABASE_URL as string);
    await handle.sql`delete from audit_log where branch_id = ${BRANCH}`;
    await handle.sql`delete from approvals where branch_id = ${BRANCH}`;
    await handle.sql`delete from content_index where branch_id = ${BRANCH}`;
    await handle.sql`delete from compilations where branch_id = ${BRANCH}`;
  }, TEST_TIMEOUT);

  afterAll(async () => {
    await handle.sql`delete from audit_log where branch_id = ${BRANCH}`;
    await handle.sql`delete from approvals where branch_id = ${BRANCH}`;
    await handle.sql`delete from content_index where branch_id = ${BRANCH}`;
    await handle.sql`delete from compilations where branch_id = ${BRANCH}`;
    await handle.close();
  }, TEST_TIMEOUT);

  it(
    "records audit rows and counts them per rate key + function + window",
    async () => {
      const store = createDbAuditStore(handle.db);
      const base = {
        branch: BRANCH,
        functionName: "itFn",
        functionKind: "mutation",
        actorKind: "agent",
        actorId: "it-agent",
        rateKey: "agent:it-agent",
        durationMs: 12,
        gitSha: "it-sha",
      };
      await settleOne(store, { ...base, correlationId: "it-corr-1", status: "ok" });
      await settleOne(store, { ...base, correlationId: "it-corr-2", status: "RATE_LIMITED" });
      await settleOne(store, {
        ...base,
        correlationId: "it-corr-3",
        status: "ok",
        rateKey: "agent:someone-else",
      });

      const oneMinuteAgo = new Date(Date.now() - 60_000);
      expect(await store.countSince("agent:it-agent", "itFn", oneMinuteAgo)).toBe(2);
      expect(await store.countSince("agent:it-agent", "otherFn", oneMinuteAgo)).toBe(0);
      expect(await store.countSince("agent:it-agent", "itFn", new Date(Date.now() + 1000))).toBe(0);
    },
    TEST_TIMEOUT,
  );

  it(
    "runs the approval lifecycle: request → pending → approve → consume once",
    async () => {
      const store = createDbApprovalStore(handle.db);
      const match = {
        functionName: "itFn",
        inputCanonical: '{"id":"row-1"}',
        requestedById: "it-agent",
        branch: BRANCH,
      };
      const id = await store.request({
        branch: BRANCH,
        functionName: "itFn",
        input: { id: "row-1" },
        inputCanonical: match.inputCanonical,
        requestedByKind: "agent",
        requestedById: "it-agent",
        correlationId: "it-corr-apr",
      });

      const pendingRows = await listPendingApprovals(handle.db);
      expect(pendingRows.some((row) => row.id === id)).toBe(true);
      expect(await store.consume(id, match)).toEqual({ ok: false, reason: "pending" });

      const decided = await decideApproval(handle.db, id, "approved", OPERATOR);
      expect(decided).toMatchObject({ id, status: "approved", decidedBy: "it-operator" });
      // Deciding again is a no-op: only pending rows can be decided.
      expect(await decideApproval(handle.db, id, "denied", OPERATOR)).toBeUndefined();

      expect(await store.consume(id, { ...match, inputCanonical: '{"id":"row-2"}' })).toEqual({
        ok: false,
        reason: "mismatch",
      });
      expect(await store.consume(id, match)).toEqual({ ok: true });
      expect(await store.consume(id, match)).toEqual({ ok: false, reason: "already_consumed" });
      expect(await store.consume(crypto.randomUUID(), match)).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
    TEST_TIMEOUT,
  );

  it(
    "stamps decided_role server-side and refuses approver == requester",
    async () => {
      const store = createDbApprovalStore(handle.db);
      const request = {
        branch: BRANCH,
        functionName: "itFn",
        input: { id: "row-sod" },
        inputCanonical: '{"id":"row-sod"}',
        requestedByKind: "agent",
        requestedById: "it-agent",
        correlationId: "it-corr-sod",
      };
      const id = await store.request(request);

      // Separation of duties: the requesting identity cannot decide.
      await expect(
        decideApproval(handle.db, id, "approved", { kind: "human", id: "it-agent" }),
      ).rejects.toMatchObject({ code: "APPROVAL_SELF_DECISION" });
      await expect(
        decideApproval(handle.db, id, "denied", { kind: "human", id: "it-agent" }),
      ).rejects.toBeInstanceOf(GraftError);

      // The refusal filed nothing: the row is still pending for a real reviewer.
      const decided = await decideApproval(handle.db, id, "approved", {
        kind: "human",
        id: "someone-else",
      });
      expect(decided).toMatchObject({
        id,
        status: "approved",
        decidedBy: "someone-else",
        decidedByKind: "human",
      });
      // decided_role is current_user, stamped inside the UPDATE — not client input.
      const [{ current_user: expectedRole }] = await handle.sql`select current_user`;
      expect(decided?.decidedRole).toBe(expectedRole as string);
    },
    TEST_TIMEOUT,
  );

  it(
    "refuses to decide an approval filed by an unidentified caller",
    async () => {
      const store = createDbApprovalStore(handle.db);
      // Legacy/anonymous filing: no stable requester id. Previously the
      // `requestedById IS NULL` arm of the WHERE clause made these decidable by
      // anyone — including whoever filed them.
      const id = await store.request({
        branch: BRANCH,
        functionName: "itFn",
        input: { id: "row-anon" },
        inputCanonical: '{"id":"row-anon"}',
        requestedByKind: "anonymous",
        requestedById: null,
        correlationId: "it-corr-anon",
      });

      await expect(
        decideApproval(handle.db, id, "approved", { kind: "human", id: "any-operator" }),
      ).rejects.toMatchObject({ code: "APPROVAL_UNATTRIBUTED" });

      // Still pending — the refusal decided nothing either way.
      const pending = await listPendingApprovals(handle.db);
      expect(pending.map((row) => row.id)).toContain(id);
    },
    TEST_TIMEOUT,
  );

  it(
    "role separation: a hardened runtime role can request + consume but never decide",
    async () => {
      const role = "graft_it_runtime";
      await handle.sql.unsafe(
        `do $$ begin if not exists (select from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`,
      );
      // PG16+: creating a role no longer implies SET-able membership for the
      // creator — grant it so this owner connection can impersonate the role.
      await handle.sql.unsafe(`grant ${role} to current_user`);
      await hardenRuntimeRole(handle.db, role);

      const store = createDbApprovalStore(handle.db);
      const match = {
        functionName: "itFn",
        inputCanonical: '{"id":"row-hardened"}',
        requestedById: "it-agent",
        branch: BRANCH,
      };
      const id = await store.request({
        branch: BRANCH,
        functionName: "itFn",
        input: { id: "row-hardened" },
        inputCanonical: match.inputCanonical,
        requestedByKind: "agent",
        requestedById: "it-agent",
        correlationId: "it-corr-hard",
      });

      try {
        // Raw SQL as the runtime role: flipping pending → approved is a
        // permission error, not a policy suggestion. (SET LOCAL pins the role
        // to this transaction, so the pooled connection is untouched after.)
        await expect(
          handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`update approvals set status = 'approved' where id = ${id}::uuid`;
          }),
        ).rejects.toThrow(/permission denied for table approvals/i);

        // The runtime never needs to FLIP a pending row, so proving it cannot
        // is not proving the gate holds. A table-level INSERT grant lets the
        // grantee name every column, and `status` is plain text with a default
        // rather than a constraint — so the cheaper attack is to mint a row
        // that is already approved and consume it. `decideApproval` never runs,
        // which means the separation-of-duties check never runs either.
        await expect(
          handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`insert into approvals
                       (branch_id, function_name, input, input_canonical,
                        requested_by_kind, correlation_id, status)
                     values (${BRANCH}, 'itFn', '{}'::jsonb, '{}', 'agent',
                             'it-corr-mint', 'approved')`;
          }),
        ).rejects.toThrow(/permission denied/i);

        // Same door, one step further in: naming `decided_by` would forge who
        // approved it, which is the column the requester/approver comparison
        // reads.
        await expect(
          handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`insert into approvals
                       (branch_id, function_name, input, input_canonical,
                        requested_by_kind, correlation_id, decided_by)
                     values (${BRANCH}, 'itFn', '{}'::jsonb, '{}', 'agent',
                             'it-corr-forge', 'someone-else')`;
          }),
        ).rejects.toThrow(/permission denied/i);

        // Filing an ordinary request still works: the grant is narrowed, not
        // removed. Status falls back to its default.
        //
        // Through createDbApprovalStore, NOT hand-written SQL. That distinction
        // is the whole point of this assertion. An earlier version of this test
        // inserted by hand, which passed while the real path was broken: Drizzle's
        // insert builder names every column of the table and passes `default` for
        // the ones it was not given, and Postgres checks INSERT privilege on the
        // columns a statement NAMES. So the narrow grant refused the builder's
        // statement for naming `status`, and `delete_content` could not file an
        // approval at all. Caught by booting the container, not by this suite.
        const filedId = await handle.db.transaction(async (tx) => {
          await tx.execute(sql.raw(`set local role ${role}`));
          // SAFETY: a PostgresJsTransaction exposes the same query surface the
          // store uses; running the store against it is what puts the real
          // statement under `set local role`.
          const store = createDbApprovalStore(tx as unknown as typeof handle.db);
          return store.request({
            branch: BRANCH,
            functionName: "itFn",
            input: { id: "row-filed" },
            inputCanonical: '{"id":"row-filed"}',
            requestedByKind: "agent",
            requestedById: "it-agent",
            correlationId: "it-corr-filed",
          });
        });
        const [filed] = await handle.sql`select status from approvals where id = ${filedId}::uuid`;
        expect(filed?.status).toBe("pending");

        // Still pending — now approve as the operator (owner connection).
        await decideApproval(handle.db, id, "approved", OPERATOR);

        // The runtime role CAN consume — via the SECURITY DEFINER function,
        // the one status flip it is granted.
        const consumed = await handle.sql.begin(async (tx) => {
          await tx.unsafe(`set local role ${role}`);
          const [row] =
            await tx`select graft_consume_approval(${id}::uuid, ${match.functionName}, ${match.inputCanonical}, ${match.requestedById}, ${match.branch}) as reason`;
          return row?.reason;
        });
        expect(consumed).toBe("ok");

        // Audit: the runtime reserves a row before a call runs and settles it
        // after, so it needs UPDATE as well as INSERT — but only on the outcome
        // columns. It may record how a call ended; it may not rewrite who made
        // it or what it counted against.
        const auditStore = createDbAuditStore(handle.db);
        const auditId = await auditStore.reserve({
          branch: BRANCH,
          functionName: "itFn",
          functionKind: "mutation",
          actorKind: "agent",
          actorId: "it-agent",
          rateKey: "agent:it-agent",
          correlationId: "it-corr-hard-audit",
        });

        // Permitted: settling the outcome. A throw here fails the test.
        await handle.sql.begin(async (tx) => {
          await tx.unsafe(`set local role ${role}`);
          await tx`update audit_log set status = 'ok', duration_ms = 5 where id = ${auditId}::uuid`;
        });
        const [settled] =
          await handle.sql`select status from audit_log where id = ${auditId}::uuid`;
        expect(settled?.status).toBe("ok");

        await expect(
          handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`update audit_log set rate_key = 'someone-else' where id = ${auditId}::uuid`;
          }),
        ).rejects.toThrow(/permission denied/i);

        // Content projection: the half that makes hardening free. MCP
        // write_content writes the file and then compiles, and compile is what
        // reaches Postgres — so a runtime role that cannot project content
        // cannot serve write_content at all. Granting it costs nothing the
        // application does not already expose, and the approval denial above
        // is untouched by it.
        await handle.sql.begin(async (tx) => {
          await tx.unsafe(`set local role ${role}`);
          await tx`insert into content_index (branch_id, collection, slug, data, body, content_hash, source_path)
                   values (${BRANCH}, 'itDocs', 'hardened-projection', '{"title":"x"}'::jsonb, 'body', 'hash-1', 'itDocs/hardened-projection.mdx')`;
          await tx`insert into compilations (branch_id, git_sha, doc_count, added, changed, removed)
                   values (${BRANCH}, null, 1, 1, 0, 0)`;
        });

        // Removal is a soft delete, which is why UPDATE is granted and DELETE
        // is not. Both halves are asserted so a future widening of the grant
        // list fails here rather than in production.
        await handle.sql.begin(async (tx) => {
          await tx.unsafe(`set local role ${role}`);
          await tx`update content_index set deleted = true
                   where branch_id = ${BRANCH} and collection = 'itDocs' and slug = 'hardened-projection'`;
        });
        const [projected] = await handle.sql`select deleted from content_index
          where branch_id = ${BRANCH} and collection = 'itDocs' and slug = 'hardened-projection'`;
        expect(projected?.deleted).toBe(true);

        await expect(
          handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`delete from content_index where branch_id = ${BRANCH} and collection = 'itDocs'`;
          }),
        ).rejects.toThrow(/permission denied/i);

        // Schema changes stay operator work: projecting content must not imply
        // being able to claim a migration was applied.
        await expect(
          handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`insert into migrations_applied (branch_id, migration_id, kind, collection, doc_count)
                     values (${BRANCH}, '9999-fake', 'content', 'itDocs', 0)`;
          }),
        ).rejects.toThrow(/permission denied/i);
      } finally {
        // DROP OWNED is refused on Neon (it touches objects the owner role
        // cannot drop); revoke the explicit grants instead, then drop.
        await handle.sql.unsafe(`revoke all on all tables in schema public from ${role}`);
        await handle.sql.unsafe(`revoke all on all functions in schema public from ${role}`);
        await handle.sql.unsafe(`revoke all on schema public from ${role}`);
        await handle.sql.unsafe(`drop role if exists ${role}`);
      }
    },
    TEST_TIMEOUT,
  );

  it(
    "an approval is filed pending by construction, even for the owner",
    async () => {
      // The grant is one control and this is the other. Column-scoping the
      // runtime role's INSERT stops that role naming `status`, but a grant list
      // is a thing someone edits. Migration 0009 puts the same rule in the
      // table, so it holds for every role including this owner connection, and
      // a future widening of runtimeRoleGrantsSql cannot quietly reopen it.
      await expect(
        handle.sql`insert into approvals
                     (branch_id, function_name, input, input_canonical,
                      requested_by_kind, correlation_id, status)
                   values (${BRANCH}, 'itFn', '{}'::jsonb, '{}', 'agent',
                           'it-corr-trig-1', 'approved')`,
      ).rejects.toThrow(/filed pending/i);

      await expect(
        handle.sql`insert into approvals
                     (branch_id, function_name, input, input_canonical,
                      requested_by_kind, correlation_id, decided_by)
                   values (${BRANCH}, 'itFn', '{}'::jsonb, '{}', 'agent',
                           'it-corr-trig-2', 'someone-else')`,
      ).rejects.toThrow(/decision already recorded/i);

      // A status outside the known set is refused by the CHECK, so a typo in a
      // future UPDATE cannot park a row in a state nothing reads.
      await expect(
        handle.sql`update approvals set status = 'aproved'
                   where branch_id = ${BRANCH}`,
      ).rejects.toThrow(/approvals_status_known/i);

      // The ordinary path is untouched.
      const store = createDbApprovalStore(handle.db);
      const id = await store.request({
        branch: BRANCH,
        functionName: "itFn",
        input: { id: "row-trig" },
        inputCanonical: '{"id":"row-trig"}',
        requestedByKind: "agent",
        requestedById: "it-agent",
        correlationId: "it-corr-trig-ok",
      });
      const [row] = await handle.sql`select status from approvals where id = ${id}::uuid`;
      expect(row?.status).toBe("pending");

      // And deciding still works, because deciding is an UPDATE.
      await decideApproval(handle.db, id, "approved", OPERATOR);
      const [decided] = await handle.sql`select status from approvals where id = ${id}::uuid`;
      expect(decided?.status).toBe("approved");
    },
    TEST_TIMEOUT,
  );

  describe("approval spending and the request queue", () => {
    const base = {
      branch: BRANCH,
      functionName: "itFn",
      requestedByKind: "agent",
      requestedById: "it-spender",
    };
    const fileOne = async (canonical: string, over: Record<string, unknown> = {}) => {
      const store = createDbApprovalStore(handle.db);
      const id = await store.request({
        ...base,
        input: JSON.parse(canonical),
        inputCanonical: canonical,
        correlationId: "it-corr-spend",
        ...over,
      });
      return { store, id };
    };
    const spend = { functionName: "itFn", requestedById: "it-spender", branch: BRANCH };

    it(
      "stamps an expiry when granted and refuses to spend it after that",
      async () => {
        const { store, id } = await fileOne('{"n":1}');
        const decided = await decideApproval(handle.db, id, "approved", OPERATOR);
        const grantedAt = decided?.decidedAt?.getTime() ?? 0;
        expect(decided?.expiresAt?.getTime()).toBe(grantedAt + APPROVAL_TTL_MS);

        await handle.sql`update approvals set expires_at = now() - interval '1 second' where id = ${id}::uuid`;
        expect(await store.consume(id, { ...spend, inputCanonical: '{"n":1}' })).toEqual({
          ok: false,
          reason: "expired",
        });
      },
      TEST_TIMEOUT,
    );

    it(
      "counts a grant that has no expiry from when it was decided",
      async () => {
        const { store, id } = await fileOne('{"n":2}');
        await decideApproval(handle.db, id, "approved", OPERATOR);
        await handle.sql`update approvals set expires_at = null, decided_at = now() - interval '25 hours' where id = ${id}::uuid`;
        expect(await store.consume(id, { ...spend, inputCanonical: '{"n":2}' })).toEqual({
          ok: false,
          reason: "expired",
        });
      },
      TEST_TIMEOUT,
    );

    it(
      "spends only for the caller that asked, on the branch it was asked on",
      async () => {
        const { store, id } = await fileOne('{"n":3}');
        await decideApproval(handle.db, id, "approved", OPERATOR);
        const input = { ...spend, inputCanonical: '{"n":3}' };
        expect(await store.consume(id, { ...input, requestedById: "someone-else" })).toEqual({
          ok: false,
          reason: "mismatch",
        });
        expect(await store.consume(id, { ...input, branch: "main" })).toEqual({
          ok: false,
          reason: "mismatch",
        });
        expect(await store.consume(id, input)).toEqual({ ok: true });
      },
      TEST_TIMEOUT,
    );

    it(
      "refuses a decision from an agent, whatever scopes it holds",
      async () => {
        const { id } = await fileOne('{"n":4}');
        await expect(
          decideApproval(handle.db, id, "approved", { kind: "agent", id: "another-agent" }),
        ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
        const [row] = await handle.sql`select status from approvals where id = ${id}::uuid`;
        expect(row?.status).toBe("pending");
      },
      TEST_TIMEOUT,
    );

    it(
      "caps the open requests one caller can hold, and frees a slot when one is decided",
      async () => {
        const requester = "it-flooder";
        const ids: string[] = [];
        for (let i = 0; i < MAX_OPEN_APPROVALS_PER_REQUESTER; i += 1) {
          ids.push((await fileOne(`{"flood":${i}}`, { requestedById: requester })).id);
        }
        await expect(
          fileOne('{"flood":"over"}', { requestedById: requester }),
        ).rejects.toMatchObject({ code: "RATE_LIMITED" });
        // Someone else is not held back by it.
        await fileOne('{"flood":"other"}', { requestedById: "it-not-flooder" });

        await decideApproval(handle.db, ids[0] as string, "denied", OPERATOR);
        await fileOne('{"flood":"again"}', { requestedById: requester });
      },
      TEST_TIMEOUT,
    );

    it(
      "pages the pending list past the first page",
      async () => {
        const first = await listPendingApprovals(handle.db, { limit: 2 });
        const second = await listPendingApprovals(handle.db, { limit: 2, offset: 2 });
        expect(first).toHaveLength(2);
        expect(second.length).toBeGreaterThan(0);
        expect(second.map((r) => r.id)).not.toContain(first[0]?.id);
        expect(second.map((r) => r.id)).not.toContain(first[1]?.id);
      },
      TEST_TIMEOUT,
    );

    it(
      "hardening takes back rights a role already had",
      async () => {
        const role = "graft_it_wide";
        await handle.sql.unsafe(
          `do $$ begin if not exists (select from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`,
        );
        await handle.sql.unsafe(`grant ${role} to current_user`);
        await handle.sql.unsafe(`grant usage on schema public to ${role}`);
        await handle.sql.unsafe(`grant select, insert, update, delete on approvals to ${role}`);
        try {
          const { id } = await fileOne('{"n":5}');
          await handle.sql.begin(async (tx) => {
            await tx.unsafe(`set local role ${role}`);
            await tx`update approvals set status = 'approved' where id = ${id}::uuid`;
          });
          await handle.sql`update approvals set status = 'pending', decided_by = null where id = ${id}::uuid`;

          await hardenRuntimeRole(handle.db, role);

          await expect(
            handle.sql.begin(async (tx) => {
              await tx.unsafe(`set local role ${role}`);
              await tx`update approvals set status = 'approved' where id = ${id}::uuid`;
            }),
          ).rejects.toThrow(/permission denied for table approvals/i);
          await expect(
            handle.sql.begin(async (tx) => {
              await tx.unsafe(`set local role ${role}`);
              await tx`delete from approvals where id = ${id}::uuid`;
            }),
          ).rejects.toThrow(/permission denied/i);
        } finally {
          await handle.sql.unsafe(`revoke all on all tables in schema public from ${role}`);
          await handle.sql.unsafe(`revoke all on all functions in schema public from ${role}`);
          await handle.sql.unsafe(`revoke all on schema public from ${role}`);
          await handle.sql.unsafe(`drop role if exists ${role}`);
        }
      },
      TEST_TIMEOUT,
    );
  });
});
