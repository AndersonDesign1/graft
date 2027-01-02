/**
 * The Cloudflare Worker for graft.page (DEPLOY_TARGET=cloudflare builds only).
 *
 * Everything on the site is a static asset. The Worker runs for two paths
 * (`run_worker_first` in wrangler.jsonc) and hands everything else to them:
 *
 * - `/mcp`: the public docs MCP. Workers have no node:sqlite, so instead of
 *   the live handler this replays a snapshot of it taken at build time
 *   (cloudflare/mcp-snapshot.ts): tool list, documents, resources and error
 *   explanations are recorded answers; `search_content` is computed here over
 *   the recorded documents. Stateless JSON-RPC over POST, like the original.
 * - `/docs/<slug>`: serves the `.md` twin when the request asks for
 *   `Accept: text/markdown`, with `Vary: Accept` on both answers.
 *
 * No bindings besides the static assets, no database, no KV.
 */
import { DEFAULT_MAX_BODY_BYTES, GraftError, readBodyText } from "@usegraft/core/contracts";
import snapshot from "graft-docs-mcp-snapshot";

type Json = Record<string, unknown>;

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface ToolResult {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Json;
  isError?: boolean;
  textIsStructured?: boolean;
  extraContent?: Array<{ type: string; text?: string }>;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Json;
}

const DOC = /^\/docs\/([a-z0-9-]+)\/?$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") return handleMcp(request);

    const doc = DOC.exec(url.pathname);
    if (doc && (request.method === "GET" || request.method === "HEAD")) {
      const wantsMarkdown = /text\/markdown/i.test(request.headers.get("accept") ?? "");
      const target = wantsMarkdown
        ? new Request(new URL(`/docs/${doc[1]}.md`, url), request)
        : request;
      const response = await env.ASSETS.fetch(target);
      const headers = new Headers(response.headers);
      headers.append("Vary", "Accept");
      return new Response(response.body, { status: response.status, headers });
    }

    return env.ASSETS.fetch(request);
  },
};

// ---------------------------------------------------------------------------
// MCP (stateless Streamable HTTP, JSON responses)
// ---------------------------------------------------------------------------

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

function rpcError(id: JsonRpcRequest["id"], code: number, message: string): Json {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handleMcp(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json(
      rpcError(null, -32000, "Method not allowed: this server is stateless (POST only)"),
      { status: 405, headers: { allow: "POST" } },
    );
  }
  // The same 1 MiB ceiling as createDocsMcpHandler, enforced while reading.
  let text: string;
  try {
    text = await readBodyText(request, DEFAULT_MAX_BODY_BYTES);
  } catch (error) {
    if (!(error instanceof GraftError)) throw error;
    return Response.json(rpcError(null, -32600, `${error.message} ${error.fix ?? ""}`.trim()), {
      status: 413,
    });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error: invalid JSON"), { status: 400 });
  }
  const messages = Array.isArray(body) ? body : [body];
  const replies: Json[] = [];
  for (const message of messages as JsonRpcRequest[]) {
    const reply = answer(message);
    if (reply) replies.push(reply);
  }
  // Only notifications: nothing to say.
  if (replies.length === 0) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? replies : replies[0]);
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A recorded answer by a caller-supplied key. Never an inherited property. */
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function answer(message: JsonRpcRequest): Json | null {
  const { id, method, params = {} } = message ?? {};
  if (typeof method !== "string") return rpcError(id, -32600, "Invalid Request");
  // A notification (no id) gets no reply.
  if (id === undefined) return null;
  if (!isObject(params)) return rpcError(id, -32602, "Invalid params: expected an object");
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });

  switch (method) {
    case "initialize": {
      const requested = String(params.protocolVersion ?? "");
      const protocolVersion = SUPPORTED_VERSIONS.includes(requested)
        ? requested
        : snapshot.initialize.protocolVersion;
      return ok({ ...snapshot.initialize, protocolVersion });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok(snapshot.tools);
    case "resources/list":
      return ok(snapshot.resources);
    case "resources/templates/list":
      return ok(snapshot.resourceTemplates);
    case "resources/read": {
      if (typeof params.uri !== "string")
        return rpcError(id, -32602, "Invalid params: uri must be a string");
      const found = own(snapshot.readResource, params.uri);
      return found ? ok(found) : rpcError(id, -32002, `Resource not found: ${params.uri}`);
    }
    case "completion/complete":
      return ok(complete(params));
    case "tools/call": {
      const args = params.arguments ?? {};
      if (typeof params.name !== "string" || !isObject(args))
        return rpcError(id, -32602, "Invalid params: expected a tool name and an arguments object");
      const problem = invalidArgument(params.name, args);
      return ok(
        problem ? toolError(`Input validation error: ${problem}`) : callTool(params.name, args),
      );
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/** Put back the text block mcp-snapshot.ts dropped as redundant. */
function expand(result: ToolResult): ToolResult {
  if (!result.textIsStructured) return result;
  const { textIsStructured: _dropped, extraContent = [], ...rest } = result;
  return {
    content: [
      { type: "text", text: JSON.stringify(result.structuredContent, null, 2) },
      ...extraContent,
    ],
    ...rest,
  };
}

function success(payload: Json): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function fail(code: string, message: string, fix: string, details?: Json): ToolResult {
  const explanation = own(snapshot.explainError, code)?.structuredContent as
    | { howToRecover?: unknown }
    | undefined;
  const payload = {
    error: code,
    message,
    fix,
    ...(details && { details }),
    howToRecover: explanation?.howToRecover,
  };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] };
}

const collections = (): string[] => Object.keys(snapshot.listContent);

function unknownCollection(name: string): ToolResult {
  return fail(
    "COLLECTION_NOT_FOUND",
    `No collection named "${name}".`,
    "Call list_collections for the names this site has.",
    {
      collection: name,
      known: collections(),
    },
  );
}

function toolError(message: string): ToolResult {
  return { isError: true, content: [{ type: "text", text: `MCP error -32602: ${message}` }] };
}

/** Check arguments against the recorded input schema of the real tool. */
function invalidArgument(name: string, args: Json): string | undefined {
  const tools = snapshot.tools.tools as Array<{
    name: string;
    inputSchema: { required?: string[]; properties?: Record<string, { type?: string }> };
  }>;
  const schema = tools.find((tool) => tool.name === name)?.inputSchema;
  if (!schema) return undefined;
  const missing = schema.required?.find((key) => args[key] === undefined);
  if (missing) return `"${missing}" is required`;
  for (const [key, value] of Object.entries(args)) {
    const type = own(schema.properties ?? {}, key)?.type;
    if (type && typeof value !== type) return `"${key}" must be a ${type}`;
  }
  return undefined;
}

/** The real handler's miss, for the document that was actually asked for. */
function documentNotFound(collection: string, slug: string): ToolResult {
  const existing = snapshot.documents
    .filter((doc) => doc.collection === collection)
    .map((doc) => doc.slug)
    .sort();
  return fail(
    "DOCUMENT_NOT_FOUND",
    `No document "${slug}" in collection "${collection}"`,
    `Existing slugs: ${existing.join(", ")}. Use one of those, or author it with write_content.`,
    { collection, slug, existing },
  );
}

function callTool(name: string, args: Json): ToolResult {
  switch (name) {
    case "list_collections":
      return expand(snapshot.listCollections);
    case "list_content": {
      const collection = String(args.collection ?? "");
      const listing = own(snapshot.listContent, collection);
      return listing ? expand(listing) : unknownCollection(collection);
    }
    case "get_content": {
      const collection = String(args.collection ?? "");
      if (!own(snapshot.listContent, collection)) return unknownCollection(collection);
      const slug = String(args.slug ?? "");
      const found = own(snapshot.getContent, `${collection}/${slug}`);
      return found ? expand(found) : documentNotFound(collection, slug);
    }
    case "explain_error": {
      let parsed: { error?: string; fix?: string; message?: string } | undefined;
      if (typeof args.error === "string") {
        try {
          parsed = JSON.parse(args.error);
        } catch {
          /* not JSON: fall through to the code */
        }
      }
      const code = typeof args.code === "string" ? args.code : (parsed?.error ?? "");
      const recorded = own(snapshot.explainError, code);
      if (!recorded) {
        const unknown = expand(snapshot.explainError["?unknown"]!);
        return success({ ...(unknown.structuredContent ?? {}), code });
      }
      if (!parsed || code === "") return expand(recorded);
      return success({
        ...recorded.structuredContent,
        specificFix: parsed.fix,
        message: parsed.message,
      });
    }
    case "list_packages": {
      const key = [args.framework ?? "", args.tier ?? "", args.includeIndirect ?? ""].join("|");
      const listing = own(snapshot.listPackages, key);
      return listing
        ? expand(listing)
        : fail(
            "INPUT_VALIDATION_FAILED",
            "Unknown framework or tier.",
            "Use one of the values list_packages' input schema lists.",
          );
    }
    case "search_content":
      return searchContent(args);
    default:
      return toolError(`Tool ${name} not found`);
  }
}

// ---------------------------------------------------------------------------
// search_content: websearch-style query over the recorded documents
// ---------------------------------------------------------------------------

interface Term {
  text: string;
  negated: boolean;
  prefix: boolean;
}

/** `foo "two words" -bar or baz` → groups of terms; a document matches any group. */
function parseQuery(query: string): Term[][] {
  const groups: Term[][] = [[]];
  for (const raw of query.match(/-?"[^"]*"|\S+/g) ?? []) {
    if (raw.toLowerCase() === "or") {
      groups.push([]);
      continue;
    }
    const negated = raw.startsWith("-") && raw.length > 1;
    let text = (negated ? raw.slice(1) : raw).replace(/^"|"$/g, "").toLowerCase().trim();
    const prefix = text.endsWith("*");
    if (prefix) text = text.slice(0, -1);
    if (text) groups.at(-1)!.push({ text, negated, prefix });
  }
  return groups.filter((group) => group.some((term) => !term.negated));
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const termPattern = (term: Term, flags = "i") =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(term.text)}${term.prefix ? "" : "(?![\\p{L}\\p{N}])"}`,
    `u${flags}`,
  );

function flatten(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(flatten).join(" ");
  if (value && typeof value === "object") return Object.values(value).map(flatten).join(" ");
  return "";
}

const indexed = snapshot.documents.map((doc) => ({
  doc,
  slug: doc.slug.replace(/-/g, " "),
  front: flatten(doc.data),
  body: doc.body,
}));

const count = (pattern: RegExp, text: string) =>
  text.match(new RegExp(pattern.source, `${pattern.flags}g`))?.length ?? 0;

function snippet(body: string, patterns: RegExp[]): string {
  let at = -1;
  for (const pattern of patterns) {
    const index = body.search(pattern);
    if (index !== -1 && (at === -1 || index < at)) at = index;
  }
  if (at === -1) at = 0;
  let start = Math.max(0, at - 80);
  let end = Math.min(body.length, at + 160);
  if (start > 0) start = body.indexOf(" ", start) + 1 || start;
  if (end < body.length) end = body.lastIndexOf(" ", end) > at ? body.lastIndexOf(" ", end) : end;
  let text = body.slice(start, end);
  for (const pattern of patterns)
    text = text.replace(new RegExp(pattern.source, `${pattern.flags}g`), (m) => `<b>${m}</b>`);
  return `${start > 0 ? "…" : ""}${text}${end < body.length ? "…" : ""}`;
}

function searchContent(args: Json): ToolResult {
  const query = typeof args.query === "string" ? args.query : "";
  if (query.trim() === "") {
    return fail(
      "INPUT_VALIDATION_FAILED",
      "search_content needs a non-empty query.",
      "Pass the words to find as `query`.",
    );
  }
  const collection = typeof args.collection === "string" ? args.collection : undefined;
  if (collection !== undefined && !own(snapshot.listContent, collection))
    return unknownCollection(collection);
  const limit = typeof args.limit === "number" && args.limit > 0 ? Math.floor(args.limit) : 20;

  const groups = parseQuery(query);
  const hits: Json[] = [];
  for (const entry of indexed) {
    if (collection !== undefined && entry.doc.collection !== collection) continue;
    let best = 0;
    let bestPatterns: RegExp[] = [];
    for (const group of groups) {
      const positives = group.filter((t) => !t.negated).map((t) => termPattern(t));
      const negatives = group.filter((t) => t.negated).map((t) => termPattern(t));
      const all = `${entry.slug}\n${entry.front}\n${entry.body}`;
      if (negatives.some((p) => p.test(all))) continue;
      if (!positives.every((p) => p.test(all))) continue;
      // Slug over frontmatter over body, as the real index weights them.
      let score = 0;
      // Repeats count with diminishing returns, so a long page that says a
      // word fifty times does not outrank the page named after it.
      for (const p of positives) {
        score +=
          10 * count(p, entry.slug) +
          4 * Math.log1p(count(p, entry.front)) +
          Math.log1p(count(p, entry.body));
      }
      if (score > best) {
        best = score;
        bestPatterns = positives;
      }
    }
    if (best === 0) continue;
    hits.push({
      collection: entry.doc.collection,
      slug: entry.doc.slug,
      sourcePath: entry.doc.sourcePath,
      rank: best,
      snippet: snippet(entry.body, bestPatterns),
      data: entry.doc.data,
    });
  }
  hits.sort(
    (a, b) =>
      (b.rank as number) - (a.rank as number) || String(a.slug).localeCompare(String(b.slug)),
  );
  return success({ branch: "main", chain: ["main"], query, hits: hits.slice(0, limit) });
}

// ---------------------------------------------------------------------------
// completion/complete for the graft://main/{collection}/{slug} template
// ---------------------------------------------------------------------------

function complete(params: Json): Json {
  const argument = (params.argument ?? {}) as { name?: string; value?: string };
  const context = ((params.context ?? {}) as { arguments?: Json }).arguments ?? {};
  const prefix = String(argument.value ?? "");
  let values: string[] = [];
  if (argument.name === "collection") values = collections();
  if (argument.name === "slug") {
    values = snapshot.documents
      .filter((doc) => context.collection === undefined || doc.collection === context.collection)
      .map((doc) => doc.slug);
  }
  values = values.filter((value) => value.startsWith(prefix));
  return {
    completion: {
      values: values.slice(0, 100),
      total: values.length,
      hasMore: values.length > 100,
    },
  };
}
