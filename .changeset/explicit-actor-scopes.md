---
"@usegraft/core": patch
"@usegraft/auth": patch
"@usegraft/mcp": patch
"@usegraft/studio": patch
"@usegraft/cli": patch
---

**BREAKING:** Every actor now lists its scopes, and no list never means all. A token from a trusted issuer with no scope claim holds the read scopes only, so it can read but is refused writes and mutations until the provider adds a `scope` claim. `FunctionActor.scopes` and `StudioPrincipal.scopes` are required. The dev token of `graft serve` and `graft mcp` holds the operator scopes, exported as `OPERATOR_SCOPES` from `@usegraft/auth` with `READ_SCOPES`.
