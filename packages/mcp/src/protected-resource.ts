/**
 * The resource-server half of the MCP authorization spec, for the HTTP
 * endpoint: what lets an MCP client find out where to sign in, instead of
 * someone pasting a token into its config.
 *
 * - An OAuth 2.0 Protected Resource Metadata document (RFC 9728) names the
 *   endpoint's canonical URL (`resource`), the authorization servers whose
 *   tokens it accepts, and the scopes worth asking for.
 * - Every 401 carries `WWW-Authenticate: Bearer resource_metadata="<url>"`, so
 *   a client that was refused knows where that document is.
 * - A token from one of those authorization servers is accepted only if its
 *   `aud` names this endpoint (RFC 8707). A token minted for another API is
 *   refused, whatever the actor resolver was configured to check.
 *
 * Graft is never the authorization server here. The project's OpenID Connect
 * provider signs people in and mints the tokens; this module only describes the
 * endpoint and checks that a verified token was meant for it.
 */
import { GraftError, type ErrorCode } from "@usegraft/core/contracts";
import { decodeJwt } from "jose";
import { z } from "zod";

export interface ProtectedResourceOptions {
  /**
   * The MCP endpoint's public URL, as clients connect to it: the resource
   * identifier tokens must name in `aud`, e.g. "https://cms.example.com/api/mcp".
   * https, or http on a loopback host for local testing.
   */
  resource: string;
  /**
   * Issuer URLs of the authorization servers whose tokens this endpoint
   * accepts, exactly as they appear in `iss`. At least one.
   */
  authorizationServers: readonly string[];
  /** Scopes a client should ask for. Defaults to `["content:write"]`. */
  scopesSupported?: readonly string[];
  /**
   * Other `aud` values a token from those authorization servers may carry
   * instead of `resource`, such as the API audience tokens were minted for
   * before sign-in was turned on. Each is compared exactly.
   */
  audiences?: readonly string[];
  /** A name for the endpoint that a client may show when asking for consent. */
  resourceName?: string;
}

/** RFC 9728 section 2, the fields Graft publishes. */
export interface ProtectedResourceMetadata {
  resource: string;
  authorization_servers: string[];
  scopes_supported?: string[];
  bearer_methods_supported: ["header"];
  resource_name?: string;
}

/** Validated options, with everything a router and the MCP handler need. */
export interface ProtectedResource {
  /** The canonical resource identifier: lowercase scheme and host, no trailing slash. */
  readonly resource: string;
  readonly authorizationServers: readonly string[];
  readonly scopesSupported: readonly string[];
  /** The `aud` values a token may name: `resource`, then `audiences`. */
  readonly acceptedAudiences: readonly string[];
  /** Where the metadata document is, for `resource_metadata` in a 401. */
  readonly metadataUrl: string;
  /**
   * The paths the document is served at: the RFC 9728 location for this
   * resource (the well-known prefix, then the resource's path) and the root
   * one older clients try. One path when the resource has none.
   */
  readonly metadataPaths: readonly string[];
  readonly metadata: ProtectedResourceMetadata;
}

/** Where a setting came from, so a refusal names what to change. */
export interface ProtectedResourceSource {
  /** The code a bad value is refused with. Defaults to CONFIG_INVALID. */
  readonly code?: ErrorCode;
  /** What each option is called where the user set it, such as an env var. */
  readonly names?: Partial<Record<keyof ProtectedResourceOptions, string>>;
}

const WELL_KNOWN = "/.well-known/oauth-protected-resource";
const OPTION_KEYS = [
  "resource",
  "authorizationServers",
  "scopesSupported",
  "audiences",
  "resourceName",
] as const;
const DEFAULT_SCOPES = ["content:write"] as const;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** RFC 6749 section 3.3 scope-token. */
const SCOPE_TOKEN = /^[\x21\x23-\x5B\x5D-\x7E]+$/;

/** https anywhere, http only on this machine. */
function secureUrl(value: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && LOOPBACK.has(url.hostname)) return url;
  return undefined;
}

/** Lowercase scheme and host (URL does that), no trailing slash on the path. */
function canonical(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

const optionsSchema = z.object({
  resource: z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      const url = secureUrl(value);
      if (!url) {
        ctx.addIssue({
          code: "custom",
          message: "must be an https URL (http is accepted only on localhost)",
        });
      } else if (url.hash || value.includes("#")) {
        ctx.addIssue({ code: "custom", message: "must not have a fragment" });
      } else if (url.search) {
        ctx.addIssue({ code: "custom", message: "must not have a query string" });
      } else if (url.username || url.password) {
        ctx.addIssue({ code: "custom", message: "must not carry a user name or password" });
      }
    }),
  authorizationServers: z
    .array(
      z
        .string()
        .trim()
        .refine((value) => secureUrl(value) !== undefined, {
          message: "each must be an https issuer URL (http is accepted only on localhost)",
        }),
    )
    .min(1, { message: "must name at least one authorization server" }),
  scopesSupported: z
    .array(
      z.string().regex(SCOPE_TOKEN, {
        message: "each must be one scope, with no spaces, quotes or backslashes",
      }),
    )
    .optional(),
  audiences: z
    .array(z.string().trim().min(1, { message: "each must be a non-empty audience" }))
    .optional(),
  resourceName: z.string().trim().min(1).max(200).optional(),
});

/**
 * Validate the options once, at the config boundary, and work out the document
 * and where it is served. A bad value stops the server from starting.
 */
export function defineProtectedResource(
  options: ProtectedResourceOptions,
  source: ProtectedResourceSource = {},
): ProtectedResource {
  const parsed = optionsSchema.safeParse(options);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = OPTION_KEYS.find((option) => option === issue?.path[0]) ?? "resource";
    const name = source.names?.[key] ?? `protectedResource.${key}`;
    const value = options[key];
    throw new GraftError({
      code: source.code ?? "CONFIG_INVALID",
      message: `${name} is ${JSON.stringify(value ?? null)}, which ${issue?.message ?? "is not valid"}.`,
      fix:
        key === "authorizationServers"
          ? `Set ${name} to your OpenID Connect provider's issuer URL, the one its tokens carry in \`iss\`. MCP clients sign in there.`
          : key === "resource"
            ? `Set ${name} to the MCP endpoint's public https URL, exactly as clients connect to it, such as https://cms.example.com/api/mcp.`
            : `Fix ${name}, or leave it out to use the default.`,
      details: { option: key, value: value ?? null },
    });
  }
  const {
    resource: raw,
    authorizationServers,
    scopesSupported,
    audiences,
    resourceName,
  } = parsed.data;
  // SAFETY: the schema accepted it, so it parses.
  const url = new URL(raw);
  const resource = canonical(url);
  const scopes = scopesSupported ?? [...DEFAULT_SCOPES];
  const resourcePath = url.pathname.replace(/\/+$/, "");
  const specific = `${WELL_KNOWN}${resourcePath}`;
  const metadataPaths = specific === WELL_KNOWN ? [WELL_KNOWN] : [specific, WELL_KNOWN];
  const metadata: ProtectedResourceMetadata = {
    resource,
    authorization_servers: [...authorizationServers],
    bearer_methods_supported: ["header"],
  };
  if (scopes.length > 0) metadata.scopes_supported = [...scopes];
  if (resourceName) metadata.resource_name = resourceName;
  return {
    resource,
    authorizationServers,
    scopesSupported: scopes,
    acceptedAudiences: [...new Set([resource, ...(audiences ?? [])])],
    metadataUrl: `${url.origin}${specific}`,
    metadataPaths,
    metadata,
  };
}

function resolve(options: ProtectedResourceOptions | ProtectedResource): ProtectedResource {
  return "metadataUrl" in options ? options : defineProtectedResource(options);
}

const CORS = {
  // The document is public and carries no credentials. A client running in a
  // browser cannot read it without this.
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "mcp-protocol-version",
};

/**
 * Serves the metadata document. It answers whatever path it is mounted at, so
 * mount it at every entry of `metadataPaths`.
 */
export function createProtectedResourceMetadataHandler(
  options: ProtectedResourceOptions | ProtectedResource,
): (request: Request) => Promise<Response> {
  const { metadata } = resolve(options);
  const body = JSON.stringify(metadata);
  return async (request) => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return Response.json(
        {
          error: "METHOD_NOT_ALLOWED",
          message: `${request.method} is not served here; this is a read-only metadata document.`,
          fix: "Use GET.",
        },
        { status: 405, headers: { allow: "GET, HEAD, OPTIONS", ...CORS } },
      );
    }
    return new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: { "content-type": "application/json", ...CORS },
    });
  };
}

/**
 * The `WWW-Authenticate` value for a 401. Without an error code it says "this
 * needs a token" (RFC 6750 section 3.1 leaves `error` out when none was sent);
 * with `invalid_token` it says the one sent was refused.
 */
export function bearerChallenge(
  options: ProtectedResourceOptions | ProtectedResource,
  error?: "invalid_token",
): string {
  const { metadataUrl, scopesSupported } = resolve(options);
  const params = [
    ...(error
      ? [
          `error="${error}"`,
          'error_description="The access token is invalid, expired, or not meant for this server"',
        ]
      : []),
    `resource_metadata="${metadataUrl}"`,
    ...(scopesSupported.length > 0 ? [`scope="${scopesSupported.join(" ")}"`] : []),
  ];
  return `Bearer ${params.join(", ")}`;
}

/**
 * Whether the request's bearer is a JWT from one of this resource's
 * authorization servers whose `aud` names neither this resource nor one of its
 * other accepted audiences. Values are compared exactly, as signed: a query
 * string or a path segment can name a different resource. Call it only
 * after the actor resolver verified the token: it reads claims, it does not
 * check the signature.
 *
 * Anything else (no bearer, an opaque token such as one made in Studio, a JWT
 * from an issuer this document does not advertise) is not its to judge, and
 * the resolver's answer stands.
 */
export function isTokenForAnotherResource(
  options: ProtectedResourceOptions | ProtectedResource,
  request: Request,
): boolean {
  const { acceptedAudiences, authorizationServers } = resolve(options);
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return false;
  let claims: { iss?: string; aud?: string | string[] };
  try {
    claims = decodeJwt(match[1].trim());
  } catch {
    return false;
  }
  if (claims.iss === undefined || !authorizationServers.includes(claims.iss)) return false;
  const audiences = typeof claims.aud === "string" ? [claims.aud] : (claims.aud ?? []);
  return !audiences.some((aud) => acceptedAudiences.includes(aud));
}
