# Deploying graft.page (examples/docs-site) to Cloudflare

Vercel stays the default and is unchanged. Setting `DEPLOY_TARGET=cloudflare`
at build time switches `astro.config.mjs` to the Cloudflare build: static
pages, plus one small Worker. There is no database, no D1, no KV and no
binding other than the static assets. `wrangler.jsonc` and `cloudflare/` are
ignored by Vercel.

## What the Cloudflare build serves

| Feature                                                                                                    | How                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Landing, /why, /security, all /docs pages, /og/\*.png, llms.txt, llms-full.txt, /docs/<slug>.md, /start.md | Static assets                                                                                                                                                                        |
| `/docs` -> `/docs/what-is-graft`                                                                           | 308 from `_redirects`                                                                                                                                                                |
| Docs search dialog                                                                                         | [Pagefind](https://pagefind.app) index in `dist/pagefind`, queried in the browser (`src/lib/pagefind-search.ts`). Results are shaped by the same `toSearchResults` as `/api/search`. |
| Public docs MCP (`POST /mcp`)                                                                              | The Worker (`cloudflare/worker.ts`)                                                                                                                                                  |
| `Accept: text/markdown` on `/docs/<slug>`                                                                  | The Worker serves the `.md` twin, `Vary: Accept` on both                                                                                                                             |

`/api/search` itself does not exist on Cloudflare. Nothing on the site calls
it in that build.

### How /mcp works without SQLite

The real handler reads `.graft/index.db` through `node:sqlite`, which Workers
don't have. So during the build, `cloudflare/mcp-snapshot.ts` (a prerendered
route, injected only in the Cloudflare build) runs the real docs MCP handler
in Node and records its answers: `initialize`, `tools/list`, resources,
`list_collections`, `list_content`, `get_content` for every document,
`list_packages` for every filter combination, and `explain_error` for every
code. The build hook moves that JSON to `cloudflare/.generated/` (gitignored,
not a public asset). wrangler bundles it into the Worker.

At runtime the Worker replays those answers. It computes only
`search_content` itself, over the recorded documents. The query syntax is the
same (words, `"phrases"`, `-exclusions`, `or`) and the response shape is the
same (`branch`, `chain`, `query`, `hits[]` with snippet and rank). Ranking is
a simple weighted match (slug over frontmatter over body), not SQLite's
BM25, so result order can differ slightly from Vercel. The same six tools are
published: `list_collections`, `list_content`, `get_content`,
`search_content`, `explain_error`, `list_packages`.

Content only changes on deploy, so a snapshot taken at build time is always
current. Worker size is about 0.6 MB gzipped.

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
`graft compile`, and the packages the site imports), then the site.
`DEPLOY_TARGET` is passed inline because turbo's strict env mode would drop it
if the site were built through turbo.

`wrangler` is a dev dependency of this site, so `npx wrangler` runs the version
in the lockfile. Keep it there: another workspace package installs wrangler too,
and without this entry `npx` takes that copy as installed, finds no command for
it here and fails the deploy with `wrangler: not found`.

**Build variables:** `NODE_VERSION` = `22` (the newest Node 22: Astro 7.5
needs 22.23.4 or later, above the packages' 22.16 floor) and `PNPM_VERSION` =
`12.4.2`.

**Runtime variables, secrets, bindings:** none.

## Custom domain

Worker > Settings > Domains & Routes > Add > Custom domain: `graft.page`,
plus `www.graft.page` with a redirect rule `www` -> apex (the site's
canonical origin is the apex). The zone must be on Cloudflare DNS.

## The `landing-live` branch

`landing-live` only adds static pages (/agents, /start, /studio) and a
`studio-demo` step in the `build` script; it does not touch
`astro.config.mjs` or the search dialog. It already carries this Cloudflare
setup, so pushes to it make a Preview build, and the same build works after it
merges: the `docs-site^...` turbo step already builds `@usegraft/studio`, which
`studio-demo` needs. The Studio demo is static files in `dist/studio-demo`, so
it needs no Worker route.

## Local check

```sh
pnpm turbo run build --filter='docs-site^...'
cd examples/docs-site
DEPLOY_TARGET=cloudflare pnpm build
npx wrangler dev          # http://localhost:8787
curl -s localhost:8787/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Note: `pnpm build` rewrites the committed `.graft/index.db`; discard that
change unless the content changed.
