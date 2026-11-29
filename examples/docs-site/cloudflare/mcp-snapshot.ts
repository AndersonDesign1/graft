/**
 * Build-time snapshot of the public docs MCP, for the Cloudflare build only.
 *
 * Injected as a prerendered route when DEPLOY_TARGET=cloudflare (see
 * astro.config.mjs). It runs the real docs MCP handler (as src/pages/mcp.ts
 * builds it) in Node, where node:sqlite exists, and records what it answers: the tool list,
 * every document, every resource, every error explanation. The Worker in
 * cloudflare/worker.ts replays those answers and only computes search itself.
 * The build hook moves the file out of dist/, so it is bundled into the
 * Worker rather than served as a public asset.
 */
import { resolve } from "node:path";
import type { APIRoute } from "astro";
import { createDocsMcpHandler } from "@usegraft/mcp";
import { collections } from "../graft.config";
import { staticIndexPath } from "../src/lib/graft";

// Same factory and options as src/pages/mcp.ts. contentDir is taken from the
// build's cwd (this package) because import.meta.dirname points into the
// bundled prerender chunk, where ../../content does not exist.
const handler = createDocsMcpHandler({
  name: "graft-docs",
  contentDir: resolve(process.cwd(), "content"),
  collections,
  staticIndexPath,
});

type Json = Record<string, unknown>;

let nextId = 1;

async function rpc(method: string, params: Json = {}): Promise<Json> {
  const request = new Request("https://graft.page/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
  });
  const response = await handler(request);
  const body = (await response.json()) as { result?: Json; error?: Json };
  if (body.error) throw new Error(`${method} failed: ${JSON.stringify(body.error)}`);
  return body.result ?? {};
}

/**
 * A tool result, minus its text block when that block is just the
 * structuredContent pretty-printed (true of every tool here); the Worker puts
 * it back. Roughly halves the snapshot.
 */
async function call(name: string, args: Json = {}): Promise<Json> {
  const result = await rpc("tools/call", { name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }> | undefined;
  const sc = result.structuredContent;
  if (
    sc !== undefined &&
    content?.[0]?.type === "text" &&
    content[0].text === JSON.stringify(sc, null, 2)
  ) {
    const { content: _content, ...rest } = result;
    // Anything after the text block (get_content's resource links) is kept.
    const extraContent = content.slice(1);
    return { ...rest, textIsStructured: true, ...(extraContent.length > 0 && { extraContent }) };
  }
  return result;
}

/** Every combination of list_packages' optional filters, keyed by its arguments. */
async function allPackageListings(tools: Json): Promise<Record<string, Json>> {
  const tool = (tools.tools as Array<{ name: string; inputSchema: Json }>).find(
    (t) => t.name === "list_packages",
  );
  const props = (tool?.inputSchema.properties ?? {}) as Record<string, { enum?: string[] }>;
  const frameworks = [undefined, ...(props.framework?.enum ?? [])];
  const tiers = [undefined, ...(props.tier?.enum ?? [])];
  const out: Record<string, Json> = {};
  for (const framework of frameworks)
    for (const tier of tiers)
      for (const includeIndirect of [undefined, true, false]) {
        const args: Json = {};
        if (framework !== undefined) args.framework = framework;
        if (tier !== undefined) args.tier = tier;
        if (includeIndirect !== undefined) args.includeIndirect = includeIndirect;
        out[packageKey(args)] = await call("list_packages", args);
      }
  return out;
}

/** The lookup key the Worker computes the same way (cloudflare/worker.ts). */
function packageKey(args: Json): string {
  return [args.framework ?? "", args.tier ?? "", args.includeIndirect ?? ""].join("|");
}

export const GET: APIRoute = async () => {
  const initialize = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "graft-docs-snapshot", version: "1" },
  });
  const tools = await rpc("tools/list");
  const resources = await rpc("resources/list");
  const resourceTemplates = await rpc("resources/templates/list").catch(() => ({
    resourceTemplates: [],
  }));

  const readResource: Record<string, Json> = {};
  for (const resource of (resources.resources as Array<{ uri: string }>) ?? []) {
    readResource[resource.uri] = await rpc("resources/read", { uri: resource.uri });
  }

  const listCollections = await call("list_collections");
  const collections = (
    (listCollections.structuredContent as { collections?: Array<{ name: string }> })?.collections ??
    []
  ).map((collection) => collection.name);

  const listContent: Record<string, Json> = {};
  const getContent: Record<string, Json> = {};
  const documents: Array<{
    collection: string;
    slug: string;
    sourcePath: string;
    title: string;
    description: string;
    data: Json;
    body: string;
  }> = [];
  for (const collection of collections) {
    const list = await call("list_content", { collection });
    listContent[collection] = list;
    const items =
      (list.structuredContent as { items?: Array<{ slug: string }> })?.items ??
      (list.structuredContent as { documents?: Array<{ slug: string }> })?.documents ??
      [];
    for (const { slug } of items) {
      const doc = await call("get_content", { collection, slug });
      getContent[`${collection}/${slug}`] = doc;
      const content = doc.structuredContent as {
        sourcePath?: string;
        data?: Json & { title?: string; description?: string };
        body?: string;
      };
      documents.push({
        collection,
        slug,
        sourcePath: content.sourcePath ?? `${collection}/${slug}.mdx`,
        title: content.data?.title ?? slug,
        description: content.data?.description ?? "",
        data: content.data ?? {},
        body: content.body ?? "",
      });
    }
  }

  const explainIndex = await call("explain_error");
  const knownCodes =
    (explainIndex.structuredContent as { knownCodes?: string[] })?.knownCodes ?? [];
  const explainError: Record<string, Json> = { "": explainIndex };
  for (const code of knownCodes) explainError[code] = await call("explain_error", { code });
  explainError["?unknown"] = await call("explain_error", { code: "NOT_A_GRAFT_CODE" });

  const searchSample = await call("search_content", { query: "mcp" });

  return Response.json({
    initialize,
    tools,
    resources,
    resourceTemplates,
    readResource,
    listCollections,
    listPackages: await allPackageListings(tools),
    notFoundSample: await call("get_content", { collection: "docs", slug: "no-such-doc" }),
    listContent,
    getContent,
    explainError,
    searchSample,
    documents,
  });
};
