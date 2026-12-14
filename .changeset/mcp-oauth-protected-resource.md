---
"@usegraft/mcp": minor
"@usegraft/auth": minor
"@usegraft/cli": minor
---

MCP clients can sign in to a hosted MCP endpoint through your identity provider, instead of someone pasting a token into their settings.

Graft now acts as an OAuth resource server, as the MCP authorization spec describes. Your OpenID Connect provider stays the authorization server. Set the endpoint's public URL next to the issuers you already trust:

```sh
GRAFT_TRUSTED_ISSUERS=https://your-tenant.auth0.com/
GRAFT_MCP_PUBLIC_URL=https://cms.example.com/api/mcp
```

With it set, `graft serve`:

- serves OAuth protected resource metadata at `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-protected-resource`, naming the issuers as authorization servers and `content:write` as the scope to ask for;
- answers every `401` from `/api/mcp` with `WWW-Authenticate: Bearer resource_metadata="..."`, plus `error="invalid_token"` when the token sent was refused;
- accepts a token from those issuers only if its `aud` includes the MCP URL or a `GRAFT_TRUSTED_AUDIENCE` value. With no audience set, the MCP URL is the only one, so the audience is never left unchecked.

A bad URL, or the URL without any issuer, stops `graft serve` with `INPUT_VALIDATION_FAILED`. Unset, nothing changes.

Embedded handlers get the same through `createGraftMcpHandler({ protectedResource })`, `defineProtectedResource` and `createProtectedResourceMetadataHandler` from `@usegraft/mcp`. The handler refuses a token from those authorization servers whose `aud` names neither the endpoint nor one of `protectedResource.audiences`, even when the actor resolver checks no audience. Audiences are compared exactly. `trustedIssuersFrom` in `@usegraft/auth` takes a `resource` that it always accepts as an audience.
