# @usegraft/cli

## 1.0.0-beta.14

### Minor Changes

- de84bd0: Run Graft as its own server on any host Nitro 3 builds for: AWS Lambda, AWS Amplify, Bun, Deno, Node.js, Vercel, Netlify, Azure Static Web Apps and Cloudflare. Add the module to `nitro.config.ts`, beside `graft.config.ts`:

  ```ts
  import { graft } from "@usegraft/cli/nitro";
  import { defineConfig } from "nitro/config";

  export default defineConfig({ modules: [graft({ studio: true })] });
  ```

  `nitro build --preset aws-lambda` then builds the routes of `graft serve`, and Studio when `studio` is on. Content must live in the database (`content = { source: "database" }`), and the build stops with a fix when the project or the host cannot be served. See [Deploy with Nitro](https://graft.page/docs/deploy-nitro).

  `list_registry` and `describe_item` now work on a Cloudflare Worker made with `@usegraft/cli/cloudflare`. Before, `list_registry` was empty and `describe_item` found no item, because a bundled server has no registry folder to read.

  `createDb` takes pool settings (`max`, `idle_timeout`) as a second argument, and `createGraftMcpHandler` takes `registryItems`, the registry's items read ahead of time.

### Patch Changes

- 2fe8a9d: Drafts in the database and on GitHub no longer overwrite or drop work nobody saw:

  - A draft started before a `graft push` or another publish is now marked as a conflict. Publishing it asks which version to keep. It used to replace the newer one without a word.
  - Discarding a draft someone saved after you looked is refused, in Studio, over the API and with `discard_drafts`. Send `expected` with the versions you saw. Local Studio checks it too.
  - A publish now indexes the exact draft that went live. A save at the same moment could put its text in the index instead.
  - A proposal that was typed back to the live version is withdrawn, so a later publish no longer marks it published.
  - Publishing part of a GitHub draft branch no longer leaves the published entries looking like unpublished drafts.
  - Two actions on the same documents no longer deadlock, and saving a new entry while its draft is discarded no longer fails.

- 69880a7: Error messages and fixes no longer use em dashes. They use a period, a colon or a comma, so the schema error now reads `Update the frontmatter to satisfy the "posts" schema: publishedAt: …`. Error codes are unchanged; code that matched the exact wording of a message or fix needs the new text.
- 2fe8a9d: Migrations no longer change the same content twice or lose a change made meanwhile:

  - A content migration now leaves a `migrations/<id>.applied` file. Commit it with the rewritten files. A second database, such as a preview, then records the migration without changing the files again. Migrations you already applied get theirs on the next `graft migrate --apply`.
  - When the compile after a content migration fails, the files go back to what they were. They used to stay changed, and the next run changed them again.
  - A data migration locks the rows it updates, so a change your app makes at the same moment is kept.
  - `graft merge` runs data migrations the target got after the branch was created on the branch's rows before it moves them. They used to arrive in the old shape and stay that way. Rows that already have the new shape are left alone, and when a row could be either, the merge stops and `--unclear-rows migrate` or `--unclear-rows keep` decides. In code, that is `mixedShapes` on `runDataMigration`.
  - Every way of applying Graft's own schema migrations waits for the others, so two servers starting on an empty database both start.
  - A content migration takes turns with Studio and a local MCP server, so a save made while the files are rewritten is kept.

- 2fe8a9d: Graft recovers from a failure that used to stick:

  - The functions handler and the MCP server connect again after a failed first connection. Every later request used to fail until the process restarted.
  - `graft compile` works after an earlier run was killed. It used to fail with `table meta already exists` when the process id was the same, as it often is in a container.
  - `graft dev --studio` restarts Studio for a config saved while Studio was starting, and for one that needed a content fix before it compiled.
  - A Neon branch can't get a child while it is being dropped, which used to leave a branch listed whose database was gone. Creating a branch from one that was just dropped says so with `BRANCH_NOT_FOUND`.

- 2fe8a9d: `graft pull`, `graft push` and `graft mirror` keep files, Git and the database in step when someone publishes meanwhile:

  - `graft pull` writes the same version it records. It could record an older one, and the next `graft push` would then undo the newer publish.
  - `graft push` checks references and updates the index in the same step that makes the files live. A file that points at a deleted document is refused, instead of going live and failing afterwards.
  - The mirror commits the version it records, and looks again when it finishes. A publish that landed while another mirror was running used to wait for the next publish.

- Updated dependencies [2fe8a9d]
- Updated dependencies [69880a7]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
- Updated dependencies [de84bd0]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
- Updated dependencies [69880a7]
- Updated dependencies [859aaf9]
- Updated dependencies [2fe8a9d]
  - @usegraft/db@1.0.0-beta.14
  - @usegraft/compiler@1.0.0-beta.14
  - @usegraft/studio@1.0.0-beta.14
  - @usegraft/mcp@1.0.0-beta.14
  - @usegraft/auth@1.0.0-beta.14
  - @usegraft/content-api@1.0.0-beta.14
  - @usegraft/content-migrations@1.0.0-beta.14
  - @usegraft/core@1.0.0-beta.14
  - @usegraft/mdx-safety@1.0.0-beta.14
  - @usegraft/registry@1.0.0-beta.14
  - @usegraft/assets@1.0.0-beta.14
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Minor Changes

- d2ad2d0: Graft runs on a Cloudflare Worker, with Postgres reached through Hyperdrive. `createGraftWorker` from `@usegraft/cli/cloudflare` serves what `graft serve` serves: functions, MCP, the content API, `/healthz` and Studio. Each isolate applies Graft's pending schema migrations on its first request, and a Cron Trigger runs `content.mirror = { mode: "batch" }`. The project's content must live in the database. `deploy/cloudflare` is a template with a Deploy to Cloudflare button that asks only for a Postgres connection string and the Studio secret.

  `@usegraft/db` adds `createHyperdriveDb`, a client with Hyperdrive's options that prepares the queries Drizzle sends unprepared, and `runBundledMigrations`, which applies the shipped migrations from data, for a runtime with no filesystem. `@usegraft/studio`'s `createStudioHandler` takes `readUiFile` to serve its screens from somewhere other than `dist/ui`.

### Patch Changes

- af56d82: **BREAKING:** Studio refuses an approval decision from a request with no signed-in person, instead of recording it under a fixed identity. Sign in to Studio, or run `graft approve`, which trusts whoever holds the database credential.
- af56d82: Text from sites, publishers and documents is printed with control and escape characters replaced, so it cannot rewrite the terminal.
- af56d82: **BREAKING:** `GRAFT_TOKEN` is now sent only to the site `GRAFT_URL` names. With `--remote` and no `GRAFT_URL`, the CLI uses the token saved for the default site.
- af56d82: Static dev tokens are compared in constant time.
- af56d82: `graft serve` and `graft studio` on a loopback address, and the stdio `graft mcp`, still call deploy hooks on `localhost`. Bound anywhere else, they call only hooks at public addresses.
- 59faf2b: **BREAKING:** Every actor now lists its scopes, and no list never means all. A token from a trusted issuer with no scope claim holds the read scopes only, so it can read but is refused writes and mutations until the provider adds a `scope` claim. `FunctionActor.scopes` and `StudioPrincipal.scopes` are required. The dev token of `graft serve` and `graft mcp` holds the operator scopes, exported as `OPERATOR_SCOPES` from `@usegraft/auth` with `READ_SCOPES`.
- af56d82: **BREAKING:** The MCP read tools and document resources now need a read scope (`studio:read`, `content:read`, `content:write` or `content:publish`). `write_content` on a project with no GitHub or database store, where a write goes live at once, needs `content:publish`. `discard_drafts` on database-backed drafts, which are shared, needs `content:publish`. `list_approvals` hides each request's input unless the token holds `approvals:decide`. `graft mcp` now grants its local agent `content:publish`.
- a9f7729: **BREAKING:** The browser build of a Nuxt site reads its collections from `graft.collections.ts`, next to `graft.config.ts`, and fails with a fix if it would include `graft.config.ts`. Move your `defineCollection` calls into `graft.collections.ts`, export `collections`, and import them in `graft.config.ts`. `graft create` writes both files for a Nuxt site. This holds for a config at another path set by `graft.config` in nuxt.config.ts too. `graft dev` reloads the config when `graft.collections.ts` changes.
- deadd65: A primitive's collections are now in the browser. `comments` and `commerce` keep their collections in `graft/<name>.collections.ts`, which holds no functions, and their functions in `graft/<name>.ts`. `graft add`, `graft init`, `graft create` and `graft import-v0` also write `graft/index.collections.ts`, which merges only those collections files. A new Nuxt project's `graft.collections.ts` merges it with the site's own collections, so a client-side read of `comments` works. `graft.config.ts` still merges everything once. A project that already ran `graft add` keeps working on the server; see Owned primitives for moving its collection into the browser.
- af56d82: Studio's wrong-password limit no longer counts a loopback or private address as one visitor, so a reverse proxy in front of `graft serve` does not pause sign-in for everyone. `graft serve` reads `GRAFT_TRUSTED_PROXY_HOPS` and passes it to Studio sign-in, the functions handler and the content API, so each visitor behind your proxies gets their own limit. `@usegraft/contracts` exports `isPrivateAddress`.
- 36b40b5: The Nuxt template renders each body with `<GraftMdx :tree>` from a tree that `prepareMdx` returns. The `@usegraft/mdx-safety` docs now list Next.js and Vue among the renderers of the shared tree.
- aefba3b: `createGraft` takes an optional `mdxTrust` (default `"restricted"`), the value `graft compile` reads from graft.config.ts. The instance gains `prepareMdx`, which uses it unless the call passes `trust`, and in Next.js a `MdxBody` that does the same. In Nuxt, the auto-imported `prepareMdx` reads `mdxTrust` from graft.config.ts. The standalone `prepareMdx` and `MdxBody` are unchanged. New projects from `graft create` export `mdxTrust` and pass it on.
- af56d82: **BREAKING:** `graft serve` and `graft studio` on a loopback address no longer treat a request that carries `Forwarded`, `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto` or `X-Real-IP` as local. Such a request must authenticate as on a network bind, and creating the Studio owner needs the setup code. A reverse proxy on the same host now needs a Studio secret and tokens.
- 2f0e352: A new Next.js, SvelteKit, Astro, React Router or TanStack Start site keeps its collections in `graft.collections.ts`, as a new Nuxt site does, and its pages import them from there. `graft.config.ts` imports that file and merges the primitives, and only the server module that reads the content imports `graft.config.ts`. A SvelteKit, React Router or TanStack Start page no longer pulls the config, and every function, into the browser bundle. The AGENTS.md written into a new site says where the collections are.
- af56d82: **BREAKING:** Trusted issuers now need an audience. With `GRAFT_TRUSTED_ISSUERS` set and no `GRAFT_TRUSTED_AUDIENCE` or `GRAFT_MCP_PUBLIC_URL`, `graft serve` refuses to start. On Nuxt, with `NUXT_GRAFT_TRUSTED_ISSUERS` set and no `NUXT_GRAFT_TRUSTED_AUDIENCE`, the routes refuse to build their resolver. A plain `http://` issuer is refused unless the host is `localhost` or `127.0.0.1`.
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [d2ad2d0]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [3d47947]
- Updated dependencies [59faf2b]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [2be6994]
- Updated dependencies [af56d82]
- Updated dependencies [ac56001]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [deadd65]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [3d47947]
- Updated dependencies [4706d25]
- Updated dependencies [fb32a09]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [36b40b5]
- Updated dependencies [aefba3b]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [3d47947]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [2bea8e0]
- Updated dependencies [3f3ca1d]
- Updated dependencies [af56d82]
  - @usegraft/db@1.0.0-beta.13
  - @usegraft/mcp@1.0.0-beta.13
  - @usegraft/content-api@1.0.0-beta.13
  - @usegraft/core@1.0.0-beta.13
  - @usegraft/studio@1.0.0-beta.13
  - @usegraft/assets@1.0.0-beta.13
  - @usegraft/auth@1.0.0-beta.13
  - @usegraft/compiler@1.0.0-beta.13
  - @usegraft/contracts@1.0.0-beta.13
  - @usegraft/mdx-safety@1.0.0-beta.13
  - @usegraft/registry@1.0.0-beta.13
  - @usegraft/content-migrations@1.0.0-beta.13

## 1.0.0-beta.12

### Minor Changes

- 39a1415: `graft create` with no answers now makes a Next.js blog whose content is files in git, with no database: `--edit online` (or `--database new`) still makes or connects one, but it is no longer the default. A new site's `npm run dev` runs `graft dev --studio`, which serves Studio next to the site and recompiles as you edit, and the SQLite experimental warning no longer prints.
- 0e4abdd: Every framework package now reads one document with `getDocument`, the same
  name `@usegraft/sdk-core` uses. Before, the framework packages called it
  `getContent`, so a reader met two names for one read.

  ```ts
  const page = await graft.getDocument("pages", slug);
  ```

  `getDocument` takes the same arguments and returns the same type `getContent`
  did. In `@usegraft/sdk-next` it is request-deduped: the same collection, slug
  and branch read twice in one server render reads the index once, as
  `getContent` did. The other packages read on every call, as before.

  `getContent` still works. It is now a deprecated alias of `getDocument`, so
  editors strike it through, and it is removed in 1.0. The sites `graft create`
  makes, the READMEs and the docs use `getDocument`.

- e13c210: A schema can declare `field.url()`, `field.email()` and `field.color()`, which hold a checked http or https address, an email address or a hex color as a plain string, with matching inputs in Studio and the format in `describe_schema`.

### Patch Changes

- e13de06: `graft approve` now says how each kind of caller retries: the `approval` argument over MCP, `--approval <id>` on the CLI, or the `x-graft-approval` header over HTTP. It used to name only the header, which an agent over MCP cannot send.
- Updated dependencies [39a1415]
- Updated dependencies [35f9046]
- Updated dependencies [e13c210]
  - @usegraft/db@1.0.0-beta.12
  - @usegraft/mdx-safety@1.0.0-beta.12
  - @usegraft/core@1.0.0-beta.12
  - @usegraft/compiler@1.0.0-beta.12
  - @usegraft/mcp@1.0.0-beta.12
  - @usegraft/studio@1.0.0-beta.12
  - @usegraft/content-api@1.0.0-beta.12
  - @usegraft/content-migrations@1.0.0-beta.12
  - @usegraft/auth@1.0.0-beta.12
  - @usegraft/assets@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12
  - @usegraft/registry@1.0.0-beta.12

## 1.0.0-beta.11

### Minor Changes

- 1cff38d: `graft asset put` and `put_asset` upload videos with a video type and a cache header.

  `contentTypeFor` from `@usegraft/assets` knew images and PDFs only, so an
  `.mp4` or `.webm` went up as `application/octet-stream`, which Safari will not
  play. It now types `.mp4`, `.m4v`, `.webm` and `.mov`.

  Uploads also stored no `Cache-Control`, so a CDN in front of a public bucket
  fell back to its own defaults. `Storage.put` takes `{ cacheControl }`, and the
  new `cacheControlFor` picks `public, max-age=31536000, immutable` for a new key
  and `public, max-age=300` for a replacement (`--overwrite`). The CLI's JSON
  result includes `cacheControl`.

  Signed read links (`url()` without `S3_PUBLIC_URL`, and `presignGet`) now sign
  `response-cache-control=private, max-age=<expiry>`, so a shared cache cannot
  keep serving a private file after its link expires, whatever the stored header
  says.

  Studio's upload route still takes images and PDFs only.

  The `@usegraft/assets` README named the access key variables
  `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`; the code reads `S3_ACCESS_KEY`
  and `S3_SECRET_KEY`.

- b89d1fc: New command: `graft import v0-cms` turns a v0 CMS project into a Graft project. It reads `v0-cms.config.ts` and `.v0-cms/`, writes `graft.config.ts` with a collection for each v0 collection, and writes each entry as MDX in `content/`. It renames entries whose names are not kebab-case slugs and updates references to them, fills in v0 defaults, and escapes Markdown that MDX would read as code. It lists any document that will not compile, and exits with code 1 if there is one. `--dry-run` writes nothing. The v0 files are left in place.
- 7125bf3: Images work with no setup. With no `S3_*` variable set, `graft asset put`, `put_asset` on `graft mcp`, and Studio's Media save files in the site's `public/` folder (`static/` in SvelteKit, or `GRAFT_ASSETS_DIR`), and the site serves them at `/<key>`. Before, all three stopped with `ENV_VAR_MISSING` until a bucket was set up. Set all four `S3_*` variables to use a bucket as before; setting only some of them is still an error.

  On your own machine, Studio's Media now lists and uploads the images and PDFs in that folder without a database. A hosted Studio that saves to GitHub or the database, and a remote MCP server, still need a bucket, because they have no folder that outlives a deploy.

  `graft asset put` also returns the file's `url`, and its `path` when it was saved in the folder. The folder store is `createLocalStorage` and `assetStoreFor` in `@usegraft/assets/local`, kept out of the main entry so that one still runs wherever `fetch` does.

- 4b5d5b8: MCP clients can sign in to a hosted MCP endpoint through your identity provider, instead of someone pasting a token into their settings.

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

### Patch Changes

- 0ae9694: `graft init` in an app that already has a `.gitignore` and a `build` script now adds `.graft/` to the `.gitignore` and puts `graft compile &&` in front of the build. Before, it skipped an existing `.gitignore`, so the index was not ignored, and a plain `next build` shipped the last index it found, leaving out any file that failed the schema. Both changes apply only to the static index, and init lists them.

  A date that fails a schema now says what to write. An unquoted YAML date, which YAML reads as a date rather than text, gets "put it in quotes" with the exact value; a string that is not a timestamp gets an example of one.

  `graft doctor` and `graft studio` no longer say that Studio needs Postgres in a static project. Studio edits files without one; its media library, approvals, branches and accounts need a database.

- Updated dependencies [2637e34]
- Updated dependencies [1cff38d]
- Updated dependencies [0ae9694]
- Updated dependencies [7125bf3]
- Updated dependencies [4b5d5b8]
- Updated dependencies [b89d1fc]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/core@1.0.0-beta.11
  - @usegraft/mcp@1.0.0-beta.11
  - @usegraft/assets@1.0.0-beta.11
  - @usegraft/compiler@1.0.0-beta.11
  - @usegraft/studio@1.0.0-beta.11
  - @usegraft/auth@1.0.0-beta.11
  - @usegraft/mdx-safety@1.0.0-beta.11
  - @usegraft/content-api@1.0.0-beta.11
  - @usegraft/content-migrations@1.0.0-beta.11
  - @usegraft/db@1.0.0-beta.11
  - @usegraft/registry@1.0.0-beta.11

## 1.0.0-beta.10

### Minor Changes

- 392bed7: `graft create --framework astro`, `react-router` and `tanstack-start` make the
  same site the other frameworks get: a home page, a page for each collection
  and each entry, and MDX bodies rendered with the adapter's `MdxContent`. They
  work with every template, on the static index or Postgres, and their `dev`
  script runs the site under `graft dev`. When the content is in files, a saved
  file shows on the next page load. When it is in the database, what Studio
  publishes shows.

  - Astro 7 needs Node.js 22.23.4 or newer, and React Router 8 needs 22.22.
  - The Astro site's `dev` script is `graft dev -- astro dev --ignore-lock`.
    Without `--ignore-lock`, Astro 7 moves its dev server to the background
    when an AI agent runs it, and `graft dev` stops with it.
  - The TanStack Start site reads through server functions, and `npm start`
    serves the build on Node with srvx.

  `--framework` also takes short names, in any case: `nextjs`, `svelte`, `rr`,
  `tanstack` and the rest. An unknown name is refused with every name and short
  name listed, and the question `graft create` asks takes them too. The flag,
  its help, the question and the CLI reference all read one list of frameworks.

- 10f8f67: `graft create --framework nuxt` makes a Nuxt site with `@usegraft/sdk-nuxt`
  set up: a home page, a page for each collection and each entry, server-rendered
  through the module's composables, and MDX bodies compiled by a server route and
  rendered with `<GraftMdx>`. It works with every template, on the static index
  or Postgres.
- 37be385: `graft create --framework sveltekit` makes a SvelteKit 3 site with
  `@usegraft/sdk-sveltekit` set up: a home page, a page for each collection and
  each entry, read in server `load` functions, and MDX bodies prepared on the
  server and rendered with `<MdxContent>`. It works with every template, on the
  static index or Postgres. The site imports through `#lib`, because SvelteKit 3
  removed `$lib`, and a Postgres site declares `DATABASE_URL` in `src/env.ts`,
  because SvelteKit 3 replaced `$env/static/private`. The SvelteKit guide and the
  README now say both.
- 152d293: `graft dev -- <command>` runs your site's dev server alongside it. The server
  starts after the first compile that succeeds, so the index exists when it
  does, and `graft dev` keeps recompiling whenever a content file or
  `graft.config.ts` changes. Ctrl+C stops both, and when the server exits, so
  does `graft dev`, with its exit code.

  ```json
  "scripts": { "dev": "graft dev -- next dev" }
  ```

  Sites from `graft create --framework next`, `nuxt` and `sveltekit` now use it
  in their `dev` script. On a site whose content is in files, saving a content
  file now shows on the next page load; before, it needed `npx graft compile`
  after each edit. A site whose content is in the database shows what Studio
  publishes, as before.

### Patch Changes

- 2ef105b: Every route that reads a request body now stops at a limit and answers `413`
  with the new `PAYLOAD_TOO_LARGE` error. Before, the functions route, MCP,
  Studio and `graft serve`'s Node adapter all buffered whatever arrived, so one
  large unauthenticated POST was held in memory before any check on it ran.

  | Route                                                 | Default limit                                                 |
  | ----------------------------------------------------- | ------------------------------------------------------------- |
  | Functions (`createFunctionsHandler`) and Studio's API | 1 MiB, and 14 MiB for a Studio asset upload (10 MB as base64) |
  | MCP (`createGraftMcpHandler`)                         | 32 MiB, which fits a 24 MB file sent to `put_asset` as base64 |
  | A public docs MCP (`createDocsMcpHandler`)            | 1 MiB                                                         |
  | `graft serve`, before routing                         | 32 MiB                                                        |

  A request that declares a larger `Content-Length` is refused without reading a
  byte, and one that sends no length is cut off as soon as it passes the limit.
  MCP reads the body only after the caller authenticates. A refused function call
  still counts against the caller's rate limit. `run_function` arguments are
  bounded by the MCP limit, not the functions route's, since they arrive inside
  an MCP message.

  Raise or lower a limit with `maxBodyBytes` on the handler:

  ```ts
  createFunctionsHandler({ functions, db, maxBodyBytes: 4 * 1024 * 1024 });
  createGraftMcpHandler({
    contentDir,
    db,
    collections,
    actor,
    maxBodyBytes: 64 * 1024 * 1024,
  });
  createStudioHandler({ /* … */ maxBodyBytes: 4 * 1024 * 1024 });
  ```

  `graft serve` takes `--max-body-bytes` (or `GRAFT_MAX_BODY_BYTES`), which sets
  one limit for the functions route, MCP, Studio and the server itself.

  The functions route and Studio answer with the `PAYLOAD_TOO_LARGE` error; MCP
  answers with a JSON-RPC error, code `-32600`. `graft serve` no longer buffers a
  body before routing: it streams it to the route, cut off at its own 32 MiB
  ceiling, so a function call refused at 1 MiB stops the read there. A limit that
  is not a whole number of bytes (`NaN`, `Infinity`, a negative number) is
  refused with `CONFIG_INVALID` when the handler is built, rather than quietly
  disabling the check.

  `@usegraft/contracts` exports shared body-reading helpers, `readBodyText`,
  `readBodyBytes` and `bodyLimit`, with `DEFAULT_MAX_BODY_BYTES` and
  `DEFAULT_MAX_MCP_BODY_BYTES`. An adapter that reads a body itself can use them
  to enforce the same limit.

- 9157090: Add `@usegraft/sdk-nuxt`, the Nuxt module, for Nuxt 4.6 and newer and Nuxt 5.
  One line in `nuxt.config.ts` wires what the Nuxt guide used to have you write
  by hand:

  ```ts
  export default defineNuxtConfig({
    modules: ["@usegraft/sdk-nuxt"],
    graft: { contentApi: true },
  });
  ```

  Pages get `useGraftContent`, `useGraftList` and `useGraftSearch`, typed from
  your collections. They read on the server for the first paint, the result
  rides the payload into hydration, and a client-side navigation reads the next
  document over HTTP. Server routes get `useGraft()`, the typed read handle over
  the engine `graft.config.ts` names: the static index, or Postgres at
  `NUXT_GRAFT_DATABASE_URL` (falling back to `DATABASE_URL`). `<GraftMdx>` and
  `prepareMdx` render MDX bodies with your Vue components. The `contentApi`,
  `functions` and `mcp` options mount `/api/content/v1`, `/api/fn/:name` and
  `/api/mcp`, and follow `approvalPolicy` and `mdxTrust` from `graft.config.ts`
  with the same 60-a-minute backstop `graft serve` sets. JWT callers are checked
  against `NUXT_GRAFT_TRUSTED_ISSUERS` and, when set,
  `NUXT_GRAFT_TRUSTED_AUDIENCE`. In development, `NUXT_GRAFT_DEV_TOKEN` is
  accepted with the scopes in `NUXT_GRAFT_DEV_SCOPES`, or `content:write` when
  that is unset. A route that needs Postgres on the static engine answers `503`
  with `CONFIG_INVALID` and a fix.

  The server code imports from `nuxt/server`, which Nuxt added in 4.6.0, so one
  build runs on Nitro 2 (Nuxt 4) and Nitro 3 (Nuxt 5). CI builds a real Nuxt
  4.6.3 app and a real Nuxt 5 nightly app, type-checks each against its own
  Nuxt, serves it and drives it in Chromium.

  `graftHandler` in `@usegraft/sdk-nitro` now accepts the portable event
  `nuxt/server`'s `defineEventHandler` passes, whose context holds unknown
  values. Before, that was a type error, though it worked at runtime. A
  `clientAddress` that is not a string is now ignored.

  `list_packages` answers `framework: "nuxt"` with `@usegraft/sdk-nuxt`.

  `createDbIndexReader` in `@usegraft/db` forgets a failed branch lookup, so a
  reader that lives for the whole server process, as the Nuxt module's does,
  recovers on the next read after a database blip instead of failing every read
  until a restart.

  `@usegraft/auth` exports `trustedIssuersFrom`, the one parser for the trusted
  issuer, audience and actor kind settings. `graft serve` and the Nuxt module
  both use it, so the two read those settings by the same rules.

- Updated dependencies [392bed7]
- Updated dependencies [392bed7]
- Updated dependencies [2ef105b]
- Updated dependencies [8416033]
- Updated dependencies [9157090]
- Updated dependencies [08bb519]
- Updated dependencies [152d293]
- Updated dependencies [dba8f18]
- Updated dependencies [81bcc7f]
  - @usegraft/mcp@1.0.0-beta.10
  - @usegraft/mdx-safety@1.0.0-beta.10
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/core@1.0.0-beta.10
  - @usegraft/studio@1.0.0-beta.10
  - @usegraft/db@1.0.0-beta.10
  - @usegraft/auth@1.0.0-beta.10
  - @usegraft/compiler@1.0.0-beta.10
  - @usegraft/content-migrations@1.0.0-beta.10
  - @usegraft/content-api@1.0.0-beta.10
  - @usegraft/registry@1.0.0-beta.10
  - @usegraft/assets@1.0.0-beta.10

## 1.0.0-beta.9

### Minor Changes

- 42213aa: `graft api --paginate --slurp` prints every page as one JSON array once the last one arrives. `graft api -X DELETE` now asks before it sends anything when run on a terminal; with `--no-input`, or with no terminal, it still needs `--yes`. `graft help auth` explains `graft login`, saved tokens, `--remote`, `GRAFT_URL` and `GRAFT_TOKEN`.
- 9a17a95: **BREAKING:** `graft` exits with a code that says what kind of failure it was,
  and refuses a flag the command does not take.

  Before, every failure exited 1, and a flag meant for another command was
  silently ignored: `graft init --apply` succeeded and did nothing, which is how
  a dry run gets mistaken for a real one. Now:

  | Exit code | Meaning                                                                                            |
  | --------- | -------------------------------------------------------------------------------------------------- |
  | 0         | It worked                                                                                          |
  | 1         | It failed; the error says why and what to do                                                       |
  | 2         | The command was called wrong: an unknown command or flag, or a missing argument. Nothing ran       |
  | 3         | A person has to approve the action first (`DESTRUCTIVE_OP_REQUIRES_APPROVAL`)                      |
  | 4         | The credential is missing, wrong, or lacks the access this needs (`UNAUTHORIZED`, `TOKEN_INVALID`) |

  A script that checks for exit code 1 after a usage mistake must check for 2.
  An unknown command no longer prints the whole help on stdout; it prints the
  closest command on stderr:

  ```text
  graft: unknown command "complie".
  Did you mean `graft compile`? Run `graft --help` to list the commands.
  ```

  Every command that prints data now takes `--json`: `init`, `doctor`, `add`,
  `compile`, `check`, `content`, `compilations`, `asset put`, `studio invite`,
  `content import`, `pull`, `push`, `mirror`, `db migrate`, `migrate`,
  `harden`, `approvals`, `approve`, `deny`, `branch`, `branch create`,
  `branch drop`, `merge`, `ci changes` and `ci skip-build`. It prints one JSON
  object on stdout and sends every message to stderr. The object is indented on
  a terminal and on one line when piped, so `graft doctor --json` piped to a
  file is now one line. A command run with `--json` that fails prints one line
  of JSON on stderr: `{"error", "message", "fix", "details"}`, the shape every
  Graft error has. `graft check --json` lists each problem with its code and
  fix.

  Also new:

  - `graft help <command>` and `graft help <topic>` (`exit-codes`, `json`,
    `environment`).
  - `graft commands --json` describes every command, its arguments and flags,
    so an agent can learn the CLI in one call.
  - `graft add` with no item lists the primitives you can add, instead of
    failing with `REGISTRY_ITEM_NOT_FOUND`. `graft db --help`, `graft ci --help`
    and the other families print help for every member.
  - `--no-input` on `graft create` and `graft db claim`, or
    `GRAFT_PROMPT_DISABLED=1` for every command, never asks a question.
  - Color follows `NO_COLOR`, `FORCE_COLOR`, `CLICOLOR`, `CLICOLOR_FORCE` and
    `TERM=dumb`.
  - An unexpected error prints one line instead of a stack trace;
    `GRAFT_DEBUG=1` prints the trace.
  - The CLI turns on Node's compile cache, which makes `graft check` about 8%
    faster on a 48-document project.

  Two error codes are added for these, with entries in the error reference and
  in `explain_error`: `USAGE_INVALID` and `INTERNAL_ERROR`.

- 1a627ef: Read and write content from the terminal. The new commands run the same MCP
  tools an agent calls, in the CLI's own process, so they check the schema,
  compile, and file approvals exactly as the agent's call would. With `--json`,
  each prints exactly what the tool returns.

  | Command                                                    | Tool                                                  |
  | ---------------------------------------------------------- | ----------------------------------------------------- |
  | `graft content list [collection]`                          | `list_collections`, `list_content`                    |
  | `graft content get <collection>/<slug>`                    | `get_content`, printed as the MDX file                |
  | `graft content search <query>`                             | `search_content`                                      |
  | `graft content write <collection>/<slug>`                  | `write_content`, from `--file` or `--data`            |
  | `graft content set <collection> <slug...> --field --value` | `write_content` for each document                     |
  | `graft content delete <collection>/<slug>`                 | `delete_content`                                      |
  | `graft drafts`, `drafts publish`, `drafts discard`         | `list_drafts`, `publish_drafts`, `discard_drafts`     |
  | `graft schema`                                             | `describe_schema`                                     |
  | `graft fn`, `fn describe`, `fn run`                        | `list_functions`, `describe_function`, `run_function` |
  | `graft explain <code>`                                     | `explain_error`                                       |
  | `graft mcp tools`, `graft mcp call <tool>`                 | any tool, by name                                     |

  `graft content get pages/home > home.mdx` and
  `graft content write pages/home --file home.mdx` round-trip a document. A
  delete, or a destructive function, exits 3 and its `fix` names the exact
  command to repeat with `--approval <id>` once a person has approved it.

  **BREAKING:** `graft content` now lists the documents from the content files
  (or from the database, where content is kept there) instead of reading the
  Postgres index. It works on the static engine with no `DATABASE_URL`, and
  `--json` prints `{ branch, collections: [{ collection, documents }] }`.

  `@usegraft/mcp` exports the client the CLI uses: `connectInProcess(server)`
  and `connectClient(transport)` return a `ToolClient` that calls tools by name
  and rejects with the GraftError a tool failed with
  (`toolResultToGraftError`).

- acb4a84: Work with a hosted site from the terminal. `graft login <url>` checks a token
  made in Studio under Developer, Agents, and saves it in
  `~/.config/graft/hosts.json` (mode 600). The token comes from stdin
  (`--with-token`) or a prompt that does not echo, never from an argument.

  ```sh
  printf %s "$TOKEN" | graft login https://cms.example.com --with-token
  graft content list --remote
  graft api entries -f collection=posts --paginate
  ```

  - `--remote` on `graft content`, `graft drafts`, `graft schema`, `graft fn`,
    `graft mcp tools`, `graft mcp call` and `graft approvals` runs the same MCP
    tools on the site's `/api/mcp`. `GRAFT_URL` and `GRAFT_TOKEN` in the
    environment do the same without the flag, and `--local` overrides them.
    Neither is read from `.env`.
  - `graft api <path>` calls any Studio API route with the saved token: `-X`,
    `-f`/`-F` fields, `-H`, `--input`, `--include` and `--paginate`. It reaches
    only the logged-in site, follows no redirects, and needs `--yes` for
    `-X DELETE`.
  - `graft auth status` checks each saved token against its site,
    `graft auth token` prints one for piping, and `graft logout` forgets one.
  - A refused token exits 4 with `TOKEN_INVALID`; an unreachable site is the new
    `REMOTE_UNREACHABLE`. No token can approve an action, so a remote delete
    still exits 3 until a person approves it.

  `@usegraft/mcp` adds `connectRemote({ origin, token })`, a `ToolClient` over
  HTTP to a hosted `/api/mcp`.

- 1deb1a7: `graft` now tells you when a newer Graft is on npm. After a command finishes, it prints the new version, the version you have, and a link to the upgrade guide on stderr. On a beta the notice is yellow, because beta releases often include security fixes. On a stable release it is cyan.

  The CLI asks the registry at most once a day and caches the answer under `~/.cache/graft` (or `XDG_CACHE_HOME`). It never fails a command, and waits at most 1.5 seconds for the registry. The check is off under `CI`, for `graft mcp`, and when `GRAFT_NO_UPDATE_CHECK=1` is set in the environment or the project's `.env`. `NO_COLOR` turns the color off.

- 42213aa: `graft check` and `graft compile` skip the executable-MDX scan for a body they have already scanned. Results are kept under `$XDG_CACHE_HOME/graft/mdx-safety` (by default `~/.cache/graft/mdx-safety`), outside the project, and are keyed on the body and on the version of every package the scanner runs, down its whole dependency tree. A repeat `graft check` on a 50-page site went from about 1.7 s to about 0.3 s.

  `@usegraft/mdx-safety` adds `scanMdx`, the `MdxScanCache` interface, `mdxScanVersion`, `mdxScanPackages` and `scanVersionOf`, and the compiler's `validateDocuments`, `compile` and `compileStatic` take an optional `mdxScanCache`. Studio saves and MCP writes do not pass one, so they scan every body every time.

### Patch Changes

- 42213aa: Static projects no longer load the Postgres code. `@usegraft/db/static` is a new entry with the SQLite content index, the content diff, the search query check and branch scopes, and no drizzle-orm or Postgres driver behind it. Core, the compiler and the MCP server load the rest of `@usegraft/db` only inside the functions that talk to Postgres. On a 50-page static site, `graft content get` went from about 950 ms to about 480 ms. Everything in `@usegraft/db/static` is still exported from `@usegraft/db`.
- Updated dependencies [9a17a95]
- Updated dependencies [1a627ef]
- Updated dependencies [42213aa]
- Updated dependencies [acb4a84]
- Updated dependencies [42213aa]
- Updated dependencies [1deb1a7]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9
  - @usegraft/mcp@1.0.0-beta.9
  - @usegraft/db@1.0.0-beta.9
  - @usegraft/core@1.0.0-beta.9
  - @usegraft/compiler@1.0.0-beta.9
  - @usegraft/mdx-safety@1.0.0-beta.9
  - @usegraft/registry@1.0.0-beta.9
  - @usegraft/auth@1.0.0-beta.9
  - @usegraft/content-api@1.0.0-beta.9
  - @usegraft/content-migrations@1.0.0-beta.9
  - @usegraft/studio@1.0.0-beta.9
  - @usegraft/assets@1.0.0-beta.9

## 1.0.0-beta.8

### Minor Changes

- f1ed5d2: `graft studio` starts without a database. Until now it stopped with
  `ENV_VAR_MISSING: DATABASE_URL is not set`, so a static project (`export const
index = "static"`) could not use Studio at all, and a Postgres project could
  not open it to fix a typo without a running database.

  Without `DATABASE_URL` you can find, edit, create, delete and commit content as
  before. In a static project each save also updates `.graft/index.db`, and
  Developer, Health compares the files with it; a static project never uses a
  database even when one is set, as with `graft mcp`. The views whose data lives
  in Postgres (approvals, the compile history, branches, people, agents, the
  media library, site settings) say they need a database and how to add one,
  and their API routes answer `NEEDS_DATABASE` (HTTP 503) with the same steps.

  For `createStudioHandler`, `db` is now optional, and `staticIndexPath` points a
  Studio at the static index:

  ```ts
  createStudioHandler({
    collections,
    contentDir,
    staticIndexPath: ".graft/index.db",
  });
  ```

  `GET /workspace` reports `database` and `index` (`"postgres"`, `"static"` or
  `"none"`), and `GET /tree` reports which index its states are measured
  against.

  Sign-in is unchanged. A `graft studio` on `127.0.0.1` asks nobody to sign in,
  with or without a database. Studio accounts and their sessions are kept in
  Postgres, so they still need one, and `graft serve --studio` still requires
  `DATABASE_URL`.

### Patch Changes

- b56d6b1: **BREAKING:** `graft compile` now stops on a `field.reference({ to })` that
  names a document that doesn't exist, with `CONTENT_REFERENCE_NOT_FOUND`.
  Until now a reference was checked only by `graft check`, so a product whose
  category had been deleted compiled, and the site found the gap at render
  time. A project that compiled with a broken reference fails now. Run
  `graft check` to list every one, then fix them or create the missing
  documents.

  The error names each file, field and missing slug in `details.references`:

  ```txt
  Error CONTENT_REFERENCE_NOT_FOUND: 1 reference(s) name a document that doesn't exist: products/wool-hat.mdx "category" points at categories/hats.
  ```

  Both content sources make the check, because both go through
  `validateDocuments`. In a database-sourced project, a publish refuses a draft
  whose reference isn't live, and refuses to publish the deletion (or a new
  slug) of a document that live documents still point at. Publish them together,
  changed to point elsewhere.

  A local Studio checks the same way: a save of an entry whose reference isn't
  in the index is refused, and so is deleting an entry other entries point at,
  before its file is removed. `checkRemoval` in `@usegraft/compiler` is that
  second check, and `compileDocuments` makes the first.

  `validateDocuments` takes a new `references` option. `"files"` checks targets
  among the files given, which is right for a whole tree, and `readDocs` uses it
  by default. A set of `collection/slug` keys also counts those as existing, for
  a caller checking part of a larger whole. Without the option, references are
  not checked. `liveDocuments` in `@usegraft/db` lists a branch's live
  documents for that set.

- 70321c7: **BREAKING:** frontmatter is read as YAML or JSON only. gray-matter runs a `---js` frontmatter block through `eval`, so a contributor's Studio save, an agent's `write_content`, or a pull request built by `graft compile` could run code on the machine reading it. Every read now goes through `readFrontmatter` from the new `@usegraft/mdx-safety/frontmatter` entry, which refuses any other language with `INPUT_VALIDATION_FAILED` before parsing, whatever `mdxTrust` is. A lint rule stops gray-matter being imported anywhere else.

  **BREAKING:** `POST /api/studio/v1/changes/commit` and `POST /api/studio/v1/compilations/:id/revert` need `studio:publish`. They asked for `studio:write`, so a contributor could commit to the checkout, or roll it back, around the check Studio's Commit button makes.

  Also fixed:

  - `graft studio` with `GRAFT_DEV_TOKEN` gives the operator every admin scope, as its documentation says. Since contributors were stopped from committing locally, the token's missing `studio:publish` stopped the operator committing too.
  - Without a database, a media upload or delete is refused before the bucket is touched. Both used to change the bucket, then answer `NEEDS_DATABASE`.

- c9868b0: `tools/list` no longer fails with "Cannot read properties of undefined (reading 'push')" when the MCP SDK resolves an older zod than Graft's. The SDK takes any zod from 3.25 on, so a project whose own dependencies bring zod 4.2 to 4.4 handed the SDK a converter that crashed on Graft's schemas. Calling a tool by name still worked, but standard clients list tools first, so none of them could connect. The listing is now converted with the zod that built the schemas, and is otherwise the SDK's own, field for field.

  `serverInfo` reports the Graft release instead of `0.0.0`.

  Token messages speak to whoever holds the token. A revoked or unknown Studio token is told to get a live one from Developer, Agents, not to configure `createActorResolver`. A token missing a scope is told which access level carries it. An anonymous caller is told where tokens come from.

  `graft serve` beyond loopback no longer warns that MCP will refuse every caller: tokens made in Studio always work. It now says how callers get in.

  On `graft studio`, the Agents page no longer shows an MCP endpoint on this computer, which answered 404. It shows `npx graft mcp` for an agent on this machine, and `/api/mcp` wherever `graft serve` runs.

- 9d26068: Studio no longer loops silently when opened over plain http on an address other than localhost. The session cookie is `Secure` there, so the browser dropped it and sign-in landed back on the form with no message. Studio now says sign-in needs https, or localhost, instead of showing a form that can't work, and an invite link stays unused until it can sign someone in.

  `graft doctor` and `setup_status` no longer make a missing `GRAFT_STUDIO_SECRET` the next step: it only matters once the site is online. That check now has its own id, `studio-secret`. With nothing else to do, doctor says the project is ready to work on and that the `!` lines are for going online. Once the secret is set, creating the owner account is still the next step.

  `graft --help` lists `graft studio setup-code` and `graft studio invite`.

- 9571702: Studio's Publish button no longer says "Publish" for a moment before it says Commit or Submit for review. It now reads what it does from the workspace, which answers at once, instead of guessing until the drafts load.

  A collection's search, filters and sort are kept in the address, so a reload, the back button or a shared link shows the same rows. Its count, and Home's, no longer include entries deleted in a draft: they stay listed as Deleted until the deletion is published.

  Home's recent activity folds a run of the same person changing the same entries into one row ("Kyrus, 3 times"). Health and Settings read the content again after every save, publish, discard or delete, so their counts are never from before the last change. Studio has a favicon, so browsers stop asking the server for `/favicon.ico`.

  An agent's `publish_drafts` that commits to the production branch on GitHub now calls the site's deploy hooks under `graft serve`, as a database publish does. `createGraftMcp` takes an `onPublished` callback for this. A hook that fails never fails the publish.

- Updated dependencies [b56d6b1]
- Updated dependencies [d854102]
- Updated dependencies [ef9af08]
- Updated dependencies [48e07b9]
- Updated dependencies [70321c7]
- Updated dependencies [d016963]
- Updated dependencies [8a5c753]
- Updated dependencies [5553879]
- Updated dependencies [c9868b0]
- Updated dependencies [41c371f]
- Updated dependencies [36472f3]
- Updated dependencies [e61014f]
- Updated dependencies [de7e5d6]
- Updated dependencies [d06bbc3]
- Updated dependencies [9d26068]
- Updated dependencies [d854102]
- Updated dependencies [118a339]
- Updated dependencies [0263253]
- Updated dependencies [ef9af08]
- Updated dependencies [9571702]
- Updated dependencies [41c371f]
- Updated dependencies [db2d4b6]
- Updated dependencies [6161f0e]
- Updated dependencies [22c6e47]
- Updated dependencies [f1ed5d2]
  - @usegraft/compiler@1.0.0-beta.8
  - @usegraft/db@1.0.0-beta.8
  - @usegraft/mcp@1.0.0-beta.8
  - @usegraft/studio@1.0.0-beta.8
  - @usegraft/mdx-safety@1.0.0-beta.8
  - @usegraft/content-migrations@1.0.0-beta.8
  - @usegraft/auth@1.0.0-beta.8
  - @usegraft/content-api@1.0.0-beta.8
  - @usegraft/core@1.0.0-beta.8
  - @usegraft/assets@1.0.0-beta.8
  - @usegraft/contracts@1.0.0-beta.8
  - @usegraft/registry@1.0.0-beta.8

## 1.0.0-beta.7

### Minor Changes

- c997e35: Content can now live in your Postgres database instead of in git. Add
  `export const content = { source: "database" }` to `graft.config.ts` and run
  `graft content import` to load your files once.

  Studio and agents then save drafts to the database, and publishing puts a
  change on the live site straight away, with no rebuild and no GitHub setup. A
  hosted Studio needs only `DATABASE_URL`. Every publish is checked exactly as
  `graft compile` checks a file (the schema, slug uniqueness and MDX safety), and
  a draft that would fail compile never goes live. `graft compile` reads the
  published versions, never the files.

  There is one draft per document, shared by everyone who edits it. Two people
  or an agent saving the same document from the same version can't overwrite
  each other: the second save gets `CONTENT_CONFLICT`. Someone without publish
  rights submits for review instead, and the request closes once everything in
  it is live.

  Git stays the default and works as before. A project uses one source or the
  other, never both. Reverting to a commit, `graft merge` and content migrations
  work on files, so in a database-sourced project they refuse with the new
  `CONTENT_SOURCE_MISMATCH`.

  `graft db migrate` adds three tables (`content_revisions`, `content_heads`,
  `content_reviews`), and `graft harden` grants the runtime role access to them.

  For code that reads review requests from a content store: `ReviewRequest` now
  has an `id`, and its `number` and `url` are optional, since a review in the
  database is not a pull request. The `review` that MCP `list_drafts` and
  `publish_drafts` return follows the same shape.

- 95ecc3e: A new site in one command, and a checklist that says what to do next.

  - `npm create graft` (the new `create-graft` package) runs `graft create`: it
    asks what kind of site (blog, docs, shop, portfolio or blank), how people
    will edit it (online in Studio, or as files in git) and which database to
    use, then writes the site with a Next.js app, installs it, migrates, loads
    the example content and compiles. Every question has a flag, and `--yes`
    takes the defaults, so an agent can run it with no prompts.
  - `--database new` makes a free Postgres with no account. It lasts 72 hours
    unless claimed: `graft db claim` prints the link, waits for the claim, and
    saves the new connection string to `.env`. Any Postgres 13 or newer works
    instead.
  - `graft doctor` and the MCP tool `setup_status` check the database and its
    version, the schema, a database waiting to be claimed, content, the index
    and Studio sign-in, and end with the one thing to do next.
  - A new site gets an `AGENTS.md`, and the docs serve a setup guide for agents
    at `/start.md`.

- a761a13: Moving content between the database, your files and git.

  - `graft pull` writes what is published into your files, and `graft push`
    publishes the files you changed. Graft remembers what each file was pulled
    at (`.graft/sync.json`), so a pull never overwrites your changes, and a push
    is refused with `CONTENT_CONFLICT` if someone published that document since.
    `--force` settles a conflict either way.
  - `graft dev` tells you when someone publishes, so you know your files are
    behind. Agents get the same answer from the new MCP tool `sync_status`.
  - `content.mirror` copies what is published into GitHub: in batches from
    `graft serve` (`mode: "batch"`, every `everyMinutes`), or after every publish
    (`mode: "each"`). `graft mirror` does one run. A batch is one commit, or one
    pull request merged straight away when the branch allows it. A pull request
    that waits on checks or a review stays the only one: later runs add to it
    until it merges.
  - `graft check` runs every check a publish makes on the files, with no
    database, and now also finds references to documents that don't exist.
  - `graft ci changes`, `graft ci skip-build` and `graft ci init` keep CI cheap
    on content-only changes. `skip-build` compares with the previous deploy, and
    builds when it can't tell which that was.

  For git-sourced projects hosted on GitHub, some publishes now open a pull
  request even for an editor: deletions and renames, and changes over 200 lines.
  Studio says why. Change the rule with `content.review` (`deletes`,
  `collections`, `overLines`), or turn it off with `review: false`.

  `graft db migrate` adds the `content_mirror` table.

- 2d97fda: Studio accounts: people sign in to a hosted Studio with an email and a password.

  - The first visit creates the owner account. On a server anyone can reach,
    it asks for a setup code first, which `graft serve` prints when it starts
    and `graft studio setup-code` prints from the site's settings.
  - Admins invite people from Settings, People: an email and a role make a link
    to pass on. The same list changes roles, makes a link to set a new password,
    and removes access, which signs that person out at once.
  - Account sessions live in the database, so signing out, removing someone or
    changing their role takes effect on their next request. Changing your
    password signs out your other browsers. Five wrong passwords in a row lock
    an account for 15 minutes.
  - Admins get the new `studio:people` scope. GitHub sign-in and
    `graft studio invite` links work as before.
  - New tables `studio_users`, `studio_sessions` and `studio_invites`: run
    `graft db migrate`, and `graft harden <role>` again if you use a runtime role.

- b086a62: Studio gets a media library, agent tokens, and the site's settings with deploy
  hooks.

  - **Media.** A Media page lists the files in the asset store that Studio
    uploaded or an entry uses. Upload, search, write alt text, see which entries
    use a file, and delete one nothing uses. Image fields have Choose…, and a gallery's Add image, which pick from the same library and take the file's alt text when the field has none. New routes under `/api/studio/v1/assets`.
  - **Agents.** Admins make a token per agent under Developer, Agents, with
    Read, Write drafts or Publish access. The token is shown once and only its
    hash is stored. `graft serve` accepts it on `/api/mcp`, the Studio API and
    functions, and revoking it takes effect on the next request. No token can
    decide approvals. `@usegraft/auth`'s resolver gains a `tokens` option for
    this.
  - **Site and deploy hooks.** Settings has the site's name and address, and
    deploy hooks: URLs called with a `POST` after every publish of
    database-sourced content, with an optional bearer secret. Each hook shows
    what it answered last, and Send a test calls it now. A failing hook never
    undoes a publish. `@usegraft/compiler` exports `fireDeployHooks`.
  - New scope `studio:settings`, held by admins.
  - A Studio route that needs a table the database doesn't have answers
    `MIGRATION_REQUIRED` (503) with the fix, instead of failing the request.

  Run `graft db migrate` (migration 0013 adds `assets`, `agent_tokens`,
  `site_settings` and `deploy_hooks`). Run `graft harden <role>` again if you
  use a runtime role.

### Patch Changes

- Updated dependencies [c997e35]
- Updated dependencies [95ecc3e]
- Updated dependencies [a761a13]
- Updated dependencies [2d97fda]
- Updated dependencies [21b232a]
- Updated dependencies [fe7d03b]
- Updated dependencies [e8b55ac]
- Updated dependencies [b086a62]
- Updated dependencies [d6aec19]
- Updated dependencies [132107f]
- Updated dependencies [b146045]
- Updated dependencies [cafd545]
  - @usegraft/db@1.0.0-beta.7
  - @usegraft/compiler@1.0.0-beta.7
  - @usegraft/mcp@1.0.0-beta.7
  - @usegraft/studio@1.0.0-beta.7
  - @usegraft/contracts@1.0.0-beta.7
  - @usegraft/auth@1.0.0-beta.7
  - @usegraft/content-api@1.0.0-beta.7
  - @usegraft/core@1.0.0-beta.7
  - @usegraft/content-migrations@1.0.0-beta.7
  - @usegraft/mdx-safety@1.0.0-beta.7
  - @usegraft/registry@1.0.0-beta.7
  - @usegraft/assets@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- 2386e74: One loopback list decides every "https unless loopback" question: `@usegraft/compiler` exports `LOOPBACK_HOSTS` and `isLoopbackHost`, and the revalidate webhook, Studio's `Secure` session cookie and `graft studio invite` all use them, so the invite check and the cookie can never disagree about a host. Paths under a regular file now read as absent instead of failing with `ENOTDIR`, and deleting a document that is already gone succeeds.
- 2386e74: `graft studio invite` refuses a plain `http://` address unless it is `localhost`, `127.0.0.1` or `[::1]`. The link carries a sign-in token, so plain http sent it unencrypted, and the session cookie is `Secure` off loopback, so the sign-in failed anyway. The usage message for a missing email now lists `--name` and `--days` too.
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
- Updated dependencies [2386e74]
  - @usegraft/compiler@1.0.0-beta.6
  - @usegraft/core@1.0.0-beta.6
  - @usegraft/contracts@1.0.0-beta.6
  - @usegraft/studio@1.0.0-beta.6
  - @usegraft/mcp@1.0.0-beta.6
  - @usegraft/auth@1.0.0-beta.6
  - @usegraft/content-migrations@1.0.0-beta.6
  - @usegraft/content-api@1.0.0-beta.6
  - @usegraft/db@1.0.0-beta.6
  - @usegraft/mdx-safety@1.0.0-beta.6
  - @usegraft/registry@1.0.0-beta.6
  - @usegraft/assets@1.0.0-beta.6

## 1.0.0-beta.5

### Minor Changes

- ab7cca3: **Breaking:** `graft serve --studio` no longer serves `GET` and `PUT /api/studio/v1/document`. Use `GET` and `PUT /api/studio/v1/entry`, which read and save the same files and carry a version for conflict detection. See Upgrading.
- ab7cca3: MCP writes through the content store. On a `graft serve` that writes to GitHub (`GRAFT_GITHUB_REPO` set), `write_content` and `delete_content` commit to the connection's own draft branch instead of the read-only files, and three tools appear: `list_drafts`, `publish_drafts` (a pull request, or a commit to the production branch with the new `content:publish` scope) and `discard_drafts`. Agents and Studio editors share one draft model.
- ab7cca3: Studio has an editor API on top of the content store. `GET /api/studio/v1/entries` returns a page of a collection searched, filtered, sorted and faceted on the server, from a listing that re-parses only files whose size or mtime changed, so a catalog of thousands stays fast. `GET/PUT/POST/DELETE /api/studio/v1/entry` and `POST /api/studio/v1/entry/duplicate` read, save, create (slug from the title), delete and copy entries; a save that sends the version it read as `baseVersion` is refused with `CONTENT_CONFLICT` when that version is stale (a save without one is unconditional). `/api/studio/v1/drafts`, `/drafts/diff`, `/drafts/publish` and `/drafts/discard` list unpublished changes, diff them, publish them and throw them away: a commit in your checkout locally (you push it yourself), a commit on the production branch or a pull request on GitHub. `GET /api/studio/v1/workspace` says where saves land and what Publish does for the caller. `graft serve --studio` writes through GitHub when `GRAFT_GITHUB_REPO` is set along with a credential (`GRAFT_GITHUB_TOKEN`, or a GitHub App). Locally, every save, create, delete and discard compiles, then calls `onContentChange` when one is configured and the content changed, so the app refreshes the way it does for the old routes; a failed refresh comes back as `refresh: { ok: false }` and Studio warns.
- ab7cca3: A hosted Studio now has sign-in. Set `GRAFT_STUDIO_SECRET` and people sign in with GitHub (`GRAFT_GITHUB_CLIENT_ID` and `GRAFT_GITHUB_CLIENT_SECRET`) or with an invite link from `graft studio invite <email> --role editor`, into a signed, HTTP-only session cookie. `GRAFT_STUDIO_EDITORS` lists who may sign in with GitHub and with which role; without it, anyone with write access to the content repository can. An invite link signs its holder in with the role it was made with, whether or not they are on that list. Roles map to scopes: `viewer`, `contributor` (drafts, publishing opens a pull request), `editor` (adds the new `studio:publish` scope) and `admin` (adds `approvals:decide`). Bearer tokens keep working beside sessions.

### Patch Changes

- ab7cca3: `graft serve` passes every `Set-Cookie` header through. Its Node adapter copied response headers one value per name, so a response setting two cookies arrived with one, and a hosted Studio's sign-in lost the session cookie.
- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
- Updated dependencies [3b396c0]
- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
  - @usegraft/compiler@1.0.0-beta.5
  - @usegraft/contracts@1.0.0-beta.5
  - @usegraft/mcp@1.0.0-beta.5
  - @usegraft/core@1.0.0-beta.5
  - @usegraft/studio@1.0.0-beta.5
  - @usegraft/auth@1.0.0-beta.5
  - @usegraft/content-api@1.0.0-beta.5
  - @usegraft/content-migrations@1.0.0-beta.5
  - @usegraft/db@1.0.0-beta.5
  - @usegraft/mdx-safety@1.0.0-beta.5
  - @usegraft/registry@1.0.0-beta.5
  - @usegraft/assets@1.0.0-beta.5

## 1.0.0-beta.4

### Minor Changes

- 4831a77: Graft now tells your app when content changes, so its cache refreshes without
  a manual call.

  Before this, an agent's `write_content` or a Studio save updated the index and
  returned the ChangeSet to the caller. The app kept serving its cached pages
  until someone called its revalidate route by hand.

  **Webhook.** Set `GRAFT_REVALIDATE_URL` and `GRAFT_WEBHOOK_SECRET` where
  `graft serve`, `graft studio`, `graft mcp`, `graft merge` or `graft migrate`
  runs. After each local write that changes the index, Graft POSTs
  `{ branch, gitSha, changes }` with `Authorization: Bearer <secret>`, the body
  the documented revalidate route already reads. The URL must use https, except
  on loopback (`localhost`, `127.0.0.1`, `[::1]`), and redirects are refused. A URL without a secret stops the
  command before it connects to anything. `graft compile` does not call the
  route, because a deploy compiles before the new version is live. A write to a
  GitHub-backed store is a draft and calls nothing: the app refreshes when a
  publish reaches the production branch and the host rebuilds.

  **Hook.** `createGraftMcp`, `createGraftMcpHandler`, `createStudioApiHandler`
  and `createStudioHandler` take `onContentChange(event)`. An app that mounts the
  MCP endpoint itself refreshes in-process:

  ```ts
  createGraftMcpHandler({
    // …
    onContentChange: ({ branch, changes }) => {
      revalidateContent(branch, changes);
    },
  });
  ```

  `@usegraft/compiler` exports the pieces: `notifyContentChange`,
  `createRevalidateWebhook`, `revalidateWebhookFromEnv` and the
  `ContentChangeEvent` / `ContentChangeListener` types.

  **A failed refresh never fails the write.** The write already landed. The
  server logs the new `REVALIDATE_FAILED` error, `write_content` and
  `delete_content` return `refresh: { ok: false, error, message, fix }`, and
  Studio shows a warning toast. Writes that change nothing do not call the
  listener.

  Also fixed: saving a document with an empty body a second time appended a
  newline to the file, so it projected as a change. `composeDocument` now leaves
  a body-less document byte-identical.

### Patch Changes

- Updated dependencies [4831a77]
  - @usegraft/compiler@1.0.0-beta.4
  - @usegraft/contracts@1.0.0-beta.4
  - @usegraft/mcp@1.0.0-beta.4
  - @usegraft/studio@1.0.0-beta.4
  - @usegraft/auth@1.0.0-beta.4
  - @usegraft/content-api@1.0.0-beta.4
  - @usegraft/content-migrations@1.0.0-beta.4
  - @usegraft/core@1.0.0-beta.4
  - @usegraft/db@1.0.0-beta.4
  - @usegraft/mdx-safety@1.0.0-beta.4
  - @usegraft/registry@1.0.0-beta.4
  - @usegraft/assets@1.0.0-beta.4

## 1.0.0-beta.3

### Minor Changes

- 56c0957: `graft asset put` refuses a key that already holds a file, like `put_asset`.

  The MCP `put_asset` tool has refused a taken key with `ASSET_EXISTS` unless the
  caller passed `overwrite: true`. The CLI did not check: it replaced whatever was
  stored under the key. The store keeps no version history, so the old file was
  gone, and every page pointing at the key showed the new one.

  The CLI now checks first and fails with the same `ASSET_EXISTS` error. Pass
  `--overwrite` to replace the file on purpose.

  Both also make the upload itself conditional. `Storage.put` from
  `@usegraft/assets` takes `{ ifAbsent: true }`, which sends
  `If-None-Match: *`, and throws `AssetKeyTakenError` when the store answers 412. So the store refuses a key that a concurrent upload took between the check
  and the write, or that a credential allowed to upload but not read cannot see.
  A store that ignores the header writes as before, behind the existence check.

  **Breaking:** a script that re-uploads to the same key now fails until it adds
  `--overwrite` or picks a new key.

- f92b97c: Add `graft compile --json`. It prints one JSON object on stdout and nothing
  else: `{ "branch", "gitSha", "changes" }`, where `changes` is the compile's
  ChangeSet. The summary line and any other log output go to stderr. It works on
  the static and Postgres engines.

  Until now the only ways to get a ChangeSet were an agent's `write_content`
  result or calling `compile()` from `@usegraft/compiler`. The new output is the
  body a revalidate route reads, so a deploy script can pipe it on:

  ```sh
  graft compile --json | curl --fail-with-body -X POST -H "Authorization: Bearer $GRAFT_WEBHOOK_SECRET" -H "content-type: application/json" --data-binary @- https://example.com/api/revalidate
  ```

  `--fail-with-body` makes curl exit non-zero on an error response while still
  printing its message and fix. It needs curl 7.76.0 or newer. On an older curl,
  use `--fail`, which fails the same way but drops the body.

  postgres-js prints server notices with `console.log`, so while a `--json`
  compile runs, `console.log` is routed to stderr. Nothing a dependency logs can
  corrupt the JSON.

- 56c0957: `graft serve` can check the token audience and record trusted callers as people.

  `GRAFT_TRUSTED_ISSUERS` built each issuer with only its URL. The token audience
  was never checked, so a token the provider minted for another of your apps was
  accepted, and every caller was recorded in the audit log as an agent.

  Two variables now apply to every listed issuer:

  - `GRAFT_TRUSTED_AUDIENCE`: the accepted `aud` values, comma-separated. When
    issuers are set without it, `graft serve` prints a warning at startup.
  - `GRAFT_TRUSTED_ACTOR_KIND`: `agent` (the default) or `human`. Any other value
    stops the server from starting with `INPUT_VALIDATION_FAILED`, before it opens
    a database connection.

### Patch Changes

- 56c0957: `graft <command> --help` prints that command's usage and exits 0.

  Before, `--help` or `-h` after a command name failed with
  `unknown option "--help"`. Every command now has its own usage block: the
  usage line, what it does, and only the flags it reads. Help is answered before
  the other arguments are parsed, so `graft merge --into --help` still prints the
  merge usage. An unknown command with `--help` still reports the unknown command.

- 56c0957: Concurrent `graft migrate --apply` runs apply each migration once.

  The ledger was read before a run and written after it, so two runs started
  together both saw a migration as pending and both applied it. The second then
  failed on the ledger's unique index, after its content rewrite and data updates
  had already run.

  `@usegraft/db` exports `withMigrationLock(db, branchId, work)`. It holds a
  transaction-scoped Postgres advisory lock for the branch while `work` runs.
  `graft migrate --apply` reads the ledger only once it holds the lock, so a
  second run waits for the first, then skips what the first applied.
  `graft merge --apply` takes the same lock on both branches, in a fixed order:
  it writes the target's ledger, and reads the source's, so no migration can land
  on the source while its rows move.

  The lock is transaction-scoped so it works behind a transaction-mode pooler
  such as Neon's PgBouncer. A crashed run drops its connection, which ends the
  transaction and frees the lock. There is no stale claim to clear.

  The lock's transaction pings every 10 seconds while the run works, so an
  idle-in-transaction timeout longer than that does not end it early. It needs a
  pool of at least two connections, one for the lock and one for the work, and
  refuses a smaller pool up front instead of waiting on itself.

- Updated dependencies [56c0957]
- Updated dependencies [f92b97c]
- Updated dependencies [56c0957]
- Updated dependencies [f92b97c]
- Updated dependencies [f92b97c]
  - @usegraft/mcp@1.0.0-beta.3
  - @usegraft/assets@1.0.0-beta.3
  - @usegraft/db@1.0.0-beta.3
  - @usegraft/studio@1.0.0-beta.3
  - @usegraft/contracts@1.0.0-beta.3
  - @usegraft/compiler@1.0.0-beta.3
  - @usegraft/content-api@1.0.0-beta.3
  - @usegraft/core@1.0.0-beta.3
  - @usegraft/auth@1.0.0-beta.3
  - @usegraft/content-migrations@1.0.0-beta.3
  - @usegraft/mdx-safety@1.0.0-beta.3
  - @usegraft/registry@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- 98ff4ba: Clear leftover CodeQL findings: no ReDoS regex on storage URLs, no exception text on `/healthz` or Studio asset-url failures, and `graft studio` only opens a validated loopback URL.
- Updated dependencies [98ff4ba]
  - @usegraft/assets@1.0.0-beta.2
  - @usegraft/studio@1.0.0-beta.2
  - @usegraft/mcp@1.0.0-beta.2
  - @usegraft/auth@1.0.0-beta.2
  - @usegraft/compiler@1.0.0-beta.2
  - @usegraft/content-api@1.0.0-beta.2
  - @usegraft/content-migrations@1.0.0-beta.2
  - @usegraft/contracts@1.0.0-beta.2
  - @usegraft/core@1.0.0-beta.2
  - @usegraft/db@1.0.0-beta.2
  - @usegraft/mdx-safety@1.0.0-beta.2
  - @usegraft/registry@1.0.0-beta.2

## 1.0.0-beta.1

### Patch Changes

- 27b8468: Dependency floors raised to versions without known advisories.

  `main` was carrying 34 Dependabot alerts, and a range-respecting update across
  the workspace clears 23 of them: `next` 16.2.9 → 16.3.3 (nine alerts on its
  own), `hono` 4.12.27 → 4.13.5, `postcss` 8.4.31 → 8.5.23, plus `astro`, `tar`,
  `sharp`, `svgo`, `@astrojs/vercel` and `@hono/node-server`.

  Declared ranges move with the lockfile, which is what makes this a change worth
  a version rather than a lockfile refresh: `zod` `^4.1.0` → `^4.5.4`, `jose`
  `^6.0.0` → `^6.2.10`, `jiti` `^2.4.0` → `^2.7.0` and the React type packages.
  Every one is a floor raised inside the same major. **No peer range changed** —
  `sdk-next` still peers `next >=15.0.0`, `sdk-react` still peers `react >=18.0.0`
  — so nothing a consumer already resolves stops resolving.

  Eleven alerts survive this and are deliberately not addressed here. Two are
  `vitest`, pinned at `^2.1.9` against a fix in `3.2.6`: a major upgrade of the
  test framework is its own change, not a line in a dependency bump. The other
  nine are transitive versions their parents pin — `esbuild` now resolves
  `0.28.1` and `0.28.2` alongside `0.18.20`, `0.21.5`, `0.25.12` and `0.27.7`,
  and only `pnpm.overrides` dislodges those. Each override is a compatibility bet
  and belongs where it can be argued one at a time.

- 1f23844: Point the getting-started install at `@beta`, because the docs already describe it.

  `latest` is `0.2.0` and these docs are written against `1.0.0-beta.x`. That gap
  is not cosmetic: `approvalPolicy` moved out of `GRAFT_APPROVAL_POLICY` and into
  `graft.config.ts`, so someone following the page on a default install configures
  a policy their build ignores. The relative-endpoint fix and the database leaving
  the browser dependency graph are also beta-only.

  Every install command on the page now carries `@beta`, with a note saying it is
  a channel rather than a snapshot — subscribe once, upgrade normally, drop the
  tag when 1.0 ships.

- db5abe6: Move the docs site to the static tier. It needs no database now.

  The docs are MDX in git. The only things forcing Postgres were a `submissions`
  collection and two functions — `docStats` and `submitContact` — that **no page
  in `src/` referenced**. They were declared to exercise the Postgres tier and
  never rendered, while the landing page carries that demo properly: its own
  `submitContact`, wired to a `<ContactForm />` a visitor can actually post.

  So documentation was paying a database's availability, cost and cold starts to
  demonstrate something it did not show. `graft compile` writes `.graft/index.db`
  and 36 pages prerender from it.

  `/mcp` still serves agents — the docs MCP handler takes `staticIndexPath`, so it
  reads the same artifact. `/api/search` stays on-demand for the same reason. The
  two routes that genuinely needed Postgres, `/api/fn/[name]` and the
  authenticated `/api/mcp`, are gone; both were already local-only, the latter by
  its own comment ("never set it on a deployed instance").

  The build is `graft compile && astro build`, and the Vercel adapter is told to
  include the artifact — Vercel traces imports, not data files, so the on-demand
  routes would otherwise deploy without the thing they read.

- 411e9f0: Mark a grouped release as a prerelease when the version has one.

  `v1.0.0-beta.0` was created unmarked, which leaves GitHub free to show it as the
  repository's Latest release — telling every visitor the beta is the current
  version, the exact confusion a beta channel exists to prevent. changesets marks
  its per-package releases; the grouped one now does too.

- 0e537ee: Keep every documented install command on the channel we actually ship.

  While the repo is in beta, `latest` is an older version than the docs describe.
  A README saying `npm i @usegraft/cli` sends a reader to a build that does not
  match the page they read it from — during this beta that means `approvalPolicy`
  in `graft.config.ts` silently doing nothing, because `0.2.0` still reads an
  environment variable.

  `scripts/install-tag.mjs` derives the tag from `.changeset/pre.json` instead of
  anyone remembering: pre mode means `@beta`, stable means no tag.
  `release:beta-enter` and `release:beta-exit` both run it, so entering and
  leaving the channel rewrites 22 READMEs and the docs with it, in both
  directions. CI checks it, because the failure is silent otherwise.

  CHANGELOGs are deliberately untouched. They narrate what happened at a version —
  "`npm i @usegraft/sdk-react` installed postgres and drizzle-orm" is a statement
  about the past, and rewriting it would falsify the record.

- 52fc3e6: Install commands drop `@beta`. A plain install is now the right install.

  Every README said `npm i @usegraft/<pkg>@beta`, because `latest` pointed at
  `0.2.0` while the docs described `1.0.0-beta.x`. Writing the tag into 22 files
  treated the symptom. The defect was the dist-tag: `latest` is what a bare
  install resolves, and it resolved to somewhere nobody should land.

  `latest` now points at the prerelease across all 21 published packages, and the
  `0.x` line is deprecated, so the tag has nothing left to do. `install-tag.mjs`
  inverts with it — it strips tags instead of adding them, and CI fails if one
  comes back.

  The half a script cannot check is the registry. Publishing a prerelease while
  `latest` sits on something older reopens the original bug and nothing in the
  repo will notice. That property is kept by moving the tag at release, and it is
  written down in the script rather than assumed.

- 94c8909: `npx @usegraft/cli init` in the README could run a copy from weeks ago.

  `npx`, `pnpm dlx` and `bunx` fetch a package, run it, discard the process — and
  keep the tarball. So a bare runner command re-runs whatever it cached last,
  without saying so. That is the failure the dist-tag work was meant to close,
  arriving by another road: the registry is right and the machine is stale.

  `@latest` is what tells them to check, and it is why `npx create-next-app@latest`
  is written that way everywhere. The reason is the cache, not decoration.

  `npm i -D @usegraft/cli` stays bare. A bare install already resolves `latest` —
  that is what it means — so the tag would add a word that changes nothing, and a
  tag that is load-bearing on some lines and noise on others teaches a reader to
  skim past tags where it matters. `scripts/install-tag.mjs` now enforces both
  halves: `@latest` on the ephemeral three, absent on the installers.

- Updated dependencies [27b8468]
- Updated dependencies [52fc3e6]
  - @usegraft/auth@1.0.0-beta.1
  - @usegraft/contracts@1.0.0-beta.1
  - @usegraft/core@1.0.0-beta.1
  - @usegraft/mcp@1.0.0-beta.1
  - @usegraft/registry@1.0.0-beta.1
  - @usegraft/studio@1.0.0-beta.1
  - @usegraft/assets@1.0.0-beta.1
  - @usegraft/compiler@1.0.0-beta.1
  - @usegraft/content-api@1.0.0-beta.1
  - @usegraft/content-migrations@1.0.0-beta.1
  - @usegraft/db@1.0.0-beta.1
  - @usegraft/mdx-safety@1.0.0-beta.1

## 1.0.0-beta.0

### Minor Changes

- 2561b47: **BREAKING:** approval policy moves from `GRAFT_APPROVAL_POLICY` to
  `approvalPolicy` in `graft.config.ts`. The env var is ignored, and `graft serve`
  warns once at boot if it is still set.

  `createFunctionsHandler` has documented this setting as config-owned all along:
  "deliberately a value the operator writes in config rather than an env var,
  because turning off the gate on irreversible work should appear in a diff and a
  review." The CLI was the piece still reading an env var, so the rationale was
  written down and not enforced. This is the setting that lets `deleteRecord`
  hard-delete rows with no human in the loop, and a hosting dashboard is where
  that decision goes unreviewed. It is parsed like `mdxTrust`: an unknown value is
  refused rather than defaulted, so a typo cannot silently pick a weaker policy.

  ```ts
  // graft.config.ts
  export const approvalPolicy = "unattended";
  ```

  **An approval presented to an ungated call is now spent.** Under `"unattended"`
  the gate is skipped, and the whole block went with it, including
  `approvals.consume`. A granted row stayed `approved` and replayable: tighten the
  policy later and that row still authorized a destructive call nobody
  re-reviewed. One-shot has to survive a policy change, which is exactly when the
  stale row is dangerous. Consuming is best-effort here, because an ungated call
  must not fail on the approval store.

  **`run_function` over MCP gets the same rate-limit backstop as `POST /api/fn`.**
  `graft serve` passed `{ limit: 60, windowSeconds: 60 }` to the functions handler
  and nothing to the MCP handler, so a function with no per-function `rateLimit`
  was capped on one transport and uncapped on the other. `tools/functions.ts`
  claims both surfaces apply rate limits identically; now they do.

  **`assertSafeMdx` reports unparseable MDX as `INPUT_VALIDATION_FAILED`.**
  `UncheckableMdxError` escaped it raw, so `write_content` and a Studio save
  returned a bare `Error` where every other rejection on that path is a structured
  `GraftError` — a client could not tell malformed input from a transport fault.
  `graft compile` catches the raw error itself and is unaffected.

  All four found by cubic on the pull request.

### Patch Changes

- d5f5567: Let the content API be read from a browser on another origin.

  `@usegraft/sdk-react` reads over HTTP from a browser, and the handler sent no
  CORS headers at all — so unless the app and the content API shared an origin,
  every read was blocked by the browser. That is the ordinary deployment for the
  browser client, which made it largely unusable as shipped. cubic raised it on
  the pull request.

  `createContentApiHandler` takes `allowedOrigins`: a list, or `"*"`. Omitted
  means no CORS headers and same-origin only, which stays the default because
  publishing an endpoint to other origins is the deployer's decision rather than
  a library's. `graft serve` reads `GRAFT_CONTENT_ALLOWED_ORIGINS` (comma
  separated, or `*`).

  Details that are easy to get wrong and are tested:

  - An allowed origin is echoed with `Vary: Origin`. Without `Vary`, a shared
    cache can hand one origin the response it stored for another and the
    allowlist stops meaning anything.
  - A disallowed origin gets an ordinary response with no CORS header, not a
    refusal. The browser enforces it; answering differently would turn the
    allowlist into an origin oracle for non-browser callers, who are not bound by
    CORS in the first place.
  - `OPTIONS` preflight is answered before method validation and before the rate
    limiter, so a browser asking permission is neither a `405` nor a charge
    against the budget for the read it precedes.
  - Error responses carry the headers too, or the browser hides the body and a
    developer debugging a `400` sees an opaque network failure instead of the
    `fix` this API took care to send.

- 15568eb: Rate-limit the content API, and give `graft serve` the same backstop there it
  already gave functions.

  `graft serve` passed `rateLimit: { limit: 60, windowSeconds: 60 }` to
  `createFunctionsHandler` and nothing to `createContentApiHandler`, which had no
  such option to pass. Greptile demonstrated the consequence on the pull request
  by running it: 61 requests to `/api/content/v1/documents`, 61 responses of
  `200`, no `Retry-After` on the last one. These routes authenticate nobody and
  run database listings and full-text searches, so one anonymous caller could
  keep the index busy for as long as it liked.

  `createContentApiHandler` now takes `rateLimit` and `trustedProxyHops`.
  Omitting `rateLimit` means unlimited, which stays correct for a handler mounted
  behind something that already limits. `graft serve` passes the same 60 per 60
  seconds it gives functions.

  The counter is in memory rather than in the audit table. The function limiter
  counts rows it is already writing; these are reads that write nothing, and
  adding a write per read to enforce a read limit inverts the cost of the thing
  being protected. Two honest consequences, both documented: it is per process,
  so N replicas allow N times the limit and a restart resets it; and it is a
  fixed window where functions get a rolling one. A deployment needing an exact
  global limit puts it in the proxy already terminating TLS.

  The check runs before the index is touched, and after method and route
  validation. Both halves are tested: a limit that fires once the query has
  already run protects nothing, and charging a `405` to the bucket would let
  someone probing with the wrong method spend the shared anonymous budget.

  **The caller-identity rule is now shared rather than copied.** `rateIdentity`
  and the peer registry move from `@usegraft/core` to `@usegraft/contracts`,
  which both packages already depend on, and `@usegraft/core` re-exports them so
  `setRequestPeer` keeps resolving where callers already import it. That rule —
  never read `x-forwarded-for` unless the deployment declares its proxy depth,
  then count from the right — is listed in `.greptile/rules.md` as a security
  invariant precisely because the obvious implementation is the wrong one, and
  two copies of it is how a future fix lands in only one.

  Also documents what was true before this change and unwritten: the content API
  performs no authentication at all, so its `collections` list is a security
  boundary rather than a convenience, and `graft serve` registers every
  collection in the config.

- 1139a88: Add a versioned, read-only authored-content HTTP API and a remote
  `ContentIndexReader`. `graft serve` now mounts document reads and search at
  `/api/content/v1`, fixed to the server's resolved branch.
- d3c51d1: Let a local MCP server ask its operator to decide a destructive call in-band,
  instead of failing with an id for them to run `graft approve` on.

  Opt-in and off by default: `approvalElicitation: { decider }` on
  `createGraftMcp`, or `graft mcp --elicit-approvals`, which records the decision
  as the OS user — exactly who `graft approve` records. A remote or public mount
  must never enable it: there is nobody at the other end to ask.

  What changes is how the human is reached. What does not change is anything
  underneath: the decision is still a row in `approvals`, still one-shot, still
  bound to the exact function and canonical input, still stamped with
  `decided_role = current_user`, and still refused by Postgres when the decider is
  the requester. `decider` is configured rather than taken from the connection
  precisely because that predicate lives in the UPDATE's own `WHERE`.

  A client that never declared the elicitation capability falls back to the
  id-and-retry flow. Dismissing the prompt leaves the approval pending — only an
  explicit no records a denial.

  `delete_content`, `run_function` and the DESTRUCTIVE_OP_REQUIRES_APPROVAL
  explanation all now say the in-band path exists, so an agent seeing either
  outcome knows both are ordinary.

- 76baf51: Add a real release channel switch, and one GitHub Release per version.

  Canary was doing a job it cannot do. A snapshot is `0.0.0-canary-<timestamp>`
  forever: it sorts _below_ every real release, npm never offers it as an
  upgrade, and there is no path from it to a stable version — you hand someone a
  build and they pin a timestamp. It answers "does this commit work?", not "is the
  next version ready?"

  Beta is changesets prerelease mode: `1.0.0-beta.0` → `1.0.0-beta.1` → `1.0.0`.
  A tester runs `npm i @usegraft/cli@beta` once and gets each new beta as an
  ordinary upgrade, while `latest` stays where it is.

  ```sh
  pnpm release:beta-enter   # commit .changeset/pre.json
  pnpm release:beta-exit    # graduate to stable
  pnpm release:channel      # which channel am I on?
  ```

  release.yml's own comment named the reason pre mode was avoided: the state is
  committed, feat/core takes every ordinary push, and nothing would remind you to
  leave. So the release job now prints the active channel before anything
  publishes, and the canary path refuses to run in pre mode and says why. Being
  in beta is something the log tells you, not something you remember.

  **One release per version.** `fixed` makes all 21 packages one product on one
  version line, but changesets/action tags and releases each separately — 21 tags
  and 21 GitHub Releases per version, with one arbitrarily flagged "Latest"
  because GitHub picks by recency. Tags fragmented the history instead of
  grouping it. A `v<version>` release now collects every package's changelog
  entry. The per-package tags stay, because npm and provenance point at them.

- 76baf51: Add `list_packages`, so an agent can answer "what do I install?"

  The tool surface could already introspect a project that exists — its
  collections, functions, errors, owned primitives. Nothing said which
  `@usegraft/*` package to reach for, so a user on SvelteKit could only be told
  about `@usegraft/sdk-sveltekit` if the model happened to have read the docs.
  That is the first question anyone asks, and it was the one question with no
  surface.

  Filter by `framework` and you get that adapter plus the packages every project
  needs, never a competing one. Filter by `tier` and a static project is never
  told to install something that cannot work without Postgres. It is registered
  on the public documentation mount too: it carries nothing about the project,
  only which of Graft's own packages exists, which is documentation in the
  plainest sense.

  `PACKAGE_KNOWLEDGE` is held in lockstep with what actually ships by a test, the
  same way `ERROR_KNOWLEDGE` is with `ErrorCodes` — a package added without an
  entry is a package no agent will ever suggest. It caught `@usegraft/tokens`
  missing on its first run.

- 4ac881c: CI asserts that `.github/rulesets/*.json` still matches the branch protection
  GitHub is actually enforcing.

  Those files are a record, not a mechanism — a rule relaxed in the web UI leaves
  no diff anywhere, which is why the directory exists and also its weakness. The
  README carried "checked 2026-08-31", a claim with a shelf life. `pnpm
check:ruleset-drift` turns it into a job.

  It is deliberately one-directional: it never applies the file, because a commit
  that could rewrite branch protection is a commit that could remove it. The
  record can fail the build without being able to weaken the branch.

  Reading bypass actors needs `administration: read`, which the built-in
  `GITHUB_TOKEN` cannot hold — that permission is not one a workflow may request
  for it. The job reads a `RULESETS_TOKEN` secret (a fine-grained PAT scoped to
  this repository, `Administration: Read-only`). Until it exists the job skips and
  says why rather than passing: without `bypass_actors` GitHub answers `200` with
  `rules` alone, and checking the rules while never checking who can ignore them
  prints a green tick nobody should trust. A fork's pull request sees the same
  skip, so outside contributors are not blocked. It runs as its own job rather
  than inside `verify`, keeping that token away from the runner that executes
  every installed dependency.

- 36d6045: Fix the install command on every package page. `npx graft` resolves to an
  unrelated package on npm, so the documented way to run the CLI without
  installing fetched the wrong thing. It is `npx @usegraft/cli` everywhere now,
  with a note saying why the scoped name is needed.

  Fix the `graftRoute` example in `@usegraft/sdk-astro`. It showed a config
  object, but `graftRoute` takes the handler, so the snippet did not compile.

  Document the static index in the SDK READMEs. `createClient` and `createGraft`
  both accept `index` from `openStaticIndex(".graft/index.db")`, which is what
  `graft init` scaffolds by default, and none of the READMEs mentioned it. Every
  read example now shows where its `db` or `index` comes from instead of leaving
  the handle undefined.

  `@usegraft/sdk-sveltekit` gets the same treatment, and its README ships in this
  release. It was `private` and so could not be named in a changeset at all. It
  is public now, at the same version as the rest of the workspace.

- 3bb7f7b: Publish `@usegraft/sdk-sveltekit`. It sat at `0.1.0` and `private` while every
  other package in the workspace was at `0.2.0`, and `private` is what kept it
  there. The release config puts every `@usegraft/*` package in one `fixed`
  group, and changesets counts a private package as ignored, so naming this one
  beside any other failed the mixed-changeset check and the release plan refused
  to build. That left no way to ship a fix for it at all, and it fell one version
  further behind on each release. It is public at `0.2.0` now and versions with
  everything else.

  Nothing in the package itself changed. The README, the adapter and its tests
  were already written and are untouched. `src/` still tracks
  `@usegraft/sdk-astro`: the same `createGraft` and `graftRoute`, differing only
  in doc comments, the `context` to `event` rename that SvelteKit's
  `RequestEvent` asks for, and the URL one test uses as a fixture. That adapter
  is exercised by `examples/docs-site`, so this code path has been covered all
  along and only the packaging held it back.

  Pin the MinIO images in the self-host Dockerfile to digests. `minio/minio` and
  `minio/mc` were both on `latest`, which MinIO moves on every release, so the
  image the README tells people to `docker run` could change from one build to
  the next while nothing in this repo did, and a bad upstream release would
  arrive with no way to tell what had shifted. Every GitHub Action here is
  already SHA-pinned for that reason.

- a442299: Add `approvalPolicy: "unattended"`, so a caller with no human behind it can run
  a destructive function.

  `"none"` and `"human"` both had no answer for a scheduled job or a CI
  migration. The destructive arm of the gate had no off switch at all, which is
  the absence of a policy rather than a policy: those callers could never invoke
  a destructive function, ever.

  `"unattended"` turns the gate off entirely. Everything else is unchanged —
  every invocation still writes its audit row with actor, correlation id and git
  SHA, and access rules and rate limits still apply. What is given up is the
  waiting, not the accounting.

  It is deliberately **not on the MCP surface**. `GraftMcpOptions` accepts only
  `"none"` and `"human"`, so there is no server setting that makes `run_function`
  stop asking before a destructive call. The policy exists for a caller with no
  human behind it; an MCP mount exists because an agent is calling it, and the
  agent is precisely the party the gate is there to stop. On `graft serve` that
  split is observable — the env var lifts the gate on `POST /api/fn` and leaves
  `POST /api/mcp` gated.

  `graft serve` reads it from `GRAFT_APPROVAL_POLICY=unattended` and warns on
  every boot while it is on, because an env var is one line in a dashboard and
  the log is where a mistake gets noticed.

  Worth being explicit about the trade: git restores authored content, so a
  deleted document comes back, but it does not restore operational data.
  `deleteRecord` removes rows outright and the asset store keeps no history.

- Updated dependencies [2561b47]
- Updated dependencies [d5f5567]
- Updated dependencies [15568eb]
- Updated dependencies [1139a88]
- Updated dependencies [655e4d1]
- Updated dependencies [e2829b4]
- Updated dependencies [18ac061]
- Updated dependencies [d3c51d1]
- Updated dependencies [ffd5a07]
- Updated dependencies [e36c09b]
- Updated dependencies [04f7576]
- Updated dependencies [23b73fa]
- Updated dependencies [9859435]
- Updated dependencies [0db04f7]
- Updated dependencies [fe8b02f]
- Updated dependencies [655e4d1]
- Updated dependencies [76baf51]
- Updated dependencies [a6b7ddf]
- Updated dependencies [a442299]
  - @usegraft/core@1.0.0-beta.0
  - @usegraft/mdx-safety@1.0.0-beta.0
  - @usegraft/content-api@1.0.0-beta.0
  - @usegraft/contracts@1.0.0-beta.0
  - @usegraft/mcp@1.0.0-beta.0
  - @usegraft/db@1.0.0-beta.0
  - @usegraft/compiler@1.0.0-beta.0
  - @usegraft/studio@1.0.0-beta.0
  - @usegraft/auth@1.0.0-beta.0
  - @usegraft/content-migrations@1.0.0-beta.0
  - @usegraft/registry@1.0.0-beta.0
  - @usegraft/assets@1.0.0-beta.0

## 0.2.0

### Minor Changes

- 61b9ac4: Approval decisions are attributed to a verified identity, never to caller input.

  `decideApproval` took a `decidedBy: string` that every surface let the caller
  supply. That string is the entire separation-of-duties control — the UPDATE's
  WHERE clause compares it against `requested_by_id` — so anyone who could name it
  could approve their own destructive operation by naming somebody else. The
  guard was decorative.

  **Breaking:**

  - `decideApproval(db, id, decision, decidedBy)` now takes an `ApprovalDecider`
    (`{ kind, id }`) instead of a string.
  - The MCP `decide_approval` tool no longer accepts a `decidedBy` argument. It
    attributes the decision to the identity the connection authenticated as, via
    the new `connectionActor` option, and refuses an unauthenticated connection.
  - `POST /api/studio/v1/approvals/{id}/decide` ignores `decidedBy` in the body;
    the Studio's `decidedBy` mount option is now `decider: ApprovalDecider`.
  - An approval whose requester has no stable id is **undecidable**
    (`APPROVAL_UNATTRIBUTED`). The old `requested_by_id IS NULL` arm made those
    approvable by anyone, including whoever filed them.
  - A human-gated function called by an actor with no stable id is refused with
    `UNAUTHORIZED` instead of filing an approval nobody can be accountable for.

  Adds a `decided_by_kind` column (migration `0008`) so attribution records what
  kind of actor decided, matching `requested_by_kind`.

- 52d7488: `graft compile` refuses executable MDX, and the project declares its own trust.

  `MdxBody` refuses `{…}` expressions and `import` at render by default, and the
  write paths refuse them on the way in. `graft compile` checked nothing, on the
  reasoning that content already in git arrived through code review.

  That left the compiler and the renderer disagreeing. A git-authored expression
  body compiled, indexed, and then failed at render, per request, on the page, in
  production. Compile now checks every authored body and reports every offending
  document at once, so the failure lands at build time.

  `export const mdxTrust = "full"` in `graft.config.ts` is the escape, for the
  case ADR 0004 names: every author has commit access, so code review really is
  the control. It defaults to `"restricted"`, and an unrecognised value is refused
  rather than defaulted.

  `MdxBody`'s `trust` prop is unchanged. The two settings have to agree, so
  compile's error names both.

  **Breaking:**

  - `graft compile` fails on authored MDX containing `{…}` expressions, `import`,
    `export` or spread attributes, unless the project sets `mdxTrust = "full"`.
    Evidence the break is narrow: all 28 authored `.mdx` files across both
    examples compile unchanged.
  - MDX the checker cannot parse is refused rather than indexed.

  **New:** `readDocs` takes a third options argument; `CompileOptions`,
  `CompileStaticOptions`, `GraftMcpOptions` and `StudioApiOptions` gain an
  optional `mdxTrust`. All default to `"restricted"`, so a call site that omits it
  is safe rather than permissive. `MdxTrust` is declared in `@usegraft/mdx-safety` and
  re-exported from `@usegraft/sdk-next`, which used to declare its own copy of
  the same union. Same name, same shape, so nothing importing it has to change.

  See `docs/adr/0006-compile-refuses-executable-mdx.md`.

- 4bde361: Host validation and CSRF protection for the local Studio.

  A loopback Studio has no authentication by design, so anything that can reach
  `127.0.0.1` can act. Browsers let a page do exactly that: every Studio mutation
  is a plain POST/PUT parsed with `request.json()`, which ignores Content-Type —
  so a cross-origin "simple request" carrying `text/plain` executed with no CORS
  preflight. The attacker cannot read the response, but the side effect already
  happened: an approval decided, a document overwritten, a commit made.

  **Breaking:**

  - `createNodeListener(handler, { allowedHosts })` refuses a request whose `Host`
    is not one it answers to, with 400. `graft serve` and `graft studio` derive
    the list from their bind address. Without this an attacker-chosen Host flowed
    into every handler, and a browser resolving any name to `127.0.0.1` is exactly
    how DNS rebinding reaches a loopback bind.
  - The Studio API refuses state-changing requests whose `Origin` is cross-origin,
    and requires `Content-Type: application/json` on them — which forces a
    preflight for anything that omits Origin. Reads are unaffected.

  The shell redirect is now `Cache-Control: no-store`: it is built from the
  request's own Host and fires before any authorization runs, so a 302 cached by
  path alone would outlive the Host check.

  The Vite dev proxy rewrites `Origin` to the API's origin, since in development
  the browser's origin is the Vite server rather than the Studio.

- 2eb24ed: MCP over HTTP fails closed. Authentication is no longer opt-in.

  `createGraftMcpHandler` had `requireActor?: boolean` defaulting to **off**, on a
  handler whose own docs advertise embedding it in "a Next.js route, a self-host
  container, Vercel Fluid, or a Worker". Forgetting it published `write_content`,
  `put_asset`, `delete_content` and `decide_approval` to anyone who found the URL —
  and unlike `graft serve`, a library embedding got no warning at all.

  **Breaking:**

  - `requireActor` is replaced by `allowAnonymous`, which defaults to `false`.
  - Constructing a handler with neither an `actor` resolver nor
    `allowAnonymous: true` now **throws** (`CONFIG_INVALID`). A deployer who
    forgets gets a startup failure with a fix line instead of an open endpoint.
  - `graft serve` derives the default from the bind host: anonymous MCP is served
    on loopback (zero-config local dev) and refused anywhere else.
    `GRAFT_MCP_REQUIRE_AUTH` is retired — its secure value (`1`) is now the
    default, so deployments that set it are unaffected. Off loopback,
    `GRAFT_MCP_ALLOW_ANONYMOUS=1` is a deliberate, warned-about opt-in for
    operators fronting the server with their own auth proxy.
  - The insecure-bind warning now tests what is _enforced_. It previously treated
    "a dev token exists" as sufficient, so setting `GRAFT_DEV_TOKEN` silenced the
    warning while anonymous callers kept reaching `decide_approval`.

- f423a6e: Every package ships a README, a description, keywords and a LICENSE.

  `0.1.1` published sixteen packages with no README and, for fourteen of them, no
  `description` either. On npm that renders as a blank page and an unsearchable
  listing: `description` is the line npm search shows, and without keywords the
  packages are findable only by exact name.

  Each README says what the package is, how to install it, and shows one real
  example using its actual exports. The security-relevant ones state their
  defaults plainly, because "MdxBody refuses executable MDX by default" is
  something a reader should not have to find in an ADR.

  `LICENSE` is now copied into each package. `files: ["dist"]` does not exclude
  `README.md` or `LICENSE` (npm always packs those), but a licence file only ships
  if it exists in the package directory, and the root one does not count.

- 92fe85e: One path-containment helper, and it refuses symlinks.

  `resolveContained(root, path)` (new, in `@usegraft/compiler`) checks the bytes
  _and_ the filesystem. Lexical containment — `resolve` plus a prefix check —
  only answers "does this string stay under the root", which a symlink **inside**
  the root silently defeats: `docs/notes.mdx -> ~/.ssh/id_rsa` passes every string
  test and `readFileSync` then follows it. Git can commit symlinks, so a cloned
  template can plant one.

  **Breaking:**

  - MCP `put_asset` no longer reads arbitrary server paths. Its `path` argument
    requires the new `localUploadRoot` option, which only `graft mcp` sets (to the
    project directory) — every remote mount refuses it. Previously the raw string
    went to `readFileSync`, the bytes were stored under a caller-chosen key, and
    the response included a fetchable URL, so one call read `.env` off the server.
  - Studio `writeDocument` validates the slug against `SLUG_RE` and contains the
    resulting path. `parseDocument`'s existing check did not help: it validates
    `basename(sourcePath)`, which strips exactly the `..` segments that make a
    path dangerous.
  - `loadItem` validates the item name before joining it onto the registry root.
    `describe_item` passed a raw MCP argument through, and the three error
    branches were distinguishable — a filesystem existence oracle.
  - `safeContentPath` now refuses symlinks, so a hostile repository can no longer
    leak files through the changes-diff endpoint.

  Also fixes `looksBinary`, which read an entire file into memory to inspect its
  first 8KB — one large file made every diff render allocate all of it.

  `SLUG_RE` is now exported from `@usegraft/compiler`.

- ed103a8: Rate limits key on the real peer address, and concurrency can no longer outrun
  them.

  Every rate limit in the product was bypassable with a header.
  `clientIp` read `x-forwarded-for.split(",")[0]` — the **leftmost** entry, which
  under XFF's append semantics is whatever the original client wrote. Rotating the
  header minted a fresh bucket per request, defeating per-function limits, the
  handler-wide backstop, and the anti-brute-force property they exist for.

  Separately the limiter counted prior audit rows, ran the handler, and recorded
  its row afterwards — a window spanning the entire invocation. N concurrent
  requests all read the same count, all saw room, and all ran.

  **Breaking:**

  - `AuditStore.record(entry)` is replaced by `reserve(entry) => id` and
    `settle(id, outcome)`. The row is inserted before the call is admitted, so the
    counter and the evidence are the same row. A row left `in_flight` is a crashed
    or still-running invocation, which is worth being able to see.
  - `FunctionsHandlerOptions.trustedProxyHops` (default `0`) controls whether
    `x-forwarded-for` is read at all. At `0` it is ignored entirely. At `n`, the
    nth entry **from the right** is used — the address your own nearest proxy
    observed, which a client cannot forge past. Set it to the number of proxies
    you run.
  - `runtimeRoleGrantsSql` grants `UPDATE (status, duration_ms) ON audit_log`.
    Column-scoped deliberately: the runtime may record how a call ended, never
    rewrite who made it or what it counted against.

  `PEER_HEADER` (`x-graft-peer`) is exported from `@usegraft/contracts`. Graft's
  Node adapter strips any inbound copy and sets it from the socket, so unlike
  `x-forwarded-for` it cannot be written by a client.

- 301c817: Fixes found by independent review of the hardening work itself.

  - **The rate-limit peer is no longer a header.** `x-graft-peer` was stripped and
    re-set by Graft's Node adapter, which is sound for `graft serve` and worthless
    in a Next.js or Astro route that passes the browser's Request through
    untouched — a client could send the header and choose its own bucket. That is
    the `x-forwarded-for` bug, relocated to a header nobody knew they had to
    strip. The peer is now registered against the Request object in-process
    (`setRequestPeer` / `getRequestPeer`), which nothing over the wire can forge.
    `PEER_HEADER` is removed. Deployments with no adapter share one `unknown`
    bucket unless they declare `trustedProxyHops`; both examples now do.
  - **`@usegraft/mdx-safety` parses what the renderer parses, and fails closed.**
    The checker used `remark-parse` + `remark-mdx` while `MdxBody` compiles with
    `remark-gfm` — so source that failed to parse here but compiled there was
    waved through by the old "unparseable means nothing to execute" shortcut. GFM
    is now enabled on both sides, and unparseable source throws
    `UncheckableMdxError` instead of returning `[]`.
  - **Scripting elements and inline event handlers are refused.**
    `<script>alert(1)</script>` and `<img onerror="…">` contain no `{}`
    expression, so the expression checks never saw them. The module now documents
    that it is not a general HTML sanitiser.
  - **`createGraftMcp` fails closed when `actor` is set without `connectionActor`.**
    That combination silently disabled every MCP write-tool scope check, and it
    shipped in one of our own example scripts.

- 6ebfe18: Authorization is per-route and scope-based. Being authenticated is no longer
  enough to reach operator-only surfaces.

  The Studio's `authorize` was `(request) => boolean` — an interface too narrow to
  express "may this actor do _this particular thing_", so callers invented their
  own policy. What `graft serve` invented was `actor.kind !== "anonymous"`, which
  admits every agent: `GRAFT_DEV_TOKEN` mints `{ kind: "agent" }` and OIDC issuers
  default to the same. Any agent holding a normal runtime token could approve
  destructive operations, write documents, commit, and revert.

  MCP had the mirror problem: scopes were consulted only inside `run_function`'s
  access rules, so `write_content`, `put_asset`, `delete_content` and
  `decide_approval` were available to any authenticated caller whatever their
  token permitted.

  **Breaking:**

  - `StudioApiOptions.authorize` is replaced by `authenticate`, which returns a
    `StudioPrincipal` (`{ kind, id, scopes }`) or `null` to refuse.
  - Studio routes require scopes: `studio:read` for reads, `studio:write` for
    mutations, `approvals:decide` for the approval decision. The requirement is
    computed in one place, so a new route cannot be added without one.
  - MCP `write_content`, `put_asset` and `delete_content` require `content:write`;
    `decide_approval` requires `approvals:decide`.
  - Approval decisions made through an authenticated Studio are attributed to the
    caller, not the mount-time identity.
  - `graft mcp` grants `content:write` locally (it runs on the operator's own
    machine) but deliberately not `approvals:decide`, so the CLI requesting and
    `graft approve` deciding remain different identities.
  - The landing-page example stops granting every self-registered account
    `submissions:read commerce:orders:read commerce:orders:write`. Scopes now come
    from a `GRAFT_OPERATOR_EMAILS` allowlist; one free signup previously dumped
    every contact submission and could mark arbitrary orders paid.

### Patch Changes

- Updated dependencies [61b9ac4]
- Updated dependencies [02690dd]
- Updated dependencies [e0d4eda]
- Updated dependencies [52d7488]
- Updated dependencies [4bde361]
- Updated dependencies [2eb24ed]
- Updated dependencies [1aea0da]
- Updated dependencies [f423a6e]
- Updated dependencies [92fe85e]
- Updated dependencies [ed103a8]
- Updated dependencies [301c817]
- Updated dependencies [52d7488]
- Updated dependencies [6ebfe18]
- Updated dependencies [d6cbc3d]
  - @usegraft/contracts@0.2.0
  - @usegraft/studio@0.2.0
  - @usegraft/core@0.2.0
  - @usegraft/mcp@0.2.0
  - @usegraft/db@0.2.0
  - @usegraft/registry@0.2.0
  - @usegraft/compiler@0.2.0
  - @usegraft/mdx-safety@0.2.0
  - @usegraft/assets@0.2.0
  - @usegraft/auth@0.2.0
  - @usegraft/content-migrations@0.2.0

## 0.1.1

### Patch Changes

- 6737b5b: `graft --version` reported `0.0.0` instead of the released version.

  The version was a hardcoded constant that changesets never touched, and the test
  asserted `toContain("0.0.0")` — so it passed _because_ of the bug. The version is
  now read from the manifest at runtime, and the test asserts against that value
  rather than a literal.

  - @usegraft/assets@0.1.1
  - @usegraft/auth@0.1.1
  - @usegraft/compiler@0.1.1
  - @usegraft/content-migrations@0.1.1
  - @usegraft/contracts@0.1.1
  - @usegraft/core@0.1.1
  - @usegraft/db@0.1.1
  - @usegraft/mcp@0.1.1
  - @usegraft/registry@0.1.1
  - @usegraft/studio@0.1.1

## 0.1.0

### Patch Changes

- Updated dependencies [8d8eda0]
  - @usegraft/core@0.1.0
  - @usegraft/auth@0.1.0
  - @usegraft/compiler@0.1.0
  - @usegraft/content-migrations@0.1.0
  - @usegraft/mcp@0.1.0
  - @usegraft/studio@0.1.0
  - @usegraft/assets@0.1.0
  - @usegraft/contracts@0.1.0
  - @usegraft/db@0.1.0
  - @usegraft/registry@0.1.0
