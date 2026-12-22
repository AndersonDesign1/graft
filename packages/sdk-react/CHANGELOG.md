# @usegraft/sdk-react

## 1.0.0-beta.14

### Patch Changes

- Updated dependencies [69880a7]
  - @usegraft/content-api@1.0.0-beta.14
  - @usegraft/mdx-safety@1.0.0-beta.14
  - @usegraft/sdk-core@1.0.0-beta.14
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- 36b40b5: `MdxContent` renders a Markdown element through the `components` entry for its tag, as compiled MDX does, so `components={{ a: Link, h1: Heading }}` replaces links and headings. An element the renderer drops, such as `<script>`, is never rendered through an entry. In Vue, a component with no content gets no default slot, so its own fallback shows.
- 2be6994: `MdxBody` now renders a body under any trust other than `"full"` from a tree of plain data (`prepareMdx` and `MdxContent`), so a restricted body is never compiled or run on the server. Only `trust: "full"` compiles and runs the body. Rendered markup is unchanged. To keep that, `prepareMdx` now drops the paragraph around JSX written alone on a line, writes table cell alignment as `text-align`, and marks elements written as JSX so a component map's entry for a tag (such as `a`) replaces only the elements Markdown makes. `MdxContent` in `@usegraft/sdk-react` and `@usegraft/sdk-next/mdx` follows that, and now also applies a `wrapper` entry around the body and resolves a namespaced name such as `UI.Card` through nested entries, as compiled MDX does.
- Updated dependencies [af56d82]
- Updated dependencies [3d47947]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [2be6994]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [36b40b5]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/content-api@1.0.0-beta.13
  - @usegraft/contracts@1.0.0-beta.13
  - @usegraft/mdx-safety@1.0.0-beta.13
  - @usegraft/sdk-core@1.0.0-beta.13

## 1.0.0-beta.12

### Minor Changes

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

### Patch Changes

- Updated dependencies [35f9046]
  - @usegraft/mdx-safety@1.0.0-beta.12
  - @usegraft/content-api@1.0.0-beta.12
  - @usegraft/sdk-core@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [2637e34]
- Updated dependencies [b89d1fc]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/mdx-safety@1.0.0-beta.11
  - @usegraft/content-api@1.0.0-beta.11
  - @usegraft/sdk-core@1.0.0-beta.11

## 1.0.0-beta.10

### Minor Changes

- 392bed7: Astro, React Router and TanStack Start can render a document's MDX body. Before,
  these adapters returned the body as source and left rendering to you. They now
  use the renderer SvelteKit has: the body is parsed into plain data on the
  server and never evaluated, so `{expressions}`, `import`, `export` and
  scripting are refused under every trust level, and script URLs are dropped
  unless trust is `"full"`.

  ```astro
  ---
  import { MdxContent } from "@usegraft/sdk-astro/mdx";
  ---
  <MdxContent source={page.body} components={{ Callout }} />
  ```

  ```tsx
  // React Router: prepare in the loader, render on the page.
  import { MdxContent } from "@usegraft/sdk-react-router/mdx";
  import { prepareMdx } from "@usegraft/sdk-react-router/server";

  export async function loader({ params }: Route.LoaderArgs) {
    const doc = await graft.getContent("docs", params.slug);
    if (!doc) throw new Response("Not found", { status: 404 });
    return { body: prepareMdx(doc.body) };
  }

  export default function Doc({ loaderData }: Route.ComponentProps) {
    return <MdxContent tree={loaderData.body} components={{ Callout }} />;
  }
  ```

  TanStack Start has the same two entries, `@usegraft/sdk-tanstack-start/server`
  and `/mdx`. React's `MdxContent` lives in `@usegraft/sdk-react/mdx`, and
  `prepareMdx` in `@usegraft/mdx-safety/prepare`, which `@usegraft/sdk-sveltekit/server`
  now re-exports. Its API is unchanged. A refused body's message no longer says
  "in Svelte", and a prepared table no longer keeps the whitespace between its
  rows, which browsers drop and React reported as a hydration mismatch. Every
  renderer now also drops an element or attribute whose name is not a plain
  HTML name, such as `script ` or `x onerror`, from a tree built by hand.

### Patch Changes

- b80cc0f: `createGraft` with an `endpoint` builds its content API reader on the first
  read instead of when the handle is made. A same-origin endpoint such as
  `/api/content/v1` resolves against the page, and during server rendering there
  is no page, so a server that imported the module calling `createGraft` threw
  `CONFIG_INVALID` before rendering anything. Now the module loads anywhere and
  only a read on the server fails.

  **BREAKING:** two configurations that were silently wrong now throw
  `CONFIG_INVALID`. A read with any `branch` through `graft.client`, even
  `"main"`, such as
  `graft.client.getDocument("docs", "intro", { branch: "preview" })`, returned
  the endpoint's own branch. The helpers already refused it. And `endpoint`
  passed with `index` ignored `index`. sdk-vue has carried both fixes since it
  was added.

- Updated dependencies [392bed7]
- Updated dependencies [2ef105b]
- Updated dependencies [08bb519]
  - @usegraft/mdx-safety@1.0.0-beta.10
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/content-api@1.0.0-beta.10
  - @usegraft/sdk-core@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- Updated dependencies [9a17a95]
- Updated dependencies [acb4a84]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9
  - @usegraft/content-api@1.0.0-beta.9
  - @usegraft/sdk-core@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- @usegraft/sdk-core@1.0.0-beta.8
- @usegraft/content-api@1.0.0-beta.8
- @usegraft/contracts@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- Updated dependencies [c997e35]
  - @usegraft/contracts@1.0.0-beta.7
  - @usegraft/content-api@1.0.0-beta.7
  - @usegraft/sdk-core@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- Updated dependencies [2386e74]
  - @usegraft/contracts@1.0.0-beta.6
  - @usegraft/sdk-core@1.0.0-beta.6
  - @usegraft/content-api@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
  - @usegraft/contracts@1.0.0-beta.5
  - @usegraft/sdk-core@1.0.0-beta.5
  - @usegraft/content-api@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- Updated dependencies [4831a77]
  - @usegraft/contracts@1.0.0-beta.4
  - @usegraft/sdk-core@1.0.0-beta.4
  - @usegraft/content-api@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- f92b97c: `useContentSearch` and `graft.searchContent` now treat an empty or
  whitespace-only query as a search with no results. They return `[]` without
  sending a request, so a search box that starts empty no longer shows an error
  before anyone types.

  All three hooks also stop showing the previous answer for one render when
  their arguments change. `useContent` with a new slug, or `useContentSearch`
  with a new query, now reports loading in that same render instead of briefly
  rendering the old document or hits.

- Updated dependencies [f92b97c]
- Updated dependencies [f92b97c]
  - @usegraft/sdk-core@1.0.0-beta.3
  - @usegraft/contracts@1.0.0-beta.3
  - @usegraft/content-api@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- @usegraft/content-api@1.0.0-beta.2
- @usegraft/contracts@1.0.0-beta.2
- @usegraft/sdk-core@1.0.0-beta.2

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

- Updated dependencies [27b8468]
- Updated dependencies [52fc3e6]
  - @usegraft/contracts@1.0.0-beta.1
  - @usegraft/content-api@1.0.0-beta.1
  - @usegraft/sdk-core@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

- 655e4d1: **BREAKING:** `@usegraft/db` is an optional peer dependency of
  `@usegraft/core` rather than a dependency.

  `db-out-of-the-browser` moved the database off sdk-core's direct dependencies,
  but only half the graph went with it. `@usegraft/core` stayed a hard dependency
  of sdk-core and kept its own hard dependency on `@usegraft/db`, so the chain
  survived one hop further out:

      sdk-react -> sdk-core -> core -> db -> postgres, drizzle-orm

  Bundling was already safe, because sdk-core imports core with `import type` and
  those erase. The install was not: `npm i @usegraft/sdk-react` still downloaded
  `postgres` and `drizzle-orm`, which is the exact complaint that fix opens with.
  cubic kept the thread open on the pull request and was right to.

  `npm i @usegraft/sdk-react` now pulls one external package, `zod`.

  Every package that reaches core's database-backed modules at runtime already
  declares `@usegraft/db` directly (`cli`, `compiler`, `mcp`, `studio`, and the
  five server adapters), so nothing needs a new dependency. The packages that
  depend on core without it — `auth`, `content-migrations`, `sdk-react` — import
  only types. If you depend on `@usegraft/core` directly and call
  `defineDataMigration`, `records`, or the functions handler, add
  `@usegraft/db` to your own dependencies.

- e2829b4: **BREAKING:** `createClient` takes `index` and no longer takes `db`. Pass a
  Postgres handle to `createDbClient` from the new `@usegraft/sdk-core/db` entry
  point instead. Every framework adapter's `createGraft` still takes either shape,
  so app code that used an adapter is unaffected.

  `npm i @usegraft/sdk-react` installed `postgres` and `drizzle-orm`. cubic
  flagged it on the pull request and it was worse than a stray manifest entry:
  `sdk-core/src/client.ts` imported `createDbIndexReader` from `@usegraft/db` for
  its **value**, so the database package was reachable code, not a tree-shakeable
  type import — in a package whose stated premise is that a database handle never
  reaches the browser. The README and `/docs/sdk-reference` both made that claim
  while the dependency graph contradicted it.

  The runtime edge now lives in `@usegraft/sdk-core/db`, and `@usegraft/db` is an
  **optional peer dependency** of `sdk-core`. A server adapter declares it
  outright and resolves it; a browser install never pulls it. The five server
  adapters gained it as a direct dependency, which is honest — they always did
  need it.

  **The type edge had to move too, or the fix would only have been half true.**
  `ClientOptions` referenced `Database`, and `ContentRow` was
  `typeof contentIndex.$inferSelect` — derived from a Drizzle table — so any
  package that merely wanted to _describe_ a row had to install a database driver
  to name the type. `ContentRow`, `ContentIndexReader`, `ReaderReadOptions`,
  `ReaderSearchOptions`, `ContentSearchHit` and `ChangeSet` now live in
  `@usegraft/contracts`, the layer every package already shares.

  `@usegraft/db` re-exports all six, so existing imports keep resolving, and its
  table now _proves_ it still matches the published contract instead of defining
  it — a compile-time assignment that fails if a column changes type. The
  dependency runs the right way round now: the seam owns the shape and the
  implementation conforms to it.

  `@usegraft/content-api` drops `@usegraft/db` entirely; its imports were always
  type-only.

  Two smaller fixes fall out of the same review. `@usegraft/sdk-react` now refuses
  a **per-read** `branch` on an endpoint-backed handle, not just one passed to the
  constructor: the content API pins its branch server-side and rejects the query
  param, so `getContent(c, s, { branch })` silently read main while the caller
  believed they were reading a preview. And the three read helpers are `async`, so
  that refusal arrives as a rejection rather than a synchronous throw from a
  function declared to return a promise — the kind a caller handling errors with
  `.catch()` never sees. An index-backed handle is unaffected, which is tested,
  because that is the one configuration where a branch is meaningful.

- fcfa66f: Add `@usegraft/sdk-tanstack-start`. Same `createGraft` surface as every other
  adapter, so `getContent("docs", slug)` returns the type your `defineCollection`
  declared and an unknown collection name is a compile error, plus `graftRoute`
  for mounting the functions and MCP handlers on a server route. Typed
  structurally, so the package depends on no TanStack code and there is no peer
  version to keep in step.

  The framework-specific warning is about loaders. TanStack Start route loaders
  are isomorphic — they run on the server for the first paint and in the browser
  on client-side navigation — so a handle holding a database connection belongs in
  a server function or a server route, never in a loader. Astro frontmatter is
  the only adapter here that is server-side unconditionally; SvelteKit has the
  same split under different names, where a `load` in `+page.server.ts` is
  server-only and a universal `load` in `+page.ts` also runs in the browser.

  Add `@usegraft/sdk-react-router` for React Router v7 framework mode, which
  absorbs the Remix path. Same surface again, with one difference worth knowing
  before you mount anything: React Router splits a route by method into two
  exports instead of naming the method, so a functions endpoint exports both
  `action` (POST) and `loader` (GET). The `loader` line looks redundant and is
  not — without it a GET gets React Router's own "no loader" error rather than
  Graft's 405 with an `Allow` header and a fix.

  Its `graftRoute` test builds a typed `LoaderFunctionArgs`-shaped value rather
  than passing an object literal inline. TypeScript's excess property check
  rejects the literal, which would have made the test assert the opposite of what
  it claims: that the mount accepts only `{ request }`, when the point is that it
  accepts the larger object React Router actually passes.

  Add `@usegraft/sdk-react`, the browser client, which only became coherent once
  `@usegraft/content-api` shipped. The open question was types across the wire,
  and the answer is that they do not cross it: the app imports its own
  `collections` from `graft.config.ts` at compile time exactly as a server adapter
  does, and `createContentApiReader` supplies data over HTTP. No codegen, no
  generated client, no schema fetched at runtime — the wire carries documents.

  `createGraft({ endpoint, collections })` returns the same three reads as every
  other adapter. On top of that sit `createGraftHooks(graft)` and three hooks that
  run those reads and report `{ data, error, loading, refresh }`. The hooks come
  out of a factory rather than being importable directly because that is what
  keeps them typed: a hook reading an untyped context could only promise
  `Document<AnyCollection>`, which makes `data.title` unknown and a misspelled
  collection name a runtime surprise.

  They are a binding, not a cache. No deduplication, no retries, no
  stale-while-revalidate, and `data` answers the current arguments or is
  undefined. Apps have TanStack Query or SWR for that and `graft.getContent` is a
  plain async function that composes with either; a worse copy of a query client
  inside an SDK is the wrong trade.

  Two things this turned up. `branch` is silently dropped over the wire — the
  content API pins its branch server-side and rejects a branch query param, so a
  client that set one would read main while believing it read a preview. Passing
  `branch` with `endpoint` is now a `CONFIG_INVALID` at construction that says to
  point at the preview's own endpoint. And `packages/sdk-react` carries the only
  jsdom config in `packages/`: `useEffect` never runs without a DOM, so a
  Node-environment test of these hooks would have asserted the loading state and
  nothing else — precisely the part that cannot break.

- 655e4d1: Let `endpoint` be a same-origin path, which is what the docs already tell you
  to write.

  `createGraft({ endpoint: "/api/content/v1" })` threw `TypeError: Invalid URL`
  before a single read. `normalizeEndpoint` called bare `new URL(endpoint)` with
  no base, and a relative path has no origin to parse against.

  That form is not a stray idea — it is the example in
  `/docs/reading-content` and in the `createGraft` JSDoc that ships inside
  `@usegraft/sdk-react`. So the first thing a browser reader copied out of the
  documentation crashed at construction. cubic raised it on the pull request.

  A string endpoint now resolves against `location.href` when one exists. An
  absolute endpoint is unchanged, and a `URL` instance is unchanged. Outside a
  browser there is no origin to resolve against, and guessing one would send
  content reads somewhere arbitrary, so a relative path there is refused as
  `CONFIG_INVALID` with that reason rather than a bare `TypeError`.

- Updated dependencies [d5f5567]
- Updated dependencies [15568eb]
- Updated dependencies [1139a88]
- Updated dependencies [655e4d1]
- Updated dependencies [e2829b4]
- Updated dependencies [655e4d1]
- Updated dependencies [36d6045]
  - @usegraft/content-api@1.0.0-beta.0
  - @usegraft/contracts@1.0.0-beta.0
  - @usegraft/sdk-core@1.0.0-beta.0
