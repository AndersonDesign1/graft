/**
 * MCP over HTTP — the remote agent surface.
 *
 * `createGraftMcpHandler` wraps the same server `createGraftMcp` builds in the
 * MCP Streamable HTTP transport as a stateless Web-standard handler
 * (`Request → Response`): a fresh server + transport per request, no state
 * between calls, so the exact same handler runs in a Next.js route, a
 * self-host container, Vercel Fluid, or a Worker. This is what makes Graft
 * reachable by agents that cannot spawn a stdio process — eve agents,
 * hosted agents, anything remote.
 *
 * Writes go through the same validate → write MDX → compile pipeline, so the
 * process serving this handler must see a writable content tree (dev server or
 * self-host). Reads only need the files + database.
 */
import {
  bodyLimit,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_MCP_BODY_BYTES,
  GraftError,
  readBodyText,
} from "@usegraft/core/contracts";
import type { FunctionActor } from "@usegraft/core";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  bearerChallenge,
  defineProtectedResource,
  isTokenForAnotherResource,
  type ProtectedResource,
  type ProtectedResourceOptions,
} from "./protected-resource";
import { createDocsMcp, createGraftMcp, type DocsMcpOptions, type GraftMcpOptions } from "./server";

export interface GraftMcpHandlerOptions extends GraftMcpOptions {
  /**
   * Resolve the caller — the same @usegraft/core/auth `createActorResolver` seam the
   * functions handler uses. A resolver that throws (TOKEN_INVALID) rejects the
   * request with 401; per-tool authorization lands with function introspection.
   */
  actor?: (request: Request) => FunctionActor | Promise<FunctionActor>;
  /**
   * Serve callers who did not authenticate.
   *
   * Off by default, and deliberately phrased as an opt-*in* to insecurity: this
   * handler is built to be embedded in a Next.js route, a self-host container,
   * Vercel Fluid, or a Worker, and the previous `requireActor` flag defaulted to
   * off — so forgetting it silently published write_content, put_asset,
   * delete_content and decide_approval to anyone who found the URL.
   *
   * Constructing a handler with neither `actor` nor `allowAnonymous: true`
   * throws, so a deployer who forgets gets a startup failure with a fix line
   * rather than an open endpoint.
   */
  allowAnonymous?: boolean;
  /**
   * The largest request body this endpoint reads, in bytes. Defaults to 32 MiB
   * (`DEFAULT_MAX_MCP_BODY_BYTES`), which fits a 24 MB file sent to `put_asset`
   * as base64. A larger body gets a 413 without being read.
   */
  maxBodyBytes?: number;
  /**
   * Let MCP clients find where to sign in (the MCP authorization spec). Every
   * 401 then names the metadata document in `WWW-Authenticate`, and a token
   * from one of `authorizationServers` must name `resource` in its `aud`.
   * Serve the document with `createProtectedResourceMetadataHandler` at each
   * of `defineProtectedResource(...).metadataPaths`.
   *
   * Leave it out and nothing changes: callers still connect with a token.
   */
  protectedResource?: ProtectedResourceOptions | ProtectedResource;
}

/** Options for the public docs endpoint, which reads no uploads. */
export interface DocsMcpHandlerOptions extends DocsMcpOptions {
  /** The largest request body this endpoint reads. Defaults to 1 MiB. */
  maxBodyBytes?: number;
}

export type GraftMcpHandler = (request: Request) => Promise<Response>;

function jsonRpcError(
  status: number,
  code: number,
  message: string,
  headers?: Record<string, string>,
) {
  return Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers });
}

/**
 * The JSON-RPC message in the body, read under `limit`, or the error response
 * to send instead. The transport would otherwise read the body itself with no
 * limit, so the parsed message is handed to it as `parsedBody`.
 */
async function readMessage(
  request: Request,
  limit: number,
): Promise<{ parsedBody: unknown } | Response> {
  let text: string;
  try {
    text = await readBodyText(request, limit);
  } catch (error) {
    if (!(error instanceof GraftError)) throw error;
    return jsonRpcError(413, -32600, `${error.message} ${error.fix ?? ""}`.trim());
  }
  try {
    return { parsedBody: JSON.parse(text) };
  } catch {
    return jsonRpcError(400, -32700, "Parse error: the request body is not valid JSON.");
  }
}

export function createGraftMcpHandler(options: GraftMcpHandlerOptions): GraftMcpHandler {
  const {
    actor: resolveActor,
    allowAnonymous,
    maxBodyBytes,
    protectedResource: protectedResourceOptions,
    ...serverOptions
  } = options;
  const limit = bodyLimit(maxBodyBytes, DEFAULT_MAX_MCP_BODY_BYTES);
  // Validated here, so a bad URL stops the server instead of every sign-in.
  const protectedResource =
    protectedResourceOptions === undefined
      ? undefined
      : "metadataUrl" in protectedResourceOptions
        ? protectedResourceOptions
        : defineProtectedResource(protectedResourceOptions);
  /** 401, naming the metadata document when there is one. */
  const unauthorized = (message: string, error?: "invalid_token"): Response =>
    jsonRpcError(
      401,
      -32001,
      message,
      protectedResource
        ? { "www-authenticate": bearerChallenge(protectedResource, error) }
        : undefined,
    );

  // Fail at construction, not per request: an endpoint that cannot authenticate
  // anyone should never come up at all, and a startup crash is the one signal a
  // deployer cannot miss. (`graft serve` and `graft studio` warn on an insecure
  // bind; a library embedding got no signal whatsoever.)
  if (resolveActor === undefined && allowAnonymous !== true) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message:
        "createGraftMcpHandler was given no way to authenticate callers, and this endpoint serves content writes, asset uploads and approval decisions.",
      fix: "Pass `actor`: the @usegraft/core/auth `createActorResolver` seam, the same one the functions route uses. For a local dev server with no auth at all, pass `allowAnonymous: true` explicitly; never do that on anything reachable from a network.",
    });
  }

  // Elicited approvals were documented as "a remote or public mount must never
  // set it" and enforced nowhere, which cubic pointed out on the pull request.
  // A documented caution is the wrong shape for this one, because getting it
  // wrong inverts the gate rather than weakening it: elicitation asks the
  // *client*, and the client on an HTTP mount is the calling agent, while
  // `decider` is configured server-side. So a remote caller answers its own
  // destructive call and the approval is recorded as the operator's decision —
  // self-approval with the audit trail naming someone else. The whole point of
  // `requested_by_id <> decided_by` living in the UPDATE's WHERE is that this
  // cannot happen, and routing the question to the requester's own client walks
  // around it.
  //
  // Elicitation is for a stdio server whose operator is sitting at the machine.
  // That is `createGraftMcp`, which still accepts it.
  if (serverOptions.approvalElicitation !== undefined) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message:
        "createGraftMcpHandler cannot use `approvalElicitation`: over HTTP the client being asked to approve is the agent that made the call.",
      fix: "Drop `approvalElicitation` from this handler. Approvals over HTTP go through the out-of-band path: the call returns DESTRUCTIVE_OP_REQUIRES_APPROVAL with an id, a human runs `graft approve <id>`, and the caller retries with it. Elicitation is for a stdio server (`createGraftMcp` / `graft mcp --elicit-approvals`) whose operator is at the machine.",
    });
  }

  return async (request: Request): Promise<Response> => {
    // Stateless mode is POST-only: no sessions, so no SSE stream to GET and no
    // session to DELETE. Clients treat the 405 as "server-initiated messages
    // not supported" and carry on.
    if (request.method !== "POST") {
      return jsonRpcError(405, -32000, "Method not allowed: this server is stateless (POST only)", {
        allow: "POST",
      });
    }

    let actor: FunctionActor | undefined;
    if (resolveActor) {
      try {
        const resolved = await resolveActor(request);
        // A resolver written in plain JavaScript can omit the list; that holds
        // no scopes, it does not hold them all.
        actor = { ...resolved, scopes: resolved.scopes ?? [] };
      } catch (err) {
        // A bad credential is an error to fix, never a downgrade to anonymous.
        const message =
          err instanceof GraftError ? `${err.message} ${err.fix ?? ""}`.trim() : "Unauthorized";
        return unauthorized(message, "invalid_token");
      }
      if (allowAnonymous !== true && actor.kind === "anonymous") {
        return unauthorized(
          protectedResource
            ? "This MCP endpoint needs a token. Sign in with the authorization server named in the metadata document this response's WWW-Authenticate header points to, or send `Authorization: Bearer <token>` with one an admin made in Studio, under Developer, Agents."
            : "This MCP endpoint needs a token. Send `Authorization: Bearer <token>` with one an admin made in Studio, under Developer, Agents, or one from an issuer this deployment trusts.",
        );
      }
      // RFC 8707: a token from this endpoint's own authorization server must
      // have been minted for this endpoint. Checked here as well as by the
      // resolver's audience, so a resolver built without one still fails closed.
      if (protectedResource && isTokenForAnotherResource(protectedResource, request)) {
        return unauthorized(
          `The bearer token was not issued for this MCP endpoint: its audience does not include ${protectedResource.resource}. Ask the authorization server for a token with resource=${protectedResource.resource}, which MCP clients do when they sign in through the metadata document.`,
          "invalid_token",
        );
      }
    }

    // Read only once the caller is known, so an unauthenticated request is
    // refused without its body being read at all.
    const message = await readMessage(request, limit);
    if (message instanceof Response) return message;

    // The caller already authenticated to this endpoint — forward their bearer
    // as run_function's default identity so agents never re-send the token as a
    // tool argument (an explicit `authorization` argument still overrides). The
    // resolver must also reach the inner server: it runs again on run_function's
    // synthetic request, the same seam as the functions route.
    const server = createGraftMcp({
      ...serverOptions,
      actor: resolveActor,
      // Tools that need to know WHO is calling (rather than forward a
      // credential) read this. It is the same identity the check above just
      // verified, so a tool can never be told a different one.
      ...(actor === undefined ? {} : { connectionActor: actor }),
      defaultAuthorization:
        request.headers.get("authorization") ?? serverOptions.defaultAuthorization,
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request, message);
    } finally {
      // JSON mode returns complete bodies, so closing after handleRequest
      // resolves cannot cut a response short.
      void server.close().catch(() => undefined);
    }
  };
}

/**
 * A public documentation MCP endpoint, over the same stateless transport.
 *
 * Deliberately has no `actor` and no `allowAnonymous`. The full handler refuses
 * to start without one of them because it serves writes, uploads and approval
 * decisions; this one serves documentation, so there is nothing to authenticate
 * and nothing to accidentally leave open. That is the point of it being a
 * separate function: the closed endpoint gains no new way to be opened.
 *
 * Mount it at `/mcp` on the docs domain, which is where clients look —
 * Mintlify generates one there for every site it hosts, and Cloudflare runs a
 * documentation server separately from its authenticated API server.
 */
export function createDocsMcpHandler(options: DocsMcpHandlerOptions): GraftMcpHandler {
  const { maxBodyBytes, ...docsOptions } = options;
  const limit = bodyLimit(maxBodyBytes, DEFAULT_MAX_BODY_BYTES);
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonRpcError(405, -32000, "Method not allowed: this server is stateless (POST only)", {
        allow: "POST",
      });
    }

    const message = await readMessage(request, limit);
    if (message instanceof Response) return message;

    const server = createDocsMcp(docsOptions);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request, message);
    } finally {
      void server.close().catch(() => undefined);
    }
  };
}
