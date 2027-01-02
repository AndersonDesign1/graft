/**
 * An in-memory ApprovalStore for tests, with the database store's refusals: an
 * approval is spent once, and only on the same call, by whoever asked for it,
 * on the same branch.
 */
import type { ApprovalRequest, ApprovalStore } from "@usegraft/core/db";

export function memoryApprovals() {
  const rows = new Map<
    string,
    { request: ApprovalRequest; status: "pending" | "approved" | "denied" | "consumed" }
  >();
  const requests: string[] = [];
  const store: ApprovalStore = {
    async request(request) {
      const id = `ap-${requests.length + 1}`;
      rows.set(id, { request, status: "pending" });
      requests.push(id);
      return id;
    },
    async consume(id, match) {
      const row = rows.get(id);
      if (!row) return { ok: false, reason: "not_found" };
      if (row.status === "pending") return { ok: false, reason: "pending" };
      if (row.status === "denied") return { ok: false, reason: "denied" };
      if (row.status === "consumed") return { ok: false, reason: "already_consumed" };
      const { functionName, inputCanonical, requestedById, branch } = row.request;
      if (
        functionName !== match.functionName ||
        inputCanonical !== match.inputCanonical ||
        requestedById !== match.requestedById ||
        branch !== match.branch
      ) {
        return { ok: false, reason: "mismatch" };
      }
      row.status = "consumed";
      return { ok: true };
    },
  };
  return {
    store,
    requests,
    decide(id: string, status: "approved" | "denied") {
      const row = rows.get(id);
      if (!row) throw new Error(`no approval ${id}`);
      row.status = status;
    },
  };
}
