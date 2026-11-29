# Deploying graft.page (examples/docs-site) to Cloudflare

Vercel stays the default and is unchanged. Setting `DEPLOY_TARGET=cloudflare`
at build time switches `astro.config.mjs` to a **fully static build** for
Cloudflare: no adapter, no server, no Worker code. `wrangler.jsonc` is
ignored by Vercel.

## What works and what doesn't on Cloudflare

| Feature                                                                                                    | Cloudflare static build                             |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Landing, /why, /security, all /docs pages, /og/\*.png, llms.txt, llms-full.txt, /docs/<slug>.md, /start.md | Works (static files)                                |
| `/docs` -> `/docs/what-is-graft`                                                                           | Works (308 from `_redirects`)                       |
| Docs search (`/api/search`)                                                                                | **Off** (404). The search dialog will find nothing. |
| Public docs MCP (`/mcp`)                                                                                   | **Off** (404)                                       |
| `Accept: text/markdown` on `/docs/<slug>`                                                                  | **Off**. The `.md` twins still work by URL.         |

Why: `/api/search` and `/mcp` read the compiled SQLite index
(`.graft/index.db`) with `node:sqlite` and `node:fs`. The Workers runtime has
neither, even with `nodejs_compat`. Porting them is not a config change.

Options for search and MCP (decision needed):

1. **Ship static now** (this branch): docs and landing back online, search and
   MCP off until one of the options below lands.
2. **D1 or Turso adapter later**: load the compiled index into Cloudflare D1
   (SQLite-compatible, FTS5 supported) or Turso/libSQL at build time and give
   `@usegraft/db` a remote reader. Needs a new reader in `@usegraft/db` and
   the Cloudflare adapter for the two routes. Medium-sized change.
3. **Client-side search**: fumadocs' static (Orama) search exported at build
   time would bring search back without any server. MCP would stay off.
4. **Keep graft.page on Vercel** (once the team is unpaused) and only move
   the other sites.

## Dashboard setup (Workers & Pages > Create > Import a repository)

| Setting                              | Value                                                                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository                           | `AndersonDesign1/graft`                                                                                                                                       |
| Production branch                    | `main` (or `cloudflare-migration` until merged)                                                                                                               |
| Root directory                       | `examples/docs-site`                                                                                                                                          |
| Build command                        | `cd ../.. && pnpm install --frozen-lockfile && pnpm turbo run build --filter='docs-site^...' && cd examples/docs-site && DEPLOY_TARGET=cloudflare pnpm build` |
| Deploy command                       | `npx wrangler deploy`                                                                                                                                         |
| Non-production branch deploy command | `npx wrangler versions upload`                                                                                                                                |
| Worker name                          | `graft-page` (must match `name` in `wrangler.jsonc`)                                                                                                          |

The build command builds the workspace packages first (the CLI that runs
`graft compile`, and the packages the site imports), then the site itself.
`DEPLOY_TARGET` is passed inline because turbo's strict env mode would drop it
if the site were built through turbo.

**Build variables:** `NODE_VERSION` = `22.16` (the site needs Node >= 22.16
for `node:sqlite` at build time) and `PNPM_VERSION` = `12.4.2`.

**Runtime variables:** none. The static build has no server.

**KV / other bindings:** none. Nothing here uses Workers KV.

Cloudflare Pages works too (same build command, output directory
`examples/docs-site/dist`, `_redirects` is honoured), but Workers is
Cloudflare's recommended path for new projects.

## Custom domain

Worker > Settings > Domains & Routes > Add > Custom domain: `graft.page`,
plus `www.graft.page` with a redirect rule `www` -> apex (the site's
canonical origin is the apex). The zone must be on Cloudflare DNS.

## The `landing-live` branch

`landing-live` only adds static pages (/agents, /start, /studio) and a
`studio-demo` step in the `build` script; it does not touch
`astro.config.mjs`. After it merges, the same Cloudflare build works: the
`docs-site^...` turbo step already builds `@usegraft/studio`, which the new
`studio-demo` script needs.

## Local check

```sh
pnpm turbo run build --filter='docs-site^...'
cd examples/docs-site
DEPLOY_TARGET=cloudflare pnpm build
npx wrangler dev   # serves ./dist on http://localhost:8787
```

Note: `pnpm build` rewrites the committed `.graft/index.db`; discard that
change unless the content changed.
