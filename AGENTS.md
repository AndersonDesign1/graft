# Working in this repository

Instructions for any coding agent working in this repository. `CLAUDE.md`
points here.

Graft is an open-source CMS that keeps content as MDX in Git, checks it with
one Zod schema, and lets agents operate it over MCP. Read `CONTEXT.md` for the
words, `CONVENTIONS.md` before writing code, and `CONTRIBUTING.md` for what
gets turned down.

## Load the right skill first

Skills live in `.agents/skills/` (`.claude/skills` links to it).

| Before you                                  | Load                                    |
| ------------------------------------------- | --------------------------------------- |
| Start any non-trivial task                  | `graft-workflow` (it picks a playbook)  |
| Say a change works                          | `graft-verify`                          |
| Touch anything a person sees                | `graft-design`, which reads `DESIGN.md` |
| Write any words: docs, errors, commits, PRs | `graft-writing`                         |
| Add, change, review or delete a test        | `graft-testing`                         |
| Build or change a marketing page            | `graft-landing`                         |

## Facts that save you an hour

- PRs target `main`, the only long-lived branch.
- Build with `pnpm -r --filter <pkg>... run build` if `pnpm build` (Turbo)
  fails with `Exec format error` in a container.
- Run tests and CLI calls through `.agents/skills/graft-verify/scripts/offline.sh`.
  A cloud session's environment can hold live keys for a real database, Neon
  project, bucket and GitHub token, and integration tests read them.
- Every published-package change needs a changeset (`pnpm changeset`). A
  breaking one starts with `**BREAKING:**` and needs an entry in
  `examples/docs-site/content/docs/upgrading.mdx` under the version it will
  release as; `pnpm check:upgrading` names that version.
- Every error that crosses a package boundary is a `GraftError` with a `fix`.
  After changing one, run `pnpm docs:errors`.
- CLI commands and flags are declared once, in `packages/cli/src/registry.ts`.
  After changing one, build the CLI and run `pnpm docs:cli`.
- Docs ship inside the packages, each page once, written by `prepack` from
  `examples/docs-site/content/docs`. A new package or framework guide goes in the
  lists in `scripts/package-docs.mjs`, which also name the few packages that
  carry none.
- `packages/mcp/registry/*/graft/` and `examples/*/graft/` are copies on
  purpose. Change both; `pnpm check:registry-drift` checks them.

## Never

- Push to `main`, publish, or deploy unless asked. Commits and
  pushes to your own working branch are fine.
- Delete or change anything on a real external service without the user's
  say-so.
- Silence a lint rule, skip a test, or weaken a `check:*` script to get green.
- Put a private prompt, a chat transcript or a credential in a commit, a
  changeset or a PR.
- Compare Graft with another CMS in the docs, the site or the README. A guide
  for moving from one is fine; a page on why Graft is better is not.
- Put research or competitive analysis in a commit, an issue or a PR. This
  repository is public. Give it to the user privately (a private doc, or the
  chat), and file only the concrete work that comes out of it.

## Rules and what enforces them

When the user corrects an agent, fix the mistake and add or update a row
(see `graft-workflow/playbooks/correct.md`). A rule enforced only by this
file is a candidate to move up into a check.

| Rule                                                                                                                          | Enforced by                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Formatting matches the repo                                                                                                   | `pnpm format:check`, pre-commit hook                                                       |
| PR titles are Conventional Commits, lowercase after the colon, no period                                                      | `Conventional title` check on every PR                                                     |
| No slop patterns in TypeScript                                                                                                | `pnpm lint` (anti-slop plugin)                                                             |
| JSX meets Outtrue's accessibility, motion and design-system rules; Studio uses its primitives                                 | `pnpm lint` (Outtrue, `react` and `jsx-a11y` plugins)                                      |
| A lint disable comment says why after `--`                                                                                    | `outtrue/disable-needs-reason`                                                             |
| Stylesheets have no invalid values, deprecated properties or duplicate selectors                                              | `pnpm lint:css` (Stylelint)                                                                |
| Registry copies stay in sync                                                                                                  | `pnpm check:registry-drift`                                                                |
| The error reference matches the code                                                                                          | `pnpm check:error-docs`                                                                    |
| The CLI reference and README command table match the command registry                                                         | `pnpm check:cli-docs`                                                                      |
| Every published package ships its docs, and links in them resolve                                                             | `pnpm check:package-docs`                                                                  |
| A published package stays under its size limit                                                                                | `pnpm check:package-size`                                                                  |
| Every breaking change has an Upgrading entry before it ships                                                                  | `pnpm check:upgrading`                                                                     |
| A changeset opens with a sentence short enough to be its title on the changelog page                                          | `pnpm check:changelog`                                                                     |
| Static-engine commands never load drizzle-orm or the Postgres driver                                                          | `packages/cli/src/static-startup.test.ts`                                                  |
| Every docs route builds                                                                                                       | `pnpm check:site`                                                                          |
| Coverage never drops                                                                                                          | `pnpm coverage` floors                                                                     |
| New dependencies are at least three days old                                                                                  | `minimumReleaseAge` in `pnpm-workspace.yaml`                                               |
| An agent can learn Graft from MCP alone                                                                                       | `pnpm test:cold-agent`                                                                     |
| No mono labels, literal colors, undefined variables, odd font weights or `transition: all` in the docs and Studio stylesheets | `pnpm check:design`                                                                        |
| Studio padding, margins and gaps come from the `--space-*` scale                                                              | `pnpm check:design`                                                                        |
| No em dashes in docs-site MDX prose, every `CodeBlock` has a title                                                            | `pnpm check:design`                                                                        |
| Tests never reach live Neon, S3 or GitHub by accident                                                                         | `RUN_LIVE=1` gate on the live suites, and `.agents/skills/graft-verify/scripts/offline.sh` |
| Tests await events, never sleep for a guessed duration                                                                        | `anti-slop/no-sleep-in-tests`                                                              |
| A skipped test says why                                                                                                       | `anti-slop/no-unreasoned-test-skip`                                                        |
| An integration test that needs a scratch database fails in CI instead of skipping                                             | `createScratchDatabase` and the scratch setups throw under `CI`                            |
| A marketing page is previewed by the user before it is pushed                                                                 | `graft-landing` only                                                                       |
| A redesign keeps every section the old page had unless the user agrees to cut it                                              | `graft-landing` only                                                                       |
| Visual changes are rendered before they are claimed                                                                           | This file and `graft-design` only                                                          |
| Research and competitive notes stay out of the public repo, issues and PRs (issue #160 posted one)                            | This file only                                                                             |
| Docs and site never compare Graft with another CMS; migration guides are fine                                                 | This file only                                                                             |
