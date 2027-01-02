<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/mcp

**Lets you ask Claude Code, Cursor or another AI agent to write and update your website's content, within limits you set.**

It connects the agent to [Graft CMS](https://graft.page), an open-source CMS that lives in your own project, over MCP, the open standard that lets AI agents use tools. The agent can read your content, add a page or fix a typo on every product. It can't save a page that breaks your schema, or delete one without a person's approval.

[Documentation](https://graft.page/docs/mcp-tools) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Connect an agent

You don't need to install this package for that, because the CLI brings it. Run one command in your project:

```bash
npx @usegraft/cli@latest agents
```

It adds Graft to the settings of Claude Code, Cursor, VS Code and Codex, and leaves what is already there alone. `npm create graft` and `graft init` do this for you.

For any other client, add this to its MCP settings:

```json
{
  "mcpServers": {
    "graft": {
      "command": "npx",
      "args": ["--no", "graft", "mcp"]
    }
  }
}
```

Then ask for what you want: "Add a pricing page", or "Update the tagline on every product".

## What an agent can do

| Job                 | Tools                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| Learn your schema   | `describe_schema`, `list_collections`, `list_functions`                                          |
| Read and search     | `list_content`, `get_content`, `search_content`                                                  |
| Write               | `write_content`, `put_asset`                                                                     |
| Publish drafts      | `list_drafts`, `publish_drafts`, `discard_drafts`, when drafts live on GitHub or in the database |
| Run your functions  | `run_function`                                                                                   |
| Recover from errors | `explain_error`                                                                                  |

[MCP tools](https://graft.page/docs/mcp-tools) lists every tool and what it takes.

## What it can't do

- **Break your schema.** A page that doesn't match is refused, and the error says how to fix it.
- **Delete a page alone.** `delete_content` waits for a person to approve it. An agent can't approve its own request.
- **Put code in a page.** Graft refuses `{expressions}`, `import` and `export` in content.

## Serve it from your own app

Mount it in any route that takes a Web `Request`, so agents can work on a deployed site. This example uses Postgres. Without a database, pass `staticIndexPath` in place of `db`. Agents can then write only where the server can change its own files, which most serverless hosts don't allow.

```bash
npm i @usegraft/mcp @usegraft/core
```

```ts
import { createGraftMcpHandler } from "@usegraft/mcp";
import { collections, functions } from "./graft.config";
import { actor } from "./lib/actor"; // from @usegraft/core/auth
import { db } from "./lib/graft";

export const POST = createGraftMcpHandler({
  contentDir: "./content",
  db,
  collections,
  functions,
  actor,
});
```

If your app caches pages, also pass `onContentChange`, so a page refreshes when an agent edits it. Your [framework's guide](https://graft.page/docs/sdk-reference) shows how.

`actor` says who is calling, and a caller without a valid token gets a 401. [Connecting agents](https://graft.page/docs/connecting-agents) shows how to set it up, and how to let people sign in through your own provider.

## List and add blocks from code

`graft add` and agents take their ready-made features, such as comments or an FAQ, from a list in this package. You can read it from your own tool:

```ts
import { applyPlan, listItems, planAdd } from "@usegraft/mcp/registry";

console.log(listItems().map((item) => item.name));

const plan = planAdd(["faq"], { targetDir: process.cwd() });
console.log(plan.files.map((file) => file.relPath)); // what it would write

applyPlan(plan);
```

`applyPlan` stops if it would replace a file you changed, unless you pass `{ overwrite: true }`.

## Where it fits

It comes with the CLI, so an agent on your machine needs nothing more. Add it to your app only when agents should reach your deployed site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/mcp/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
