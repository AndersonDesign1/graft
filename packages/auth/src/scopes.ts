/**
 * requireScopes — an access rule for defineFunction that honors the scopes a
 * trusted issuer put on the actor's token.
 *
 *   access: requireScopes("submissions:read")
 *
 * Strict: anonymous actors are denied, and an empty scope list holds nothing.
 * A trusted-issuer token with no scope claim holds only the read scopes, so it
 * does not pass a gate that asks for more. Mint tokens with a `scope` claim for
 * gated functions. With no arguments it degrades to "any non-anonymous actor".
 */
import type { FunctionActor } from "@usegraft/core";

/**
 * What a trusted-issuer token holds when it carries no scope claim: reading,
 * and nothing else. Add a `scope` claim at the provider to grant more.
 */
export const READ_SCOPES: readonly string[] = Object.freeze(["content:read", "studio:read"]);

/**
 * What the operator's own dev token (`GRAFT_DEV_TOKEN`) holds: everything an
 * operator does, content scopes and the Studio admin set included.
 */
export const OPERATOR_SCOPES: readonly string[] = Object.freeze([
  "content:read",
  "content:write",
  "content:publish",
  "studio:read",
  "studio:write",
  "studio:publish",
  "approvals:decide",
  "studio:people",
  "studio:settings",
]);

export function requireScopes(
  ...required: readonly string[]
): (ctx: { actor: FunctionActor }) => boolean {
  return ({ actor }) => {
    if (actor.kind === "anonymous") return false;
    const held = actor.scopes;
    return required.every((scope) => held.includes(scope));
  };
}
