/**
 * The MCP server for this site — the agent surface over content/ + functions.
 * Registered in the repo-root .mcp.json; agents get content tools plus
 * list_functions / describe_function / run_function (same gates as POST /api/fn).
 *   pnpm mcp   (stdio; meant to be launched by an MCP client, not by hand)
 *
 * Prefer `graft mcp` from the project root for the generic install path
 * (see docs/design-notes/agent-mcp.md); this script keeps the example name
 * and wires the full Better Auth actor resolver.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb } from "@usegraft/core/db";
import { createGraftMcp, serveStdio } from "@usegraft/mcp";
import { collections, functions } from "../graft.config";
import { resolveActor } from "../lib/actor";

const here = fileURLToPath(new URL(".", import.meta.url));

try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* rely on the ambient environment */
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set — add it to the repo-root .env.");
  process.exit(1);
}

const handle = createDb(url);
const server = createGraftMcp({
  name: "graft-landing-page",
  contentDir: resolve(here, "../content"),
  collections,
  functions,
  db: handle.db,
  actor: resolveActor,
  // The identity THIS connection has, as opposed to the resolver that vets
  // tokens on run_function's synthetic requests. Without it the scope checks on
  // write_content / put_asset / delete_content have nothing to compare against.
  // This is a local stdio server the developer started, so it carries the same
  // content scope `graft mcp` grants — and deliberately not approvals:decide,
  // so filing and deciding stay separate identities.
  connectionActor: { kind: "agent", id: "landing-page-mcp", scopes: ["content:write"] },
});

await serveStdio(server);
