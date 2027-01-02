/**
 * Unit tests: a real MCP client talking to the HTTP handler over Streamable
 * HTTP — the client's fetch is routed straight into the handler, so the full
 * wire protocol runs with no sockets. The database is the same tripwire proxy
 * as the stdio tests: read tools must never touch it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createActorResolver, trustedIssuersFrom, type TrustedIssuer } from "@usegraft/core/auth";
import { GraftError } from "@usegraft/core/contracts";
import { defineCollection, defineFunction, field } from "@usegraft/core";
import type { Database } from "@usegraft/core/db";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDocsMcpHandler, createGraftMcpHandler, type GraftMcpHandler } from "./http";
import type { ProtectedResourceOptions } from "./protected-resource";

const collections = {
  pages: defineCollection({
    name: "pages",
    fields: { title: field.string() },
  }),
};

/** A Database that fails the test the moment anything dereferences it. */
const untouchableDb = new Proxy(
  {},
  {
    get(_target, prop) {
      throw new Error(`unit test touched the database (accessed ${String(prop)})`);
    },
  },
) as Database;

let dir: string;
let handler: GraftMcpHandler;

/** Route the client's HTTP requests directly into the handler. */
function handlerFetch(handler: GraftMcpHandler): typeof fetch {
  return async (input, init) => handler(new Request(input, init));
}

async function connectClient(handler: GraftMcpHandler): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://graft.test/api/mcp"), {
    fetch: handlerFetch(handler),
  });
  const client = new Client({ name: "http-test-agent", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graft-mcp-http-"));
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "pages", "home.mdx"), "---\ntitle: Home\n---\nWelcome");
  // These cover transport shape, not auth — opt in explicitly so the
  // constructor guard does not fail the whole file.
  handler = createGraftMcpHandler({
    contentDir: dir,
    collections,
    db: untouchableDb,
    allowAnonymous: true,
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("transport shape", () => {
  it("rejects non-POST methods with 405 + Allow", async () => {
    for (const method of ["GET", "DELETE", "PUT"]) {
      const response = await handler(new Request("http://graft.test/api/mcp", { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      const body = (await response.json()) as { error: { message: string } };
      expect(body.error.message).toContain("stateless");
    }
  });

  it("is stateless: every request is served without a session id", async () => {
    const client = await connectClient(handler);
    const first = await client.listTools();
    const second = await client.listTools();
    expect(first.tools.length).toBe(second.tools.length);
    await client.close();
  });
});

describe("actor gate", () => {
  /** The @usegraft/core/auth resolver shape, faked: dev-token semantics + TOKEN_INVALID throw. */
  const resolver = (request: Request) => {
    const header = request.headers.get("authorization");
    if (!header) return { kind: "anonymous", scopes: [] } as const;
    if (header === "Bearer s3cret") return { kind: "agent", id: "agent-1", scopes: [] } as const;
    throw new GraftError({
      code: "TOKEN_INVALID",
      message: "The bearer token could not be verified.",
      fix: "Mint a fresh token from a trusted issuer.",
    });
  };

  const gated = () =>
    createGraftMcpHandler({
      contentDir: dir,
      collections,
      db: untouchableDb,
      actor: resolver,
    });

  const post = (handler: GraftMcpHandler, headers: Record<string, string> = {}) =>
    handler(
      new Request("http://graft.test/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 1 }),
      }),
    );

  it("rejects anonymous callers with 401 by default", async () => {
    const response = await post(gated());
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain("Bearer");
  });

  it("rejects a bad token with the resolver's TOKEN_INVALID message (never downgrades)", async () => {
    const response = await post(gated(), { authorization: "Bearer wrong" });
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toContain("could not be verified");
  });

  it("refuses a body over maxBodyBytes with 413, as a JSON-RPC error", async () => {
    const small = createGraftMcpHandler({
      contentDir: dir,
      collections,
      db: untouchableDb,
      actor: resolver,
      maxBodyBytes: 16,
    });
    const response = await post(small, { authorization: "Bearer s3cret" });
    expect(response.status).toBe(413);
    const body = (await response.json()) as { error: { code: number; message: string } };
    expect(body.error.code).toBe(-32600);
    expect(body.error.message).toContain("maxBodyBytes");
  });

  it("refuses to build with a limit that is not a byte count", () => {
    expect(() =>
      createGraftMcpHandler({
        contentDir: dir,
        collections,
        db: untouchableDb,
        actor: resolver,
        maxBodyBytes: Number.NaN,
      }),
    ).toThrow(expect.objectContaining({ code: "CONFIG_INVALID" }));
  });

  it("refuses an anonymous caller before reading the body at all", async () => {
    let read = false;
    // highWaterMark 0: nothing is pulled until something reads the body.
    const stream = new ReadableStream(
      {
        pull() {
          read = true;
        },
      },
      { highWaterMark: 0 },
    );
    const response = await gated()(
      new Request("http://graft.test/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: stream,
        // Node's fetch needs this for a stream body.
        duplex: "half",
      }),
    );
    expect(response.status).toBe(401);
    expect(read).toBe(false);
  });

  it("answers a body that is not JSON with a JSON-RPC parse error", async () => {
    const response = await gated()(
      new Request("http://graft.test/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer s3cret" },
        body: "{not json",
      }),
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { code: number } }).error.code).toBe(-32700);
  });

  it("refuses to construct with no way to authenticate anyone", () => {
    // This used to be the DEFAULT: a handler with no resolver served
    // write_content, put_asset, delete_content and decide_approval to whoever
    // found the URL. Failing here means a deployer who forgets gets a startup
    // crash instead of an open endpoint.
    expect(() =>
      createGraftMcpHandler({ contentDir: dir, collections, db: untouchableDb }),
    ).toThrowError(/authenticate/i);
  });

  it("refuses to construct with elicited approvals", () => {
    // Over HTTP the client being asked to approve IS the agent that made the
    // call, while `decider` is configured server-side — so an accepted
    // elicitation is self-approval recorded under the operator's name. The
    // `requested_by_id <> decided_by` check in the UPDATE's WHERE exists to make
    // that impossible, and asking the requester's own client walks around it.
    // Documented as "never set this on a remote mount" and enforced nowhere
    // until now.
    expect(() =>
      createGraftMcpHandler({
        contentDir: dir,
        collections,
        db: untouchableDb,
        allowAnonymous: true,
        approvalElicitation: { decider: { kind: "human", id: "operator" } },
      }),
    ).toThrowError(/approvalElicitation/);
  });

  it("serves anonymous callers only when explicitly opted in", async () => {
    const open = createGraftMcpHandler({
      contentDir: dir,
      collections,
      db: untouchableDb,
      actor: resolver,
      allowAnonymous: true,
    });
    expect((await post(open)).status).not.toBe(401);
    // Opting in to anonymous does not stop the resolver vetting real tokens:
    // a bad credential is still an error to fix, never a downgrade.
    expect((await post(open, { authorization: "Bearer wrong" })).status).toBe(401);
  });

  it("allowAnonymous with no resolver is a valid local-dev handler", async () => {
    const local = createGraftMcpHandler({
      contentDir: dir,
      collections,
      db: untouchableDb,
      allowAnonymous: true,
    });
    expect((await post(local)).status).not.toBe(401);
  });

  it("accepts a resolved actor end-to-end", async () => {
    const transport = new StreamableHTTPClientTransport(new URL("http://graft.test/api/mcp"), {
      fetch: handlerFetch(gated()),
      requestInit: { headers: { authorization: "Bearer s3cret" } },
    });
    const client = new Client({ name: "http-test-agent", version: "0.0.0" });
    await client.connect(transport);
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name)).toContain("list_content");
    await client.close();
  });
});

describe("tools over HTTP", () => {
  it("serves the same tools as stdio (content + function + registry surface)", async () => {
    const client = await connectClient(handler);
    const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(tools).toEqual([
      "decide_approval",
      "delete_content",
      "describe_function",
      "describe_item",
      "describe_schema",
      "explain_error",
      "get_content",
      "list_approvals",
      "list_branches",
      "list_collections",
      "list_compilations",
      "list_content",
      "list_functions",
      "list_packages",
      "list_registry",
      "put_asset",
      "run_function",
      "search_content",
      "write_content",
    ]);
    await client.close();
  });

  /**
   * Resources and prompts are registered on the same server factory, so they
   * ought to arrive over HTTP too — but this transport builds a fresh server
   * per request, and "ought to" is how the P6.2 actor bug survived: the stdio
   * path was always correct and only HTTP was broken. Assert it on the wire.
   */
  it("serves resources over HTTP, not only over stdio", async () => {
    const client = await connectClient(handler);
    const { resourceTemplates } = await client.listResourceTemplates();
    const { resources } = await client.listResources();
    await client.close();

    expect(resourceTemplates.map((template) => template.uriTemplate)).toContain(
      "graft://main/{collection}/{slug}",
    );
    expect(resources.map((resource) => resource.uri)).toContain("graft://main/schema");
  });

  it("serves prompts over HTTP, not only over stdio", async () => {
    const client = await connectClient(handler);
    const { prompts } = await client.listPrompts();
    await client.close();

    expect(prompts.map((prompt) => prompt.name).sort()).toEqual([
      "author-document",
      "fix-error",
      "plan-migration",
      "revise-document",
    ]);
  });

  it("reads content from files without touching the database", async () => {
    const client = await connectClient(handler);
    const result = (await client.callTool({
      name: "get_content",
      arguments: { collection: "pages", slug: "home" },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBeFalsy();
    const payload = JSON.parse(result.content[0]?.text ?? "null");
    expect(payload.data.title).toBe("Home");
    await client.close();
  });

  it("returns GraftError JSON with a fix for failed tools", async () => {
    const client = await connectClient(handler);
    const result = (await client.callTool({
      name: "get_content",
      arguments: { collection: "pages", slug: "missing" },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    const payload = JSON.parse(result.content[0]?.text ?? "null");
    expect(payload.error).toBe("DOCUMENT_NOT_FOUND");
    expect(payload.fix).toBeTruthy();
    expect(payload.howToRecover).toBeTruthy();
    await client.close();
  });

  it("rejects invalid writes before any database access", async () => {
    const client = await connectClient(handler);
    const result = (await client.callTool({
      name: "write_content",
      arguments: { collection: "pages", slug: "bad", data: { title: 42 }, body: "x" },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    const payload = JSON.parse(result.content[0]?.text ?? "null");
    expect(payload.error).toBe("SCHEMA_VALIDATION_FAILED");
    await client.close();
  });

  it("forwards the connection's bearer into run_function (no token in the tool call)", async () => {
    const gatedHandler = createGraftMcpHandler({
      contentDir: dir,
      collections,
      functions: {
        secretWrite: defineFunction({
          name: "secretWrite",
          kind: "mutation",
          description: "Gated mutation (rejects anonymous)",
          input: {},
          handler: () => ({ wrote: true }),
        }),
      },
      // Plain stub, not the tripwire proxy: createFunctionsHandler probes `.then`.
      db: { __stub: true } as unknown as Database,
      audit: false,
      actor: (request) =>
        request.headers.get("authorization") === "Bearer s3cret"
          ? ({ kind: "agent", id: "agent-1", scopes: ["content:write"] } as const)
          : ({ kind: "anonymous", scopes: [] } as const),
    });

    const call = async (headers?: Record<string, string>) => {
      const transport = new StreamableHTTPClientTransport(new URL("http://graft.test/api/mcp"), {
        fetch: handlerFetch(gatedHandler),
        requestInit: headers ? { headers } : undefined,
      });
      const client = new Client({ name: "http-test-agent", version: "0.0.0" });
      await client.connect(transport);
      const result = (await client.callTool({
        name: "run_function",
        arguments: { name: "secretWrite", input: {} },
      })) as { isError?: boolean; content: { text: string }[] };
      await client.close();
      return {
        isError: result.isError === true,
        payload: JSON.parse(result.content[0]?.text ?? "null"),
      };
    };

    // Anonymous connection → refused at the door now, before any tool call.
    // It used to connect and fail per-tool, which meant every tool WITHOUT an
    // access rule (write_content, put_asset, decide_approval) was reachable.
    await expect(call()).rejects.toThrow();

    // Authenticated connection → the same tool call succeeds with no authorization argument.
    const authed = await call({ authorization: "Bearer s3cret" });
    expect(authed.isError).toBe(false);
    expect(authed.payload.data).toEqual({ wrote: true });
  });
});

describe("createDocsMcpHandler", () => {
  // The public documentation endpoint, mounted with no authentication at all.
  // What keeps that safe is the tool list, so check it through the real HTTP
  // handler, not only on the server object it wraps.
  it("serves the documentation tools over HTTP and none that write", async () => {
    const docs = createDocsMcpHandler({ contentDir: dir, collections, db: untouchableDb });
    const client = await connectClient(docs);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    await client.close();
    expect(names).toContain("get_content");
    for (const name of ["write_content", "delete_content", "put_asset", "decide_approval"]) {
      expect(names).not.toContain(name);
    }
  });

  it("answers anything but POST with 405, like the full handler", async () => {
    const docs = createDocsMcpHandler({ contentDir: dir, collections, db: untouchableDb });
    const big = await docs(
      new Request("http://graft.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "ping",
          id: 1,
          pad: "x".repeat(1024 * 1024),
        }),
      }),
    );
    // The public endpoint reads no uploads, so it keeps the 1 MiB JSON ceiling.
    expect(big.status).toBe(413);
    const response = await docs(new Request("http://graft.test/mcp"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});

describe("OAuth protected resource (MCP authorization)", () => {
  const ISSUER = "https://auth.example.com";
  const RESOURCE = "https://cms.example.com/api/mcp";
  const METADATA = "https://cms.example.com/.well-known/oauth-protected-resource/api/mcp";
  const protectedResource = { resource: RESOURCE, authorizationServers: [ISSUER] };

  let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
  let jwks: JSONWebKeySet;
  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), alg: "RS256", kid: "k1" }] };
  });

  /** An access token from the authorization server, signed with its real key. */
  async function mint(audience?: string | string[]): Promise<string> {
    const jwt = new SignJWT({ scope: "content:write" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setSubject("person-1")
      .setIssuedAt()
      .setExpirationTime("5m");
    return (audience === undefined ? jwt : jwt.setAudience(audience)).sign(privateKey);
  }

  /** A resolver whose issuer checks no audience, as an embedder might forget to. */
  const looseIssuer = (): TrustedIssuer => ({ issuer: ISSUER, jwks });

  const handlerWith = (
    issuers: TrustedIssuer[],
    extra: { protectedResource?: ProtectedResourceOptions; allowAnonymous?: boolean } = {
      protectedResource,
    },
  ) =>
    createGraftMcpHandler({
      contentDir: dir,
      collections,
      db: untouchableDb,
      actor: createActorResolver({
        issuers,
        tokens: async (token) =>
          token === "graft_at_studio" ? { kind: "agent", id: "token:docs", scopes: [] } : null,
      }),
      ...extra,
    });

  const ping = (handler: GraftMcpHandler, authorization?: string) => {
    const headers = new Headers({
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    });
    if (authorization) headers.set("authorization", authorization);
    return handler(
      new Request(RESOURCE, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 1 }),
      }),
    );
  };

  it("answers a caller with no token with 401 and where to sign in", async () => {
    const response = await ping(handlerWith([looseIssuer()]));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA}", scope="content:write"`,
    );
  });

  it("answers a token that does not verify with 401 invalid_token", async () => {
    const response = await ping(handlerWith([looseIssuer()]), "Bearer not-a-jwt");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(
      new RegExp(`^Bearer error="invalid_token", .*resource_metadata="${METADATA}"`),
    );
  });

  it("refuses a valid token minted for another API, even when the resolver checks no audience", async () => {
    const response = await ping(
      handlerWith([looseIssuer()]),
      `Bearer ${await mint("https://billing.example.com")}`,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect(await response.json()).toMatchObject({
      error: { message: expect.stringContaining(`does not include ${RESOURCE}`) },
    });
  });

  it("refuses a valid token that names no audience at all", async () => {
    const response = await ping(handlerWith([looseIssuer()]), `Bearer ${await mint()}`);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("refuses a token for another API when the resolver checks the audience too", async () => {
    // The issuer settings graft serve builds from GRAFT_TRUSTED_* and GRAFT_MCP_PUBLIC_URL.
    const [issuer] = trustedIssuersFrom(
      { issuers: ISSUER, resource: RESOURCE },
      { code: "CONFIG_INVALID", variables: { audience: "A", actorKind: "K" } },
    );
    expect(issuer.audience).toEqual([RESOURCE]);
    const response = await ping(
      handlerWith([{ ...issuer, jwks }]),
      `Bearer ${await mint("https://billing.example.com")}`,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("serves a token minted for this endpoint, end to end through the MCP client", async () => {
    const token = await mint([RESOURCE, "https://other.example.com"]);
    expect((await ping(handlerWith([looseIssuer()]), `Bearer ${token}`)).status).toBe(200);
    const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
      fetch: handlerFetch(handlerWith([looseIssuer()])),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "oauth-agent", version: "0.0.0" });
    await client.connect(transport);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain("write_content");
    await client.close();
  });

  it("refuses a token whose audience is this endpoint with a query string added", async () => {
    const response = await ping(
      handlerWith([looseIssuer()]),
      `Bearer ${await mint(`${RESOURCE}?tenant=other`)}`,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("serves a token that names only one of the other accepted audiences", async () => {
    const API = "https://api.example.com";
    const [issuer] = trustedIssuersFrom(
      { issuers: ISSUER, audience: API, resource: RESOURCE },
      { code: "CONFIG_INVALID", variables: { audience: "A", actorKind: "K" } },
    );
    const handler = handlerWith([{ ...issuer, jwks }], {
      protectedResource: { ...protectedResource, audiences: [API] },
    });
    expect((await ping(handler, `Bearer ${await mint(API)}`)).status).toBe(200);
    expect((await ping(handler, `Bearer ${await mint(`${API}/other`)}`)).status).toBe(401);
  });

  it("still serves a token made in Studio, which is not a JWT", async () => {
    expect((await ping(handlerWith([looseIssuer()]), "Bearer graft_at_studio")).status).toBe(200);
  });

  it("changes nothing when it is not configured: no challenge header, any audience the resolver allows", async () => {
    const plain = handlerWith([looseIssuer()], {});
    const anonymous = await ping(plain);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toBeNull();
    const invalid = await ping(plain, "Bearer not-a-jwt");
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("www-authenticate")).toBeNull();
    const elsewhere = await ping(plain, `Bearer ${await mint("https://billing.example.com")}`);
    expect(elsewhere.status).toBe(200);
  });

  it("keeps serving anonymous callers on a mount that allows them, and still challenges a bad token", async () => {
    const local = handlerWith([looseIssuer()], { protectedResource, allowAnonymous: true });
    expect((await ping(local)).status).toBe(200);
    const bad = await ping(local, `Bearer ${await mint("https://billing.example.com")}`);
    expect(bad.status).toBe(401);
  });

  it("refuses to start with a resource URL clients could not use", () => {
    expect(() =>
      handlerWith([looseIssuer()], {
        protectedResource: { resource: "http://cms.example.com/api/mcp", authorizationServers: [] },
      }),
    ).toThrow(/protectedResource\.resource/);
  });
});
