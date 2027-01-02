<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/cli

**The command line for Graft CMS. Use it to add a CMS to your website, check your content, open the editor and connect an AI agent.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your website's content as Markdown in your own project, or in your own Postgres database. Run `graft init` once to set it up. After that, `graft dev` runs while you build, `graft studio` opens the editor for anyone who'd rather not touch code, and `graft check` finds mistakes before you publish.

[Documentation](https://graft.page/docs/cli-reference) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Add Graft to your project

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
npx graft compile               # checks the content and builds the index
```

`init` finds your framework and installs what it needs: core, the package for your framework, and this CLI. You need Node.js 22.16 or newer, and no database. To make a new site instead, run `npm create graft@latest my-site`.

Run `init` before any other `npx graft` command. The bare name `graft` on npm belongs to another project, so without the install, `npx graft` downloads the wrong package.

## The commands you'll use most

| Command                 | What it does                                                       |
| ----------------------- | ------------------------------------------------------------------ |
| `graft dev -- next dev` | Runs your dev server and checks your content again on every change |
| `graft studio`          | Opens Studio, the editor, in your browser                          |
| `graft check`           | Checks your content, and says which file to fix and how            |
| `graft add faq`         | Copies a ready-made block into your project as code you own        |
| `graft doctor`          | Checks your setup and prints the one thing to do next              |

## Add ready-made features

`graft add` copies the source of a feature into the `graft/` folder of your project. It's yours from then on, so no update will overwrite it.

| Name            | What you get                                                              |
| --------------- | ------------------------------------------------------------------------- |
| `comments`      | Comments that wait for your approval, with functions to post and moderate |
| `commerce`      | A product catalog in files, and orders in Postgres                        |
| `seo`           | Title, description and social image fields for any collection             |
| `hero`          | A page opening with a large heading and a button                          |
| `faq`           | A list of questions and answers                                           |
| `callout`       | A box for a note, a warning or a tip                                      |
| `picture`       | An image with a width and a caption                                       |
| `button`        | A link that looks like a button                                           |
| `scoped-access` | Permission names for your functions, kept in one place                    |

`comments` and `commerce` store data from your visitors, so they need Postgres. The blocks are React components.

## Connect an agent

`graft init` and `npm create graft` connect Claude Code, Cursor, VS Code and Codex for you. In a project that already has Graft, run this instead:

```bash
npx graft agents
```

The agent works under your schema, so a page that breaks it is refused with a message that says how to fix it.

## Use it in scripts

Commands that print data take `--json`, and every error carries a `fix`. Exit codes say what kind of failure it was, so a script or an agent knows [what to do next](https://graft.page/docs/cli#act-on-the-exit-code).

## Add a database when you need one

Form submissions, comments, orders and preview branches need Postgres. Set `DATABASE_URL`, change one line in `graft.config.ts`, and run two commands:

```ts
export const index = "postgres";
```

```bash
npx graft db migrate
npx graft compile
```

Before you deploy, [`graft harden`](https://graft.page/docs/hardening) gives your app a database login that can ask for an approval and can never grant one.

## Every command

<details>
<summary>Show the full list</summary>

<!-- graft:commands:start -->

| Command                   | What it does                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `graft create`            | Make a new site with a template, sample content, Studio and a website in your framework |
| `graft init`              | Add Graft to a project: its packages, graft.config.ts, content/ and agent setup         |
| `graft agents`            | Set up coding agents in this project: the CLI, the MCP server and AGENTS.md             |
| `graft import v0-cms`     | Turn a v0 CMS project into a Graft project: schema, content and llms.txt                |
| `graft doctor`            | Check the setup and print the one thing to do next                                      |
| `graft add`               | Copy a ready-made primitive and its dependencies into graft/; alone, list them          |
| `graft compile`           | Check every content file and build the index, once                                      |
| `graft dev`               | Compile on every change to content and graft.config.ts; run your dev server with it     |
| `graft check`             | Check every content file: schema, slugs, MDX safety and references                      |
| `graft content`           | List every document; the same as graft content list                                     |
| `graft content list`      | List the documents in one collection, or in all of them                                 |
| `graft content get`       | Print one document as an MDX file                                                       |
| `graft content search`    | Search the content by words and phrases                                                 |
| `graft content write`     | Create or replace a document, checked against the schema                                |
| `graft content set`       | Set one field on many documents                                                         |
| `graft content delete`    | Delete a document, once a person approves it                                            |
| `graft compilations`      | List recent compiles and what each one changed                                          |
| `graft asset put`         | Save a file to the asset store and print the frontmatter that points to it              |
| `graft drafts`            | List unpublished drafts, for content kept in the database                               |
| `graft drafts publish`    | Publish drafts, or ask for a review                                                     |
| `graft drafts discard`    | Throw away drafts, back to the published version                                        |
| `graft schema`            | Print each collection's fields, and the typed functions                                 |
| `graft fn`                | List the typed functions                                                                |
| `graft fn describe`       | Print one function's input schema and access rules                                      |
| `graft fn run`            | Run a typed function with a JSON input                                                  |
| `graft explain`           | Explain an error code: what it means and how to recover                                 |
| `graft mcp tools`         | List the MCP tools an agent sees for this project                                       |
| `graft mcp call`          | Call any MCP tool by name, as an agent would                                            |
| `graft mcp`               | Serve the project to an agent on this computer over stdio (MCP)                         |
| `graft serve`             | Run Graft over HTTP: functions, MCP, the Content API and /healthz                       |
| `graft studio`            | Open Studio, the editor, on this computer                                               |
| `graft studio invite`     | Print a sign-in link for a hosted Studio                                                |
| `graft studio setup-code` | Print the code a hosted Studio asks for on its first visit                              |
| `graft content import`    | Load the content files into the database, for a database-sourced project                |
| `graft pull`              | Write what is published into your files                                                 |
| `graft push`              | Publish the files you changed since your last pull                                      |
| `graft mirror`            | Commit what was published since the last run to GitHub                                  |
| `graft db migrate`        | Create or update the tables Graft needs; safe to run again                              |
| `graft db claim`          | Keep the free database graft create made                                                |
| `graft migrate`           | Run your own content and data migrations                                                |
| `graft harden`            | Give a database role the limited rights a deployed app needs                            |
| `graft approvals`         | List actions waiting for a person to approve them                                       |
| `graft approve`           | Approve an action; the caller then repeats its call with the id                         |
| `graft deny`              | Deny an action                                                                          |
| `graft branch`            | List branches                                                                           |
| `graft branch create`     | Create a preview branch                                                                 |
| `graft branch drop`       | Delete a branch: purge an overlay's rows, or delete a Neon fork                         |
| `graft merge`             | Merge a branch: replay its migrations, move its data, recompile                         |
| `graft ci changes`        | Print content-only=true when only content changed                                       |
| `graft ci skip-build`     | Exit 0 when a deploy can be skipped                                                     |
| `graft ci init`           | Write a workflow that runs graft check on content changes                               |
| `graft login`             | Save a token for a hosted site, for --remote and graft api                              |
| `graft logout`            | Forget a site's token on this computer                                                  |
| `graft auth status`       | Check each saved token against its site                                                 |
| `graft auth token`        | Print a site's saved token, for piping into another tool                                |
| `graft api`               | Call any Studio API route on a hosted site with the saved token                         |
| `graft help`              | Show help for a command or a topic                                                      |
| `graft commands`          | List every command; --json describes each one and its flags                             |

<!-- graft:commands:end -->

</details>

Run `graft <command> --help` for a command's flags, or read the [CLI reference](https://graft.page/docs/cli-reference).

## Where it fits

A Graft site needs three packages: [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), the one for your framework, and this one. It brings the editor and the MCP server with it, so keep it as a development dependency, and none of that goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/cli/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
