# @usegraft/sdk-vue

## 1.0.0-beta.14

### Patch Changes

- Updated dependencies [69880a7]
  - @usegraft/content-api@1.0.0-beta.14
  - @usegraft/mdx-safety@1.0.0-beta.14
  - @usegraft/sdk-core@1.0.0-beta.14
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- af56d82: `MdxBody` and `MdxContent` give a compiled body its component map with no prototype, so a tag such as `<constructor.constructor />` reports a missing component instead of resolving to a built-in.
- af56d82: **BREAKING:** under restricted trust, `style` attributes are dropped from rendered MDX, on HTML elements and components alike. Full trust keeps them.
- 36b40b5: `MdxContent` renders a Markdown element through the `components` entry for its tag, as compiled MDX does, so `components={{ a: Link, h1: Heading }}` replaces links and headings. An element the renderer drops, such as `<script>`, is never rendered through an entry. In Vue, a component with no content gets no default slot, so its own fallback shows.
- 36b40b5: **BREAKING:** `prepareMdx` from `@usegraft/sdk-vue/server` (and the one Nuxt auto-imports) is now synchronous and returns a tree of plain data, and `MdxContent` (`<GraftMdx>` in Nuxt) takes it as `tree` instead of a compiled string as `code`. `MdxContent` evaluates nothing, so a page needs no `'unsafe-eval'` in its Content-Security-Policy. A body with `{expressions}`, `import`, `export` or spread attributes is now refused under every trust level, including `trust: "full"`. `@usegraft/sdk-vue` no longer depends on `@mdx-js/mdx` or `remark-gfm`.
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

- 35f9046: A component an MDX body uses but the site doesn't pass now renders its content without the wrapper in Next.js, Vue and Nuxt, as it already did in Astro, SvelteKit, React Router and TanStack Start. Before, `MdxBody` and `MdxContent` threw "Expected component Callout to be defined" and the page failed. `@usegraft/mdx-safety` adds `remarkExportComponentNames`, which lists the components a compiled body uses so the renderer can stand in for missing ones.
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

- Updated dependencies [392bed7]
- Updated dependencies [2ef105b]
- Updated dependencies [08bb519]
  - @usegraft/mdx-safety@1.0.0-beta.10
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/content-api@1.0.0-beta.10
  - @usegraft/sdk-core@1.0.0-beta.10
