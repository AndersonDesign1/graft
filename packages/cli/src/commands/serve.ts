/**
 * graft serve — the headless Graft runtime (P7.1).
 *
 * The stateless Web-standard handlers the packages already ship (functions,
 * MCP over Streamable HTTP) bound to a plain Node http server — the thin Node
 * adapter the P3 runtime invariant planned for. This is what a self-host
 * container runs: the frontend app deploys wherever it wants and talks to
 * these endpoints (or embeds the same handlers itself — both topologies serve
 * identical bytes because the handlers are the same code).
 *
 * Endpoints:
 *   POST /api/fn/<name>  — typed function RPC (access/audit/limits/approvals)
 *   POST /api/mcp        — MCP Streamable HTTP (content + function + registry tools)
 *   GET  /api/content/v1/* — read-only authored content
 *   GET  /healthz        — liveness + a real DB round-trip
 *   GET  /studio (+ /api/studio/v1/*) — opt-in when --studio / GRAFT_STUDIO=1
 *
 * Identity: the same env contract as `graft mcp` (GRAFT_DEV_TOKEN /
 * GRAFT_DEV_SCOPES) plus GRAFT_TRUSTED_ISSUERS — comma/space-separated OIDC
 * issuer URLs verified via discovery, so a deployed server accepts
 * externally-minted tokens without new code. GRAFT_TRUSTED_AUDIENCE and
 * GRAFT_TRUSTED_ACTOR_KIND apply to every issuer (see trustedIssuersFromEnv).
 * GRAFT_MCP_PUBLIC_URL turns on sign-in for MCP clients: the trusted issuers
 * are published as the endpoint's authorization servers at
 * /.well-known/oauth-protected-resource, and their tokens must name that URL
 * in `aud` (see protectedResourceFromEnv).
 *
 * Anonymous MCP callers are served on loopback (zero-config local dev) and
 * refused anywhere else, with no env var to remember. Off loopback it takes a
 * deliberate GRAFT_MCP_ALLOW_ANONYMOUS=1, which warns.
 * Approval policy comes from graft.config.ts (`approvalPolicy`), not an env var:
 * "human" gates every mutation, "unattended" gates nothing, including destructive
 * functions, and warns on every boot. Binding beyond loopback with no dev
 * token or issuer says how callers get in: with a token made in Studio.
 */
import { execFileSync } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  createActorResolver,
  OPERATOR_SCOPES,
  trustedIssuersFrom,
  type TrustedIssuer,
} from "@usegraft/auth";
import { fireDeployHooks, githubStoreFromEnv, revalidateWebhookFromEnv } from "@usegraft/compiler";
import {
  bodyLimit,
  DEFAULT_MAX_MCP_BODY_BYTES,
  GraftError,
  payloadTooLarge,
} from "@usegraft/contracts";
import { setRequestPeer } from "@usegraft/core";
import type { defineProtectedResource, ProtectedResource } from "@usegraft/mcp";
import { findConfig, loadConfig, loadProjectEnv, requireDatabaseUrl } from "../config";
import { databaseStoreFor, startMirrorSchedule } from "../content-source";

export type FetchHandler = (request: Request) => Promise<Response>;

export interface ServeRoutes {
  fn: FetchHandler;
  mcp: FetchHandler;
  content: FetchHandler;
  health: FetchHandler;
  /** Opt-in Studio UI + OpenAPI read API (`--studio` / GRAFT_STUDIO=1). */
  studio?: FetchHandler;
  /** The MCP endpoint's OAuth protected resource metadata, when GRAFT_MCP_PUBLIC_URL is set. */
  protectedResourceMetadata?: { paths: readonly string[]; handler: FetchHandler };
}

/**
 * Headers a reverse proxy adds when it relays a caller. A request that has any
 * of them did not come from this machine, whatever address the server is bound
 * to, so it gets none of the waivers a loopback bind grants.
 */
const PROXY_HEADERS = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
];

/**
 * True when a request on a loopback bind came straight from a local process.
 * Anonymous MCP, owner setup without a code and Studio without sign-in are all
 * decided here, so a proxy on the same host does not hand them to the network.
 */
export function isDirectLocalRequest(request: Request): boolean {
  return !PROXY_HEADERS.some((name) => request.headers.has(name));
}

/** One handler for direct local requests, another for any that came through a proxy. */
export function byLocality(direct: FetchHandler, proxied: FetchHandler): FetchHandler {
  return (request) => (isDirectLocalRequest(request) ? direct(request) : proxied(request));
}

/** Route table for the headless runtime; anything unmounted is a 404 that teaches the map. */
export function createServeRouter(routes: ServeRoutes): FetchHandler {
  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/healthz") return routes.health(request);
    if (routes.protectedResourceMetadata?.paths.includes(pathname)) {
      return routes.protectedResourceMetadata.handler(request);
    }
    if (pathname === "/api/mcp") return routes.mcp(request);
    if (pathname === "/api/fn" || pathname.startsWith("/api/fn/")) return routes.fn(request);
    if (pathname === "/api/content/v1" || pathname.startsWith("/api/content/v1/")) {
      return routes.content(request);
    }
    if (
      routes.studio &&
      (pathname === "/studio" ||
        pathname.startsWith("/studio/") ||
        pathname.startsWith("/api/studio/"))
    ) {
      return routes.studio(request);
    }
    const studioHint = routes.studio
      ? ", GET /studio (opt-in Studio)"
      : " — or pass --studio / GRAFT_STUDIO=1 for the opt-in Studio UI";
    const error = new GraftError({
      code: "ROUTE_NOT_FOUND",
      message: `Nothing is mounted at ${pathname}.`,
      fix: `Use POST /api/fn/<name> (typed functions), POST /api/mcp (MCP Streamable HTTP), GET /api/content/v1/documents (authored content), GET /api/content/v1/search, or GET /healthz${studioHint}.`,
      details: { pathname },
    });
    return new Response(JSON.stringify(error.toJSON()), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  };
}

// Connection-level headers that must not be copied between the Node request
// and the Web-standard Request/Response (the runtimes manage these).
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "upgrade",
  "proxy-connection",
]);

/**
 * The thin Node adapter: node:http request/response ↔ Web-standard
 * Request/Response. Bodies are buffered — every mounted handler speaks small
 * JSON payloads, not streams.
 */
export interface NodeListenerOptions {
  /**
   * Host values this server answers to. A request whose `Host` is not one of
   * them is refused with 400.
   *
   * The adapter builds the request URL from `req.headers.host`, so without this
   * an attacker-chosen Host flows into every handler — and into the Studio's
   * shell redirect, which reflects it in `Location` before any authorization
   * runs. It is also what makes DNS rebinding work against a loopback bind: the
   * browser resolves an attacker's domain to 127.0.0.1 and the server happily
   * answers to that name.
   *
   * Omitted means answer to anything, which is only appropriate behind a proxy
   * that already validates Host.
   */
  allowedHosts?: readonly string[];
  /**
   * The largest body this adapter buffers, in bytes, before any route sees the
   * request. Defaults to 32 MiB, the largest any mounted route accepts (MCP);
   * each route then applies its own, smaller limit.
   */
  maxBodyBytes?: number;
}

/**
 * Host values a server bound to `host` should answer to.
 *
 * A loopback bind is reachable only from this machine, but a browser will
 * happily resolve any name to 127.0.0.1 — which is exactly how DNS rebinding
 * turns a drive-by page into a client of the local Studio. Naming the hosts we
 * answer to closes that, and stops an attacker-chosen Host being reflected in
 * the shell redirect's Location.
 *
 * Binding to a wildcard means "reachable however the operator arranged it", so
 * there is no meaningful allowlist to build.
 */
export function allowedHostsFor(host: string): readonly string[] | undefined {
  if (host === "0.0.0.0" || host === "::" || host === "") return undefined;
  if (host === "127.0.0.1" || host === "localhost" || host === "::1") {
    return ["127.0.0.1", "localhost", "[::1]"];
  }
  return [host];
}

/** `Host` may carry a port; compare on the hostname alone. */
function hostname(host: string): string {
  const trimmed = host.trim().toLowerCase();
  // IPv6 literals are bracketed: [::1]:4983
  if (trimmed.startsWith("[")) return trimmed.slice(0, trimmed.indexOf("]") + 1);
  const colon = trimmed.lastIndexOf(":");
  return colon === -1 ? trimmed : trimmed.slice(0, colon);
}

/**
 * The request body as a Web stream, read only as fast as the route reads it
 * and cut off with PAYLOAD_TOO_LARGE once it passes `limit`.
 *
 * Streamed rather than buffered so each route's own, smaller limit applies as
 * the bytes arrive: a function call refused at 1 MiB stops the read there,
 * instead of after this server has buffered up to its 32 MiB ceiling. A route
 * that stops reading cancels the stream, which pauses the socket; the
 * connection is closed once the response is out, so the rest is never read.
 */
function bodyStream(req: IncomingMessage, limit: number): ReadableStream<Uint8Array> {
  const chunks = req[Symbol.asyncIterator]();
  let total = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) return controller.close();
        // SAFETY: an IncomingMessage with no encoding set yields Buffers.
        const chunk = next.value as Buffer;
        total += chunk.byteLength;
        if (total > limit) return controller.error(payloadTooLarge(limit));
        controller.enqueue(new Uint8Array(chunk));
      },
      cancel() {
        req.pause();
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * The one body limit `graft serve` applies, from `--max-body-bytes` or else
 * `GRAFT_MAX_BODY_BYTES`. Undefined leaves each route its own default. Checked
 * before anything starts, so a value that is not a byte count stops the server
 * instead of disabling the limit.
 */
export function maxBodyBytesFrom(
  flag: number | undefined,
  env: NodeJS.ProcessEnv,
): number | undefined {
  const raw = env.GRAFT_MAX_BODY_BYTES;
  const value = flag ?? (raw === undefined || raw.trim() === "" ? undefined : Number(raw));
  return value === undefined ? undefined : bodyLimit(value, value);
}

/**
 * GRAFT_TRUSTED_PROXY_HOPS: how many reverse proxies in front of this server
 * are yours. Zero (unset) never reads `x-forwarded-for`.
 */
export function trustedProxyHopsFrom(env: NodeJS.ProcessEnv): number {
  const raw = env.GRAFT_TRUSTED_PROXY_HOPS?.trim();
  if (raw === undefined || raw === "") return 0;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value)) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `GRAFT_TRUSTED_PROXY_HOPS is "${raw}", which is not a whole number of proxies, 0 or more.`,
      fix: "Set GRAFT_TRUSTED_PROXY_HOPS to how many reverse proxies sit in front of graft serve, such as 1 behind one nginx or one CDN, or leave it unset for 0.",
      details: { variable: "GRAFT_TRUSTED_PROXY_HOPS", value: raw },
    });
  }
  return value;
}

export function createNodeListener(handler: FetchHandler, options: NodeListenerOptions = {}) {
  const allowed = options.allowedHosts?.map(hostname);
  const limit = bodyLimit(options.maxBodyBytes, DEFAULT_MAX_MCP_BODY_BYTES);
  /** 413 as a GraftError, then drop the connection so the rest is never read. */
  const refuseTooLarge = (res: ServerResponse): void => {
    res.writeHead(413, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify(payloadTooLarge(limit).toJSON()), () => res.socket?.destroy());
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (allowed && !allowed.includes(hostname(req.headers.host ?? ""))) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: "INPUT_VALIDATION_FAILED",
            message: `This server does not answer to Host "${req.headers.host ?? ""}".`,
            fix: `Reach it at one of: ${allowed.join(", ")}. A mismatched Host is either a misconfigured proxy or a DNS-rebinding attempt.`,
          }),
        );
        return;
      }
      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > limit) return refuseTooLarge(res);

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined || HOP_BY_HOP.has(key)) continue;
        if (Array.isArray(value)) for (const v of value) headers.append(key, v);
        else headers.set(key, value);
      }
      const method = req.method ?? "GET";
      const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : bodyStream(req, limit),
        // Node's fetch needs this for a stream body.
        duplex: "half",
      });

      // The real socket peer, registered against the Request object rather than
      // written as a header. A header would travel with the request and be
      // indistinguishable from one a client sent.
      const peer = req.socket.remoteAddress;
      if (peer) setRequestPeer(request, peer);

      const response = await handler(request);
      const outHeaders: Record<string, string | string[]> = {};
      response.headers.forEach((value, key) => {
        if (!HOP_BY_HOP.has(key) && key !== "set-cookie") outHeaders[key] = value;
      });
      // Each cookie is its own header line. Headers#forEach hands set-cookie
      // over joined (or, per entry, as the last one only), which silently
      // dropped Studio's session cookie when sign-in cleared a second one.
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) outHeaders["set-cookie"] = cookies;
      const payload = Buffer.from(await response.arrayBuffer());
      // The route answered without reading the whole body (refused it as too
      // large, or never needed it). Close the connection after the response
      // rather than read the rest of an upload nobody wants.
      const unread = !req.complete;
      if (unread) outHeaders.connection = "close";
      res.writeHead(response.status, outHeaders);
      res.end(payload, () => {
        if (unread) res.socket?.destroy();
      });
    } catch (error) {
      // A route that read the body itself, past this server's limit.
      if (error instanceof GraftError && error.code === "PAYLOAD_TOO_LARGE") {
        return refuseTooLarge(res);
      }
      // The mounted handlers convert their own failures to GraftError JSON;
      // reaching here means the adapter itself broke. Say so, still as JSON.
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "FUNCTION_EXECUTION_FAILED",
          message: "graft serve failed to relay the request.",
          fix: "Check the server logs; if this reproduces, file it — the adapter should never throw.",
        }),
      );
    }
  };
}

function localGitSha(cwd: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

function listFromEnv(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * GRAFT_TRUSTED_ISSUERS plus the two settings an embedded resolver gets per
 * issuer, applied to every issuer listed:
 *   GRAFT_TRUSTED_AUDIENCE   — accepted `aud` values (comma/space-separated).
 *                              Required with GRAFT_TRUSTED_ISSUERS unless
 *                              GRAFT_MCP_PUBLIC_URL is set: serve refuses to
 *                              start with no audience to check.
 *   GRAFT_TRUSTED_ACTOR_KIND — "agent" (default) or "human": what the audit log
 *                              records these callers as.
 * Issuers that need different settings each belong in an embedded resolver.
 */
export function trustedIssuersFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  /** The MCP endpoint's resource identifier, when sign-in is on: always an accepted audience. */
  resource?: string,
): TrustedIssuer[] {
  return trustedIssuersFrom(
    {
      issuers: env.GRAFT_TRUSTED_ISSUERS,
      audience: env.GRAFT_TRUSTED_AUDIENCE,
      actorKind: env.GRAFT_TRUSTED_ACTOR_KIND,
      resource,
    },
    {
      code: "INPUT_VALIDATION_FAILED",
      variables: {
        audience: "GRAFT_TRUSTED_AUDIENCE",
        actorKind: "GRAFT_TRUSTED_ACTOR_KIND",
        resource: "GRAFT_MCP_PUBLIC_URL",
      },
    },
  );
}

/**
 * GRAFT_MCP_PUBLIC_URL: the MCP endpoint's public URL, as clients reach it
 * (https://cms.example.com/api/mcp). Set, it makes /api/mcp an OAuth protected
 * resource whose authorization servers are GRAFT_TRUSTED_ISSUERS. Unset, MCP
 * works as before, with tokens sent by hand.
 *
 * `define` is @usegraft/mcp's defineProtectedResource, passed in because this
 * module loads @usegraft/mcp only once a server starts.
 */
export function protectedResourceFromEnv(
  env: NodeJS.ProcessEnv,
  define: typeof defineProtectedResource,
): ProtectedResource | undefined {
  const raw = env.GRAFT_MCP_PUBLIC_URL?.trim();
  if (!raw) return undefined;
  const resource = define(
    {
      resource: raw,
      authorizationServers: listFromEnv(env.GRAFT_TRUSTED_ISSUERS),
      audiences: listFromEnv(env.GRAFT_TRUSTED_AUDIENCE),
    },
    {
      code: "INPUT_VALIDATION_FAILED",
      names: {
        resource: "GRAFT_MCP_PUBLIC_URL",
        authorizationServers: "GRAFT_TRUSTED_ISSUERS",
        audiences: "GRAFT_TRUSTED_AUDIENCE",
      },
    },
  );
  // graft serve mounts MCP at /api/mcp. A URL that ends anywhere else names a
  // resource no client connects to, and every sign-in would fail on it.
  if (!new URL(resource.resource).pathname.endsWith("/api/mcp")) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `GRAFT_MCP_PUBLIC_URL is "${raw}", which is not the URL of an MCP endpoint: graft serve answers MCP at /api/mcp.`,
      fix: "Set GRAFT_MCP_PUBLIC_URL to the public URL clients connect to, ending in /api/mcp, such as https://cms.example.com/api/mcp.",
      details: { variable: "GRAFT_MCP_PUBLIC_URL", value: raw },
    });
  }
  return resource;
}

export interface ServeCommandOptions {
  cwd: string;
  branchId?: string;
  port?: number;
  host?: string;
  /** Mount opt-in Studio at /studio + /api/studio/v1/* */
  studio?: boolean;
  /**
   * One body limit for every route, in bytes. Unset, each route keeps its own
   * default: 1 MiB for functions, 32 MiB for MCP.
   */
  maxBodyBytes?: number;
}

export interface RunningGraftServer {
  port: number;
  host: string;
  branch: string;
  /** Where MCP clients find how to sign in, when GRAFT_MCP_PUBLIC_URL is set. */
  protectedResourceMetadataUrl?: string;
  /**
   * Studio accounts are on and nobody has created the owner yet: what the
   * first visit needs. `code` is absent on a loopback bind, which needs none.
   */
  studioSetup?: { code?: string };
  close(): Promise<void>;
}

/** Build the runtime and start listening; the caller owns the lifetime. */
export async function startServe(options: ServeCommandOptions): Promise<RunningGraftServer> {
  loadProjectEnv(options.cwd);
  const maxBodyBytes = maxBodyBytesFrom(options.maxBodyBytes, process.env);
  const trustedProxyHops = trustedProxyHopsFrom(process.env);
  const config = await loadConfig(findConfig(options.cwd));
  const url = requireDatabaseUrl();
  // Built before any connection opens, so a bad GRAFT_REVALIDATE_URL stops the
  // start instead of surfacing on the first write.
  const onContentChange = revalidateWebhookFromEnv();

  const enableStudio = options.studio === true || process.env.GRAFT_STUDIO === "1";

  const [
    { createFunctionsHandler },
    { createGraftMcpHandler, createProtectedResourceMetadataHandler, defineProtectedResource },
    { createContentApiHandler },
    {
      actorForAgentToken,
      createDb,
      createDbIndexReader,
      resolveBranchHandle,
      scopeWriteBranch,
      sql,
    },
    studioMod,
  ] = await Promise.all([
    import("@usegraft/core"),
    import("@usegraft/mcp"),
    import("@usegraft/content-api"),
    import("@usegraft/db"),
    enableStudio ? import("@usegraft/studio") : Promise.resolve(null),
  ]);

  // Before any connection opens: a bad value here stops the boot.
  const protectedResource = protectedResourceFromEnv(process.env, defineProtectedResource);
  const issuers = trustedIssuersFromEnv(process.env, protectedResource?.resource);
  const control = createDb(url);
  const branchName = options.branchId ?? "main";
  const branch = await resolveBranchHandle(control.db, branchName, { databaseUrl: url });
  const writeBranch = scopeWriteBranch(branch.scope);

  const devToken = process.env.GRAFT_DEV_TOKEN;
  // The operator's own token holds the full operator set; GRAFT_DEV_SCOPES
  // adds scope names a function's own access rule asks for.
  const scopes = [...new Set([...OPERATOR_SCOPES, ...listFromEnv(process.env.GRAFT_DEV_SCOPES)])];
  const resolveActor = createActorResolver({
    issuers,
    devTokens: devToken ? { [devToken]: { kind: "agent", id: "graft-serve", scopes } } : undefined,
    // Tokens an admin made in Studio's Agents page, kept hashed in the
    // project's database: the Studio API, MCP and functions accept them.
    tokens: (token) => actorForAgentToken(control.db, token),
  });

  // From graft.config.ts, not the environment. This is the setting that turns
  // off the human gate on irreversible work, and GRAFT_APPROVAL_POLICY put it
  // one line into a hosting dashboard, where nobody reviews it and nothing
  // records who chose it. In config it lands in a diff. createFunctionsHandler
  // has documented it as config-owned all along; the CLI was the piece still
  // reading an env var.
  const approvalPolicy = config.approvalPolicy;
  if (process.env.GRAFT_APPROVAL_POLICY) {
    console.warn(
      "[graft serve] GRAFT_APPROVAL_POLICY is set and is now ignored. Approval policy moved " +
        "to graft.config.ts so that turning off the gate on destructive functions appears in " +
        `a diff. Export \`approvalPolicy = "${process.env.GRAFT_APPROVAL_POLICY}"\` there instead. ` +
        `Serving with "${approvalPolicy}".`,
    );
  }

  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const loopback = host === "127.0.0.1" || host === "localhost" || host === "::1";

  // The bind host decides, not an env var an operator has to remember: on
  // loopback the endpoint is reachable only from this machine, so anonymous MCP
  // is the zero-config local-dev default. Anywhere else it takes a deliberate
  // GRAFT_MCP_ALLOW_ANONYMOUS=1 (for an operator who fronts this with their own
  // auth proxy), and that choice is warned about below.
  //
  // Replaces GRAFT_MCP_REQUIRE_AUTH, which defaulted to off *everywhere*: a
  // bare `graft serve --host 0.0.0.0` published the whole tool surface to the
  // network unless someone remembered to set it. Deployments that already set
  // it to 1 were choosing today's default, so they are unaffected.
  const anonymousOptIn = process.env.GRAFT_MCP_ALLOW_ANONYMOUS === "1";
  const functions = config.functions ?? {};
  const gitSha = localGitSha(options.cwd);

  const fnHandler = createFunctionsHandler({
    functions,
    db: branch.db,
    branch: writeBranch,
    actor: resolveActor,
    approvalPolicy,
    // Backstop; per-function rateLimit overrides it.
    rateLimit: { limit: 60, windowSeconds: 60 },
    gitSha,
    maxBodyBytes,
    trustedProxyHops,
  });

  // One store for every writing surface, so a hosted agent's write_content
  // and a hosted editor's save land the same way: as drafts on GitHub when
  // GRAFT_GITHUB_REPO is set, which is what lets a read-only deployment write.
  // A database-sourced project writes to Postgres, wherever it runs, so the
  // GitHub store never takes its writes; it still answers who may sign in.
  const databaseStore = await databaseStoreFor(
    config,
    branch.db,
    writeBranch,
    control.db,
    loopback,
  );
  const repository = githubStoreFromEnv({
    contentDir: config.contentDir,
    projectRoot: config.projectDir,
    reviewRule: config.content.review,
  });
  const stopMirror = await startMirrorSchedule(config, branch.db, writeBranch);
  const store = databaseStore ?? repository;

  const buildMcp = (allowAnonymous: boolean) =>
    createGraftMcpHandler({
      ...(store ? { store } : {}),
      ...(databaseStore ? { source: "database" as const } : {}),
      name: "graft-serve",
      maxBodyBytes,
      contentDir: config.contentDir,
      collections: config.collections,
      functions,
      mdxTrust: config.mdxTrust,
      db: branch.db,
      branchId: writeBranch,
      scope: branch.scope,
      actor: resolveActor,
      allowAnonymous,
      protectedResource,
      // The same backstop the functions handler gets. Without it a function with
      // no per-function rateLimit was capped over POST /api/fn and uncapped over
      // run_function, so the transport decided the limit — and tools/functions.ts
      // claims the two surfaces apply rate limits identically.
      rateLimit: { limit: 60, windowSeconds: 60 },
      onContentChange,
      // An agent's publish to GitHub calls the deploy hooks, as Studio's does.
      // A database store calls them itself.
      onPublished: async (published) => {
        if (databaseStore) return;
        await fireDeployHooks(
          control.db,
          { event: "publish", ...published },
          { allowLoopback: loopback },
        );
      },
    });

  // A request through a proxy on this host is not a local one: it keeps
  // anonymous access only where the operator opted in.
  const mcpHandler = loopback
    ? byLocality(buildMcp(true), buildMcp(anonymousOptIn))
    : buildMcp(anonymousOptIn);

  // Same-origin unless the operator names origins. A browser client on another
  // origin (@usegraft/sdk-react, ordinarily) cannot read these responses
  // otherwise — but turning that on for everyone by default would publish the
  // endpoint to every page on the internet on their behalf.
  const allowedOriginsRaw = process.env.GRAFT_CONTENT_ALLOWED_ORIGINS?.trim();
  const allowedOrigins =
    allowedOriginsRaw === undefined || allowedOriginsRaw === ""
      ? undefined
      : allowedOriginsRaw === "*"
        ? ("*" as const)
        : allowedOriginsRaw
            .split(",")
            .map((entry) => entry.trim())
            .filter(Boolean);

  const contentHandler = createContentApiHandler({
    collections: Object.keys(config.collections),
    branch: writeBranch,
    index: createDbIndexReader(branch.db),
    ...(allowedOrigins === undefined ? {} : { allowedOrigins }),
    // The same backstop the functions handler gets, for the same reason. These
    // routes authenticate nobody and run database listings and full-text
    // searches, so without a limit here one anonymous caller can keep the index
    // busy indefinitely — and `graft serve` is the mount most likely to face
    // the open internet.
    rateLimit: { limit: 60, windowSeconds: 60 },
    trustedProxyHops,
  });

  const health: FetchHandler = async () => {
    try {
      await branch.db.execute(sql`select 1`);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "database_unavailable" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        branch: branchName,
        collections: Object.keys(config.collections).length,
        functions: Object.keys(functions).length,
        gitSha: gitSha ?? null,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const requestedPort = options.port ?? Number(process.env.PORT ?? 3903);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    await branch.close();
    await control.close();
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${options.port ?? process.env.PORT}" is not a valid port.`,
      fix: "Pass --port <0-65535> (0 picks a free port) or set PORT.",
    });
  }

  // Test what is ENFORCED, not what is configured. The old condition treated
  // "a dev token exists" as sufficient, so setting GRAFT_DEV_TOKEN silenced the
  // warning while anonymous callers kept reaching decide_approval — configuring
  // a resolver is not the same as requiring one to be used.
  if (!loopback && anonymousOptIn) {
    console.warn(
      "[graft serve] WARNING: GRAFT_MCP_ALLOW_ANONYMOUS=1 while bound beyond loopback — " +
        "unauthenticated callers can write content, upload assets and decide approvals. " +
        "Only do this behind an auth proxy you control.",
    );
  } else if (!loopback && issuers.length === 0 && !devToken) {
    // Not a warning: tokens made in Studio's Agents page are always accepted,
    // so an agent can connect as soon as an admin makes it one.
    console.log(
      "[graft serve] MCP takes callers with a token made in Studio, under Developer, Agents, " +
        "and refuses anonymous ones. GRAFT_DEV_TOKEN and GRAFT_TRUSTED_ISSUERS add other ways in.",
    );
  }
  // Every boot, not once at deploy time. This is the setting that turns off the
  // gate on irreversible work, and the log is where a mistake is actually
  // noticed — a reviewer who missed the config line still sees this.
  if (approvalPolicy === "unattended") {
    console.warn(
      '[graft serve] WARNING: approvalPolicy = "unattended" in graft.config.ts — destructive functions run ' +
        "without human approval. Deletes are not recoverable from git: deleteRecord removes " +
        "rows outright and the asset store keeps no history. Audit rows are still written. " +
        "This applies to POST /api/fn only; run_function over /api/mcp stays gated, because " +
        "the policy is not part of the MCP surface.",
    );
  }

  let studioHandler: FetchHandler | undefined;
  let studioSetup: RunningGraftServer["studioSetup"];
  if (studioMod) {
    // Resolve the caller and hand the Studio their scopes; the Studio decides
    // per route what each one permits. This used to return
    // `actor.kind !== "anonymous"`, which admitted ANY authenticated principal
    // — including the agent tokens GRAFT_DEV_TOKEN and OIDC issuers mint — to
    // approve/deny, document writes, commits and reverts.
    // Off loopback every caller is resolved: a dev token, an OIDC issuer's
    // JWT, or a token made in Studio's Agents page, which can exist even when
    // nothing is configured in the environment.
    const authenticateCallers = async (request: Request) => {
      const actor = await resolveActor(request);
      if (actor.kind === "anonymous" || !actor.id) return null;
      return { kind: actor.kind, id: actor.id, scopes: actor.scopes };
    };
    // People sign in when GRAFT_STUDIO_SECRET is set. GitHub sign-in admits
    // whoever can push to the content repository unless GRAFT_STUDIO_EDITORS
    // narrows it, so the store's credentials answer that question.
    const access = studioMod.editorAccessFromEnv();
    // `direct` is a request from a local process on a loopback bind: no caller
    // identity, and the first owner needs no setup code. Everything else is
    // treated as on a network bind.
    const buildStudio = (direct: boolean): FetchHandler =>
      studioMod.createStudioHandler({
        db: branch.db,
        // Accounts, media, agent tokens and deploy hooks belong to the project.
        workspaceDb: control.db,
        agentTokens: true,
        collections: config.collections,
        contentDir: config.contentDir,
        projectRoot: config.projectDir,
        mdxTrust: config.mdxTrust,
        defaultBranch: writeBranch,
        maxBodyBytes,
        // Saves land in git on GitHub when GRAFT_GITHUB_REPO is set: the only
        // way a hosted Studio on a read-only filesystem can save at all.
        ...(store ? { store } : {}),
        ...(access
          ? {
              editors: {
                ...access,
                ...(repository
                  ? { permissionOf: (login: string) => repository.permissionOf(login) }
                  : {}),
                // People also sign in with Studio accounts, kept in the project's
                // own database (not a branch's): the first visit creates the owner.
                accounts: { db: control.db, setupWithoutCode: direct },
                trustedProxyHops,
              },
            }
          : {}),
        // Attributes writes when there is no caller identity, which only a
        // direct local request has. Approval decisions need a signed-in person.
        decider: { kind: "agent", id: "studio-serve" },
        uiBasePath: "/studio",
        authenticate: direct ? undefined : authenticateCallers,
        onContentChange,
      });
    studioHandler = loopback
      ? byLocality(buildStudio(true), buildStudio(false))
      : buildStudio(false);
    if (access) {
      const { countAccounts } = await import("@usegraft/db");
      if ((await countAccounts(control.db)) === 0) {
        studioSetup = loopback ? {} : { code: studioMod.setupCode(access.secret) };
      }
    }
  }

  const server = createServer(
    createNodeListener(
      createServeRouter({
        fn: fnHandler,
        mcp: mcpHandler,
        content: contentHandler,
        health,
        studio: studioHandler,
        protectedResourceMetadata: protectedResource
          ? {
              paths: protectedResource.metadataPaths,
              handler: createProtectedResourceMetadataHandler(protectedResource),
            }
          : undefined,
      }),
      { allowedHosts: allowedHostsFor(host), maxBodyBytes },
    ),
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : requestedPort;

  return {
    port,
    host,
    branch: branchName,
    protectedResourceMetadataUrl: protectedResource?.metadataUrl,
    ...(studioSetup ? { studioSetup } : {}),
    close: async () => {
      stopMirror();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await branch.close();
      await control.close();
    },
  };
}

/**
 * The revalidate URL as the banner prints it: origin and path only, because a
 * query string or userinfo can carry a token. startServe already refused a URL
 * that does not parse.
 */
function revalidateTarget(raw: string): string {
  const url = new URL(raw.trim());
  return `${url.origin}${url.pathname}`;
}

/** `graft serve` — start and block until SIGINT/SIGTERM, then shut down cleanly. */
export async function serveCommand(options: ServeCommandOptions): Promise<void> {
  const running = await startServe(options);
  const base = `http://${running.host}:${running.port}`;
  const studioOn = options.studio === true || process.env.GRAFT_STUDIO === "1";
  console.log(
    [
      `graft serve — branch "${running.branch}"`,
      `  functions  POST ${base}/api/fn/<name>`,
      `  mcp        POST ${base}/api/mcp`,
      `  documents  GET  ${base}/api/content/v1/documents`,
      `  search     GET  ${base}/api/content/v1/search`,
      `  health     GET  ${base}/healthz`,
      ...(running.protectedResourceMetadataUrl
        ? [`  sign-in    GET  ${running.protectedResourceMetadataUrl}`]
        : []),
      ...(studioOn
        ? [
            `  studio     GET  ${base}/studio`,
            `  openapi    GET  ${base}/api/studio/v1/openapi.json`,
          ]
        : []),
      ...(running.studioSetup
        ? [
            running.studioSetup.code
              ? `  Studio has no accounts yet. Open /studio and create the owner with setup code ${running.studioSetup.code}.`
              : "  Studio has no accounts yet. Open /studio to create the owner account.",
          ]
        : []),
      ...(process.env.GRAFT_REVALIDATE_URL?.trim()
        ? [
            `  refresh    POST ${revalidateTarget(process.env.GRAFT_REVALIDATE_URL)} after each write`,
          ]
        : []),
    ].join("\n"),
  );
  await new Promise<void>((resolve) => {
    const stop = (): void => resolve();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await running.close();
}
