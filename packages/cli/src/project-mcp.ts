/**
 * The project's MCP tools: as a server for `graft mcp`, and called directly by
 * the CLI's content commands.
 *
 * Loads graft.config.ts (collections + optional functions), connects
 * DATABASE_URL on the Postgres engine, and sets up the same tools either way.
 *
 * Auth for run_function: optional GRAFT_DEV_TOKEN (+ GRAFT_DEV_SCOPES, comma/space
 * separated). The token doubles as the server's default identity — the local
 * agent acts as it without ever seeing the secret (anyone who can spawn this
 * process can already read .env, so this grants nothing new). Hosts that need
 * Better Auth / OIDC use createGraftMcpHandler in the app with
 * createActorResolver — the CLI stays issuer-free (verify-don't-mint only for
 * static dev tokens). See docs/design-notes/agent-mcp.md.
 */
import { join } from "node:path";
import { OPERATOR_SCOPES } from "@usegraft/auth/scopes";
import { revalidateWebhookFromEnv } from "@usegraft/compiler/static";
import type { FunctionActor } from "@usegraft/core";
import type { createGraftMcp as CreateGraftMcp, GraftMcpOptions, ToolClient } from "@usegraft/mcp";
import { findConfig, loadConfig, loadProjectEnv, requireDatabaseUrl } from "./config";
import { databaseStoreFor } from "./content-source";
import { operatorName } from "./commands/approvals";
import { assertNoStaticBranch } from "./commands/compile";
import type { FileScanCache } from "./mdx-cache";

export interface ProjectMcpOptions {
  cwd: string;
  branchId?: string;
  /**
   * Ask this terminal's operator to decide a destructive call in-band, instead
   * of failing with an id for them to run `graft approve` on.
   *
   * Opt-in even here, where the human is by definition present: it changes what
   * happens when an agent tries something destructive, and that is not a
   * default worth flipping on someone's behalf.
   */
  elicitApprovals?: boolean;
}

export interface ProjectMcp {
  server: ReturnType<typeof CreateGraftMcp>;
  /** Close the database connections the server holds. */
  close(): Promise<void>;
}

/** The project's tools as `graft mcp` serves them. */
export async function openProjectMcp(options: ProjectMcpOptions): Promise<ProjectMcp> {
  const [project, { createGraftMcp }] = await Promise.all([
    openProject(options),
    import("@usegraft/mcp"),
  ]);
  return closingOnFailure(project.close, () => ({
    server: createGraftMcp(project.options),
    close: project.close,
  }));
}

/** The project's tools, called in this process with no server between. */
export async function openProjectTools(options: ProjectMcpOptions): Promise<ToolClient> {
  const [project, { openLocalTools }, { openMdxCache }] = await Promise.all([
    openProject(options),
    import("@usegraft/mcp/local"),
    import("./mdx-cache"),
  ]);
  return closingOnFailure(project.close, () => {
    // Opened by the first write that compiles: reading content needs no scan.
    let cache: FileScanCache | undefined;
    const open = (): FileScanCache | undefined =>
      (cache ??= openMdxCache(project.options.contentDir));
    const tools = openLocalTools({
      ...project.options,
      mdxScanCache: {
        get: (body) => open()?.get(body),
        set: (body, result) => open()?.set(body, result),
      },
    });
    return {
      call: tools.call,
      tools: tools.tools,
      async close() {
        cache?.save();
        await project.close();
      },
    };
  });
}

async function closingOnFailure<T>(close: () => Promise<void>, open: () => T): Promise<T> {
  try {
    return open();
  } catch (error) {
    await close();
    throw error;
  }
}

interface OpenProject {
  options: GraftMcpOptions;
  /** Close the database connections the tools hold. */
  close(): Promise<void>;
}

async function openProject(options: ProjectMcpOptions): Promise<OpenProject> {
  loadProjectEnv(options.cwd);
  const config = await loadConfig(findConfig(options.cwd));
  // Static projects get the same agent surface for authored content — the
  // Postgres-tier tools answer NEEDS_DATABASE with the upgrade instead of the
  // server refusing to start. Being agent-native is not a Postgres-tier feature.
  const isStatic = config.index.driver === "static";
  if (isStatic) assertNoStaticBranch(options.branchId);
  const url = isStatic ? undefined : requireDatabaseUrl();
  // Built before any connection opens, so a bad GRAFT_REVALIDATE_URL stops the
  // start instead of surfacing on the first write.
  const onContentChange = revalidateWebhookFromEnv();

  // The Postgres side of @usegraft/db loads only with a database to talk to:
  // a static project's commands never pay for it.
  const [{ scopeWriteBranch }, pg] = await Promise.all([
    import("@usegraft/db/static"),
    url !== undefined ? import("@usegraft/db") : undefined,
  ]);

  const control = url !== undefined && pg !== undefined ? pg.createDb(url) : undefined;
  const branchName = options.branchId ?? "main";
  const branch =
    control !== undefined && url !== undefined && pg !== undefined
      ? await pg.resolveBranchHandle(control.db, branchName, { databaseUrl: url })
      : undefined;
  const close = async (): Promise<void> => {
    await branch?.close();
    await control?.close();
  };

  try {
    const devToken = process.env.GRAFT_DEV_TOKEN;
    const scopes = (process.env.GRAFT_DEV_SCOPES ?? "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    // `graft mcp` runs on the developer's own machine at their invitation, so
    // it carries the operator set, publish included: a local project has no
    // draft store, so its writes go live at once. GRAFT_DEV_SCOPES adds to this
    // for run_function's access rules; it is not what grants authoring.
    // Note `approvals:decide` is deliberately absent — the CLI files approvals,
    // `graft approve` decides them, and those must stay different identities.
    const cliActor = {
      kind: "agent",
      id: "graft-cli",
      scopes: [...new Set([...OPERATOR_SCOPES.filter((s) => s !== "approvals:decide"), ...scopes])],
    } as const;
    const resolveActor = devToken
      ? (await import("@usegraft/auth")).createActorResolver({
          issuers: [],
          devTokens: { [devToken]: cliActor },
        })
      : undefined;

    // stdio is a local process the developer started, so there is no untrusted
    // caller to authenticate — it is the CLI acting as an agent. Giving it a
    // stable identity (rather than anonymous) is what lets a destructive op
    // file an approval that `graft approve` can then decide as the OS user:
    // two different identities, so separation of duties holds locally too.
    // A dev token adds scopes on top; it is not what confers identity.
    const resolveStdioActor = async (request: Request): Promise<FunctionActor> => {
      const resolved = await resolveActor?.(request);
      return resolved === undefined || resolved.kind === "anonymous" ? cliActor : resolved;
    };

    // The decider is the OS user, which is exactly who `graft approve` records
    // — the same person, whether they answered a dialog or a terminal. It is
    // also necessarily a different identity from the `agent:graft-cli` requester
    // above, so separation of duties holds here without a special case.
    const approvalElicitation = options.elicitApprovals
      ? { decider: { kind: "human", id: operatorName() } }
      : undefined;

    const store =
      branch !== undefined
        ? await databaseStoreFor(config, branch.db, scopeWriteBranch(branch.scope), branch.db, true)
        : undefined;
    const mcpOptions: GraftMcpOptions = {
      name: "graft",
      ...(store
        ? {
            store,
            source: "database" as const,
            syncStateFile: join(config.projectDir, ".graft", "sync.json"),
          }
        : {}),
      contentDir: config.contentDir,
      projectDir: config.projectDir,
      collections: config.collections,
      functions: config.functions,
      mdxTrust: config.mdxTrust,
      ...(branch !== undefined
        ? {
            db: branch.db,
            branchId: scopeWriteBranch(branch.scope),
            // The handle's resolved scope makes search_content overlay-aware: an
            // overlay branch searches its full parent chain, not just its own rows.
            scope: branch.scope,
          }
        : { staticIndexPath: (config.index as { driver: "static"; path: string }).path }),
      actor: resolveStdioActor,
      connectionActor: cliActor,
      // Local agents may upload a file from the project; remote mounts get no
      // `path` argument at all.
      localUploadRoot: config.projectDir,
      defaultAuthorization: devToken,
      approvalElicitation,
      onContentChange,
    };
    return { options: mcpOptions, close };
  } catch (error) {
    await close();
    throw error;
  }
}
