# @usegraft/sdk-nuxt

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
- Updated dependencies [0e4abdd]
- Updated dependencies [35f9046]
- Updated dependencies [e13c210]
  - @usegraft/db@1.0.0-beta.12
  - @usegraft/sdk-nitro@1.0.0-beta.12
  - @usegraft/sdk-vue@1.0.0-beta.12
  - @usegraft/core@1.0.0-beta.12
  - @usegraft/mcp@1.0.0-beta.12
  - @usegraft/content-api@1.0.0-beta.12
  - @usegraft/auth@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [2637e34]
- Updated dependencies [1cff38d]
- Updated dependencies [7125bf3]
- Updated dependencies [4b5d5b8]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/core@1.0.0-beta.11
  - @usegraft/mcp@1.0.0-beta.11
  - @usegraft/auth@1.0.0-beta.11
  - @usegraft/content-api@1.0.0-beta.11
  - @usegraft/db@1.0.0-beta.11
  - @usegraft/sdk-nitro@1.0.0-beta.11
  - @usegraft/sdk-vue@1.0.0-beta.11

## 1.0.0-beta.10

### Minor Changes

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

### Patch Changes

- 152d293: `nuxt dev` works on Nuxt 4 with the module installed. The module set Nitro 3's
  `noExternals` list on every Nuxt, and Nitro 2 reads any `noExternals` value as
  "bundle everything". On Nuxt 4.6.3 the dev server then failed with
  `Cannot resolve "tiny-open"`, an optional import in Nuxt's own error overlay.
  Production builds were not affected.
- Updated dependencies [392bed7]
- Updated dependencies [2ef105b]
- Updated dependencies [8416033]
- Updated dependencies [9157090]
- Updated dependencies [08bb519]
- Updated dependencies [152d293]
- Updated dependencies [81bcc7f]
  - @usegraft/mcp@1.0.0-beta.10
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/core@1.0.0-beta.10
  - @usegraft/sdk-nitro@1.0.0-beta.10
  - @usegraft/db@1.0.0-beta.10
  - @usegraft/auth@1.0.0-beta.10
  - @usegraft/sdk-vue@1.0.0-beta.10
  - @usegraft/content-api@1.0.0-beta.10
