# @usegraft/contracts

## 1.0.0-beta.14

## 1.0.0-beta.13

### Minor Changes

- 3d47947: An editor declaration (`graft/editor/<Component>.json`) can now say what its block is for. Three optional fields: `about` is one sentence on what the block is, `useFor` is one line on when to use it, and `howTo` is up to four short steps for filling it in. Studio shows them when someone adds the block. A declaration without them still works, and its block is offered with only its example.

  ```json
  {
    "component": "Callout",
    "snippet": "<Callout type=\"info\">\nSomething worth pulling out of the paragraph.\n</Callout>",
    "about": "A box that sets one point apart from the text around it.",
    "useFor": "A tip, a warning or a fact readers must not miss.",
    "howTo": ["Type your point inside the box.", "Keep it to a sentence or two."]
  }
  ```

- 25c9683: Select a component block in Studio's editor and its settings show in a small bar above it. A declaration in `graft/editor/<Component>.json` lists them under `settings`: a `choice` is a dropdown, a `px` size is a number box with common sizes, and `text` and `link` props open in a small panel under one button. Each change rewrites that one prop and leaves every other byte of the file as it was. A prop written as code (`size={big}`) shows as set by code and is changed with Edit source. A declaration that contradicts itself is skipped like any malformed one: a `px` size whose `min` is above its `max`, or whose default or common sizes fall outside them, or a `choice` whose default is not one of its options.

  ```json
  {
    "component": "Callout",
    "settings": [
      {
        "kind": "choice",
        "prop": "type",
        "label": "Kind",
        "options": [
          { "value": "info", "label": "Note" },
          { "value": "warning", "label": "Warning" }
        ]
      },
      { "kind": "text", "prop": "title", "label": "Title" }
    ]
  }
  ```

  The Callout and FAQ declarations that `graft add` copies now list their settings. A project that added them earlier keeps its own copy, so add a `settings` list to it like the one above.

### Patch Changes

- af56d82: Studio's wrong-password limit no longer counts a loopback or private address as one visitor, so a reverse proxy in front of `graft serve` does not pause sign-in for everyone. `graft serve` reads `GRAFT_TRUSTED_PROXY_HOPS` and passes it to Studio sign-in, the functions handler and the content API, so each visitor behind your proxies gets their own limit. `@usegraft/contracts` exports `isPrivateAddress`.
- af56d82: Rate limits count an IPv6 caller by its /64 prefix. The content API limiter sweeps expired callers once per window and caps how many it tracks. A function call over its rate limit is now refused before input validation and the access rule run.
- af56d82: Full-text search clamps its row cap to `MAX_RECORD_LIMIT`, the same ceiling `listRecords` uses. The constant now lives in `@usegraft/contracts` and `@usegraft/core` still exports it.
- 89388ec: Deciding an approval with the runtime database login now answers `APPROVAL_NEEDS_OPERATOR`, with a fix naming `graft approve <id>` and the operator's database URL, instead of a Postgres permission error. `GET /approvals` reports `cannotDecide`: why this caller cannot decide here (the database login, no sign-in, or a role without `approvals:decide`), or `null` when they can. Studio's inbox shows Approve and Deny only on `null`, and otherwise one line on how the request gets decided. `canDecideApprovals` in `@usegraft/db` reads the privilege once per connection.

## 1.0.0-beta.12

## 1.0.0-beta.11

### Minor Changes

- 2637e34: A collection can tell agents how to write in it. Set `agentInstructions` on `defineCollection` (up to 4000 characters, longer throws `CONFIG_INVALID`) and it appears in `describe_schema`, `list_collections`, the schema resource, and the `author-document` and `revise-document` prompts. Collections without it return exactly what they did before.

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

## 1.0.0-beta.9

### Minor Changes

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

### Patch Changes

- 3374aab: These packages now need zod 4.6.7 or newer. Earlier 4.x releases can run out of memory while validating a very large array or set that has a size limit.

## 1.0.0-beta.8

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

## 1.0.0-beta.6

### Patch Changes

- 2386e74: Field descriptors now match what the validator checks. A pattern's flags are kept in the new `constraints.patternFlags`, so Studio checks `/^[a-z]+$/i` case-insensitively like the server does instead of flagging valid values. Constraints are listed only for the field types that enforce them: `field.string({ min: 10 })` validates nothing, so `describe_schema` no longer advertises a minimum for it.

## 1.0.0-beta.5

### Minor Changes

- ab7cca3: Add the content store: where authored content is read from and written to, behind one interface. `FilesystemStore` is today's behaviour. `GitHubStore` writes through the GitHub REST API, so a hosted surface on a read-only filesystem can save: each editor drafts on their own branch, and publishing lands one commit on the production branch authored by the editor, or opens a pull request. Every write can carry the version it was read at and is refused with the new `CONTENT_CONFLICT` code when the document changed underneath it, which covers a second tab or an agent writing under the same identity. Editors draft apart, so between two editors the guard is at publish: it refuses to overwrite a document production changed since the draft began until someone chooses to keep the draft or take the published version. Credentials are a fine-grained token (`GRAFT_GITHUB_TOKEN`) or a GitHub App (`GRAFT_GITHUB_APP_ID`, `GRAFT_GITHUB_APP_PRIVATE_KEY`); `githubStoreFromEnv` reads the configuration. GitHub failures surface as `REMOTE_STORE_FAILED`: a refusal carries GitHub's own message and status, and an unreachable GitHub says so. `@usegraft/compiler/testing` exports an in-memory GitHub for tests.
- ab7cca3: Fields can say how an editor should see them. `field.select({ options })` holds one value from a fixed list, `field.reference({ to })` holds the slug of a document in another collection, every field takes a `label`, and `field.number({ format: "money" })` declares an amount in the smallest currency unit. `describe_schema` now includes each field's label, limits (`min`, `max`, `int`, `maxLength`, `pattern`, `maxItems`), options and reference target, so Studio and agents see the rules the validator applies.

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

## 1.0.0-beta.3

### Patch Changes

- f92b97c: `@usegraft/sdk-next` now works on Next.js 15 as well as 16, and needs a
  release with the 2026 security fixes. The peer ranges are
  `next@^15.5.24 || ^16.3.3` and `react@^19.0.0`. CI builds and serves a real app
  on each major, type-checks the Next.js guide's examples against it, and checks
  reads, MDX, targeted refresh and `updateContent` in a real Server Action.

  The package used to declare Next.js 15 or newer while calling APIs that only
  Next.js 16 has. What changed for you:

  - **Breaking:** the peer range now starts at 15.5.24 and 16.3.3, the first
    releases that fix the critical Next.js advisories published in 2026. Upgrade
    Next.js if you are on an older 15.x. Next.js 14 is not supported: it no
    longer gets security fixes, and those advisories are still open on it.
  - `createGraft`, `MdxBody` and `revalidateContent` work on 15 and 16. On
    Next.js 15, tag your reads with `unstable_cache(fn, keys, { tags: tagsFor(...) })`.
    The Next.js guide shows both paths.
  - `updateContent` still needs Next.js 16. On 15 it now throws a `GraftError`
    with code `FRAMEWORK_VERSION_UNSUPPORTED` whose `fix` names
    `revalidateContent`. Before, the package imported `updateTag` by name, and
    Next.js 15 does not export it.
  - `@usegraft/sdk-next/config`, `@usegraft/sdk-core/db` and
    `@usegraft/studio/panels` now resolve their types under
    `moduleResolution: "node"`, the setting Next.js 15 writes into a new
    tsconfig. Before, those imports had no types there, and reads came back
    typed as `unknown`.

  `FRAMEWORK_VERSION_UNSUPPORTED` is a new error code, with an entry in the error
  reference and in `explain_error`.

## 1.0.0-beta.2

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

## 1.0.0-beta.0

### Minor Changes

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

### Patch Changes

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

## 0.1.1

## 0.1.0
