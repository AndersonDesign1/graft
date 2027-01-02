# @usegraft/sdk-nitro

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
  - @usegraft/sdk-core@1.0.0-beta.14
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- af56d82: The Host header now only sets the host of the request URL. A value that is not a host or host:port is treated as missing, so it can no longer change the path or query a Graft handler sees.
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [d2ad2d0]
- Updated dependencies [3d47947]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [fb32a09]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/db@1.0.0-beta.13
  - @usegraft/contracts@1.0.0-beta.13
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
  - @usegraft/db@1.0.0-beta.12
  - @usegraft/sdk-core@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [2637e34]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/db@1.0.0-beta.11
  - @usegraft/sdk-core@1.0.0-beta.11

## 1.0.0-beta.10

### Minor Changes

- 8416033: Add `@usegraft/sdk-nitro`, the adapter for Nuxt 4, Nuxt 5 and standalone
  Nitro 3. Same `createGraft` surface as every other adapter, so
  `getContent("pages", slug)` returns the type your `defineCollection` declared,
  plus `graftHandler` for mounting the functions and MCP handlers on a Nitro
  event handler.

  ```ts
  // server/api/mcp.ts
  import { createGraftMcpHandler } from "@usegraft/mcp";
  import { graftHandler } from "@usegraft/sdk-nitro";

  export default defineEventHandler(
    graftHandler(createGraftMcpHandler({ db, collections, functions, actor })),
  );
  ```

  Two h3 majors are in use at once. Nuxt 4 runs nitropack 2 on h3 1, whose event
  wraps a Node request. Nitro 3 and Nuxt 5 run h3 2, whose `event.req` is already
  a Web `Request`. `graftHandler` takes either, and is typed structurally, so the
  package depends on no Nuxt, Nitro or h3 version. On h3 1 it finds the body the
  way h3 itself does. That matters when a Nuxt 4 page calls its own route with
  `$fetch` during server rendering: nitropack answers that call in-process, with
  the body on `req.body` and a stream that never emits it. Reading only the
  stream sent the MCP handler an empty body.

  On h3 1 under Node the body streams to the Graft handler rather than being
  buffered, so each handler's own size limit stops the read. `graftHandler`
  refuses a declared length over 32 MiB with `413` `PAYLOAD_TOO_LARGE`, stops a
  body that grows past it as the bytes are read, and closes the connection when a
  handler answers before reading the whole body. Its `maxBodyBytes` option
  changes that ceiling.

  This is the first adapter that records the caller's address for rate limits.
  Other frameworks hand Graft only the request, so anonymous callers there share
  one limit until you set `trustedProxyHops`. Nitro hands over the connection, so
  `graftHandler` registers the socket address with `setRequestPeer`, and each
  anonymous caller gets its own limit. The address never comes from a header.

  Server code on Nuxt 4 compiles to ES2019, which has no top-level await, so
  `await openStaticIndex(...)` at the top of a module fails to build. The README
  and the new docs page open the index on first use instead.

  `list_packages` now accepts `framework: "nitro"` and answers it with this
  package.

### Patch Changes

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

- Updated dependencies [2ef105b]
- Updated dependencies [9157090]
- Updated dependencies [152d293]
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/db@1.0.0-beta.10
  - @usegraft/sdk-core@1.0.0-beta.10
