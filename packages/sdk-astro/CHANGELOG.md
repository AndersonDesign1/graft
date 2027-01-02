# @usegraft/sdk-astro

## 1.0.0-beta.14

### Patch Changes

- Updated dependencies [2fe8a9d]
- Updated dependencies [69880a7]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
- Updated dependencies [de84bd0]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
  - @usegraft/db@1.0.0-beta.14
  - @usegraft/mdx-safety@1.0.0-beta.14
  - @usegraft/sdk-core@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [d2ad2d0]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [2be6994]
- Updated dependencies [fb32a09]
- Updated dependencies [af56d82]
- Updated dependencies [36b40b5]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
  - @usegraft/db@1.0.0-beta.13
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

- Updated dependencies [39a1415]
- Updated dependencies [35f9046]
  - @usegraft/db@1.0.0-beta.12
  - @usegraft/mdx-safety@1.0.0-beta.12
  - @usegraft/sdk-core@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [b89d1fc]
  - @usegraft/mdx-safety@1.0.0-beta.11
  - @usegraft/db@1.0.0-beta.11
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

- Updated dependencies [392bed7]
- Updated dependencies [9157090]
- Updated dependencies [08bb519]
- Updated dependencies [152d293]
  - @usegraft/mdx-safety@1.0.0-beta.10
  - @usegraft/db@1.0.0-beta.10
  - @usegraft/sdk-core@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- Updated dependencies [42213aa]
  - @usegraft/db@1.0.0-beta.9
  - @usegraft/sdk-core@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- Updated dependencies [b56d6b1]
- Updated dependencies [d854102]
- Updated dependencies [ef9af08]
- Updated dependencies [36472f3]
- Updated dependencies [41c371f]
  - @usegraft/db@1.0.0-beta.8
  - @usegraft/sdk-core@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- Updated dependencies [c997e35]
- Updated dependencies [a761a13]
- Updated dependencies [2d97fda]
- Updated dependencies [e8b55ac]
- Updated dependencies [b086a62]
  - @usegraft/db@1.0.0-beta.7
  - @usegraft/sdk-core@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- @usegraft/sdk-core@1.0.0-beta.6
- @usegraft/db@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- @usegraft/sdk-core@1.0.0-beta.5
- @usegraft/db@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- @usegraft/sdk-core@1.0.0-beta.4
- @usegraft/db@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- f92b97c: Fix the caching note in each adapter's JSDoc. It said to purge
  `tagsForChanges(branch, changeSet)` "from your compile webhook", but Graft sends
  no webhook. It now says to purge from your own route, called with a compile's
  change list, for example the output of `graft compile --json`.
- Updated dependencies [f92b97c]
- Updated dependencies [56c0957]
- Updated dependencies [f92b97c]
  - @usegraft/sdk-core@1.0.0-beta.3
  - @usegraft/db@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- @usegraft/db@1.0.0-beta.2
- @usegraft/sdk-core@1.0.0-beta.2

## 1.0.0-beta.1

### Patch Changes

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

- Updated dependencies [52fc3e6]
  - @usegraft/db@1.0.0-beta.1
  - @usegraft/sdk-core@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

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

- Updated dependencies [655e4d1]
- Updated dependencies [e2829b4]
- Updated dependencies [36d6045]
  - @usegraft/sdk-core@1.0.0-beta.0
  - @usegraft/db@1.0.0-beta.0

## 0.2.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [f423a6e]
  - @usegraft/sdk-core@0.2.0

## 0.1.1

### Patch Changes

- @usegraft/sdk-core@0.1.1

## 0.1.0

### Patch Changes

- @usegraft/sdk-core@0.1.0
