/**
 * The Graft MCP server — the agent surface over a project's content + functions.
 *
 * Tools mirror the file-first model: reads come from the MDX files (git is
 * authoritative), writes go through the same validate → write file → compile
 * pipeline a human uses, so every change lands as a plain file a git commit can
 * carry. Function tools reuse createFunctionsHandler so MCP and HTTP cannot
 * diverge on auth, audit, rate limits, or the human gate. Every failure
 * crossing this boundary is GraftError JSON with a `fix`.
 *
 * See docs/design-notes/agent-mcp.md for the product bar and non-goals.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createApprovalElicitor } from "./approval-elicitation";
import type { GraftMcpOptions } from "./options";
import { openToolDeps } from "./tool-deps";
import { listToolsWithOwnZod } from "./tool-list";
import { registerTools } from "./tools/all";
import { registerContentReadTools } from "./tools/content";
import type { RegisterSurface } from "./tools/deps";
import { registerErrorTools } from "./tools/errors";
import { registerCollectionIntrospection } from "./tools/introspection";
import { registerPackageTools } from "./tools/packages";
import { registerContentPrompts } from "./tools/prompts";
import { registerDocumentResources, registerSchemaResource } from "./tools/resources";
import { VERSION } from "./version";

export type { GraftMcpOptions } from "./options";

/**
 * What a public documentation server needs, which is much less than the full
 * one. No `functions`, no `actor`, no asset store, no approval elicitation:
 * omitting them from the type is what keeps them from being configured by
 * accident on a mount that answers the internet.
 */
export type DocsMcpOptions = Pick<
  GraftMcpOptions,
  | "contentDir"
  | "collections"
  | "db"
  | "staticIndexPath"
  | "branchId"
  | "scope"
  | "name"
  | "version"
>;

function buildServer(options: GraftMcpOptions, register: RegisterSurface): McpServer {
  const deps = openToolDeps(options);
  const server = new McpServer({
    name: options.name ?? "graft",
    version: options.version ?? VERSION,
  });
  const listTools = listToolsWithOwnZod(server);

  // The default stays the out-of-band flow, which is the one a remote agent
  // with no human attached must get.
  if (options.approvalElicitation) {
    deps.elicitApproval = createApprovalElicitor({
      server,
      db: () =>
        deps.requireDb(
          "approval elicitation",
          "Approvals gate destructive operations on operational data, which a static project does not have.",
        ),
      decider: options.approvalElicitation.decider,
    });
  }

  register(server, deps);
  listTools();
  return server;
}

/**
 * The whole surface: read, author, delete, run functions, browse the registry,
 * decide approvals.
 */
const FULL_SURFACE: RegisterSurface = (server, deps) => {
  registerTools(server, deps);
  // Not tool groups. Resources make documents addressable, so a client can
  // attach one as context instead of spending a turn fetching it; prompts
  // offer the project's workflows filled in from the live schema.
  registerDocumentResources(server, deps);
  registerSchemaResource(server, deps);
  registerContentPrompts(server, deps);
};

/**
 * Documentation only: find a page, read it, understand a failure.
 *
 * The set is chosen to match what docs platforms already publish. Mintlify
 * generates a docs MCP for every site it hosts — public, unauthenticated,
 * strictly read-only, offering search plus navigating and reading the docs
 * filesystem. Cloudflare runs a documentation server separately from its
 * authenticated API server. Agents arrive expecting this shape.
 *
 * What is missing is missing on purpose, and mostly it is not about writes.
 * `describe_schema` carries the project's functions, `list_registry` its owned
 * primitives, and `list_branches` / `list_compilations` / `list_approvals` its
 * operations. Those are all reads, which is exactly why "read-only" is the
 * wrong test for what belongs on a public endpoint.
 *
 * Prompts are absent too: three of the four instruct `write_content`, which is
 * not here, and telling a stranger how to author into someone else's project
 * is not documentation.
 */
const DOCS_SURFACE: RegisterSurface = (server, deps) => {
  registerCollectionIntrospection(server, deps);
  registerContentReadTools(server, deps);
  registerErrorTools(server, deps);
  // Passes the test above: it carries nothing about the project, only which of
  // Graft's own packages exists and when you would want it. That is
  // documentation in the plainest sense, and "what do I install" is the first
  // question a stranger's agent asks.
  registerPackageTools(server, deps);
  registerDocumentResources(server, deps);
};

export function createGraftMcp(options: GraftMcpOptions): McpServer {
  return buildServer(options, FULL_SURFACE);
}

/**
 * A public, read-only documentation server.
 *
 * A separate factory rather than a flag on `createGraftMcp`, because the
 * safety property worth having is that the closed mount gains no new way to be
 * opened. There is no option here that widens the surface; reaching the wider
 * one means calling the other function.
 *
 * Serve it at `/mcp` on the docs domain, which is where clients look.
 */
export function createDocsMcp(options: DocsMcpOptions): McpServer {
  return buildServer({ ...options, functions: undefined }, DOCS_SURFACE);
}
