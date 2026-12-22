# @usegraft/auth

## 1.0.0-beta.14

### Patch Changes

- 69880a7: Error messages and fixes no longer use em dashes. They use a period, a colon or a comma, so the schema error now reads `Update the frontmatter to satisfy the "posts" schema: publishedAt: …`. Error codes are unchanged; code that matched the exact wording of a message or fix needs the new text.
- Updated dependencies [69880a7]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
  - @usegraft/core@1.0.0-beta.14
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- af56d82: Static dev tokens are compared in constant time.
- 59faf2b: **BREAKING:** Every actor now lists its scopes, and no list never means all. A token from a trusted issuer with no scope claim holds the read scopes only, so it can read but is refused writes and mutations until the provider adds a `scope` claim. `FunctionActor.scopes` and `StudioPrincipal.scopes` are required. The dev token of `graft serve` and `graft mcp` holds the operator scopes, exported as `OPERATOR_SCOPES` from `@usegraft/auth` with `READ_SCOPES`.
- af56d82: **BREAKING:** Trusted issuers now need an audience. With `GRAFT_TRUSTED_ISSUERS` set and no `GRAFT_TRUSTED_AUDIENCE` or `GRAFT_MCP_PUBLIC_URL`, `graft serve` refuses to start. On Nuxt, with `NUXT_GRAFT_TRUSTED_ISSUERS` set and no `NUXT_GRAFT_TRUSTED_AUDIENCE`, the routes refuse to build their resolver. A plain `http://` issuer is refused unless the host is `localhost` or `127.0.0.1`.
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [3d47947]
- Updated dependencies [59faf2b]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/core@1.0.0-beta.13
  - @usegraft/contracts@1.0.0-beta.13

## 1.0.0-beta.12

### Patch Changes

- Updated dependencies [e13c210]
  - @usegraft/core@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Minor Changes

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

- Updated dependencies [2637e34]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/core@1.0.0-beta.11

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

- Updated dependencies [2ef105b]
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/core@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- Updated dependencies [9a17a95]
- Updated dependencies [42213aa]
- Updated dependencies [acb4a84]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9
  - @usegraft/core@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- c9868b0: `tools/list` no longer fails with "Cannot read properties of undefined (reading 'push')" when the MCP SDK resolves an older zod than Graft's. The SDK takes any zod from 3.25 on, so a project whose own dependencies bring zod 4.2 to 4.4 handed the SDK a converter that crashed on Graft's schemas. Calling a tool by name still worked, but standard clients list tools first, so none of them could connect. The listing is now converted with the zod that built the schemas, and is otherwise the SDK's own, field for field.

  `serverInfo` reports the Graft release instead of `0.0.0`.

  Token messages speak to whoever holds the token. A revoked or unknown Studio token is told to get a live one from Developer, Agents, not to configure `createActorResolver`. A token missing a scope is told which access level carries it. An anonymous caller is told where tokens come from.

  `graft serve` beyond loopback no longer warns that MCP will refuse every caller: tokens made in Studio always work. It now says how callers get in.

  On `graft studio`, the Agents page no longer shows an MCP endpoint on this computer, which answered 404. It shows `npx graft mcp` for an agent on this machine, and `/api/mcp` wherever `graft serve` runs.

  - @usegraft/core@1.0.0-beta.8
  - @usegraft/contracts@1.0.0-beta.8

## 1.0.0-beta.7

### Minor Changes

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
  - @usegraft/contracts@1.0.0-beta.7
  - @usegraft/core@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- Updated dependencies [2386e74]
  - @usegraft/core@1.0.0-beta.6
  - @usegraft/contracts@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
  - @usegraft/contracts@1.0.0-beta.5
  - @usegraft/core@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- Updated dependencies [4831a77]
  - @usegraft/contracts@1.0.0-beta.4
  - @usegraft/core@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies [f92b97c]
  - @usegraft/contracts@1.0.0-beta.3
  - @usegraft/core@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- @usegraft/contracts@1.0.0-beta.2
- @usegraft/core@1.0.0-beta.2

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
  - @usegraft/core@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

- Updated dependencies [2561b47]
- Updated dependencies [15568eb]
- Updated dependencies [655e4d1]
- Updated dependencies [e2829b4]
- Updated dependencies [a442299]
  - @usegraft/core@1.0.0-beta.0
  - @usegraft/contracts@1.0.0-beta.0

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

- d6cbc3d: Thirteen self-contained defects, led by a data-loss bug in the editor.

  - **The editor wrote one document's content into another document's file.**
    `persist` took `collection`/`slug` from the current route closure while taking
    the bytes from a ref. On an A → B navigation React re-renders with route=B
    before the pending flush runs, so A's edits were written to B's path,
    destroying it — and the toast said "Saved B/B". Identity now comes from the
    same snapshot as the content, via a new `buildSavePayload` that takes it as an
    argument, which makes the mismatch unrepresentable. Document loads are
    sequenced so out-of-order responses cannot show one document under another's
    route.
  - `updateRecord` read, merged and wrote with no lock, so two concurrent callers
    both merged over the same baseline and the second silently erased the first.
    Now one transaction with `SELECT … FOR UPDATE`, and the "unreachable"
    `throw new Error` is a real `DOCUMENT_NOT_FOUND`.
  - A malformed URL escape white-screened the Studio (`parseHash` runs in a
    `useState` initialiser, so the `URIError` threw during first render) and
    turned Studio asset and route-id requests into misleading 500s.
  - The compiled static index briefly did not exist: `rmSync` then `renameSync`
    left a window where readers got `STATIC_INDEX_NOT_FOUND`, and a crash between
    them destroyed the artifact. Now an atomic rename, falling back only on
    Windows.
  - Data migrations persisted the raw transform output instead of the validated
    result, so Zod defaults and coercions never reached the stored rows, and
    compared with key-order-sensitive `JSON.stringify` against jsonb that
    normalises key order — rewriting identical rows.
  - The generated `graft/index.ts` barrel emitted duplicate imports when two
    filenames collapsed onto one identifier (`my-mod.ts` and `myMod.ts`), in a
    file marked "do not edit". It now refuses and names both offenders.
  - `graft dev` kept watching the original content directory after a config reload
    moved it, so every later save was invisible.
  - OIDC tokens without a `sub` claim authenticated as an actor with no id.
    `requiredClaims: ["sub"]` now rejects them.
  - `applyPlan` trusted a conflict snapshot taken when the plan was built; it now
    re-checks disk immediately before each write.
  - A `??` chain in the pages-description migration short-circuited on an empty
    string, so the documented title fallback was never reached.
  - All four GitHub Actions are pinned to commit SHAs, and the release workflow's
    `id-token: write` is scoped to the publish job rather than the whole file.

### Patch Changes

- Updated dependencies [61b9ac4]
- Updated dependencies [e0d4eda]
- Updated dependencies [f423a6e]
- Updated dependencies [ed103a8]
- Updated dependencies [301c817]
- Updated dependencies [d6cbc3d]
  - @usegraft/contracts@0.2.0
  - @usegraft/core@0.2.0

## 0.1.1

### Patch Changes

- @usegraft/contracts@0.1.1
- @usegraft/core@0.1.1

## 0.1.0

### Patch Changes

- Updated dependencies [8d8eda0]
  - @usegraft/core@0.1.0
  - @usegraft/contracts@0.1.0
