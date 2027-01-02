/**
 * graft serve — the router (what is mounted where) and the thin Node adapter
 * (node:http ↔ Web-standard Request/Response), both without a database: the
 * mounted handlers are stubs, because functions/MCP behavior is owned and
 * tested by @usegraft/core and @usegraft/mcp. Full-stack behavior is covered by the
 * live smoke against the example app.
 */
import { createServer, request, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { createActorResolver } from "@usegraft/core/auth";
import { getRequestPeer } from "@usegraft/core";
import {
  createGraftMcpHandler,
  createProtectedResourceMetadataHandler,
  defineProtectedResource,
} from "@usegraft/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeListener } from "./commands/serve";
import {
  byLocality,
  createServeRouter,
  maxBodyBytesFrom,
  trustedProxyHopsFrom,
  protectedResourceFromEnv,
  trustedIssuersFromEnv,
  type FetchHandler,
} from "./runtime";

const echo =
  (label: string): FetchHandler =>
  async (request) =>
    new Response(JSON.stringify({ label, method: request.method, url: request.url }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

describe("createServeRouter", () => {
  const router = createServeRouter({
    fn: echo("fn"),
    mcp: echo("mcp"),
    content: echo("content"),
    health: echo("health"),
  });

  it("mounts health, MCP, functions, and the authored-content API", async () => {
    for (const [path, label] of [
      ["/healthz", "health"],
      ["/api/mcp", "mcp"],
      ["/api/fn/pageStats", "fn"],
      ["/api/fn", "fn"], // handler answers FUNCTION_NOT_FOUND itself
      ["/api/content/v1/documents?collection=pages", "content"],
      ["/api/content/v1/search?collection=pages&query=hello", "content"],
    ] as const) {
      const res = await router(new Request(`http://localhost${path}`, { method: "POST" }));
      expect(((await res.json()) as { label: string }).label).toBe(label);
    }
  });

  it("404s unmounted paths with a GraftError that teaches the route map", async () => {
    const res = await router(new Request("http://localhost/api/fns/typo"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as {
      error: string;
      fix: string;
      details: { pathname: string };
    };
    expect(body.error).toBe("ROUTE_NOT_FOUND");
    expect(body.fix).toContain("/api/fn/<name>");
    expect(body.fix).toContain("/api/content/v1/documents");
    expect(body.fix).toContain("/api/content/v1/search");
    expect(body.fix).toContain("/healthz");
    expect(body.fix).toContain("--studio");
    expect(body.details.pathname).toBe("/api/fns/typo");
  });

  it("mounts opt-in Studio when provided", async () => {
    const withStudio = createServeRouter({
      fn: echo("fn"),
      mcp: echo("mcp"),
      content: echo("content"),
      health: echo("health"),
      studio: echo("studio"),
    });
    for (const path of ["/studio", "/studio/", "/api/studio/v1/tree"]) {
      const res = await withStudio(new Request(`http://localhost${path}`));
      expect(((await res.json()) as { label: string }).label).toBe("studio");
    }
  });
});

describe("protected resource metadata routes", () => {
  const resource = defineProtectedResource({
    resource: "https://cms.example.com/api/mcp",
    authorizationServers: ["https://auth.example.com"],
  });
  const base = {
    fn: echo("fn"),
    mcp: echo("mcp"),
    content: echo("content"),
    health: echo("health"),
  };

  it("serves the document at both well-known paths when sign-in is on", async () => {
    const router = createServeRouter({
      ...base,
      protectedResourceMetadata: {
        paths: resource.metadataPaths,
        handler: createProtectedResourceMetadataHandler(resource),
      },
    });
    for (const path of [
      "/.well-known/oauth-protected-resource/api/mcp",
      "/.well-known/oauth-protected-resource",
    ]) {
      const res = await router(new Request(`http://localhost${path}`));
      expect(res.status).toBe(200);
      expect(((await res.json()) as { resource: string }).resource).toBe(
        "https://cms.example.com/api/mcp",
      );
    }
  });

  it("has nothing at those paths when sign-in is off", async () => {
    const router = createServeRouter(base);
    const res = await router(new Request("http://localhost/.well-known/oauth-protected-resource"));
    expect(res.status).toBe(404);
  });
});

describe("protectedResourceFromEnv", () => {
  it("is off unless GRAFT_MCP_PUBLIC_URL is set", () => {
    expect(
      protectedResourceFromEnv(
        { GRAFT_TRUSTED_ISSUERS: "https://auth.example.com" },
        defineProtectedResource,
      ),
    ).toBeUndefined();
  });

  it("publishes the trusted issuers as the endpoint's authorization servers", () => {
    const resource = protectedResourceFromEnv(
      {
        GRAFT_MCP_PUBLIC_URL: "https://cms.example.com/api/mcp",
        GRAFT_TRUSTED_ISSUERS: "https://auth.example.com, https://login.example.com",
      },
      defineProtectedResource,
    );
    expect(resource?.metadata.authorization_servers).toEqual([
      "https://auth.example.com",
      "https://login.example.com",
    ]);
    expect(resource?.metadataUrl).toBe(
      "https://cms.example.com/.well-known/oauth-protected-resource/api/mcp",
    );
  });

  it("accepts GRAFT_TRUSTED_AUDIENCE as an audience next to the endpoint, so existing tokens keep working", () => {
    const resource = protectedResourceFromEnv(
      {
        GRAFT_MCP_PUBLIC_URL: "https://cms.example.com/api/mcp",
        GRAFT_TRUSTED_ISSUERS: "https://auth.example.com",
        GRAFT_TRUSTED_AUDIENCE: "https://api.example.com, api-two",
      },
      defineProtectedResource,
    );
    expect(resource?.acceptedAudiences).toEqual([
      "https://cms.example.com/api/mcp",
      "https://api.example.com",
      "api-two",
    ]);
  });

  it("refuses sign-in with no issuer to sign in at", () => {
    expect(() =>
      protectedResourceFromEnv(
        { GRAFT_MCP_PUBLIC_URL: "https://cms.example.com/api/mcp" },
        defineProtectedResource,
      ),
    ).toThrow(
      expect.objectContaining({
        code: "INPUT_VALIDATION_FAILED",
        message: expect.stringMatching(/^GRAFT_TRUSTED_ISSUERS /),
      }),
    );
  });

  it("refuses a URL that is not where graft serve answers MCP", () => {
    expect(() =>
      protectedResourceFromEnv(
        {
          GRAFT_MCP_PUBLIC_URL: "https://cms.example.com",
          GRAFT_TRUSTED_ISSUERS: "https://auth.example.com",
        },
        defineProtectedResource,
      ),
    ).toThrow(expect.objectContaining({ code: "INPUT_VALIDATION_FAILED" }));
  });

  it("refuses a URL that is not https", () => {
    expect(() =>
      protectedResourceFromEnv(
        {
          GRAFT_MCP_PUBLIC_URL: "http://cms.example.com/api/mcp",
          GRAFT_TRUSTED_ISSUERS: "https://auth.example.com",
        },
        defineProtectedResource,
      ),
    ).toThrow(
      expect.objectContaining({
        code: "INPUT_VALIDATION_FAILED",
        message: expect.stringMatching(/^GRAFT_MCP_PUBLIC_URL /),
      }),
    );
  });
});

describe("maxBodyBytesFrom", () => {
  it("reads GRAFT_MAX_BODY_BYTES, lets the flag win, and leaves defaults when neither is set", () => {
    expect(maxBodyBytesFrom(undefined, { GRAFT_MAX_BODY_BYTES: "2048" })).toBe(2048);
    expect(maxBodyBytesFrom(4096, { GRAFT_MAX_BODY_BYTES: "2048" })).toBe(4096);
    expect(maxBodyBytesFrom(undefined, {})).toBeUndefined();
    expect(maxBodyBytesFrom(undefined, { GRAFT_MAX_BODY_BYTES: " " })).toBeUndefined();
  });

  it("refuses a value that is not a byte count, rather than running with no limit", () => {
    for (const raw of ["lots", "Infinity", "-1", "1.5"]) {
      expect(() => maxBodyBytesFrom(undefined, { GRAFT_MAX_BODY_BYTES: raw }), raw).toThrow(
        expect.objectContaining({ code: "CONFIG_INVALID" }),
      );
    }
  });
});

describe("trustedProxyHopsFrom", () => {
  it("reads GRAFT_TRUSTED_PROXY_HOPS and defaults to no trusted proxy", () => {
    expect(trustedProxyHopsFrom({})).toBe(0);
    expect(trustedProxyHopsFrom({ GRAFT_TRUSTED_PROXY_HOPS: " " })).toBe(0);
    expect(trustedProxyHopsFrom({ GRAFT_TRUSTED_PROXY_HOPS: "0" })).toBe(0);
    expect(trustedProxyHopsFrom({ GRAFT_TRUSTED_PROXY_HOPS: " 2 " })).toBe(2);
  });

  it("refuses anything but a whole number, with a fix", () => {
    for (const raw of ["one", "-1", "1.5", "1e2", "Infinity"]) {
      expect(() => trustedProxyHopsFrom({ GRAFT_TRUSTED_PROXY_HOPS: raw }), raw).toThrow(
        expect.objectContaining({
          code: "CONFIG_INVALID",
          fix: expect.stringMatching(/GRAFT_TRUSTED_PROXY_HOPS/),
        }),
      );
    }
  });
});

describe("createNodeListener", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) =>
        (server as Server).close((err) => (err ? reject(err) : resolve())),
      );
      server = undefined;
    }
  });

  async function listen(
    handler: FetchHandler,
    options?: Parameters<typeof createNodeListener>[1],
  ): Promise<string> {
    server = createServer(createNodeListener(handler, options));
    await new Promise<void>((resolve) => (server as Server).listen(0, "127.0.0.1", resolve));
    const { port } = (server as Server).address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  it("refuses a declared body over maxBodyBytes with 413 before the handler sees it", async () => {
    let reached = 0;
    const base = await listen(
      async (req) => {
        reached += 1;
        return new Response(String((await req.arrayBuffer()).byteLength));
      },
      { maxBodyBytes: 100 },
    );

    const declared = await fetch(base, { method: "POST", body: "x".repeat(101) });
    expect(declared.status).toBe(413);
    expect(await declared.json()).toMatchObject({
      error: "PAYLOAD_TOO_LARGE",
      details: { limit: 100 },
    });
    expect(reached).toBe(0);

    const fits = await fetch(base, { method: "POST", body: "x".repeat(100) });
    expect(await fits.text()).toBe("100");
  });

  it("cuts off a chunked body with no length at maxBodyBytes, with 413", async () => {
    const base = await listen(
      async (req) => new Response(String((await req.arrayBuffer()).byteLength)),
      { maxBodyBytes: 100 },
    );

    const streamed = await fetch(base, {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("x".repeat(80)));
          controller.enqueue(new TextEncoder().encode("x".repeat(80)));
          controller.close();
        },
      }),
      // Node's fetch needs this for a stream body.
      duplex: "half",
    });

    expect(streamed.status).toBe(413);
    expect(await streamed.json()).toMatchObject({ error: "PAYLOAD_TOO_LARGE" });
  });

  it("lets a route refuse at its own smaller limit without the server buffering the rest", async () => {
    // The route stops after its first 10 bytes. Before streaming, the server
    // buffered the whole body (up to its own ceiling) before the route saw it.
    let pulled = 0;
    const base = await listen(async (req) => {
      const reader = req.body?.getReader();
      const first = await reader?.read();
      pulled += first?.value?.byteLength ?? 0;
      await reader?.cancel();
      return Response.json({ error: "PAYLOAD_TOO_LARGE" }, { status: 413 });
    });

    const response = await fetch(base, { method: "POST", body: "x".repeat(4 * 1024 * 1024) });

    expect(response.status).toBe(413);
    expect(response.headers.get("connection")).toBe("close");
    expect(pulled).toBeLessThan(4 * 1024 * 1024);
  });

  it("never reads a GET body, and closes the connection instead of draining it", async () => {
    let sawBody = false;
    const base = await listen(async (req) => {
      sawBody = req.body !== null;
      return new Response("ok");
    });
    const { hostname, port } = new URL(base);

    // fetch refuses a GET body, so speak HTTP directly: a chunked GET that
    // announces no length and keeps sending.
    const head = await new Promise<string>((resolve) => {
      const socket = connect(Number(port), hostname, () => {
        socket.write(`GET / HTTP/1.1\r\nHost: ${hostname}\r\nTransfer-Encoding: chunked\r\n\r\n`);
        const chunk = "x".repeat(64 * 1024);
        for (let i = 0; i < 4; i += 1) socket.write(`${chunk.length.toString(16)}\r\n${chunk}\r\n`);
      });
      let received = "";
      socket.on("data", (data) => {
        received += data.toString();
      });
      // The server destroying the socket can surface as a reset rather than a
      // clean close; either way, what matters is what arrived before it.
      socket.on("close", () => resolve(received));
      socket.on("error", () => resolve(received));
    });

    expect(sawBody).toBe(false);
    expect(head).toMatch(/^HTTP\/1\.1 200/);
    expect(head.toLowerCase()).toContain("connection: close");
  });

  it("refuses a Host it does not answer to", async () => {
    // The adapter builds the request URL from req.headers.host, so an
    // attacker-chosen Host reaches every handler — and the Studio's shell
    // redirect reflects it in Location before any authorization runs. It is
    // also what makes DNS rebinding work against a loopback bind: a browser
    // will resolve any name to 127.0.0.1.
    const base = await listen(async () => new Response("ok"), {
      allowedHosts: ["127.0.0.1", "localhost"],
    });

    // undici forbids setting Host via fetch, so drive the socket directly.
    const status = (host: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const { port } = (server as Server).address() as AddressInfo;
        const req = request(
          { host: "127.0.0.1", port, path: "/", method: "GET", headers: { host } },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", reject);
        req.end();
      });

    expect(await status("evil.example")).toBe(400);
    // The real host still works, port and all.
    expect((await fetch(base)).status).toBe(200);
  });

  it("passes every Set-Cookie through as its own header", async () => {
    // Studio's sign-in sets the session and clears the OAuth state in one
    // response. Copying headers through Headers#forEach kept only one of them,
    // and the session was the one lost: a hosted Studio could not sign anyone in.
    const base = await listen(async () => {
      const headers = new Headers();
      headers.append("set-cookie", "a=1; Path=/");
      headers.append("set-cookie", "b=2; Path=/; HttpOnly");
      return new Response(null, { status: 204, headers });
    });
    const response = await fetch(base);
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/; HttpOnly"]);
  });

  it("registers the socket peer where no header can reach it", async () => {
    // The peer is recorded against the Request object in-process, not written
    // as a header. An earlier version DID use a header, which the adapter
    // stripped and re-set — sound here, and worthless in a Next.js or Astro
    // route that passes the browser's Request straight through, where a client
    // could send it and choose its own rate-limit bucket.
    const base = await listen(
      async (request) => new Response(getRequestPeer(request) ?? "none", { status: 200 }),
    );

    const res = await fetch(base, { headers: { "x-graft-peer": "1.2.3.4" } });
    const peer = await res.text();

    expect(peer).not.toBe("1.2.3.4");
    expect(peer).not.toBe("none");
    // Loopback, however this platform spells it.
    expect(peer).toMatch(/127\.0\.0\.1|::1|::ffff:127\.0\.0\.1/);
  });

  it("round-trips method, path, headers, and body", async () => {
    const base = await listen(async (request) => {
      const body = await request.text();
      return new Response(
        JSON.stringify({
          method: request.method,
          pathname: new URL(request.url).pathname,
          authorization: request.headers.get("authorization"),
          body,
        }),
        { status: 201, headers: { "content-type": "application/json", "x-custom": "yes" } },
      );
    });

    const res = await fetch(`${base}/api/fn/submitContact`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer sekrit" },
      body: JSON.stringify({ email: "a@b.co" }),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("x-custom")).toBe("yes");
    expect(await res.json()).toEqual({
      method: "POST",
      pathname: "/api/fn/submitContact",
      authorization: "Bearer sekrit",
      body: '{"email":"a@b.co"}',
    });
  });

  it("GET requests carry no body and still round-trip", async () => {
    const base = await listen(async (request) =>
      Response.json({ method: request.method, hasBody: request.body !== null }),
    );
    const res = await fetch(`${base}/healthz`);
    expect(await res.json()).toEqual({ method: "GET", hasBody: false });
  });

  it("a throwing handler becomes 500 GraftError JSON, not a hung socket", async () => {
    const base = await listen(async () => {
      throw new Error("boom");
    });
    const res = await fetch(base, { method: "POST", body: "{}" });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("FUNCTION_EXECUTION_FAILED");
    expect(body.message).toBe("graft serve failed to relay the request.");
  });
});

describe("trustedIssuersFromEnv", () => {
  it("reads nothing when no issuer is set", () => {
    expect(trustedIssuersFromEnv({ GRAFT_TRUSTED_AUDIENCE: "api" })).toEqual([]);
  });

  it("defaults to agent callers", () => {
    expect(
      trustedIssuersFromEnv({
        GRAFT_TRUSTED_ISSUERS: "https://a.example, https://b.example",
        GRAFT_TRUSTED_AUDIENCE: "api",
      }),
    ).toEqual([
      { issuer: "https://a.example", actorKind: "agent", audience: ["api"] },
      { issuer: "https://b.example", actorKind: "agent", audience: ["api"] },
    ]);
  });

  it("refuses issuers with no audience, naming both variables that can supply one", () => {
    expect(() => trustedIssuersFromEnv({ GRAFT_TRUSTED_ISSUERS: "https://a.example" })).toThrow(
      expect.objectContaining({
        code: "INPUT_VALIDATION_FAILED",
        fix: expect.stringMatching(/GRAFT_TRUSTED_AUDIENCE.*GRAFT_MCP_PUBLIC_URL/),
      }),
    );
  });

  it("refuses a plain http issuer that is not on this machine", () => {
    const env = { GRAFT_TRUSTED_AUDIENCE: "api" };
    expect(() =>
      trustedIssuersFromEnv({ ...env, GRAFT_TRUSTED_ISSUERS: "http://id.example.com" }),
    ).toThrow(expect.objectContaining({ code: "INPUT_VALIDATION_FAILED" }));
    expect(
      trustedIssuersFromEnv({ ...env, GRAFT_TRUSTED_ISSUERS: "http://127.0.0.1:8080" }),
    ).toHaveLength(1);
  });

  it("applies the audience and actor kind to every issuer", () => {
    expect(
      trustedIssuersFromEnv({
        GRAFT_TRUSTED_ISSUERS: "https://a.example https://b.example",
        GRAFT_TRUSTED_AUDIENCE: "https://api.example.com",
        GRAFT_TRUSTED_ACTOR_KIND: "human",
      }),
    ).toEqual([
      { issuer: "https://a.example", actorKind: "human", audience: ["https://api.example.com"] },
      { issuer: "https://b.example", actorKind: "human", audience: ["https://api.example.com"] },
    ]);
  });

  it("accepts several audiences as a list", () => {
    const [issuer] = trustedIssuersFromEnv({
      GRAFT_TRUSTED_ISSUERS: "https://a.example",
      GRAFT_TRUSTED_AUDIENCE: "api-one,api-two",
    });
    expect(issuer?.audience).toEqual(["api-one", "api-two"]);
  });

  it("refuses an audience made only of separators, which would turn the check off silently", () => {
    expect(() =>
      trustedIssuersFromEnv({
        GRAFT_TRUSTED_ISSUERS: "https://a.example",
        GRAFT_TRUSTED_AUDIENCE: " , ",
      }),
    ).toThrow(expect.objectContaining({ code: "INPUT_VALIDATION_FAILED" }));
  });

  it("refuses an actor kind it does not know, instead of guessing", () => {
    expect(() =>
      trustedIssuersFromEnv({
        GRAFT_TRUSTED_ISSUERS: "https://a.example",
        GRAFT_TRUSTED_AUDIENCE: "api",
        GRAFT_TRUSTED_ACTOR_KIND: "humans",
      }),
    ).toThrow(expect.objectContaining({ code: "INPUT_VALIDATION_FAILED" }));
  });

  it("binds every issuer to the MCP endpoint when sign-in is on, with no audience set", () => {
    expect(
      trustedIssuersFromEnv(
        { GRAFT_TRUSTED_ISSUERS: "https://a.example" },
        "https://cms.example.com/api/mcp",
      ),
    ).toEqual([
      {
        issuer: "https://a.example",
        actorKind: "agent",
        audience: ["https://cms.example.com/api/mcp"],
      },
    ]);
  });

  it("accepts the MCP endpoint next to the audiences already set", () => {
    expect(
      trustedIssuersFromEnv(
        {
          GRAFT_TRUSTED_ISSUERS: "https://a.example",
          GRAFT_TRUSTED_AUDIENCE: "https://api.example.com",
        },
        "https://cms.example.com/api/mcp",
      )[0]?.audience,
    ).toEqual(["https://api.example.com", "https://cms.example.com/api/mcp"]);
  });
});

describe("loopback bind behind a proxy on the same host", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) =>
        (server as Server).close((err) => (err ? reject(err) : resolve())),
      );
      server = undefined;
    }
  });

  // The two MCP handlers `graft serve` builds on a loopback bind, in front of a
  // real node:http server on 127.0.0.1.
  async function listenMcp(): Promise<string> {
    const build = (allowAnonymous: boolean) =>
      createGraftMcpHandler({
        contentDir: "/nonexistent",
        collections: {},
        db: {} as never,
        actor: createActorResolver({}),
        allowAnonymous,
      });
    server = createServer(
      createNodeListener(byLocality(build(true), build(false)), {
        allowedHosts: ["127.0.0.1"],
      }),
    );
    await new Promise<void>((resolve) => (server as Server).listen(0, "127.0.0.1", resolve));
    const { port } = (server as Server).address() as AddressInfo;
    return `http://127.0.0.1:${port}/api/mcp`;
  }

  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    },
  };

  const post = (url: string, headers: Record<string, string> = {}) =>
    fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify(initialize),
    });

  it("serves a direct local request anonymously", async () => {
    const response = await post(await listenMcp());
    expect(response.status).toBe(200);
  });

  it.each([
    ["x-forwarded-for", "203.0.113.9"],
    ["x-forwarded-host", "graft.example.com"],
    ["x-forwarded-proto", "https"],
    ["x-real-ip", "203.0.113.9"],
    ["forwarded", "for=203.0.113.9"],
  ])("asks for a token when the request carries %s", async (name, value) => {
    const response = await post(await listenMcp(), { [name]: value });
    expect(response.status).toBe(401);
  });
});
