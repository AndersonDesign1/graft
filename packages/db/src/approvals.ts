/**
 * DB-backed approval store — the human gate for destructive ops (P3.4).
 *
 * Lifecycle: the handler `request`s a pending approval (403, self-teaching); a
 * human `decide`s it (graft approve / graft deny); the caller retries and the
 * handler `consume`s it. Consume is a single conditional UPDATE — atomic,
 * one-shot, and bound to the exact function + canonical input it was requested
 * for, so an approval can never authorize a different call than the human saw.
 *
 * Hardened (post-P6): consume runs through the `graft_consume_approval`
 * SECURITY DEFINER function (migration 0007), so it is the ONLY status flip a
 * runtime credential needs; `decideApproval` stays a plain UPDATE on the table.
 * Grant a runtime role no UPDATE on `approvals` (see `runtimeRoleGrantsSql`)
 * and pending → approved becomes unreachable for it — even with raw SQL.
 * Decisions also stamp `decided_role` (`current_user`) server-side and refuse
 * approver == requester (separation of duties).
 */
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { GraftError } from "@usegraft/contracts";
import type { Database } from "./client";
import { approvals, type ApprovalRow } from "./schema";

/** How long a granted approval can be spent. Mirrors the 24 hours in migration 0014. */
export const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/** Open (pending) requests one requester may hold at a time. */
export const MAX_OPEN_APPROVALS_PER_REQUESTER = 20;

/** Approvals per page when listing, unless the caller asks for fewer or more. */
export const DEFAULT_APPROVAL_PAGE_SIZE = 100;

export interface ApprovalRequest {
  branch: string;
  functionName: string;
  input: Record<string, unknown>;
  inputCanonical: string;
  requestedByKind: string;
  requestedById?: string | null;
  correlationId: string;
}

export type ConsumeResult =
  | { ok: true }
  | {
      ok: false;
      reason: "not_found" | "pending" | "denied" | "already_consumed" | "expired" | "mismatch";
    };

export interface ApprovalStore {
  /** Create a pending approval; returns its id (what the human decides on). */
  request(req: ApprovalRequest): Promise<string>;
  /**
   * Atomically consume an approved approval for exactly this function + input,
   * by the identity that requested it, on the branch it was requested on.
   * Anything else — unknown id, still pending, denied, already consumed,
   * expired, or a different call than was approved — refuses with the reason.
   */
  consume(
    id: string,
    match: {
      functionName: string;
      inputCanonical: string;
      requestedById: string;
      branch: string;
    },
  ): Promise<ConsumeResult>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ConsumeRefusal = Extract<ConsumeResult, { ok: false }>["reason"];

const CONSUME_REASONS = new Set<string>([
  "pending",
  "denied",
  "already_consumed",
  "expired",
  "mismatch",
] satisfies ConsumeRefusal[]);

export function createDbApprovalStore(db: Database): ApprovalStore {
  return {
    async request(req: ApprovalRequest): Promise<string> {
      // Deliberately not db.insert(approvals).values({…}): Drizzle emits every
      // column of the table and passes `default` for the ones it was not given,
      // and Postgres checks INSERT privilege on the columns a statement NAMES,
      // even where the value is DEFAULT. A hardened runtime role is granted
      // INSERT on the seven request columns only, so the builder's statement is
      // refused for naming `status` and the decided_* columns it never sets.
      //
      // Naming them here keeps the narrow grant usable. `status` falls back to
      // its 'pending' default, which is the point: filing a request must not be
      // able to express a decision. See runtimeRoleGrantsSql in ./harden.
      //
      // `input` is stringified explicitly: the builder serialises jsonb columns
      // for you, and a raw template does not — postgres-js refuses a plain
      // object with ERR_INVALID_ARG_TYPE.
      //
      // The open-request cap is counted and inserted under one advisory lock
      // per requester, so two requests filed at once cannot both slip under it.
      return db.transaction(async (tx) => {
        if (req.requestedById) {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext(${"approvals:" + req.requestedById}))`,
          );
          const open = await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from approvals
             where status = 'pending' and requested_by_id = ${req.requestedById}
          `);
          if ((open[0]?.n ?? 0) >= MAX_OPEN_APPROVALS_PER_REQUESTER) {
            throw new GraftError({
              code: "RATE_LIMITED",
              message: `"${req.requestedById}" already has ${MAX_OPEN_APPROVALS_PER_REQUESTER} approval requests waiting for a decision.`,
              fix: "Wait for a human to approve or deny the open requests, or ask an admin to clear them, then request again.",
              details: {
                requestedById: req.requestedById,
                limit: MAX_OPEN_APPROVALS_PER_REQUESTER,
              },
            });
          }
        }
        const rows = await tx.execute<{ id: string }>(sql`
          insert into approvals
            (branch_id, function_name, input, input_canonical,
             requested_by_kind, requested_by_id, correlation_id)
          values
            (${req.branch}, ${req.functionName}, ${JSON.stringify(req.input)}::jsonb,
             ${req.inputCanonical}, ${req.requestedByKind},
             ${req.requestedById ?? null}, ${req.correlationId})
          returning id
        `);
        const id = rows[0]?.id;
        if (id === undefined) throw new Error("approval insert returned no row");
        return id;
      });
    },

    async consume(
      id: string,
      match: {
        functionName: string;
        inputCanonical: string;
        requestedById: string;
        branch: string;
      },
    ): Promise<ConsumeResult> {
      // A malformed id can never match a row; refuse before Postgres throws a
      // uuid cast error the caller can't act on.
      if (!UUID_RE.test(id)) return { ok: false, reason: "not_found" };

      // The SECURITY DEFINER path (migration 0007): the one status flip a
      // runtime credential is allowed, so hardened roles need no table UPDATE.
      const result = await db.execute<{ reason: string }>(
        sql`select graft_consume_approval(${id}::uuid, ${match.functionName}, ${match.inputCanonical}, ${match.requestedById}, ${match.branch}) as reason`,
      );
      const reason = result[0]?.reason;
      if (reason === "ok") return { ok: true };
      if (reason && CONSUME_REASONS.has(reason)) {
        return { ok: false, reason: reason as ConsumeRefusal };
      }
      return { ok: false, reason: "not_found" };
    },
  };
}

/**
 * Pending approvals, newest first — what `graft approvals` shows the human.
 * One page at a time: pass `offset` to read past the first `limit` rows.
 */
export async function listPendingApprovals(
  db: Database,
  page: { limit?: number; offset?: number } = {},
): Promise<ApprovalRow[]> {
  const limit = Math.min(Math.max(Math.trunc(page.limit ?? DEFAULT_APPROVAL_PAGE_SIZE), 1), 500);
  const offset = Math.max(Math.trunc(page.offset ?? 0), 0);
  return db
    .select()
    .from(approvals)
    .where(eq(approvals.status, "pending"))
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(limit)
    .offset(offset);
}

/**
 * Who is deciding an approval.
 *
 * Deliberately not a plain string: `id` is the value the separation-of-duties
 * predicate compares against `requested_by_id`, so it must come from a verified
 * actor at the deciding surface. Every caller derives it from the identity the
 * request authenticated as — no surface accepts a decider as user input.
 */
export interface ApprovalDecider {
  /** Actor kind, e.g. "human" or "agent". */
  kind: string;
  /** Stable actor id. Never a display name and never caller-supplied. */
  id: string;
}

/**
 * Record a decision on a pending approval. Only pending rows can be decided
 * (conditional UPDATE — deciding an already-decided approval is a no-op
 * returning undefined).
 *
 * Separation of duties: the identity that requested the approval can never be
 * the identity that decides it — approver == requester throws
 * `APPROVAL_SELF_DECISION` (enforced in the UPDATE's WHERE, not just checked
 * first). The decision also records `decided_role` = the Postgres
 * `current_user` it ran as, stamped server-side so it cannot be self-reported.
 *
 * An approval whose requester is unknown (`requested_by_id IS NULL`) is
 * **undecidable**. There is no identity to hold the request to, so there is no
 * meaningful separation of duties to enforce — the old `IS NULL` arm let anyone,
 * including the filer, approve it.
 */
export async function decideApproval(
  db: Database,
  id: string,
  decision: "approved" | "denied",
  decider: ApprovalDecider,
): Promise<ApprovalRow | undefined> {
  if (!UUID_RE.test(id)) return undefined;
  // A decision is a person's. Comparing ids cannot tell that one agent holds
  // two identities, so the kind of actor is what is checked, whatever scopes
  // it was given.
  if (decider.kind === "agent") {
    throw new GraftError({
      code: "UNAUTHORIZED",
      message: `"${decider.id}" is an agent, and agents cannot decide approvals.`,
      fix: "Approve or deny it as a person: in Studio's inbox, or with `graft approve <id>` / `graft deny <id>`.",
      details: { id, deciderKind: decider.kind, decision },
    });
  }
  let row: ApprovalRow | undefined;
  try {
    [row] = await db
      .update(approvals)
      .set({
        status: decision,
        expiresAt: decision === "approved" ? new Date(Date.now() + APPROVAL_TTL_MS) : null,
        decidedBy: decider.id,
        decidedByKind: decider.kind,
        decidedRole: sql`current_user`,
        decidedAt: new Date(),
      })
      .where(
        and(
          eq(approvals.id, id),
          eq(approvals.status, "pending"),
          ne(approvals.requestedById, decider.id),
        ),
      )
      .returning();
  } catch (error) {
    // 42501 is insufficient_privilege: the runtime role has no UPDATE on the
    // table, by design. Say who decides instead of passing the driver's text on.
    if (sqlState(error) === "42501") throw needsOperator(id, decision);
    throw error;
  }
  if (row) return row;

  // Nothing updated. If a pending row exists, the WHERE clause is what blocked
  // it — say which arm, instead of the misleading "not pending".
  const [pending] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.id, id), eq(approvals.status, "pending")))
    .limit(1);
  if (!pending) return undefined;

  if (pending.requestedById === null) {
    throw new GraftError({
      code: "APPROVAL_UNATTRIBUTED",
      message: `Approval "${id}" was filed by an unidentified caller, so no one can be held to it and it cannot be decided.`,
      fix: "Require authentication on the surface that files approvals so every request carries a stable actor id, then have the caller request it again. Deny-by-deletion is not available: resolve the row directly in the database if it is genuinely stale.",
      details: { id, requestedByKind: pending.requestedByKind, decision },
    });
  }

  throw new GraftError({
    code: "APPROVAL_SELF_DECISION",
    message: `Approval "${id}" was requested by "${pending.requestedById}", and a requester can never decide their own approval.`,
    fix: "Have a DIFFERENT operator review it: `graft approve <id>` (or `graft deny <id>`) under their own identity. Separation of duties is deliberate; do not retry as the requester.",
    details: { id, requestedBy: pending.requestedById, decision },
  });
}

/** The Postgres error code under a driver or ORM wrapper, if there is one. */
function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = cause;
  }
  return undefined;
}

function needsOperator(id: string, decision: "approved" | "denied"): GraftError {
  return new GraftError({
    code: "APPROVAL_NEEDS_OPERATOR",
    message: `This server's database login can file and spend approvals but not decide them, so "${id}" was not ${decision}.`,
    fix: `Run \`graft ${decision === "approved" ? "approve" : "deny"} ${id}\` with the operator's database URL as DATABASE_URL, the login that runs migrations. The runtime login is meant to be unable to decide.`,
    details: { id, decision },
  });
}

/** Per connection, so the privilege is looked up once. */
const decideAbility = new WeakMap<Database, Promise<boolean>>();

/**
 * Whether the login behind `db` may decide approvals, which is whether it may
 * UPDATE `approvals`. A hardened runtime role may not. Asked once per
 * connection and kept: the answer only changes if someone re-grants the role,
 * and then a restart picks it up.
 */
export function canDecideApprovals(db: Database): Promise<boolean> {
  let known = decideAbility.get(db);
  if (!known) {
    known = db
      .execute<{ allowed: boolean }>(
        sql`select has_table_privilege(current_user, 'approvals', 'UPDATE') as allowed`,
      )
      .then((rows) => rows[0]?.allowed === true);
    decideAbility.set(db, known);
    // A failed lookup is not an answer to keep.
    known.catch(() => decideAbility.delete(db));
  }
  return known;
}
