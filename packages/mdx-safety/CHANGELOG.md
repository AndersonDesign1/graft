# @usegraft/mdx-safety

## 1.0.0-beta.14

### Patch Changes

- 69880a7: Error messages and fixes no longer use em dashes. They use a period, a colon or a comma, so the schema error now reads `Update the frontmatter to satisfy the "posts" schema: publishedAt: …`. Error codes are unchanged; code that matched the exact wording of a message or fix needs the new text.
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- af56d82: **BREAKING:** MDX bodies can no longer use `<meta>`, `<link>`, `<form>`, `<style>`, or the SVG elements `<animate>`, `<set>`, `<animateMotion>` and `<animateTransform>`. The checker and the tree renderers now read one shared list, exported as `BLOCKED_ELEMENTS`.
- af56d82: **BREAKING:** under restricted trust, `style` attributes are dropped from rendered MDX, on HTML elements and components alike. Full trust keeps them.
- 2be6994: `MdxBody` now renders a body under any trust other than `"full"` from a tree of plain data (`prepareMdx` and `MdxContent`), so a restricted body is never compiled or run on the server. Only `trust: "full"` compiles and runs the body. Rendered markup is unchanged. To keep that, `prepareMdx` now drops the paragraph around JSX written alone on a line, writes table cell alignment as `text-align`, and marks elements written as JSX so a component map's entry for a tag (such as `a`) replaces only the elements Markdown makes. `MdxContent` in `@usegraft/sdk-react` and `@usegraft/sdk-next/mdx` follows that, and now also applies a `wrapper` entry around the body and resolves a namespaced name such as `UI.Card` through nested entries, as compiled MDX does.
- 36b40b5: The Nuxt template renders each body with `<GraftMdx :tree>` from a tree that `prepareMdx` returns. The `@usegraft/mdx-safety` docs now list Next.js and Vue among the renderers of the shared tree.
- Updated dependencies [3d47947]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/contracts@1.0.0-beta.13

## 1.0.0-beta.12

### Minor Changes

- 35f9046: A component an MDX body uses but the site doesn't pass now renders its content without the wrapper in Next.js, Vue and Nuxt, as it already did in Astro, SvelteKit, React Router and TanStack Start. Before, `MdxBody` and `MdxContent` threw "Expected component Callout to be defined" and the page failed. `@usegraft/mdx-safety` adds `remarkExportComponentNames`, which lists the components a compiled body uses so the renderer can stand in for missing ones.

### Patch Changes

- @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Minor Changes

- b89d1fc: New `markdownToMdx(source)` turns Markdown into MDX that the checker accepts. It escapes braces and `<` that MDX would read as code, removes HTML comments, and leaves code blocks alone. A body that already passes is returned unchanged. The result lists anything that still fails.

### Patch Changes

- Updated dependencies [2637e34]
  - @usegraft/contracts@1.0.0-beta.11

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

- 08bb519: Add `@usegraft/sdk-vue`, the Vue client. `createGraft({ endpoint, collections })`
  reads over the content API with the same three typed reads as every other
  adapter, and `createGraftComposables(graft)` gives `useContent`,
  `useContentList` and `useContentSearch`, which report `data`, `error` and
  `loading` as refs.

  ```ts
  const { useContent, useContentSearch } = createGraftComposables(graft);

  const post = useContent("posts", () => String(route.params.slug));
  const hits = useContentSearch("docs", query);
  ```

  Arguments can be plain values, refs or getters, so a read follows the route or a
  search box. The previous answer clears the moment the arguments change, and an
  answer that arrives after they changed, or after the component is gone, is
  dropped. Like sdk-react's hooks, they are a binding, not a cache: in Nuxt,
  `useAsyncData` around `graft.getContent` is what puts content in the
  server-rendered HTML.

  MDX renders the way the Next.js Pages Router does. `prepareMdx`, from its own
  `@usegraft/sdk-vue/server` entry so the compiler never reaches a browser
  bundle, checks the trust rule and compiles on the server. `MdxContent` renders
  the result with your Vue components on the server and again when the page
  hydrates. A component gets the content between its tags as its default slot.
  Under restricted trust a `javascript:` link loses its URL, which matters more
  here than in React 19: Vue renders such a link as it is.

  The safe-URL and refuse-imports plugins move from `@usegraft/sdk-next` into
  `@usegraft/mdx-safety`, exported as `rehypeSafeUrls`, `remarkRefuseModules`
  and `isSafeUrl`, so both adapters share one copy.

  **BREAKING:** restricted trust now also refuses `innerHTML`, `outerHTML` and
  `dangerouslySetInnerHTML` attributes, in any case, on every framework. Vue renders
  `<div innerHTML="<img src=x onerror=…>">` as raw HTML, so this was a working
  script with no `{}` and no `on…` attribute for the existing checks to see.
  React ignores the string form, which is why it went unnoticed while React was
  the only renderer. The rule lives in `@usegraft/mdx-safety`, so `graft compile`,
  MCP writes and Studio refuse such a body too. A body that used one of these
  attributes under restricted trust now fails with `INPUT_VALIDATION_FAILED`; it
  renders nothing useful in React anyway.

  `list_packages` accepts `framework: "vue"`, and lists sdk-vue for static
  projects as well, since the content API serves either index.

### Patch Changes

- Updated dependencies [2ef105b]
  - @usegraft/contracts@1.0.0-beta.10

## 1.0.0-beta.9

### Minor Changes

- 42213aa: `graft check` and `graft compile` skip the executable-MDX scan for a body they have already scanned. Results are kept under `$XDG_CACHE_HOME/graft/mdx-safety` (by default `~/.cache/graft/mdx-safety`), outside the project, and are keyed on the body and on the version of every package the scanner runs, down its whole dependency tree. A repeat `graft check` on a 50-page site went from about 1.7 s to about 0.3 s.

  `@usegraft/mdx-safety` adds `scanMdx`, the `MdxScanCache` interface, `mdxScanVersion`, `mdxScanPackages` and `scanVersionOf`, and the compiler's `validateDocuments`, `compile` and `compileStatic` take an optional `mdxScanCache`. Studio saves and MCP writes do not pass one, so they scan every body every time.

### Patch Changes

- Updated dependencies [9a17a95]
- Updated dependencies [acb4a84]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9

## 1.0.0-beta.8

### Minor Changes

- 70321c7: **BREAKING:** frontmatter is read as YAML or JSON only. gray-matter runs a `---js` frontmatter block through `eval`, so a contributor's Studio save, an agent's `write_content`, or a pull request built by `graft compile` could run code on the machine reading it. Every read now goes through `readFrontmatter` from the new `@usegraft/mdx-safety/frontmatter` entry, which refuses any other language with `INPUT_VALIDATION_FAILED` before parsing, whatever `mdxTrust` is. A lint rule stops gray-matter being imported anywhere else.

  **BREAKING:** `POST /api/studio/v1/changes/commit` and `POST /api/studio/v1/compilations/:id/revert` need `studio:publish`. They asked for `studio:write`, so a contributor could commit to the checkout, or roll it back, around the check Studio's Commit button makes.

  Also fixed:

  - `graft studio` with `GRAFT_DEV_TOKEN` gives the operator every admin scope, as its documentation says. Since contributors were stopped from committing locally, the token's missing `studio:publish` stopped the operator committing too.
  - Without a database, a media upload or delete is refused before the bucket is touched. Both used to change the bucket, then answer `NEEDS_DATABASE`.

### Patch Changes

- @usegraft/contracts@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- Updated dependencies [c997e35]
  - @usegraft/contracts@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- Updated dependencies [2386e74]
  - @usegraft/contracts@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
  - @usegraft/contracts@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- Updated dependencies [4831a77]
  - @usegraft/contracts@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies [f92b97c]
  - @usegraft/contracts@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- @usegraft/contracts@1.0.0-beta.2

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

- Updated dependencies [27b8468]
- Updated dependencies [52fc3e6]
  - @usegraft/contracts@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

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

- Updated dependencies [15568eb]
- Updated dependencies [e2829b4]
  - @usegraft/contracts@1.0.0-beta.0

## 0.2.0

### Minor Changes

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

- 1aea0da: Authored MDX no longer executes as JavaScript by default.

  `MdxBody` compiles with `outputFormat: "function-body"` and evaluates via
  `run()`, which is `new Function` in the host runtime — so `{expr}` and `import`
  in a stored body are arbitrary server-side JavaScript with `process`, `fetch`
  and dynamic `import()`. For content the operator wrote and reviewed in git, that
  is the feature. It stops being one as soon as an author is not the operator: a
  hosted Studio, or one a user runs for their own writers, makes "can write
  content" mean "can execute code on the render host" — and on shared
  infrastructure, on other tenants' hosts too.

  New package **`@usegraft/mdx-safety`**. It removes the executable surface rather
  than trying to contain it: `node:vm` is explicitly not a security boundary, and
  a worker thread cannot return React elements without breaking component identity
  under RSC. Prose, GFM and components with literal attributes all survive;
  `{…}` expressions, `import`, `export`, expression-valued attributes and
  `{...spread}` attributes are refused.

  **Breaking:**

  - `MdxBody` gains `trust?: "restricted" | "full"`, defaulting to `"restricted"`.
    Pass `"full"` only for bodies you know came from your own repository.
  - MCP `write_content` and Studio document saves refuse executable MDX.

  Checked at render as well as at write, because content can also arrive through a
  direct database write with the runtime credential — a path no write-side guard
  sees. All 28 authored files across both examples pass unchanged.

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

### Patch Changes

- Updated dependencies [61b9ac4]
- Updated dependencies [f423a6e]
- Updated dependencies [ed103a8]
- Updated dependencies [301c817]
  - @usegraft/contracts@0.2.0
