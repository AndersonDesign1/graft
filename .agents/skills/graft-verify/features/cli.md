# CLI: init and compile

A developer scaffolds a project, compiles content, and reads a clear error with
a fix when a file is wrong.

## Sub-features

- `cli.init`: `graft init [dir]` writes `graft.config.ts`, `graft/index.ts`,
  `content/pages/home.mdx`, `llms.txt`, `.gitignore` and the agent files, then
  installs the Graft packages `package.json` is missing (none without one).
- `cli.agents`: `graft agents` writes the agent files (`AGENTS.md`, `CLAUDE.md`,
  `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.codex/config.toml`) into
  a project that already has Graft, adding to the ones it has.
- `cli.compile`: `graft compile` validates every file and writes the index.
- `cli.compile-error`: a bad frontmatter field stops the compile with
  `SCHEMA_VALIDATION_FAILED` and a `fix` line.
- `cli.content`: `graft content list|get|search|write|set|delete` run the
  project's MCP tools in-process, on either engine. `--json` is exactly the
  tool's answer; `graft mcp call <tool>` runs any tool by name.
- `cli.sync`: in a database-sourced project, `graft pull`, `graft push` and
  `graft mirror` move content between Postgres, the files and GitHub.
- `cli.check`: `graft check` validates the files with no database.
- `cli.create`: `graft create [dir]` (what `npm create graft` runs) writes a
  site from a template, makes or connects a database, installs, migrates and
  loads example content.
- `cli.doctor`: `graft doctor` prints the setup checklist and the next step;
  MCP `setup_status` returns the same.
- `cli.usage`: a typo or a flag the command does not declare stops it before it
  runs, names the closest match, and exits 2. `graft help <command>` and
  `graft <command> --help` print the same text, generated from
  `packages/cli/src/registry.ts`.
- `cli.json`: every command that prints data takes `--json`: one JSON object
  on stdout, messages on stderr, and a failure as one JSON line on stderr.

## How to get to it (user POV)

- A terminal in a project folder: `npx @usegraft/cli@latest init`, then
  `npx @usegraft/cli@latest compile`.
- The getting-started guide and its agent prompt.

## Driving it with the CLI

Preconditions: `REPO` and `O` from the skill's Launch step, a sandbox from `scripts/sandbox.sh`, `cd "$P"`, and
`G="node $REPO/packages/cli/dist/index.js"`.

- **Compile succeeds.** `$O $G compile; echo exit=$?`
  prints `Compiled 1 doc(s) @ no-git: +0 added, ~0 changed, -0 removed, 1 unchanged`
  (the sandbox already compiled once) and `exit=0`.
- **Compile rejects a bad field.**
  `printf -- '---\ntitle: About\ntagline: 42\n---\nHi.\n' > content/pages/about.mdx`
  then compile. Expect:
  `error SCHEMA_VALIDATION_FAILED: pages/about.mdx does not match collection "pages"`,
  a `fix:` line naming `tagline`, a `details:` JSON line, and `exit=1`.
- **The fix works.** Quote the value (`tagline: "42"`), compile again, expect
  `+1 added`.
- **A typo is caught, not ignored.** `$O $G complie; echo exit=$?` prints
  `graft: unknown command "complie".`, then
  ``Did you mean `graft compile`? Run `graft --help` to list the commands.``,
  and `exit=2`. `$O $G init --apply` exits 2 with
  `unknown option "--apply" for graft init.`
- **JSON for a script.** `$O $G check --json` prints `{"documents":1,"problems":[]}`
  on stdout. `$O $G compile --json --bogus 2>&1 >/dev/null` prints one JSON line
  whose `error` is `USAGE_INVALID`, and stdout stays empty. In a Postgres
  sandbox, `$O $G branch --json` prints `{"branches":[…]}`.
- **The reference matches the CLI.** After a registry change, `pnpm build`
  then `pnpm check:cli-docs`; `pnpm docs:cli` rewrites the page and the README
  table.
- **Agent setup adds, never replaces.** In a sandbox, put a server of your own in
  `.mcp.json` and a line in `AGENTS.md`, run `$O $G agents`, and check both are
  still there beside Graft's. A second run prints "already set up" and changes
  nothing. Start the server from the config it wrote, as an agent does, with
  `command` and `args` from `.mcp.json`.
- **Packages carry their docs.** `pnpm check:package-docs` checks the plan. For
  one package, `cd packages/sdk-next && pnpm pack` and list the tarball:
  `docs/index.md` names the version in its `package.json`.
- **Content list** (either sandbox): `$O $G content` prints
  `pages/home  (Hello, Graft)  pages/home.mdx`.
- **Content round trip.** `$O $G content get pages/home > home.mdx`, edit the
  tagline, then `$O $G content write pages/home --file home.mdx` prints
  `Wrote pages/home.mdx on branch "main": +0 added, ~1 changed, -0 removed.`
- **Delete needs a person** (Postgres sandbox): `$O $G content delete pages/about`
  exits 3 and its `fix` names `graft approve <id>` and the retry with
  `--approval <id>`; after approving, the retry deletes the file.

- **Pull and push** (database-sourced sandbox, see `studio.md`): `$O --db "$URL" $G pull`
  lists the files it updated. Edit one, `$O --db "$URL" $G push` prints
  `Published 1 file(s)`. Publish the same document over MCP
  (`GRAFT_DEV_SCOPES=content:publish`, `write_content` then `publish_drafts`),
  edit the file again, and push: `error CONTENT_CONFLICT` and nothing is written.
  `graft pull` then lists it under "changed both here and in the database".
- **Mirror** without a real repository: serve the in-memory GitHub with a
  script that calls `createGitHubFake().listen(0)` from
  `packages/core/dist/compiler/testing.js`, then run
  `$O --db "$URL" env GRAFT_GITHUB_REPO=acme/site GRAFT_GITHUB_TOKEN=test-token GRAFT_GITHUB_API_URL=<printed url> $G mirror`.
  A second run prints "Git already has everything that is published."

- **Create, then build the Next.js site.** Inside the repo (so `@usegraft/*`
  resolve), `$O $G create packages/cli/.test-tmp/blog --template blog
  --framework next --edit code --database none --no-install` prints
  `✓ Wrote a blog site with Next.js`. Link
  `packages/sdk-next/compat/next16/node_modules` into it as `node_modules`
  (copy `packages/sdk-next/dist` over the injected copy first, as
  `compat/smoke.mjs` does), run `$G compile`, then `node_modules/.bin/next
  build` and `next start -p 3217`. `/` lists "Hello, world" above "How we
  work", and `/posts/hello-world` renders its body.
- **Create, build and serve a site in any other framework.** First build the
  CLI and the adapter with everything they import
  (`pnpm -r --filter "@usegraft/cli..." --filter "@usegraft/sdk-<framework>..." run build`,
  with `astro`, `react-router` or `tanstack-start` for `<framework>`),
  and have Chromium for Playwright 1.63.0
  (`pnpm --filter sdk-sveltekit-compat-kit3 exec playwright install chromium`).
  Then, from the repo root,
  `$O node scripts/smoke-create.mjs --framework <framework>` (`astro`, `react-router` or
  `tanstack-start`) makes the site, installs this checkout's packages packed
  as npm would see them, builds, serves and drives it in Chromium, and runs
  the dev loop. It ends with `All checks passed for --framework <framework>.`
- **Online editing goes live.** `create` with `--edit online --database
  "$URL" --no-install` against an empty scratch database, then `content
  import`, `doctor` (all pass except the Studio sign-in warning), `next
  start`, and `graft studio`. Save and publish an entry over the Studio API;
  the next request to the site shows it.
- **Never run `--database new` in a test.** It makes a real database on an
  outside service. The unit tests fake that service's answers.

- **A hosted site** (Postgres sandbox, `XDG_CONFIG_HOME` set inside it):
  start `graft serve --studio --port 3913` on loopback, mint a token with
  `curl -X POST http://127.0.0.1:3913/api/studio/v1/agents -H 'content-type: application/json' -d '{"name":"cli","access":"write"}'`,
  stop it, and start it again with `--host 0.0.0.0` so tokens are enforced.
  `printf %s "$TOK" | $G login http://127.0.0.1:3913 --with-token` prints
  `Logged in to http://127.0.0.1:3913 as token:cli (...)`, and `hosts.json`
  is mode 600. From an empty folder, `$G content list --remote` lists the
  sandbox's documents, `$G content delete pages/x --remote` exits 3,
  `$G api workspace` prints the token's user, and `GRAFT_TOKEN=bad $G content list --remote`
  exits 4. Kill the server by its PID.

## Gotchas

- Anything `graft mcp` prints to stdout breaks the protocol stream, including a
  log line from a hook. Log to stderr.

- `graft content delete` on the static engine answers `NEEDS_DATABASE`:
  approvals are a Postgres table. Drive the delete, approve, retry loop in a
  Postgres sandbox.
- Node prints `ExperimentalWarning: SQLite is an experimental feature` on
  stderr. It is not a failure.
- Without `$O`, a command that touches the database reaches whatever the
  environment's `DATABASE_URL` points at. The CLI reads the project's `.env`
  only for variables that are not already set, so a Postgres sandbox's
  `.env` applies only once `$O` has removed the environment's value.
