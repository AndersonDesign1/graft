import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createStudioApiHandler } from "./api";
import { STUDIO_OPENAPI } from "./openapi";

const baseOpts = {
  db: {} as never,
  collections: {},
  contentDir: "/tmp/graft-content",
};

// Someone signed in who may decide approvals.
const signedIn = () => ({
  kind: "human" as const,
  id: "person-1",
  scopes: ["studio:read", "approvals:decide"],
});

describe("createStudioApiHandler", () => {
  it("serves the OpenAPI document", async () => {
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(new Request("http://localhost/api/studio/v1/openapi.json"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(STUDIO_OPENAPI);
  });

  it("401s when authenticate refuses the request", async () => {
    const handler = createStudioApiHandler({ ...baseOpts, authenticate: () => null });
    const res = await handler(new Request("http://localhost/api/studio/v1/branches"));
    expect(res.status).toBe(401);
  });

  it("401s an authenticated caller whose credential lacks the route's scope", async () => {
    // The whole point: authenticated is not authorized. `graft serve` used to
    // admit anyone whose kind !== "anonymous", which is every agent.
    const handler = createStudioApiHandler({
      ...baseOpts,
      authenticate: () => ({ kind: "agent", id: "agent-1", scopes: ["studio:read"] }),
    });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/changes/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ details: { required: "studio:publish" } });
  });

  it("refuses an approval decision when no one is signed in, and says where to decide", async () => {
    // A mount with no sign-in used to record every decision as one fixed
    // identity, so any local process could approve what it had asked for.
    const handler = createStudioApiHandler({
      ...baseOpts,
      decider: { kind: "agent", id: "studio-serve" },
    });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: "UNAUTHORIZED",
      fix: expect.stringMatching(/Sign in to Studio.*graft approve/),
    });
  });

  it("separates deciding approvals from writing content", async () => {
    // A credential that may commit content still may not decide the human gate.
    const handler = createStudioApiHandler({
      ...baseOpts,
      authenticate: () => ({
        kind: "agent",
        id: "agent-1",
        scopes: ["studio:read", "studio:write"],
      }),
    });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ details: { required: "approvals:decide" } });
  });

  it("refuses a JSON body over 1 MiB with 413 PAYLOAD_TOO_LARGE, before touching the database", async () => {
    const handler = createStudioApiHandler({
      ...baseOpts,
      authenticate: signedIn,
      db: new Proxy(
        {},
        {
          get: () => {
            throw new Error("database touched before the body was checked");
          },
        },
      ) as never,
    });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved", pad: "x".repeat(1024 * 1024) }),
      }),
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: "PAYLOAD_TOO_LARGE" });
  });

  it("lets an asset upload past the 1 MiB JSON limit, so a 10 MB file can arrive as base64", async () => {
    // Its own project: with no bucket set, the upload lands in its public/.
    const root = mkdtempSync(join(tmpdir(), "graft-studio-upload-"));
    for (const name of [
      "S3_ENDPOINT",
      "S3_ACCESS_KEY",
      "S3_SECRET_KEY",
      "S3_BUCKET",
      "S3_REGION",
      "S3_PUBLIC_URL",
      "GRAFT_ASSETS_DIR",
    ]) {
      vi.stubEnv(name, "");
    }
    onTestFinished(() => {
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    });
    const handler = createStudioApiHandler({ collections: {}, contentDir: join(root, "content") });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/assets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "hat.jpg", base64: "A".repeat(2 * 1024 * 1024) }),
      }),
    );
    expect(res.status).toBe(201);
  });

  it("raises the JSON limit to maxBodyBytes, and refuses one that is not a byte count", async () => {
    const handler = createStudioApiHandler({
      ...baseOpts,
      authenticate: signedIn,
      maxBodyBytes: 4 * 1024 * 1024,
    });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved", pad: "x".repeat(2 * 1024 * 1024) }),
      }),
    );
    expect(res.status).not.toBe(413);
    expect(() => createStudioApiHandler({ ...baseOpts, maxBodyBytes: Number.NaN })).toThrow(
      expect.objectContaining({ code: "CONFIG_INVALID" }),
    );
  });

  it("refuses a state-changing request from a foreign origin", async () => {
    // A loopback Studio has no authentication by design, so a page the operator
    // merely visits could POST to 127.0.0.1 and decide their pending approvals.
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { origin: "https://evil.example", "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("accepts a mutation behind an HTTPS-terminating proxy", async () => {
    // The adapter synthesises the request URL as http://<host>, so a
    // whole-origin comparison saw https:// from the browser and rejected every
    // save, compile, commit and approval decision in that topology. Caught by
    // an independent review, not by me.
    const handler = createStudioApiHandler({ ...baseOpts, authenticate: signedIn });
    const res = await handler(
      new Request("http://studio.example.com/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: {
          origin: "https://studio.example.com",
          "content-type": "application/json",
        },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    // Past the CSRF gate: it fails later, on the approval not existing.
    expect(res.status).not.toBe(401);
  });

  it("still refuses a different host on the same scheme", async () => {
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(
      new Request("http://studio.example.com/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { origin: "http://evil.example.com", "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("refuses an opaque origin", async () => {
    // Sandboxed iframes and some redirect chains send `Origin: null`. It has no
    // host, so it can never match — and must not be read as "no Origin sent".
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(
      new Request("http://studio.example.com/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { origin: "null", "content-type": "application/json" },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("refuses a state-changing request that is not JSON", async () => {
    // `Request.json()` parses regardless of Content-Type, so a cross-origin
    // text/plain POST is a "simple request" browsers send with no preflight.
    // Requiring JSON forces one.
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("leaves reads alone", async () => {
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(
      new Request("http://localhost/api/studio/v1/openapi.json", {
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(res.status).toBe(200);
  });

  it("asks for a migration when the database is missing a table", async () => {
    // Drizzle wraps the driver's error; the SQLSTATE is on the cause.
    const undefinedTable = Object.assign(new Error("Failed query"), {
      cause: Object.assign(new Error('relation "agent_tokens" does not exist'), {
        code: "42P01",
      }),
    });
    const db = new Proxy(
      {},
      {
        get: () => () => {
          throw undefinedTable;
        },
      },
    );
    const handler = createStudioApiHandler({ ...baseOpts, db: db as never });
    const res = await handler(new Request("http://localhost/api/studio/v1/agents"));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error: "MIGRATION_REQUIRED",
      fix: expect.stringContaining("graft db migrate"),
    });
  });

  it("404s unknown studio paths", async () => {
    const handler = createStudioApiHandler(baseOpts);
    const res = await handler(new Request("http://localhost/api/studio/v1/edit"));
    expect(res.status).toBe(404);
  });

  it("validates decide body", async () => {
    const handler = createStudioApiHandler({ ...baseOpts, authenticate: signedIn });
    const res = await handler(
      new Request("http://localhost/api/studio/v1/approvals/abc/decide", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "maybe" }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
