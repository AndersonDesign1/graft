# @usegraft/db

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
- 2fe8a9d: Studio on your machine and a local MCP server no longer undo each other's work:

  - Saves, deletes and discards are checked and written one at a time, also when `graft studio` and `graft mcp` run as two programs. Deleting an entry while another save started to point at it used to pass both checks.
  - `write_content` refuses to replace a file that changed while it was being checked, with `CONTENT_CONFLICT`.
  - Two commits made at the same moment are both kept, and a commit made in a terminal meanwhile isn't undone.
  - Reverting to an earlier commit also removes the entries added after it.
  - The index always ends up with the newest version of a file, however many saves are being indexed.

- 2fe8a9d: Studio won't delete a file the live site still shows. An unpublished draft that dropped the image used to make it look unused. Uploading a file while the same one is being deleted no longer leaves it out of the media library.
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

- 2fe8a9d: **BREAKING:** `@usegraft/db` no longer exports `recordSignIn`, and `setPassword` needs the hash it replaces. This only affects code that calls them directly; Studio's sign-in works as before.

  A password that changes while it is being checked is now handled safely:

  - A password reset now ends every session made with the old password. A sign-in already being checked could still get one after the reset.
  - A password change no longer overwrites a reset that landed while the current password was being checked.
  - Wrong passwords are counted before they are checked, so many guesses sent at once stop at the limit. Each used to be checked before any was counted.
  - Wrong guesses at the current password on the change-password form now count toward the same limit.

  Call `countPasswordTry` before checking a password and `finishSignIn` after it, and pass `currentHash` to `setPassword`.

- 2fe8a9d: `graft pull`, `graft push` and `graft mirror` keep files, Git and the database in step when someone publishes meanwhile:

  - `graft pull` writes the same version it records. It could record an older one, and the next `graft push` would then undo the newer publish.
  - `graft push` checks references and updates the index in the same step that makes the files live. A file that points at a deleted document is refused, instead of going live and failing afterwards.
  - The mirror commits the version it records, and looks again when it finishes. A publish that landed while another mirror was running used to wait for the next publish.
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Minor Changes

- d2ad2d0: Graft runs on a Cloudflare Worker, with Postgres reached through Hyperdrive. `createGraftWorker` from `@usegraft/cli/cloudflare` serves what `graft serve` serves: functions, MCP, the content API, `/healthz` and Studio. Each isolate applies Graft's pending schema migrations on its first request, and a Cron Trigger runs `content.mirror = { mode: "batch" }`. The project's content must live in the database. `deploy/cloudflare` is a template with a Deploy to Cloudflare button that asks only for a Postgres connection string and the Studio secret.

  `@usegraft/db` adds `createHyperdriveDb`, a client with Hyperdrive's options that prepares the queries Drizzle sends unprepared, and `runBundledMigrations`, which applies the shipped migrations from data, for a runtime with no filesystem. `@usegraft/studio`'s `createStudioHandler` takes `readUiFile` to serve its screens from somewhere other than `dist/ui`.

### Patch Changes

- af56d82: A Studio agent token is now identified by its own id, so two tokens with the same name no longer share history and approvals. A draft made through an issuer's token is keyed by the issuer and the subject, so it no longer shares a branch with a person of the same name. Entries recorded under the old `token:<name>` id keep it.
- af56d82: **BREAKING:** a granted approval now expires after 24 hours and can only be spent by the caller that asked for it, on the branch it was asked on. Migration 0014 replaces `graft_consume_approval` with a five-argument version, so run `graft db migrate` before the new server starts.

  Agent actors can no longer decide approvals, whatever scopes they hold. One caller can hold at most 20 pending requests, and `listPendingApprovals` takes `limit` and `offset`. `graft harden` now revokes every right on the Graft tables from the role before it grants, and the container entrypoint quotes the role name and password it passes to Postgres.

- fb32a09: Submitting drafts for review, and publishing from a local Studio, now refuse a draft that changed after the person reviewed it, as a direct publish already did.
- af56d82: Removing someone from People now ends their open invitations and reset links, and a link made before the removal no longer brings the account back.
- af56d82: Full-text search clamps its row cap to `MAX_RECORD_LIMIT`, the same ceiling `listRecords` uses. The constant now lives in `@usegraft/contracts` and `@usegraft/core` still exports it.
- 89388ec: Deciding an approval with the runtime database login now answers `APPROVAL_NEEDS_OPERATOR`, with a fix naming `graft approve <id>` and the operator's database URL, instead of a Postgres permission error. `GET /approvals` reports `cannotDecide`: why this caller cannot decide here (the database login, no sign-in, or a role without `approvals:decide`), or `null` when they can. Studio's inbox shows Approve and Deny only on `null`, and otherwise one line on how the request gets decided. `canDecideApprovals` in `@usegraft/db` reads the privilege once per connection.
- Updated dependencies [3d47947]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/contracts@1.0.0-beta.13

## 1.0.0-beta.12

### Patch Changes

- 39a1415: `graft create` with no answers now makes a Next.js blog whose content is files in git, with no database: `--edit online` (or `--database new`) still makes or connects one, but it is no longer the default. A new site's `npm run dev` runs `graft dev --studio`, which serves Studio next to the site and recompiles as you edit, and the SQLite experimental warning no longer prints.
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [2637e34]
  - @usegraft/contracts@1.0.0-beta.11

## 1.0.0-beta.10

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

- 152d293: A reader from `openStaticIndex` now sees each recompile. A compile replaces
  the index file rather than writing into it, and an open reader kept reading
  the file it opened, so a dev server showed the content from when it started
  until it restarted. Each read now checks whether the file was replaced and
  reopens it if so.
- Updated dependencies [2ef105b]
  - @usegraft/contracts@1.0.0-beta.10

## 1.0.0-beta.9

### Minor Changes

- 42213aa: Static projects no longer load the Postgres code. `@usegraft/db/static` is a new entry with the SQLite content index, the content diff, the search query check and branch scopes, and no drizzle-orm or Postgres driver behind it. Core, the compiler and the MCP server load the rest of `@usegraft/db` only inside the functions that talk to Postgres. On a 50-page static site, `graft content get` went from about 950 ms to about 480 ms. Everything in `@usegraft/db/static` is still exported from `@usegraft/db`.

### Patch Changes

- Updated dependencies [9a17a95]
- Updated dependencies [acb4a84]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9

## 1.0.0-beta.8

### Minor Changes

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

- d854102: `autoJoinAccount` creates a Studio account for an email that has never had one, with a given role. It returns null for an email that has or had an account, so someone an admin removed is not brought back, and null before the owner exists, so the first visit can still claim the Studio.
- ef9af08: `acceptInviteForEmail` uses the newest open Studio invitation for an email, for someone who proved they own the address another way, such as a verified email from GitHub, Google or single sign-on. It only creates or restores an account: for someone who can already sign in, an invitation is a password reset and still takes its link. An account made that way stores `NO_PASSWORD_HASH`, and `StudioAccount.hasPassword` says whether an account has a password.
- 36472f3: References are checked before a write, not after it. A local Studio save, bulk edit, delete or discard, and MCP's `write_content` and `delete_content`, used to write or delete the file and then check references while updating the index. A refusal said nothing was saved while the file had changed, and the index no longer matched it. Now a refused write leaves every file as it was.

  - **`checkChange`** in `@usegraft/compiler` checks a change to a few files before it is written: the checks a compile makes of them, references included, and that nothing left as it is points at a document the change deletes or renames. It checks against the Postgres index, or the files when there is none.
  - **A stale index no longer refuses a good save.** A reference may name a file in the content folder the index hasn't caught up with, such as one a `git pull` brought in.
  - **On the static index or with none,** deletes and discards are checked too, and a reference already broken somewhere else no longer refuses an unrelated save. `graft compile` still reports it.
  - **`checkRemoval` takes `contentDir`,** and checks against the files there when it is given no `db`.
  - **Publishing in a database-sourced project checks references once it holds the content lock.** Two publishes at once, one deleting a category and one pointing a product at it, could each pass against the state before the other. `publishDrafts` in `@usegraft/db` accepts the index rows as a function of the live documents for this.
  - **A bulk edit is checked as a batch before anything is written,** and sets a field on at most 500 entries at once. A file that fails to write partway is reported with the others, and the ones written still reach the index.

- 41c371f: A local Studio save now updates the index for the file it wrote, instead of
  recompiling the whole content tree. On a 2,000-product catalog a save took
  1.6 seconds and now takes about 100 milliseconds.

  The save checks the file with the same rules as `graft compile` (the schema,
  MDX safety, unique slugs) and records a compilation with the commit it was
  read at, so the compile history still lists it. Other files are left as they
  are: a file changed outside Studio reaches the index on the next
  `graft compile`. One broken file elsewhere in the tree no longer makes every
  save fail.

  Two functions make this available outside Studio:

  ```ts
  import { compileDocuments } from "@usegraft/compiler";

  // Read, validate and project two files; a missing one comes off the index.
  await compileDocuments({
    contentDir,
    collections,
    db,
    paths: ["products/wool-hat.mdx"],
  });
  ```

  `projectDocuments` in `@usegraft/db` is the projection underneath, and it is
  the one a database-sourced publish already used. It changes only the rows it
  is given, refuses a slug another live file holds with `SLUG_NOT_UNIQUE`, and
  removes a row whose file no longer produces it.

### Patch Changes

- @usegraft/contracts@1.0.0-beta.8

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

- e8b55ac: Studio keeps each entry's history, puts every decision in one inbox, and
  shows what was published lately.

  - **History.** The entry's panel has a History tab. It lists every published
    version with who made it and when. Open one to see how the entry differs
    from it now, then restore it as a draft. History comes from the published
    revisions when content is in the database, the production branch's commits
    on GitHub, and the checkout's commits locally. New API routes:
    `GET /entry/history` and `GET /entry/version`.
  - **Inbox.** Changes sent for review and agents asking before a destructive
    call share one inbox, with a count in the sidebar. When content is in the
    database, someone who can publish publishes a review from there. Approvals
    move out of the Developer views, and old `#/dev/approvals` links open the
    inbox.
  - **Home.** A "Recently published" feed lists who published what, with
    links to the entries (`GET /activity`).
  - Content stores gain optional `history`, `readVersion` and `activity`
    methods. `DatabaseStore` and `GitHubStore` implement them, and
    `@usegraft/db` adds `publishedHistory`, `recentlyPublished` and
    `readPublishedRevision`.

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

### Minor Changes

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

- Updated dependencies [15568eb]
- Updated dependencies [e2829b4]
  - @usegraft/contracts@1.0.0-beta.0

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

- 02690dd: An approval is filed pending by construction.

  Migration `0009_pending_by_construction` adds a `CHECK` on `approvals.status`
  and a `BEFORE INSERT` trigger that refuses any insert naming a status other
  than `'pending'`, or carrying a decision in `decided_by`, `decided_at`,
  `decided_role` or `decided_by_kind`.

  The column-scoped INSERT grant already stopped a hardened runtime role from
  filing an approved approval. That is a grant list, and a grant list is a thing
  someone edits. This puts the same rule in the table, so it holds for every role
  including the owner, and no future change to `runtimeRoleGrantsSql` can quietly
  reopen it.

  The trigger raises rather than coercing the row to `'pending'`. A caller trying
  to file a decision has a bug or is an attacker, and silently rewriting the row
  would hide both.

  Deciding is an `UPDATE` and is untouched.

  **Requires a migration.** Run `graft db migrate` (or
  `node packages/db/scripts/migrate.mjs`) before serving on an existing database.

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

- 52d7488: The hardened runtime role can project content, and the container hardens by
  default.

  `graft harden` denied the runtime role `INSERT`/`UPDATE` on `content_index` and
  `compilations`, so hardening cost a deployment its MCP content writes. That made
  the second layer of the approval gate something you traded a working feature
  for, which is why it was opt-in and applied to nothing.

  The denial was not buying what it looked like. `write_content` writes the MDX
  file and then compiles, and compile is the step that reaches Postgres, so
  whoever holds the runtime credential could already project content through the
  application. Withholding the grant removed a feature, not a capability.

  The property worth enforcing is narrower and untouched: no `UPDATE` on
  `approvals`, so `pending → approved` stays unreachable for the runtime even with
  raw SQL. Removals are a soft delete, so `DELETE` on `content_index` stays
  ungranted, and `migrations_applied` stays operator-only.

  **Security fix, found reviewing the above.** The `approvals` INSERT grant was
  table-level, and `status` is plain text with a `DEFAULT` rather than a `CHECK`.
  Postgres lets a table-level `INSERT` grantee name every column, so the runtime
  credential never needed to flip a pending row: it could file one that was
  already `'approved'` and consume it, and `decideApproval` (with its
  separation-of-duties predicate) would never run. Withholding `UPDATE` alone was
  not the control it read as. The grant is now column-scoped to the seven columns
  an approval request actually writes, so `status`, `decided_by`, `decided_at` and
  `decided_role` fall back to their defaults.

  This predates the changes above, but shipped dormant behind an opt-in nobody
  ran. Turning hardening on by default is what would have made it live.

  **Breaking:**

  - `runtimeRoleGrantsSql` emits two more `GRANT` statements. Re-run
    `graft harden <role>`; existing hardened roles keep working with the old,
    narrower grants until you do.
  - The all-in-one container serves under the hardened runtime role by default.
    Set `GRAFT_HARDEN=0` for the previous behaviour. `GRAFT_MODE=serve` stays
    opt-in, because there the database is yours rather than the container's.

  See `docs/adr/0005-hardening-is-the-default-where-the-container-owns-the-database.md`.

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
- Updated dependencies [f423a6e]
- Updated dependencies [ed103a8]
- Updated dependencies [301c817]
  - @usegraft/contracts@0.2.0

## 0.1.1

### Patch Changes

- @usegraft/contracts@0.1.1

## 0.1.0

### Patch Changes

- @usegraft/contracts@0.1.0
