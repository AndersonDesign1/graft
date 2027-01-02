<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/auth

**Use the sign-in you already have to decide who can change your content.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/auth) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Why you'd want it

- **Keep your login provider.** It works with any OpenID Connect provider, and with a [Better Auth](https://www.better-auth.com) instance in your own app.
- **Signing in grants reading, and nothing more.** To write, a person or an agent needs a permission you gave them.
- **A bad token is an error.** Graft refuses an expired or forged token, and never treats it as a signed-out visitor.

## Install

```bash
npm i @usegraft/auth
```

## Find out who is calling

```ts
// lib/actor.ts
import { createActorResolver } from "@usegraft/auth";

export const actor = createActorResolver({
  issuers: [
    {
      issuer: "https://your-tenant.auth0.com/",
      audience: "https://api.example.com", // only tokens made for this app
    },
  ],
});
```

Pass `actor` to `createFunctionsHandler` or `createGraftMcpHandler`. Permissions come from the token's `scope` claim. If your app runs Better Auth, use `betterAuthIssuer({ url: "https://example.com" })` as the issuer.

## Protect a function

```ts
import { requireScopes } from "@usegraft/auth";
import { defineFunction, listRecords } from "@usegraft/core";
import { submissions } from "./collections";

export const recentSubmissions = defineFunction({
  name: "recentSubmissions",
  kind: "query",
  access: requireScopes("submissions:read"),
  input: {},
  handler: (ctx) => listRecords(ctx, submissions, { limit: 20 }),
});
```

Keep `access` on every function that returns private data. A query without it is open to anyone.

If you run `graft serve`, you don't need `lib/actor.ts`. Set `GRAFT_TRUSTED_ISSUERS` and `GRAFT_TRUSTED_AUDIENCE` instead, as the [auth guide](https://graft.page/docs/auth#connect-your-identity-provider) shows.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. Add this one when your app takes form submissions or serves agents. A site that only shows content doesn't need it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/auth/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
