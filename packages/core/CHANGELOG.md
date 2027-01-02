# @usegraft/core

## 1.0.0-beta.14

### Patch Changes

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
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- af56d82: Unexpected failures in a function, the content API or the engine start now answer callers with an error code and a generic message. The detail goes to the server log, and a function failure names its correlation id.
- af56d82: **BREAKING:** a granted approval now expires after 24 hours and can only be spent by the caller that asked for it, on the branch it was asked on. Migration 0014 replaces `graft_consume_approval` with a five-argument version, so run `graft db migrate` before the new server starts.

  Agent actors can no longer decide approvals, whatever scopes they hold. One caller can hold at most 20 pending requests, and `listPendingApprovals` takes `limit` and `offset`. `graft harden` now revokes every right on the Graft tables from the role before it grants, and the container entrypoint quotes the role name and password it passes to Postgres.

- 59faf2b: **BREAKING:** Every actor now lists its scopes, and no list never means all. A token from a trusted issuer with no scope claim holds the read scopes only, so it can read but is refused writes and mutations until the provider adds a `scope` claim. `FunctionActor.scopes` and `StudioPrincipal.scopes` are required. The dev token of `graft serve` and `graft mcp` holds the operator scopes, exported as `OPERATOR_SCOPES` from `@usegraft/auth` with `READ_SCOPES`.
- af56d82: **BREAKING:** A mutation with no `access` rule now also refuses a token whose listed scopes hold neither `content:write` nor `studio:write`. Anonymous callers were already refused, and a token that lists no scopes is unchanged. Give the function an `access` rule to accept other callers.
- af56d82: Rate limits count an IPv6 caller by its /64 prefix. The content API limiter sweeps expired callers once per window and caps how many it tracks. A function call over its rate limit is now refused before input validation and the access rule run.
- af56d82: Full-text search clamps its row cap to `MAX_RECORD_LIMIT`, the same ceiling `listRecords` uses. The constant now lives in `@usegraft/contracts` and `@usegraft/core` still exports it.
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

## 1.0.0-beta.12

### Minor Changes

- e13c210: A schema can declare `field.url()`, `field.email()` and `field.color()`, which hold a checked http or https address, an email address or a hex color as a plain string, with matching inputs in Studio and the format in `describe_schema`.

### Patch Changes

- Updated dependencies [39a1415]
  - @usegraft/db@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Minor Changes

- 2637e34: A collection can tell agents how to write in it. Set `agentInstructions` on `defineCollection` (up to 4000 characters, longer throws `CONFIG_INVALID`) and it appears in `describe_schema`, `list_collections`, the schema resource, and the `author-document` and `revise-document` prompts. Collections without it return exactly what they did before.

### Patch Changes

- Updated dependencies [2637e34]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/db@1.0.0-beta.11

## 1.0.0-beta.10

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

- Updated dependencies [2ef105b]
- Updated dependencies [9157090]
- Updated dependencies [152d293]
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/db@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- 42213aa: Static projects no longer load the Postgres code. `@usegraft/db/static` is a new entry with the SQLite content index, the content diff, the search query check and branch scopes, and no drizzle-orm or Postgres driver behind it. Core, the compiler and the MCP server load the rest of `@usegraft/db` only inside the functions that talk to Postgres. On a 50-page static site, `graft content get` went from about 950 ms to about 480 ms. Everything in `@usegraft/db/static` is still exported from `@usegraft/db`.
- 3374aab: These packages now need zod 4.6.7 or newer. Earlier 4.x releases can run out of memory while validating a very large array or set that has a size limit.
- Updated dependencies [9a17a95]
- Updated dependencies [42213aa]
- Updated dependencies [acb4a84]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9
  - @usegraft/db@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- Updated dependencies [b56d6b1]
- Updated dependencies [d854102]
- Updated dependencies [ef9af08]
- Updated dependencies [36472f3]
- Updated dependencies [41c371f]
  - @usegraft/db@1.0.0-beta.8
  - @usegraft/contracts@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- Updated dependencies [c997e35]
- Updated dependencies [a761a13]
- Updated dependencies [2d97fda]
- Updated dependencies [e8b55ac]
- Updated dependencies [b086a62]
  - @usegraft/db@1.0.0-beta.7
  - @usegraft/contracts@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- 2386e74: Field descriptors now match what the validator checks. A pattern's flags are kept in the new `constraints.patternFlags`, so Studio checks `/^[a-z]+$/i` case-insensitively like the server does instead of flagging valid values. Constraints are listed only for the field types that enforce them: `field.string({ min: 10 })` validates nothing, so `describe_schema` no longer advertises a minimum for it.
- Updated dependencies [2386e74]
  - @usegraft/contracts@1.0.0-beta.6
  - @usegraft/db@1.0.0-beta.6

## 1.0.0-beta.5

### Minor Changes

- ab7cca3: Fields can say how an editor should see them. `field.select({ options })` holds one value from a fixed list, `field.reference({ to })` holds the slug of a document in another collection, every field takes a `label`, and `field.number({ format: "money" })` declares an amount in the smallest currency unit. `describe_schema` now includes each field's label, limits (`min`, `max`, `int`, `maxLength`, `pattern`, `maxItems`), options and reference target, so Studio and agents see the rules the validator applies.

### Patch Changes

- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
  - @usegraft/contracts@1.0.0-beta.5
  - @usegraft/db@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- Updated dependencies [4831a77]
  - @usegraft/contracts@1.0.0-beta.4
  - @usegraft/db@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies [56c0957]
- Updated dependencies [f92b97c]
  - @usegraft/db@1.0.0-beta.3
  - @usegraft/contracts@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- @usegraft/contracts@1.0.0-beta.2
- @usegraft/db@1.0.0-beta.2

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
  - @usegraft/db@1.0.0-beta.1

## 1.0.0-beta.0

### Minor Changes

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

- Updated dependencies [15568eb]
- Updated dependencies [e2829b4]
  - @usegraft/contracts@1.0.0-beta.0
  - @usegraft/db@1.0.0-beta.0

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

- e0d4eda: Field builders can bound what they accept, and query limits are clamped
  server-side.

  `FieldOptions` carried only `optional` and `description`, so every authored
  string and every public form input compiled to a bare `z.string()` and was
  written verbatim into an unbounded jsonb column. A single anonymous request
  could store megabytes; an unbounded quantity multiplied by a price silently
  exceeded `Number.MAX_SAFE_INTEGER` and stored a wrong total rather than being
  rejected.

  **New options:** `maxLength` (string/text), `min` / `max` / `int` (number),
  `pattern` (string/text), and `maxItems` on `field.array`.

  **Breaking:**

  - `listRecords` clamps `limit` to `MAX_RECORD_LIMIT` (500) and coerces nonsense
    values to the default. It previously passed a caller-supplied number straight
    to `LIMIT`, so a public query could ask for a billion rows — or a negative
    one, which made Postgres error.
  - `listRecords` gains `match`, which filters on `data` fields **in SQL**.
    Filtering after the row cap is a correctness bug, not just a slow path:
    non-matching rows still consume the window. `listComments` filtered
    `approved && pageSlug` in JavaScript afterwards, so posting enough unapproved
    comments emptied every approved comment on every page, silently.

  The bundled `comments` and `commerce` primitives now bound every input,
  `placeOrder` caps `items` at 100, and `loadProducts` batches the catalog lookup
  into one `inArray` query instead of one round-trip per slug — that loop ran
  _before_ unknown slugs were rejected, so a request full of bogus slugs held a
  pooled connection for thousands of serial queries and only then failed
  validation.

  `products.currency` is constrained to three letters, so one malformed product
  can no longer take down the catalog page via `Intl.NumberFormat`.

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

### Patch Changes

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

- Updated dependencies [61b9ac4]
- Updated dependencies [02690dd]
- Updated dependencies [f423a6e]
- Updated dependencies [ed103a8]
- Updated dependencies [301c817]
- Updated dependencies [52d7488]
- Updated dependencies [d6cbc3d]
  - @usegraft/contracts@0.2.0
  - @usegraft/db@0.2.0

## 0.1.1

### Patch Changes

- @usegraft/contracts@0.1.1
- @usegraft/db@0.1.1

## 0.1.0

### Minor Changes

- 8d8eda0: Initial public release of the Graft packages: contracts, core, db, assets,
  compiler, content-migrations, auth, sdk-core, sdk-next, sdk-astro,
  sdk-sveltekit, cli, mcp, registry, studio, tokens. All packages version
  together (fixed group) while pre-1.0.

### Patch Changes

- @usegraft/contracts@0.1.0
- @usegraft/db@0.1.0
