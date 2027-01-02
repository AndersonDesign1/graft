import { describe, expect, it, vi } from "vitest";

vi.mock("@usegraft/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@usegraft/core/db")>()),
  canDecideApprovals: vi.fn(async () => true),
  listPendingApprovals: vi.fn(async () => [
    {
      id: "a1",
      branchId: "b1",
      functionName: "delete_content",
      input: { slug: "wool-hat", note: "private detail" },
      requestedByKind: "agent",
      requestedById: "agent-1",
      correlationId: "c1",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
  ]),
}));

const { createStudioApiHandler } = await import("./api");

function list(scopes: string[] | null) {
  const handler = createStudioApiHandler({
    db: {} as never,
    collections: {},
    contentDir: "/tmp/graft-content",
    // null stands for a mount with no sign-in.
    authenticate: scopes ? () => ({ kind: "human", id: "u1", scopes }) : undefined,
  });
  return handler(new Request("http://localhost/api/studio/v1/approvals"));
}

describe("GET /approvals", () => {
  it("shows a reader the pending requests without their inputs", async () => {
    const res = await list(["studio:read"]);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      approvals: Array<Record<string, unknown>>;
    };
    expect(body.approvals).toHaveLength(1);
    expect(body.approvals[0]).toMatchObject({
      id: "a1",
      functionName: "delete_content",
    });
    expect(body.approvals[0]?.input).toEqual({});
    expect(JSON.stringify(body)).not.toContain("private detail");
  });

  it("shows the inputs to a caller who can decide", async () => {
    const res = await list(["studio:read", "approvals:decide"]);
    const body = (await res.json()) as { approvals: Array<{ input: unknown }> };
    expect(body.approvals[0]?.input).toEqual({
      slug: "wool-hat",
      note: "private detail",
    });
  });

  it("says why the caller cannot decide, or null when they can", async () => {
    const reason = async (scopes: string[] | null) => {
      const body: unknown = await (await list(scopes)).json();
      return body && typeof body === "object" && "cannotDecide" in body
        ? body.cannotDecide
        : "absent";
    };
    expect(await reason(["studio:read"])).toBe("no-permission");
    expect(await reason(null)).toBe("not-signed-in");
    expect(await reason(["studio:read", "approvals:decide"])).toBeNull();
  });
});
