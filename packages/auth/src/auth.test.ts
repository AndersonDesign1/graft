import { createServer, type Server } from "node:http";
import { GraftError } from "@usegraft/contracts";
import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFunctionsHandler, defineFunction } from "@usegraft/core";
import { betterAuthIssuer, createOidcVerifier, type TrustedIssuer } from "./oidc";
import { createActorResolver } from "./resolver";
import { OPERATOR_SCOPES, READ_SCOPES, requireScopes } from "./scopes";

const ISSUER = "https://issuer.test";
const AUDIENCE = "https://api.test";

let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
let jwks: JSONWebKeySet;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), alg: "RS256", kid: "test" }] };
});

interface MintOptions {
  issuer?: string;
  audience?: string;
  subject?: string;
  expiresIn?: string;
  claims?: Record<string, unknown>;
}

async function mint(options: MintOptions = {}): Promise<string> {
  return new SignJWT(options.claims ?? {})
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE)
    .setSubject(options.subject ?? "agent-1")
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "5m")
    .sign(privateKey);
}

function requestWith(authorization?: string): Request {
  return new Request("https://api.test/fn/x", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

// Inline-JWKS issuer config; built per call because keys exist only after beforeAll.
function issuerWithInlineJwks(overrides: Partial<TrustedIssuer> = {}): TrustedIssuer {
  return { issuer: ISSUER, jwks, audience: AUDIENCE, ...overrides };
}

async function expectTokenInvalid(
  promise: Promise<unknown>,
  reasonPart: string,
): Promise<GraftError> {
  const err = await promise.then(
    () => {
      throw new Error("expected TOKEN_INVALID, got success");
    },
    (e: unknown) => e as GraftError,
  );
  expect(err).toBeInstanceOf(GraftError);
  expect(err.code).toBe("TOKEN_INVALID");
  expect(String(err.details?.reason ?? err.message)).toContain(reasonPart);
  return err;
}

describe("createActorResolver", () => {
  it("resolves anonymous when no Authorization header is sent", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    await expect(resolve(requestWith())).resolves.toEqual({ kind: "anonymous", scopes: [] });
  });

  it("resolves anonymous for a non-Bearer scheme (not ours to judge)", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    await expect(resolve(requestWith("Basic dXNlcjpwdw=="))).resolves.toEqual({
      kind: "anonymous",
      scopes: [],
    });
  });

  it("resolves a dev token to its configured actor", async () => {
    const resolve = createActorResolver({
      devTokens: { "dev-secret": { kind: "human", id: "owner", scopes: ["submissions:read"] } },
    });
    await expect(resolve(requestWith("Bearer dev-secret"))).resolves.toEqual({
      kind: "human",
      id: "owner",
      scopes: ["submissions:read"],
    });
  });

  it("asks the deployment's own token lookup, and refuses a token it doesn't know", async () => {
    const resolve = createActorResolver({
      tokens: async (token) =>
        token === "graft_at_live"
          ? { kind: "agent", id: "docs-agent", scopes: ["studio:read"] }
          : null,
    });
    await expect(resolve(requestWith("Bearer graft_at_live"))).resolves.toEqual({
      kind: "agent",
      id: "docs-agent",
      scopes: ["studio:read"],
    });
    await expect(resolve(requestWith("Bearer graft_at_revoked"))).rejects.toMatchObject({
      code: "TOKEN_INVALID",
      message: expect.stringContaining("revoked"),
      // Told in terms of where tokens come from, not the resolver's wiring.
      fix: expect.stringContaining("Studio, under Developer, Agents"),
    });
  });

  it("never accepts an empty-string dev token (unset env var safety)", async () => {
    const resolve = createActorResolver({
      devTokens: { "": { kind: "human", id: "owner", scopes: [] } },
    });
    // "Bearer " with empty token doesn't even match the Bearer regex → anonymous
    await expect(resolve(requestWith("Bearer "))).resolves.toEqual({
      kind: "anonymous",
      scopes: [],
    });
  });

  it("verifies a JWT from a trusted issuer into an agent actor with scopes", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const token = await mint({ claims: { scope: "content:write submissions:read" } });
    await expect(resolve(requestWith(`Bearer ${token}`))).resolves.toEqual({
      kind: "agent",
      id: "agent-1",
      scopes: ["content:write", "submissions:read"],
    });
  });

  it("honors actorKind and array scopes claims", async () => {
    const resolve = createActorResolver({
      issuers: [issuerWithInlineJwks({ actorKind: "human" })],
    });
    const token = await mint({ subject: "user-9", claims: { scopes: ["a", "b"] } });
    await expect(resolve(requestWith(`Bearer ${token}`))).resolves.toEqual({
      kind: "human",
      id: "user-9",
      scopes: ["a", "b"],
    });
  });

  it("reads a custom scopesClaim", async () => {
    const resolve = createActorResolver({
      issuers: [issuerWithInlineJwks({ scopesClaim: "capabilities" })],
    });
    const token = await mint({ claims: { capabilities: ["x"], scope: "ignored" } });
    const actor = await resolve(requestWith(`Bearer ${token}`));
    expect(actor.scopes).toEqual(["x"]);
  });

  it("rejects an expired token with TOKEN_INVALID", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const token = await mint({ expiresIn: "-1m" });
    await expectTokenInvalid(resolve(requestWith(`Bearer ${token}`)), "ERR_JWT_EXPIRED");
  });

  it("rejects an untrusted issuer and names the trusted ones", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const token = await mint({ issuer: "https://evil.test" });
    const err = await expectTokenInvalid(resolve(requestWith(`Bearer ${token}`)), "not trusted");
    expect(err.details?.trustedIssuers).toEqual([ISSUER]);
  });

  it("rejects a wrong audience with TOKEN_INVALID", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const token = await mint({ audience: "https://other.test" });
    await expectTokenInvalid(resolve(requestWith(`Bearer ${token}`)), "ERR_JWT_CLAIM");
  });

  it("rejects a garbage token with TOKEN_INVALID", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    await expectTokenInvalid(resolve(requestWith("Bearer not-a-jwt")), "not a decodable JWT");
  });

  it("rejects any bearer token when nothing is configured to accept one", async () => {
    const resolve = createActorResolver();
    const err = await resolve(requestWith("Bearer whatever")).then(
      () => {
        throw new Error("expected TOKEN_INVALID");
      },
      (e: unknown) => e as GraftError,
    );
    expect(err.code).toBe("TOKEN_INVALID");
    expect(err.fix).toContain("issuers");
  });
});

describe("a trusted issuer token with no scope claim", () => {
  it("resolves to the read scopes only", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const token = await mint();
    await expect(resolve(requestWith(`Bearer ${token}`))).resolves.toEqual({
      kind: "agent",
      id: "agent-1",
      scopes: [...READ_SCOPES],
    });
  });

  it("can read but is refused a write and a mutation", async () => {
    const functions = {
      read: defineFunction({
        name: "read",
        kind: "query",
        input: {},
        handler: () => ({ ok: 1 }),
      }),
      write: defineFunction({
        name: "write",
        kind: "mutation",
        input: {},
        handler: () => ({ ok: 1 }),
      }),
    };
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const token = await mint();
    const handler = createFunctionsHandler({
      functions,
      db: {} as never,
      audit: false,
      actor: resolve,
    });
    const call = (name: string) =>
      handler(
        new Request(`https://api.test/${name}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: "{}",
        }),
      );
    expect((await call("read")).status).toBe(200);
    const refused = await call("write");
    expect(refused.status).toBe(401);
    expect(((await refused.json()) as { fix: string }).fix).toContain("scope");
  });

  it("is refused a scope-gated function", async () => {
    const resolve = createActorResolver({ issuers: [issuerWithInlineJwks()] });
    const actor = await resolve(requestWith(`Bearer ${await mint()}`));
    expect(requireScopes("content:write")({ actor })).toBe(false);
  });
});

describe("the dev token", () => {
  it("runs a mutation when given the operator scopes", async () => {
    const write = defineFunction({
      name: "write",
      kind: "mutation",
      input: {},
      handler: () => ({ ok: 1 }),
    });
    const handler = createFunctionsHandler({
      functions: { write },
      db: {} as never,
      audit: false,
      actor: createActorResolver({
        devTokens: {
          "dev-secret": {
            kind: "agent",
            id: "dev",
            scopes: [...OPERATOR_SCOPES],
          },
        },
      }),
    });
    const res = await handler(
      new Request("https://api.test/write", {
        method: "POST",
        headers: {
          authorization: "Bearer dev-secret",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(res.status).toBe(200);
  });
});

describe("requireScopes", () => {
  const anonymous = { actor: { kind: "anonymous", scopes: [] } as const };
  const unscoped = { actor: { kind: "agent", id: "a", scopes: [] } as const };
  const scoped = { actor: { kind: "agent", id: "a", scopes: ["read", "write"] } as const };

  it("denies anonymous actors even with no required scopes", () => {
    expect(requireScopes()(anonymous)).toBe(false);
  });

  it("allows any non-anonymous actor when no scopes are required", () => {
    expect(requireScopes()(unscoped)).toBe(true);
  });

  it("denies trusted-but-unscoped actors when scopes are required (strict)", () => {
    expect(requireScopes("read")(unscoped)).toBe(false);
  });

  it("requires every listed scope", () => {
    expect(requireScopes("read")(scoped)).toBe(true);
    expect(requireScopes("read", "write")(scoped)).toBe(true);
    expect(requireScopes("read", "admin")(scoped)).toBe(false);
  });
});

describe("betterAuthIssuer", () => {
  it("derives issuer, jwks URL, and audience from the instance URL", () => {
    expect(betterAuthIssuer({ url: "http://localhost:3000" })).toEqual({
      issuer: "http://localhost:3000",
      jwks: "http://localhost:3000/api/auth/jwks",
      audience: "http://localhost:3000",
      actorKind: undefined,
    });
  });

  it("honors basePath and audience overrides (null skips the check)", () => {
    const issuer = betterAuthIssuer({
      url: "https://app.test/",
      basePath: "/auth",
      audience: null,
      actorKind: "human",
    });
    expect(issuer.jwks).toBe("https://app.test/auth/jwks");
    expect(issuer.audience).toBeUndefined();
    expect(issuer.actorKind).toBe("human");
  });
});

describe("subject claim", () => {
  it("refuses a signature-valid token that carries no sub", async () => {
    // jose treats `sub` as optional, so such a token used to authenticate as an
    // actor with id: undefined — which collapsed into an IP-keyed rate bucket,
    // wrote null actor ids to the audit log, and filed approvals nobody could
    // be held to.
    const noSubject = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const verify = createOidcVerifier([issuerWithInlineJwks()]);
    await expect(verify(noSubject)).rejects.toMatchObject({ code: "TOKEN_INVALID" });
  });

  it("still accepts a token that has one", async () => {
    const verify = createOidcVerifier([issuerWithInlineJwks()]);
    await expect(verify(await mint({ subject: "agent-7" }))).resolves.toMatchObject({
      id: "agent-7",
    });
  });
});

/** What the local issuer's discovery endpoint answers with. */
interface DiscoveryReply {
  status: number;
  body: Record<string, string>;
}

describe("OIDC discovery", () => {
  // A local issuer: `/.well-known/openid-configuration` and `/jwks`, answering
  // with whatever the test sets. The issuer URL is the server's own origin.
  let server: Server;
  let issuer: string;
  let discovery: DiscoveryReply;

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/.well-known/openid-configuration") {
        res.writeHead(discovery.status, { "content-type": "application/json" });
        res.end(JSON.stringify(discovery.body));
      } else if (req.url === "/jwks") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(jwks));
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no TCP address");
    issuer = `http://127.0.0.1:${address.port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("finds the issuer's keys through its discovery document", async () => {
    discovery = { status: 200, body: { jwks_uri: `${issuer}/jwks` } };
    const verify = createOidcVerifier([{ issuer, audience: AUDIENCE }]);
    await expect(verify(await mint({ issuer }))).resolves.toMatchObject({ id: "agent-1" });
  });

  it("refuses every token when discovery fails, rather than skipping the check", async () => {
    discovery = { status: 404, body: {} };
    const verify = createOidcVerifier([{ issuer, audience: AUDIENCE }]);
    await expectTokenInvalid(verify(await mint({ issuer })), "OIDC discovery for issuer");
  });

  it("refuses every token when discovery names no key set", async () => {
    discovery = { status: 200, body: {} };
    const verify = createOidcVerifier([{ issuer, audience: AUDIENCE }]);
    await expectTokenInvalid(verify(await mint({ issuer })), "publishes no jwks_uri");
  });
});

describe("createOidcVerifier", () => {
  it("refuses a token with no issuer claim", async () => {
    const noIssuer = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setAudience(AUDIENCE)
      .setSubject("agent-1")
      .setExpirationTime("5m")
      .sign(privateKey);
    const verify = createOidcVerifier([issuerWithInlineJwks()]);
    await expectTokenInvalid(verify(noIssuer), "no `iss` claim");
  });

  it("verifies directly given a token (unit seam for the MCP handler)", async () => {
    const verify = createOidcVerifier([issuerWithInlineJwks()]);
    const token = await mint({ claims: { scope: "a" } });
    await expect(verify(token)).resolves.toEqual({
      kind: "agent",
      id: "agent-1",
      scopes: ["a"],
    });
  });
});
