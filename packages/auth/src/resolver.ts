/**
 * createActorResolver — the seam createFunctionsHandler (and the MCP HTTP
 * handler) plug into to answer "who is calling?".
 *
 * Resolution order for `Authorization: Bearer <token>`:
 *   1. dev tokens — exact-match static tokens for local/self-host development
 *   2. `tokens` — a lookup the deployment owns, such as tokens an admin made
 *      in Studio and stored hashed in the database
 *   3. trusted-issuer JWT verification (see oidc.ts)
 * No Authorization header (or a non-Bearer scheme) → anonymous. A bearer token
 * that fails verification is TOKEN_INVALID (401) — a bad credential is an
 * error to fix, never a silent downgrade to anonymous.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { GraftError } from "@usegraft/contracts";
import type { FunctionActor } from "@usegraft/core";
import { createOidcVerifier, type TrustedIssuer } from "./oidc";

export interface ActorResolverOptions {
  /** OIDC issuers whose JWTs this deployment accepts. */
  issuers?: readonly TrustedIssuer[];
  /**
   * Static bearer tokens → actors, for development and self-host bootstrap.
   * Keep these out of production: no expiry, no scoping ceremony, one shared
   * secret. Every actor lists its scopes; `OPERATOR_SCOPES` is the full set.
   * Example: `{ [process.env.DEV_TOKEN!]: { kind: "human", id: "owner", scopes: [...OPERATOR_SCOPES] } }`.
   */
  devTokens?: Record<string, FunctionActor>;
  /**
   * Tokens issued and stored by the deployment itself. Return the actor for a
   * live token, or null to let the next step judge it (a JWT, say).
   */
  tokens?: (token: string) => Promise<FunctionActor | null>;
}

export type ActorResolver = (request: Request) => Promise<FunctionActor>;

const ANONYMOUS: FunctionActor = { kind: "anonymous", scopes: [] };

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Compare two secrets in constant time, whatever their lengths. */
export function secretsMatch(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

export function createActorResolver(options: ActorResolverOptions = {}): ActorResolver {
  // An unset env var must never become a valid credential.
  const devTokens = Object.entries(options.devTokens ?? {}).filter(([token]) => token !== "");
  const verifyJwt = options.issuers?.length ? createOidcVerifier(options.issuers) : undefined;

  return async (request: Request): Promise<FunctionActor> => {
    const header = request.headers.get("authorization");
    if (!header) return ANONYMOUS;
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) return ANONYMOUS; // some other auth scheme — not ours to judge
    const token = match[1].trim();

    // Every entry is compared, so the time taken doesn't say which one matched.
    let dev: FunctionActor | undefined;
    for (const [expected, actor] of devTokens) {
      if (secretsMatch(token, expected)) dev = actor;
    }
    if (dev) return dev;

    const issued = options.tokens ? await options.tokens(token) : null;
    if (issued) return issued;

    if (verifyJwt) return verifyJwt(token);

    // A token was sent but nothing is configured to accept one.
    throw new GraftError({
      code: "TOKEN_INVALID",
      message: options.tokens
        ? "This bearer token isn't one this deployment issued, or it was revoked."
        : "A bearer token was sent, but this deployment has no trusted issuers configured.",
      fix: options.tokens
        ? "Use a token that is still live: an admin makes and revokes them in Studio, under Developer, Agents. A revoked token stays revoked; make a new one."
        : "Configure `issuers` (or a dev token) in createActorResolver, or call without an Authorization header if anonymous access is intended.",
    });
  };
}
