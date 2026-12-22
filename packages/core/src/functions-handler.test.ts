import { GraftError, setRequestPeer } from "@usegraft/contracts";
import { AUDIT_IN_FLIGHT } from "@usegraft/db";
import type { ApprovalStore, AuditEntry, AuditStore, Database } from "@usegraft/db";
import { describe, expect, it, vi } from "vitest";
import { field } from "./field";
import { defineFunction, type FunctionContext } from "./function";
import {
  canonicalJson,
  createFunctionsHandler,
  type FunctionsHandlerOptions,
} from "./functions-handler";

const fakeDb = { __fake: true } as unknown as Database;

const echo = defineFunction({
  name: "echo",
  kind: "query",
  input: { message: field.string() },
  handler: ({ input }) => ({ echoed: input.message }),
});

const whoami = defineFunction({
  name: "whoami",
  kind: "query",
  input: {},
  handler: (ctx) => ({
    actor: ctx.actor.kind,
    branch: ctx.branch,
    hasDb: ctx.db === fakeDb,
    correlationId: ctx.correlationId,
  }),
});

const secret = defineFunction({
  name: "secret",
  kind: "mutation",
  input: {},
  access: (ctx) => ctx.actor.kind !== "anonymous",
  handler: () => ({ ok: true }),
});

const boom = defineFunction({
  name: "boom",
  kind: "query",
  input: {},
  handler: () => {
    throw new Error("kaboom");
  },
});

const gone = defineFunction({
  name: "gone",
  kind: "query",
  input: {},
  handler: () => {
    throw new GraftError({
      code: "DOCUMENT_NOT_FOUND",
      message: "nothing here",
      fix: "look elsewhere",
    });
  },
});

/** No access rule, not public → the secure mutation default applies. */
const guardedMutation = defineFunction({
  name: "guardedMutation",
  kind: "mutation",
  input: {},
  handler: () => ({ ok: true }),
});

/** public: true opts a mutation back into anonymous access (e.g. a contact form). */
const publicMutation = defineFunction({
  name: "publicMutation",
  kind: "mutation",
  public: true,
  input: {},
  handler: () => ({ ok: true }),
});

/** A custom access rule is the whole policy — it can re-open a mutation to anonymous. */
const openByRule = defineFunction({
  name: "openByRule",
  kind: "mutation",
  input: {},
  access: () => true,
  handler: () => ({ ok: true }),
});

const functions = { echo, whoami, secret, boom, gone, guardedMutation, publicMutation, openByRule };

/** Parse a response body loosely — tests assert the shape via expect. */
// oxlint-disable-next-line no-explicit-any -- each test checks the body's shape with expect
function json(res: Response): Promise<any> {
  return res.json();
}

function post(name: string, body?: unknown): Request {
  return new Request(`http://localhost/api/fn/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("createFunctionsHandler", () => {
  // audit: false — these suites cover routing/validation/access; the P3.4
  // suite below covers auditing with real (in-memory) stores.
  const handler = createFunctionsHandler({ functions, db: fakeDb, audit: false });

  it("dispatches by the last path segment and wraps output in { data }", async () => {
    const res = await handler(post("echo", { message: "hi" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-graft-correlation-id")).toBeTruthy();
    expect(await json(res)).toEqual({ data: { echoed: "hi" } });
  });

  it("builds the standard context: db, actor, branch, correlationId", async () => {
    const res = await handler(post("whoami"));
    const { data } = await json(res);
    expect(data).toMatchObject({ actor: "anonymous", branch: "main", hasDb: true });
    expect(data.correlationId).toBe(res.headers.get("x-graft-correlation-id"));
  });

  it("refuses a body over maxBodyBytes with 413 PAYLOAD_TOO_LARGE, before the function runs", async () => {
    let calls = 0;
    const tracked = defineFunction({
      name: "tracked",
      kind: "query",
      input: { message: field.string() },
      handler: ({ input }) => {
        calls += 1;
        return { echoed: input.message };
      },
    });
    const small = createFunctionsHandler({
      functions: { tracked },
      db: fakeDb,
      audit: false,
      maxBodyBytes: 32,
    });

    const res = await small(post("tracked", { message: "x".repeat(64) }));
    expect(res.status).toBe(413);
    expect(await json(res)).toMatchObject({ error: "PAYLOAD_TOO_LARGE", details: { limit: 32 } });
    expect(calls).toBe(0);

    // Under the limit, the same handler serves the call.
    expect((await small(post("tracked", { message: "hi" }))).status).toBe(200);
    expect(calls).toBe(1);
  });

  it("refuses to build with a limit that is not a byte count", () => {
    for (const maxBodyBytes of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(() => createFunctionsHandler({ functions, db: fakeDb, maxBodyBytes })).toThrow(
        expect.objectContaining({ code: "CONFIG_INVALID" }),
      );
    }
  });

  it("rejects non-POST with 405 METHOD_NOT_ALLOWED and an Allow header", async () => {
    const res = await handler(new Request("http://localhost/api/fn/echo", { method: "GET" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    expect(await json(res)).toMatchObject({ error: "METHOD_NOT_ALLOWED" });
  });

  it("404s an unknown function and lists what exists in fix + details", async () => {
    const res = await handler(post("nope", {}));
    expect(res.status).toBe(404);
    const body = await json(res);
    expect(body.error).toBe("FUNCTION_NOT_FOUND");
    expect(body.fix).toContain("echo");
    expect(body.details.available).toContain("whoami");
  });

  it("400s a body that is not JSON, the same as a non-object one", async () => {
    const res = await handler(
      new Request("http://localhost/api/fn/echo", { method: "POST", body: "{not json" }),
    );
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ error: "INPUT_VALIDATION_FAILED" });
  });

  it("400s a non-object body with INPUT_VALIDATION_FAILED", async () => {
    const res = await handler(
      new Request("http://localhost/api/fn/echo", { method: "POST", body: "[1,2]" }),
    );
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ error: "INPUT_VALIDATION_FAILED" });
  });

  it("400s invalid input listing every violation in details.issues", async () => {
    const res = await handler(post("echo", { message: 7 }));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toBe("INPUT_VALIDATION_FAILED");
    expect(body.details.issues).toEqual([{ path: "message", message: expect.any(String) }]);
  });

  it("treats an empty body as {} so zero-arg functions need no payload", async () => {
    const res = await handler(post("whoami"));
    expect(res.status).toBe(200);
  });

  it("enforces access at the boundary: false → 401 UNAUTHORIZED", async () => {
    const res = await handler(post("secret", {}));
    expect(res.status).toBe(401);
    expect(await json(res)).toMatchObject({
      error: "UNAUTHORIZED",
      details: { function: "secret", actor: "anonymous" },
    });
  });

  it("passes the resolved actor into access + handler (the auth seam)", async () => {
    const authed = createFunctionsHandler({
      functions,
      db: fakeDb,
      audit: false,
      actor: () => ({ kind: "agent", id: "agent-1", scopes: ["content:write"] }),
    });
    const res = await authed(post("secret", {}));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ data: { ok: true } });
  });

  it("passes GraftErrors from handlers through with their mapped status", async () => {
    const res = await handler(post("gone", {}));
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ error: "DOCUMENT_NOT_FOUND", fix: "look elsewhere" });
  });

  it("wraps unexpected throws as 500 FUNCTION_EXECUTION_FAILED with correlationId", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handler(post("boom", {}));
    expect(res.status).toBe(500);
    expect(logged.mock.calls[0]?.[1]).toMatchObject({ message: "kaboom" });
    logged.mockRestore();
    const body = await json(res);
    expect(body.error).toBe("FUNCTION_EXECUTION_FAILED");
    expect(body.message).not.toContain("kaboom");
    expect(JSON.stringify(body)).not.toContain("kaboom");
    expect(body.details.correlationId).toBe(res.headers.get("x-graft-correlation-id"));
  });

  it("resolves a lazy db factory once and reuses it", async () => {
    let calls = 0;
    const lazy = createFunctionsHandler({
      functions,
      db: () => {
        calls += 1;
        return fakeDb;
      },
      branch: "preview/x",
      audit: false,
    });
    const first = await lazy(post("whoami"));
    const second = await lazy(post("whoami"));
    expect(calls).toBe(1);
    expect((await json(first)).data.branch).toBe("preview/x");
    expect((await json(second)).data.hasDb).toBe(true);
  });

  it("asks the db factory again after it failed", async () => {
    let calls = 0;
    const lazy = createFunctionsHandler({
      functions,
      db: async () => {
        calls += 1;
        if (calls === 1) throw new Error("connection refused");
        return fakeDb;
      },
      audit: false,
    });
    expect((await lazy(post("whoami"))).status).toBe(500);
    const second = await lazy(post("whoami"));
    expect(second.status).toBe(200);
    expect((await json(second)).data.hasDb).toBe(true);
  });

  it("routes by function name, not the record key", async () => {
    const renamed = createFunctionsHandler({
      functions: { anything: echo },
      db: fakeDb,
      audit: false,
    });
    const res = await renamed(post("echo", { message: "x" }));
    expect(res.status).toBe(200);
  });

  it("context type flows: ctx is FunctionContext with validated input", () => {
    // Compile-time check that the handler ctx narrows to the input type.
    defineFunction({
      name: "typed",
      kind: "query",
      input: { n: field.number() },
      handler: (ctx: FunctionContext<{ n: number }>) => ctx.input.n * 2,
    });
    expect(true).toBe(true);
  });
});

describe("secure mutation default (P3.3)", () => {
  const anonymous = createFunctionsHandler({ functions, db: fakeDb, audit: false });
  const authed = createFunctionsHandler({
    functions,
    db: fakeDb,
    audit: false,
    actor: () => ({ kind: "agent", id: "agent-1", scopes: ["content:write"] }),
  });

  it("rejects anonymous callers of a mutation with 401 and a self-teaching fix", async () => {
    const res = await anonymous(post("guardedMutation", {}));
    expect(res.status).toBe(401);
    const body = await json(res);
    expect(body.error).toBe("UNAUTHORIZED");
    expect(body.fix).toContain("public: true");
  });

  it("allows authenticated callers of a guarded mutation", async () => {
    const res = await authed(post("guardedMutation", {}));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ data: { ok: true } });
  });

  it("rejects a mutation with no access rule for a token whose scopes are read-only", async () => {
    const reader = createFunctionsHandler({
      functions,
      db: fakeDb,
      audit: false,
      actor: () => ({ kind: "agent", id: "agent-1", scopes: ["studio:read"] }),
    });
    const res = await reader(post("guardedMutation", {}));
    expect(res.status).toBe(401);
    const body = await json(res);
    expect(body.error).toBe("UNAUTHORIZED");
    expect(body.fix).toContain("content:write");
  });

  it("treats an actor with no scopes list as holding none, not all", async () => {
    const unscoped = createFunctionsHandler({
      functions,
      db: fakeDb,
      audit: false,
      // Callers outside the type system can still hand over a bare actor.
      actor: () => ({ kind: "agent", id: "agent-1" }) as never,
    });
    const res = await unscoped(post("guardedMutation", {}));
    expect(res.status).toBe(401);
    expect((await json(res)).error).toBe("UNAUTHORIZED");
    expect((await unscoped(post("whoami"))).status).toBe(200);
  });

  it("allows a token with a write scope to run a mutation with no access rule", async () => {
    const writer = createFunctionsHandler({
      functions,
      db: fakeDb,
      audit: false,
      actor: () => ({ kind: "agent", id: "agent-1", scopes: ["studio:read", "studio:write"] }),
    });
    expect((await writer(post("guardedMutation", {}))).status).toBe(200);
  });

  it("keeps queries open to a read-only token", async () => {
    const reader = createFunctionsHandler({
      functions,
      db: fakeDb,
      audit: false,
      actor: () => ({ kind: "agent", id: "agent-1", scopes: ["studio:read"] }),
    });
    expect((await reader(post("whoami"))).status).toBe(200);
  });

  it("public: true opts a mutation back into anonymous access", async () => {
    const res = await anonymous(post("publicMutation", {}));
    expect(res.status).toBe(200);
  });

  it("a custom access rule overrides the default entirely", async () => {
    const res = await anonymous(post("openByRule", {}));
    expect(res.status).toBe(200);
  });

  it("queries stay open to anonymous callers by default", async () => {
    const res = await anonymous(post("whoami"));
    expect(res.status).toBe(200);
  });

  it("describe() exposes the public flag for introspection", () => {
    expect(publicMutation.describe().public).toBe(true);
    expect(guardedMutation.describe().public).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// P3.4 — audit log, rate limits, destructive-op human gate
// ---------------------------------------------------------------------------

const nuke = defineFunction({
  name: "nuke",
  kind: "mutation",
  destructive: true,
  input: { target: field.string() },
  handler: ({ input }) => ({ nuked: input.target }),
});

const limited = defineFunction({
  name: "limited",
  kind: "query",
  rateLimit: { limit: 2, windowSeconds: 60 },
  input: {},
  handler: () => ({ ok: true }),
});

const guessed = defineFunction({
  name: "guessed",
  kind: "query",
  rateLimit: { limit: 2, windowSeconds: 60 },
  input: { code: field.string() },
  access: ({ input }) => input.code === "right",
  handler: () => ({ ok: true }),
});

const p34functions = { echo, whoami, guardedMutation, publicMutation, nuke, limited, guessed };

interface MemoryAuditEntry extends AuditEntry {
  id: string;
  at: number;
}

/** In-memory stand-ins for the db-backed stores — same contracts, no Postgres. */
function memoryStores() {
  const auditRows: MemoryAuditEntry[] = [];
  let auditSeq = 0;
  const audit: AuditStore = {
    // Same shape as the db store: the row exists from the moment the
    // invocation is admitted, so countSince sees it immediately.
    reserve: async (entry) => {
      const id = `audit-${++auditSeq}`;
      auditRows.push({ ...entry, id, status: AUDIT_IN_FLIGHT, durationMs: 0, at: Date.now() });
      return id;
    },
    settle: async (id, outcome) => {
      const row = auditRows.find((e) => e.id === id);
      if (row) Object.assign(row, outcome);
    },
    countSince: async (rateKey, functionName, since) =>
      auditRows.filter(
        (e) => e.rateKey === rateKey && e.functionName === functionName && e.at >= since.getTime(),
      ).length,
  };

  const approvalRows = new Map<
    string,
    {
      functionName: string;
      inputCanonical: string;
      input: Record<string, unknown>;
      status: string;
      requestedById: string | null;
      branch: string;
    }
  >();
  let seq = 0;
  const approvals: ApprovalStore = {
    request: async (req) => {
      const id = `apr-${++seq}`;
      approvalRows.set(id, {
        functionName: req.functionName,
        inputCanonical: req.inputCanonical,
        input: req.input,
        status: "pending",
        requestedById: req.requestedById ?? null,
        branch: req.branch,
      });
      return id;
    },
    consume: async (id, match) => {
      const row = approvalRows.get(id);
      if (!row) return { ok: false, reason: "not_found" };
      if (row.status === "pending") return { ok: false, reason: "pending" };
      if (row.status === "denied") return { ok: false, reason: "denied" };
      if (row.status === "consumed") return { ok: false, reason: "already_consumed" };
      if (
        row.functionName !== match.functionName ||
        row.inputCanonical !== match.inputCanonical ||
        row.requestedById !== match.requestedById ||
        row.branch !== match.branch
      ) {
        return { ok: false, reason: "mismatch" };
      }
      row.status = "consumed";
      return { ok: true };
    },
  };

  const approve = (id: string) => {
    const row = approvalRows.get(id);
    if (!row) throw new Error(`no approval ${id}`);
    row.status = "approved";
  };
  const deny = (id: string) => {
    const row = approvalRows.get(id);
    if (!row) throw new Error(`no approval ${id}`);
    row.status = "denied";
  };

  return { audit, approvals, auditRows, approvalRows, approve, deny };
}

function p34handler(
  stores: ReturnType<typeof memoryStores>,
  overrides: Partial<FunctionsHandlerOptions> = {},
) {
  return createFunctionsHandler({
    functions: p34functions,
    db: fakeDb,
    audit: stores.audit,
    approvals: stores.approvals,
    actor: () => ({ kind: "agent", id: "agent-1", scopes: ["content:write"] }),
    gitSha: "sha-test",
    ...overrides,
  });
}

function postWith(name: string, body: unknown, headers: Record<string, string>): Request {
  return new Request(`http://localhost/api/fn/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("audit log (P3.4)", () => {
  it("records one row per invocation: ok status, actor, rate key, duration, git SHA", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const res = await handler(post("echo", { message: "hi" }));
    expect(res.status).toBe(200);
    expect(stores.auditRows).toHaveLength(1);
    expect(stores.auditRows[0]).toMatchObject({
      functionName: "echo",
      functionKind: "query",
      actorKind: "agent",
      actorId: "agent-1",
      rateKey: "agent:agent-1",
      status: "ok",
      gitSha: "sha-test",
      branch: "main",
    });
    expect(stores.auditRows[0]?.durationMs).toBeGreaterThanOrEqual(0);
    expect(stores.auditRows[0]?.correlationId).toBe(res.headers.get("x-graft-correlation-id"));
  });

  it("records failures with the error code as status (denied mutation, bad input)", async () => {
    const stores = memoryStores();
    const anonymous = p34handler(stores, { actor: () => ({ kind: "anonymous", scopes: [] }) });
    await anonymous(post("guardedMutation", {}));
    await anonymous(post("echo", { message: 7 }));
    expect(stores.auditRows.map((e) => e.status)).toEqual([
      "UNAUTHORIZED",
      "INPUT_VALIDATION_FAILED",
    ]);
  });

  it("ignores x-forwarded-for unless the deployment declares trusted proxies", async () => {
    // This used to read `x-forwarded-for.split(",")[0]` — the LEFTMOST entry,
    // which is whatever the original client wrote. Rotating the header minted a
    // fresh rate bucket per request, defeating every limit in the product.
    const stores = memoryStores();
    const anonymous = p34handler(stores, { actor: () => ({ kind: "anonymous", scopes: [] }) });

    await anonymous(postWith("echo", { message: "x" }, { "x-forwarded-for": "1.2.3.4" }));
    await anonymous(postWith("echo", { message: "x" }, { "x-forwarded-for": "5.6.7.8" }));

    // Same caller, two spoofed headers, one bucket.
    expect(stores.auditRows.map((r) => r.rateKey)).toEqual(["ip:unknown", "ip:unknown"]);
  });

  it("cannot be told its own peer address by a client", async () => {
    // The first fix for this moved rate identity from `x-forwarded-for` to a
    // `x-graft-peer` header that Graft's Node adapter stripped and re-set. That
    // is sound for `graft serve` and worthless in a Next.js or Astro route,
    // which hands the handler the browser's Request untouched — so a client
    // could send the header and pick its own bucket. The peer is now registered
    // against the Request object in-process, which nothing over the wire can do.
    const stores = memoryStores();
    const handler = p34handler(stores, { actor: () => ({ kind: "anonymous", scopes: [] }) });

    await handler(postWith("echo", { message: "x" }, { "x-graft-peer": "1.2.3.4" }));
    await handler(postWith("echo", { message: "x" }, { "x-graft-peer": "5.6.7.8" }));

    expect(stores.auditRows.map((r) => r.rateKey)).toEqual(["ip:unknown", "ip:unknown"]);
  });

  it("uses a peer an adapter registered", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores, { actor: () => ({ kind: "anonymous", scopes: [] }) });

    const request = post("echo", { message: "x" });
    setRequestPeer(request, "203.0.113.7");
    await handler(request);

    expect(stores.auditRows[0]?.rateKey).toBe("ip:203.0.113.7");
  });

  it("reads the trusted hop from the right when proxies are declared", async () => {
    const stores = memoryStores();
    const behindProxy = p34handler(stores, {
      actor: () => ({ kind: "anonymous", scopes: [] }),
      trustedProxyHops: 1,
    });

    // The client prepended a lie; our own proxy appended the truth.
    await behindProxy(
      postWith("echo", { message: "x" }, { "x-forwarded-for": "1.2.3.4, 203.0.113.7" }),
    );

    expect(stores.auditRows[0]?.rateKey).toBe("ip:203.0.113.7");
  });

  it("admits exactly the limit when calls arrive in order", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores, {
      actor: () => ({ kind: "anonymous", scopes: [] }),
      rateLimit: { limit: 2, windowSeconds: 60 },
    });

    expect((await handler(post("echo", { message: "a" }))).status).toBe(200);
    expect((await handler(post("echo", { message: "b" }))).status).toBe(200);
    expect((await handler(post("echo", { message: "c" }))).status).toBe(429);
  });

  it("never admits more than the limit under a concurrent burst", async () => {
    // The old count-then-execute-then-record window: N concurrent requests all
    // read the same count, all saw room, and all ran — so a burst exceeded any
    // limit in proportion to its concurrency. Reserving before the check makes
    // over-admission impossible. A simultaneous burst may under-admit (every
    // request sees every other request's row), which is the safe direction:
    // callers retry, and nothing gets through that should not have.
    const stores = memoryStores();
    const handler = p34handler(stores, {
      actor: () => ({ kind: "anonymous", scopes: [] }),
      rateLimit: { limit: 2, windowSeconds: 60 },
    });

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => handler(post("echo", { message: String(i) }))),
    );

    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(2);
  });

  it("does not audit 404s or 405s (no function was targeted)", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    await handler(post("nope", {}));
    await handler(new Request("http://localhost/api/fn/echo", { method: "GET" }));
    expect(stores.auditRows).toHaveLength(0);
  });

  it("a broken audit store never breaks the response", async () => {
    const stores = memoryStores();
    const broken: AuditStore = {
      reserve: async () => {
        throw new Error("audit db down");
      },
      settle: async () => {
        throw new Error("audit db down");
      },
      countSince: stores.audit.countSince,
    };
    const handler = p34handler(stores, { audit: broken });
    const res = await handler(post("echo", { message: "hi" }));
    expect(res.status).toBe(200);
  });

  it("audits a TOKEN_INVALID resolver throw with actor unknown", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores, {
      actor: () => {
        throw new GraftError({ code: "TOKEN_INVALID", message: "bad", fix: "mint a new one" });
      },
    });
    const res = await handler(post("echo", { message: "hi" }));
    expect(res.status).toBe(401);
    expect(stores.auditRows[0]).toMatchObject({ status: "TOKEN_INVALID", actorKind: "unknown" });
  });
});

describe("rate limits (P3.4)", () => {
  it("enforces a per-function limit against the audit rows: 429 + Retry-After", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    expect((await handler(post("limited"))).status).toBe(200);
    expect((await handler(post("limited"))).status).toBe(200);
    const res = await handler(post("limited"));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    const body = await json(res);
    expect(body.error).toBe("RATE_LIMITED");
    expect(body.details).toMatchObject({ limit: 2, windowSeconds: 60 });
  });

  it("counts rejected attempts too (a 429 burns budget — no tight-loop retries)", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    for (let i = 0; i < 4; i++) await handler(post("limited"));
    // 2 ok + 2 rate-limited, all audited
    expect(stores.auditRows.filter((e) => e.status === "ok")).toHaveLength(2);
    expect(stores.auditRows.filter((e) => e.status === "RATE_LIMITED")).toHaveLength(2);
  });

  it("refuses a caller over the limit before the access rule runs", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const statuses: number[] = [];
    for (const code of ["a", "b", "c", "d"]) {
      statuses.push((await handler(post("guessed", { code }))).status);
    }
    // Two denied attempts use the budget, then the limit applies even to a
    // caller who would now send the right answer.
    expect(statuses).toEqual([401, 401, 429, 429]);
    expect((await handler(post("guessed", { code: "right" }))).status).toBe(429);
  });

  it("refuses a caller over the limit before input validation", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await handler(post("guessed", {}))).status);
    expect(statuses).toEqual([400, 400, 429, 429]);
  });

  it("limits are per caller: another actor has its own budget", async () => {
    const stores = memoryStores();
    const a = p34handler(stores);
    const b = p34handler(stores, {
      actor: () => ({ kind: "agent", id: "agent-2", scopes: ["content:write"] }),
    });
    await a(post("limited"));
    await a(post("limited"));
    expect((await a(post("limited"))).status).toBe(429);
    expect((await b(post("limited"))).status).toBe(200);
  });

  it("rows outside the window do not count", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    await handler(post("limited"));
    await handler(post("limited"));
    // Age the rows past the 60s window.
    for (const row of stores.auditRows) row.at -= 61_000;
    expect((await handler(post("limited"))).status).toBe(200);
  });

  it("a handler-wide default applies to every function; per-function overrides win", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores, { rateLimit: { limit: 1, windowSeconds: 30 } });
    expect((await handler(post("echo", { message: "a" }))).status).toBe(200);
    expect((await handler(post("echo", { message: "b" }))).status).toBe(429);
    // `limited` has its own {limit: 2} — the default's limit:1 does not apply.
    expect((await handler(post("limited"))).status).toBe(200);
    expect((await handler(post("limited"))).status).toBe(200);
    expect((await handler(post("limited"))).status).toBe(429);
  });

  it("audit: false + rate limits is a config error at creation time", () => {
    expect(() =>
      createFunctionsHandler({
        functions: { echo },
        db: fakeDb,
        audit: false,
        rateLimit: { limit: 5, windowSeconds: 60 },
      }),
    ).toThrowError(/audit/i);
    expect(() =>
      createFunctionsHandler({ functions: { limited }, db: fakeDb, audit: false }),
    ).toThrowError(/audit/i);
  });
});

describe("destructive-op human gate (P3.4)", () => {
  it("files a pending approval and 403s with the id and the human command", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const res = await handler(post("nuke", { target: "row-1" }));
    expect(res.status).toBe(403);
    const body = await json(res);
    expect(body.error).toBe("DESTRUCTIVE_OP_REQUIRES_APPROVAL");
    const id = body.details.approvalId as string;
    expect(stores.approvalRows.get(id)).toMatchObject({
      functionName: "nuke",
      status: "pending",
      input: { target: "row-1" },
    });
    expect(body.fix).toContain(`graft approve ${id}`);
    expect(body.fix).toContain("x-graft-approval");
  });

  it("an approved approval lets the exact same call through, once", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const first = await json(await handler(post("nuke", { target: "row-1" })));
    const id = first.details.approvalId as string;
    stores.approve(id);

    const ok = await handler(postWith("nuke", { target: "row-1" }, { "x-graft-approval": id }));
    expect(ok.status).toBe(200);
    expect(await json(ok)).toEqual({ data: { nuked: "row-1" } });

    // One-shot: the same approval cannot authorize a second call.
    const reuse = await handler(postWith("nuke", { target: "row-1" }, { "x-graft-approval": id }));
    expect(reuse.status).toBe(403);
    expect(await json(reuse)).toMatchObject({
      error: "APPROVAL_INVALID",
      details: { reason: "already_consumed" },
    });
  });

  it("input-bound: approve A, execute B is refused and the approval survives", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const first = await json(await handler(post("nuke", { target: "row-1" })));
    const id = first.details.approvalId as string;
    stores.approve(id);

    const other = await handler(postWith("nuke", { target: "row-2" }, { "x-graft-approval": id }));
    expect(other.status).toBe(403);
    expect(await json(other)).toMatchObject({
      error: "APPROVAL_INVALID",
      details: { reason: "mismatch" },
    });

    // The mismatch did not burn it — the approved call still works.
    const ok = await handler(postWith("nuke", { target: "row-1" }, { "x-graft-approval": id }));
    expect(ok.status).toBe(200);
  });

  it("input binding is canonical: key order does not matter", async () => {
    const stores = memoryStores();
    const twoField = defineFunction({
      name: "wipe",
      kind: "mutation",
      destructive: true,
      input: { a: field.string(), b: field.string() },
      handler: () => ({ ok: true }),
    });
    const handler = p34handler(stores, { functions: { twoField } });
    const first = await json(await handler(post("wipe", { a: "1", b: "2" })));
    stores.approve(first.details.approvalId);
    const res = await handler(
      postWith("wipe", { b: "2", a: "1" }, { "x-graft-approval": first.details.approvalId }),
    );
    expect(res.status).toBe(200);
  });

  it("pending and denied approvals refuse with their reason", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    const first = await json(await handler(post("nuke", { target: "x" })));
    const id = first.details.approvalId as string;

    const pending = await handler(postWith("nuke", { target: "x" }, { "x-graft-approval": id }));
    expect(await json(pending)).toMatchObject({ details: { reason: "pending" } });

    stores.deny(id);
    const denied = await handler(postWith("nuke", { target: "x" }, { "x-graft-approval": id }));
    expect(await json(denied)).toMatchObject({ details: { reason: "denied" } });
  });

  it("spends an approval only for the caller that asked and on the branch it was asked on", async () => {
    const stores = memoryStores();
    const asAgent1 = p34handler(stores, { branch: "preview" });
    const first = await json(await asAgent1(post("nuke", { target: "x" })));
    const id = first.details.approvalId as string;
    stores.approve(id);
    const headers = { "x-graft-approval": id };

    const otherCaller = p34handler(stores, {
      branch: "preview",
      actor: () => ({ kind: "agent", id: "agent-2", scopes: ["content:write"] }),
    });
    expect(await json(await otherCaller(postWith("nuke", { target: "x" }, headers)))).toMatchObject(
      {
        details: { reason: "mismatch" },
      },
    );
    const otherBranch = p34handler(stores, { branch: "main" });
    expect(await json(await otherBranch(postWith("nuke", { target: "x" }, headers)))).toMatchObject(
      {
        details: { reason: "mismatch" },
      },
    );
    expect((await asAgent1(postWith("nuke", { target: "x" }, headers))).status).toBe(200);
  });

  it("approvalPolicy 'human' gates every mutation; queries stay open", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores, { approvalPolicy: "human" });
    expect((await handler(post("echo", { message: "q" }))).status).toBe(200);
    const gated = await handler(post("guardedMutation", {}));
    expect(gated.status).toBe(403);
    expect(await json(gated)).toMatchObject({ error: "DESTRUCTIVE_OP_REQUIRES_APPROVAL" });
  });

  it("refuses to file an approval for a caller with no stable identity", async () => {
    const stores = memoryStores();
    // A trusted issuer can mint a token with no `sub`, and an unauthenticated
    // mount resolves anonymous — both reach here with no id.
    const handler = p34handler(stores, {
      actor: () => ({ kind: "agent", scopes: ["content:write"] }),
    });

    const res = await handler(post("nuke", { target: "row-1" }));

    expect(res.status).toBe(401);
    expect(await json(res)).toMatchObject({ error: "UNAUTHORIZED" });
    // The point: nothing was filed. An approval with a null requester is
    // decidable by anyone, including whoever asked for it.
    expect(stores.approvalRows.size).toBe(0);
  });

  it("approvalPolicy 'none' (default) leaves non-destructive mutations ungated", async () => {
    const stores = memoryStores();
    const handler = p34handler(stores);
    expect((await handler(post("guardedMutation", {}))).status).toBe(200);
    expect(stores.approvalRows.size).toBe(0);
  });

  it("approvalPolicy 'none' still gates a destructive function", async () => {
    // The arm with no off switch before "unattended" existed. Pinned so the
    // new value cannot quietly become the behaviour of the default.
    const stores = memoryStores();
    const handler = p34handler(stores);

    expect((await handler(post("nuke", { target: "x" }))).status).toBe(403);
    expect(stores.approvalRows.size).toBe(1);
  });

  it("approvalPolicy 'unattended' runs a destructive function with no human", async () => {
    // The case the other two policies had no answer for: a scheduled job or a
    // CI migration, where there is nobody to ask and refusing forever is not a
    // policy but the absence of one.
    const stores = memoryStores();
    const handler = p34handler(stores, { approvalPolicy: "unattended" });

    expect((await handler(post("nuke", { target: "x" }))).status).toBe(200);
    // Nothing was filed, because nothing was waiting for anyone.
    expect(stores.approvalRows.size).toBe(0);
  });

  it("approvalPolicy 'unattended' still writes the audit row", async () => {
    // What "unattended" gives up is the waiting, not the record. A deployment
    // that cannot say who deleted what is a different and worse thing.
    const stores = memoryStores();
    const handler = p34handler(stores, { approvalPolicy: "unattended" });

    const before = stores.auditRows.length;
    await handler(post("nuke", { target: "x" }));

    expect(stores.auditRows.length).toBe(before + 1);
    expect(stores.auditRows.at(-1)).toMatchObject({ functionName: "nuke" });
  });

  it("approvalPolicy 'unattended' still spends an approval the caller presents", async () => {
    // The gate is off, so the call runs either way. What must not happen is the
    // row surviving as `approved`: tighten the policy back to "none" later and a
    // stale row would still authorize a destructive call nobody re-reviewed.
    // One-shot has to hold across a policy change, which is when it matters.
    const stores = memoryStores();
    const gated = p34handler(stores, { approvalPolicy: "none" });

    // File and approve under the gated policy.
    await gated(post("nuke", { target: "row-1" }));
    const id = [...stores.approvalRows.keys()].at(-1)!;
    stores.approve(id);

    // Now the deployment flips to unattended and the token is presented.
    const unattended = p34handler(stores, { approvalPolicy: "unattended" });
    expect(
      (await unattended(postWith("nuke", { target: "row-1" }, { "x-graft-approval": id }))).status,
    ).toBe(200);
    expect(stores.approvalRows.get(id)?.status).toBe("consumed");

    // And the policy tightening again does not find a reusable row.
    const reuse = await gated(postWith("nuke", { target: "row-1" }, { "x-graft-approval": id }));
    expect(reuse.status).toBe(403);
  });

  it("approvalPolicy 'unattended' does not fail a call whose approval store is broken", async () => {
    // Consuming is best-effort on this path: the call is not gated, so a store
    // that throws must not turn a permitted invocation into a failure.
    const stores = memoryStores();
    const broken = {
      ...stores.approvals,
      consume: async () => {
        throw new Error("approval store is down");
      },
    };
    const handler = p34handler({ ...stores, approvals: broken }, { approvalPolicy: "unattended" });

    expect(
      (await handler(postWith("nuke", { target: "x" }, { "x-graft-approval": "apr-nope" }))).status,
    ).toBe(200);
  });

  it("describe() exposes the destructive flag for introspection", () => {
    expect(nuke.describe().destructive).toBe(true);
    expect(echo.describe().destructive).toBeUndefined();
  });
});

describe("canonicalJson", () => {
  it("sorts keys recursively and drops undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[2,{"y":2,"z":1}]},"b":1}',
    );
  });
});
