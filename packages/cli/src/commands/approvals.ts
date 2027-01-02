/**
 * graft approvals / approve / deny — the human side of the destructive-op gate.
 *
 * Agents hitting a gated function get a pending approval id and stop; a human
 * reviews the exact function + input here and decides. Only pending approvals
 * can be decided, and a decision is recorded with who made it.
 */
import { userInfo } from "node:os";
import type { ApprovalRow } from "@usegraft/core/db";
import { loadProjectEnv, requireDatabaseUrl } from "../config";

export interface ApprovalsCommandOptions {
  cwd: string;
}

export interface DecideCommandOptions {
  cwd: string;
  id: string;
  decision: "approved" | "denied";
}

/**
 * The OS user this process runs as — the strongest identity available locally,
 * and not something a caller can pass in.
 *
 * Exported because `graft mcp --elicit-approvals` records an elicited decision
 * as the same person `graft approve` would. Answering a dialog and answering a
 * terminal are the same human, and the audit trail should not invent a
 * difference between them.
 */
export function operatorName(): string {
  try {
    return userInfo().username;
  } catch {
    return process.env.USERNAME ?? process.env.USER ?? "operator";
  }
}

export async function approvalsListCommand(
  options: ApprovalsCommandOptions,
): Promise<ApprovalRow[]> {
  loadProjectEnv(options.cwd);
  const url = requireDatabaseUrl();
  const { createDb, listPendingApprovals } = await import("@usegraft/core/db");
  const handle = createDb(url);
  try {
    return await listPendingApprovals(handle.db);
  } finally {
    await handle.close();
  }
}

export async function decideCommand(options: DecideCommandOptions): Promise<ApprovalRow> {
  loadProjectEnv(options.cwd);
  const url = requireDatabaseUrl();
  const [{ createDb, decideApproval }, { GraftError }] = await Promise.all([
    import("@usegraft/core/db"),
    import("@usegraft/core/contracts"),
  ]);
  const handle = createDb(url);
  try {
    // The decider is the OS user this process runs as — the strongest identity
    // available locally, and not something the caller can pass in.
    const row = await decideApproval(handle.db, options.id, options.decision, {
      kind: "human",
      id: operatorName(),
    });
    if (!row) {
      throw new GraftError({
        code: "APPROVAL_INVALID",
        message: `No PENDING approval "${options.id}" exists. It may already be decided, consumed, or mistyped.`,
        fix: "Run `graft approvals` to see what is actually pending; only pending approvals can be approved or denied.",
        details: { id: options.id },
      });
    }
    return row;
  } finally {
    await handle.close();
  }
}

/** One reviewable line per pending approval — what the human decides on. */
export function formatApproval(row: ApprovalRow): string {
  const requester = row.requestedById
    ? `${row.requestedByKind}:${row.requestedById}`
    : row.requestedByKind;
  return [
    `${row.id}`,
    `  function:  ${row.functionName}  (branch ${row.branchId})`,
    `  requested: ${row.createdAt.toISOString()} by ${requester}`,
    `  input:     ${JSON.stringify(row.input)}`,
  ].join("\n");
}
