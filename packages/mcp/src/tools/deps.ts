/**
 * What a tool group needs from the server that hosts it.
 *
 * `createGraftMcp` used to register all 18 tools inside one 848-line function
 * body — 72% of the file — so nothing could be read, tested, or reasoned about
 * in isolation, and every change landed in the same place. The external
 * interface is genuinely deep (one small `createGraftMcp(options)` over a lot
 * of behaviour) and does not move; what was missing were INTERNAL seams.
 *
 * This is that seam. The helpers below are the closure `createGraftMcp` built
 * anyway, named and handed over explicitly instead of captured implicitly.
 */
import type {
  CompileResult,
  ContentChangeNotice,
  ContentStore,
  StoreActor,
} from "@usegraft/core/compiler";
import type { AnyCollection, AnyGraftFunction, GraftFunctionsHandler } from "@usegraft/core";
import type { BranchScope, ContentSearchHit, Database } from "@usegraft/core/db";
import type { Storage } from "@usegraft/core/assets";
import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema, ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { GraftMcpOptions } from "../options";
import type { ApprovalElicitor } from "../approval-elicitation";

export interface ToolDeps {
  /** The options the server was created with, for tool-specific settings. */
  options: GraftMcpOptions;
  contentDir: string;
  collections: Record<string, AnyCollection>;
  branchId: string;
  /** Set only for static projects; undefined means Postgres. */
  staticIndexPath: string | undefined;

  /** The Postgres handle, or a NEEDS_DATABASE naming the tool that wanted it. */
  requireDb: (feature: string, insteadDo: string) => Database;
  /** Refuse a tool the connection's credential is not scoped for. */
  requireScope: (tool: string, scope: string, refusal?: { message: string; fix: string }) => void;
  /** Refuse a read tool the connection's credential has no read access for. */
  requireRead: (tool: string) => void;
  /** Refuse a write that goes live at once unless the credential may publish. */
  requireLiveWrite: (tool: string) => void;
  /** The verified identity a decision is attributed to, or a refusal. */
  requireDecider: () => { kind: string; id: string };

  /**
   * Project into whichever index this server serves, then tell the app. Pass
   * the files a tool wrote so a Postgres index projects only those.
   */
  projectContent: (paths?: string[]) => Promise<ProjectedContent>;
  /** Check a change before it is written: each path with its new bytes, or null to delete it. */
  checkContent: (changes: ReadonlyMap<string, string | null>) => Promise<void>;
  /** Full-text search across the index, Postgres or static. */
  searchIndex: (query: {
    query: string;
    chain: string[];
    collections: string[];
    limit?: number;
  }) => Promise<ContentSearchHit[]>;
  /** The branch scope, resolved once per server. */
  getScope: () => Promise<BranchScope>;

  functions: Record<string, AnyGraftFunction>;
  functionsByName: Map<string, AnyGraftFunction>;
  /** Handler for run_function — the same pipeline POST /api/fn/<name> takes. */
  getFunctionsHandler: () => GraftFunctionsHandler;
  /** Handler for delete_content's synthetic destructive function. */
  getDeleteHandler: () => GraftFunctionsHandler;
  /** The asset store, constructed on first use. */
  getStorage: () => Promise<Storage>;
  /** A remote content store, when writes land in git rather than files. */
  remoteStore?: ContentStore;
  /** Who a store write is attributed to: this connection's identity. */
  storeActor: () => StoreActor;
  /**
   * Ask the connected human to decide a filed approval, when the mount is
   * configured for it and the client can ask. Undefined is the default and
   * means the out-of-band flow: fail with the id, wait for `graft approve`.
   */
  elicitApproval?: ApprovalElicitor;
}

/**
 * A compile's result plus whether the app was told. `refresh` is undefined when
 * no onContentChange listener is configured or nothing changed.
 */
export type ProjectedContent = CompileResult & { refresh?: ContentChangeNotice };

/** Where a group of tools registers: a server, or the list a local caller keeps. */
export interface ToolTarget {
  /** McpServer's own registerTool, without the handle it returns, which no group uses. */
  registerTool<
    Output extends ZodRawShapeCompat | AnySchema,
    Input extends undefined | ZodRawShapeCompat | AnySchema = undefined,
  >(
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema?: Input;
      outputSchema?: Output;
      annotations?: ToolAnnotations;
    },
    handler: ToolCallback<Input>,
  ): void;
}

/** Registers one cohesive group of tools. */
export type RegisterTools = (server: ToolTarget, deps: ToolDeps) => void;

/** Registers what only a server has too: resources and prompts. */
export type RegisterSurface = (server: McpServer, deps: ToolDeps) => void;
