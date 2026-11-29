/**
 * The build-time MCP snapshot the Worker imports. wrangler.jsonc aliases this
 * module name to cloudflare/.generated/mcp-snapshot.json, which
 * cloudflare/mcp-snapshot.ts writes during a DEPLOY_TARGET=cloudflare build.
 * Declared here so the Worker typechecks before that file exists.
 */
declare module "graft-docs-mcp-snapshot" {
  type Json = Record<string, unknown>;
  interface ToolResult {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Json;
    isError?: boolean;
    textIsStructured?: boolean;
    extraContent?: Array<{ type: string; text?: string }>;
  }
  const snapshot: {
    initialize: Json & { protocolVersion: string };
    tools: Json;
    resources: Json;
    resourceTemplates: Json;
    readResource: Record<string, Json>;
    listCollections: ToolResult;
    listPackages: Record<string, ToolResult>;
    notFoundSample: ToolResult;
    listContent: Record<string, ToolResult>;
    getContent: Record<string, ToolResult>;
    explainError: Record<string, ToolResult>;
    searchSample: ToolResult;
    documents: Array<{
      collection: string;
      slug: string;
      sourcePath: string;
      title: string;
      description: string;
      data: Json;
      body: string;
    }>;
  };
  export default snapshot;
}
