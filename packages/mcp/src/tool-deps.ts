/**
 * The closure a server's tools share: which index they read, who is calling,
 * where a write lands, and the checks each makes first.
 *
 * Apart from server.ts because the tools also run without a server: a
 * `graft content` command calls them in its own process (local.ts). Nothing
 * here imports the MCP SDK, and the parts only a write or a database needs
 * load when one happens.
 */
import { unlinkSync } from "node:fs";
import { createStorage, storageConfigFromEnv, type Storage } from "@usegraft/core/assets";
import { assetStoreFor } from "@usegraft/core/assets/local";
import {
  compileStatic,
  notifyContentChange,
  resolveContained,
  writingContent,
} from "@usegraft/core/compiler/static";
import { GraftError } from "@usegraft/core/contracts";
import {
  createFunctionsHandler,
  defineFunction,
  field,
  type AnyGraftFunction,
  type GraftFunctionsHandler,
} from "@usegraft/core";
import type { BranchScope, ContentSearchHit, Database } from "@usegraft/core/db";
import { openStaticIndex } from "@usegraft/core/db/static";
import { decodeJwt } from "jose/jwt/decode";
import type { MdxScanCache } from "@usegraft/core/mdx";
import { documentInStore, findDoc, requireCollection } from "./content-hints";
import type { GraftMcpOptions } from "./options";
import type { ProjectedContent, ToolDeps } from "./tools/deps";

/** What every tool group is handed, built from the options a server was given. */
export function openToolDeps(
  options: GraftMcpOptions,
  local: { mdxScanCache?: MdxScanCache } = {},
): ToolDeps {
  const { contentDir, collections } = options;
  const branchId = options.branchId ?? "main";

  // Which index this server serves. Static projects have no database at all, so
  // every Postgres-tier tool routes through requireDb() and teaches the upgrade
  // instead of throwing something opaque about a missing connection.
  const staticIndexPath = options.db === undefined ? options.staticIndexPath : undefined;
  const maybeDb = options.db;
  if (maybeDb === undefined && staticIndexPath === undefined) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: "createGraftMcp needs an index: pass `db` (Postgres) or `staticIndexPath`.",
      fix: "Pass `db` from createDb(DATABASE_URL), or `staticIndexPath` pointing at the compiled artifact (.graft/index.db) for a static project.",
    });
  }

  // Database-sourced content is written through the database store: with any
  // other store, writes would land somewhere compile never reads.
  if (options.source === "database" && options.store?.kind !== "database") {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: 'createGraftMcp was given source: "database" without a database store.',
      fix: 'Pass `store: new DatabaseStore({ db, collections })` alongside `source: "database"`, or leave `source` unset for content in git.',
      details: { source: options.source, store: options.store?.kind ?? "filesystem" },
    });
  }

  /** The Postgres handle, or a NEEDS_DATABASE that names the tool that wanted it. */
  const requireDb = (feature: string, insteadDo: string): Database => {
    if (maybeDb !== undefined) return maybeDb;
    throw new GraftError({
      code: "NEEDS_DATABASE",
      message: `${feature} needs the Postgres index; this project serves a static index (${staticIndexPath}).`,
      fix: `${insteadDo} To move this project to the Postgres tier: set DATABASE_URL, change graft.config to \`export const index = "postgres"\`, run \`graft db migrate\`, then \`graft compile\`.`,
      details: { feature, index: "static" },
    });
  };

  /**
   * Refuse a tool the connection's credential is not scoped for.
   *
   * Scopes were only ever consulted inside `run_function`'s access rules, so
   * every other tool — write_content, put_asset, delete_content,
   * decide_approval — was available to ANY authenticated caller regardless of
   * what their token permitted. An app that hands every signed-up user a
   * narrow read token was thereby handing out content-admin rights.
   *
   * An unauthenticated connection is only possible where the mount opted into
   * it (loopback dev): there is no caller to hold scopes, so nothing is
   * refused. An authenticated actor always lists its scopes, and holds only
   * those.
   */
  const requireAnyScope = (
    tool: string,
    scopes: readonly string[],
    refusal?: { message: string; fix: string },
  ): void => {
    const actor = options.connectionActor;
    if (actor === undefined) {
      // No connection identity. That means one of two very different things.
      //
      // No actor resolver either: an unauthenticated mount that opted into
      // serving anonymous callers. There is nothing to check a scope against,
      // and refusing would break local development for no gain.
      if (options.actor === undefined) return;

      // A resolver IS configured, so this mount intends to authenticate — but
      // whoever wired it did not forward the resolved identity, and every
      // scope check would silently pass. That is a wiring bug, and it shipped
      // in one of our own examples, so it fails closed rather than quietly.
      throw new GraftError({
        code: "CONFIG_INVALID",
        message: `${tool} cannot be authorized: this server has an actor resolver but was given no connectionActor.`,
        fix: "Pass `connectionActor` alongside `actor` when building the server. createGraftMcpHandler does this for you from the bearer it verified. Without it every scope check passes and write tools are ungated.",
        details: { tool, required: scopes[0] },
      });
    }
    if (actor.kind === "anonymous") return;
    const held = actor.scopes;
    if (scopes.some((scope) => held.includes(scope))) return;
    const required = scopes[0] as string;
    throw new GraftError({
      code: "UNAUTHORIZED",
      message:
        refusal?.message ??
        `This token can't call ${tool}: it doesn't carry the "${required}" scope.`,
      fix:
        refusal?.fix ??
        (required === "approvals:decide"
          ? "Approval decisions are a person's: approve or deny it in Studio's inbox, or with `graft approve`. No agent token carries this scope."
          : `Use a token made with Write drafts or Publish access in Studio, under Developer, Agents. A token from a trusted issuer that carries no scope claim holds read scopes only: add a \`scope\` claim at the provider. For the dev token of \`graft serve\` or \`graft mcp\`, add "${required}" to GRAFT_DEV_SCOPES.`),
      details: { tool, required: scopes.length > 1 ? scopes : required, held },
    });
  };

  const requireScope = (
    tool: string,
    scope: string,
    refusal?: { message: string; fix: string },
  ): void => requireAnyScope(tool, [scope], refusal);

  /**
   * Reading document data is a scope too: any scope a token that may see
   * content holds. Studio's Read level carries `studio:read`, and a token that
   * writes can read what it wrote.
   */
  const requireRead = (tool: string): void =>
    requireAnyScope(tool, ["studio:read", "content:read", "content:write", "content:publish"], {
      message: `This token can't call ${tool}: it has no read access.`,
      fix: 'Use a token made with Read, Write drafts or Publish access in Studio, under Developer, Agents. For the dev token of `graft serve` or `graft mcp`, add "studio:read" to GRAFT_DEV_SCOPES.',
    });

  /**
   * A write that goes live the moment it lands (a project with no GitHub or
   * database store writes the file and compiles it) takes the publish scope,
   * the same as publishing a draft does.
   */
  const requireLiveWrite = (tool: string): void =>
    requireAnyScope(tool, ["content:publish"], {
      message: `This token can't call ${tool}: this project has no draft store, so a write goes live at once and needs the "content:publish" scope.`,
      fix: 'Use a token with Publish access (the "content:publish" scope), or connect a GitHub or database store so writes are drafts that a person publishes.',
    });

  /**
   * The identity a decision is attributed to, or a refusal naming why there is
   * none. Deliberately derived from the connection rather than the tool call:
   * `decided_by` is the value the separation-of-duties predicate compares
   * against `requested_by_id`, so a caller who could name it could always name
   * someone else and approve their own request.
   */
  const requireDecider = (): { kind: string; id: string } => {
    const actor = options.connectionActor;
    if (actor === undefined || actor.kind === "anonymous" || !actor.id) {
      throw new GraftError({
        code: "UNAUTHORIZED",
        message:
          "decide_approval needs to know who is deciding, and this connection is not authenticated as anyone.",
        fix: "Connect with `Authorization: Bearer <token>` from a trusted issuer (or set GRAFT_DEV_TOKEN for `graft mcp`). Deciding anonymously would make the requester-cannot-decide check meaningless, so it is refused rather than attributed to a placeholder.",
        details: { tool: "decide_approval", actor: actor?.kind ?? "anonymous" },
      });
    }
    return { kind: actor.kind, id: actor.id };
  };

  /**
   * Project the content tree into whichever index this server serves. Static
   * artifacts are opened per operation and closed immediately — a SQLite file
   * open is sub-millisecond, and holding no handle keeps the server as
   * stateless as the Postgres path. Given the files a tool wrote, the
   * Postgres index of files in git projects only those: recompiling the tree
   * made one write to a 2,000-document project take over a second. The
   * static artifact is rebuilt whole, having no one-document projection yet.
   */
  const projectContent = async (paths?: string[]): Promise<ProjectedContent> => {
    const result =
      staticIndexPath === undefined && paths && options.source !== "database"
        ? await (
            await import("@usegraft/core/compiler")
          ).compileDocuments({
            contentDir,
            paths,
            collections,
            db: requireDb("compile", ""),
            branchId,
            mdxTrust: options.mdxTrust,
          })
        : staticIndexPath === undefined
          ? await (
              await import("@usegraft/core/compiler")
            ).compile({
              contentDir,
              collections,
              db: requireDb("compile", ""),
              branchId,
              mdxTrust: options.mdxTrust,
              ...(options.source ? { source: options.source } : {}),
            })
          : await compileStatic({
              contentDir,
              collections,
              indexPath: staticIndexPath,
              mdxTrust: options.mdxTrust,
              mdxScanCache: local.mdxScanCache,
              // A tool checks its change before writing it, so a reference
              // already broken elsewhere in the tree doesn't refuse this one.
              references: paths === undefined,
            });
    // Every caller of projectContent has just written to the tree, so this is
    // the one place the app hears about it.
    const refresh = await notifyContentChange(options.onContentChange, {
      branch: branchId,
      gitSha: result.gitSha,
      changes: result.changes,
    });
    return { ...result, refresh };
  };

  /**
   * Check a change before a tool writes it, so a refusal leaves the files as
   * they were: the checks projectContent makes of what was written,
   * references included, against the Postgres index, or the files when this
   * server serves a static one.
   */
  const checkContent = async (changes: ReadonlyMap<string, string | null>): Promise<void> => {
    const { checkChange } = await import("@usegraft/core/compiler");
    await checkChange({
      contentDir,
      collections,
      changes,
      branchId,
      mdxTrust: options.mdxTrust,
      db: staticIndexPath === undefined ? requireDb("compile", "") : undefined,
    });
  };

  /** Search whichever index this server serves; the static artifact is opened per call. */
  const searchIndex = async (query: {
    query: string;
    chain: string[];
    collections: string[];
    limit?: number;
  }): Promise<ContentSearchHit[]> => {
    if (staticIndexPath === undefined) {
      const db = requireDb("search_content", "");
      return (await import("@usegraft/core/db")).searchContent(db, query);
    }
    const index = await openStaticIndex(staticIndexPath);
    try {
      return await index.searchContent({
        query: query.query,
        collections: query.collections,
        limit: query.limit,
      });
    } finally {
      await index.close();
    }
  };
  const functions = options.functions ?? {};
  const functionsByName = new Map<string, AnyGraftFunction>();
  for (const fn of Object.values(functions)) functionsByName.set(fn.name, fn);

  /**
   * The read scope search runs through. Callers that already hold a resolved
   * BranchHandle (graft mcp) pass its scope; otherwise resolve lazily and once —
   * an HTTP-handler server is per-request anyway, so topology changes are picked
   * up on the next request.
   */
  let scopePromise: Promise<BranchScope> | undefined;
  const getScope = (): Promise<BranchScope> => {
    if (scopePromise === undefined) {
      if (options.scope) scopePromise = Promise.resolve(options.scope);
      else {
        // requireDb throws here, synchronously, as it always has; only the
        // Postgres code that resolves the scope loads on demand.
        const db = requireDb("Branch scope resolution", "");
        const resolving = import("@usegraft/core/db").then((pg) =>
          pg.resolveBranchScope(db, branchId),
        );
        scopePromise = resolving;
        // A failure isn't kept: the next search tries again.
        resolving.catch(() => {
          if (scopePromise === resolving) scopePromise = undefined;
        });
      }
    }
    return scopePromise;
  };

  /** Lazy — only built when run_function is first called. */
  let functionsHandler: GraftFunctionsHandler | undefined;
  const getFunctionsHandler = (): GraftFunctionsHandler => {
    functionsHandler ??= createFunctionsHandler({
      functions,
      db: requireDb(
        "run_function",
        "Typed functions read and write operational data in Postgres, so a static project has none.",
      ),
      branch: branchId,
      actor: options.actor,
      approvalPolicy: options.approvalPolicy,
      rateLimit: options.rateLimit,
      gitSha: options.gitSha,
      audit: options.audit,
      approvals: options.approvals,
      // The arguments arrive already parsed, inside an MCP message that the
      // transport bounded (`maxBodyBytes` on the HTTP handler), so this
      // in-process request needs no second, smaller limit of its own.
      maxBodyBytes: Number.MAX_SAFE_INTEGER,
    });
    return functionsHandler;
  };

  /**
   * delete_content as an internal destructive function, served by its own
   * handler instance (never mixed into the project's functions, so it cannot
   * collide with a user function or appear in list_functions). Routing through
   * createFunctionsHandler is what makes the delete ride the P3.4 machinery —
   * one-shot input-bound approvals, audit rows, rate limits — instead of a
   * reimplementation that could drift. `public` because the human approval IS
   * the gate: requiring a bearer as well would brick anonymous local stdio
   * servers without making the delete any less human-controlled.
   */
  // A remote store (GitHub) is where writes land on a hosted mount; the
  // filesystem store is today's behaviour and needs no indirection.
  const remoteStore =
    options.store && options.store.kind !== "filesystem" ? options.store : undefined;
  // Each caller drafts on a branch named for its identity, so a remote write
  // without one is refused: a shared fallback would let anonymous callers read,
  // overwrite and publish each other's drafts.
  //
  // A subject is only unique within its issuer, so a token from an issuer is
  // keyed by both: another issuer's subject, or a person who signs in to
  // Studio under the same text, never lands on this caller's branch.
  const draftIdentity = (id: string): string => {
    const bearer = options.defaultAuthorization?.replace(/^Bearer\s+/i, "");
    if (!bearer) return id;
    try {
      const claims = decodeJwt(bearer);
      return claims.sub === id && claims.iss ? `${claims.iss}#${id}` : id;
    } catch {
      // Not a JWT: a Studio agent token, whose id already names the token.
      return id;
    }
  };
  const storeActor = () => {
    const actor = options.connectionActor;
    const id = actor?.id;
    if (!id) {
      throw new GraftError({
        code: "UNAUTHORIZED",
        message:
          "Drafts on a hosted server belong to an identified caller, and this connection has none.",
        fix: "Connect with a bearer token (its subject names your draft branch), or give the MCP handler a connectionActor with an id.",
      });
    }
    // The history says whether an agent or a person wrote it.
    const kind = actor?.kind === "agent" ? "agent" : "human";
    return { id: draftIdentity(id), name: id, kind } as const;
  };

  const deleteContentFn = defineFunction({
    name: "delete_content",
    kind: "mutation",
    destructive: true,
    public: true,
    description: "Delete an authored MDX document and recompile (MCP delete_content tool).",
    returns: "{ deleted, branch, gitSha, changes }",
    input: {
      collection: field.string({ description: "Collection name" }),
      slug: field.string({ description: "Document slug to delete" }),
      version: field.string({
        description: "The version being deleted, when the content is in a store",
        optional: true,
      }),
    },
    handler: async ({ input }) => {
      // Re-resolve at execution time — the tree may have changed since the
      // approval was filed; the file named by the approval must still exist.
      const collection = requireCollection(collections, input.collection);
      if (remoteStore) {
        // A draft deletion on the caller's branch: the live site keeps the
        // document until a human publishes the change.
        const { path } = await documentInStore(
          remoteStore,
          contentDir,
          input.collection,
          collection,
          input.slug,
          storeActor(),
        );
        // The version the person approved deleting: an edit that lands while
        // this runs is refused instead of going with it.
        await remoteStore.write(path, null, {
          actor: storeActor(),
          ...(input.version ? { baseVersion: input.version } : {}),
        });
        return {
          deleted: path,
          branch: branchId,
          gitSha: null,
          changes: {
            added: [],
            changed: [],
            removed: [`${input.collection}/${input.slug}`],
            unchanged: 0,
          },
        };
      }
      const { doc, result } = await writingContent(contentDir, async () => {
        const doc = findDoc(contentDir, input.collection, collection, input.slug);
        // Same containment as the read and the write: sourcePath comes from a
        // directory scan, and a symlink in the content tree would point this
        // unlink at a file outside it.
        // Approved is not the same as safe: a deletion that would leave other
        // documents pointing at nothing is refused before the file goes.
        const { checkRemoval } = await import("@usegraft/core/compiler");
        await checkRemoval({ contentDir, collections, paths: [doc.sourcePath] });
        unlinkSync(resolveContained(contentDir, doc.sourcePath, { label: "document path" }));
        return { doc, result: await projectContent([doc.sourcePath]) };
      });
      return {
        deleted: doc.sourcePath,
        branch: branchId,
        gitSha: result.gitSha,
        changes: result.changes,
        ...(result.refresh ? { refresh: result.refresh } : {}),
      };
    },
  });
  let deleteHandler: GraftFunctionsHandler | undefined;
  const getDeleteHandler = (): GraftFunctionsHandler => {
    deleteHandler ??= createFunctionsHandler({
      // The one-shot, input-bound human approval lives in Postgres. Rather than
      // silently downgrading to an ungated delete, a static project is told to
      // do it the way git already makes safe: delete the file and recompile.
      db: requireDb(
        "delete_content",
        "Its human approval gate is a Postgres table, and dropping the gate would make the delete ungated. In a static project, delete the file and recompile. Git is authoritative, so the file IS the document and git history is the undo.",
      ),
      functions: { delete_content: deleteContentFn },
      branch: branchId,
      actor: options.actor,
      rateLimit: options.rateLimit,
      gitSha: options.gitSha,
      audit: options.audit,
      approvals: options.approvals,
    });
    return deleteHandler;
  };

  /** Lazy asset store — content-only servers never pay for (or require) S3 config. */
  let storagePromise: Promise<Storage> | undefined;
  const getStorage = (): Promise<Storage> => {
    if (storagePromise) return storagePromise;
    const opening = (async () => {
      if (options.storage) {
        return typeof options.storage === "function" ? options.storage() : options.storage;
      }
      try {
        // A server with the project's checkout saves into the folder the site
        // serves when no bucket is set. A remote mount has no folder that
        // outlives its deploy, so it needs the bucket.
        if (options.projectDir !== undefined) return assetStoreFor(options.projectDir).storage;
        return createStorage(storageConfigFromEnv());
      } catch (error) {
        throw new GraftError({
          code: "ENV_VAR_MISSING",
          message: error instanceof Error ? error.message : String(error),
          fix:
            options.projectDir !== undefined
              ? "Set all four of S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY and S3_BUCKET in the project's .env, or unset them all to save files in the site's public/ folder, then retry."
              : "Set S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, and S3_BUCKET in the MCP server's environment (.env), then retry.",
          details: { variables: ["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"] },
        });
      }
    })();
    storagePromise = opening;
    // A failure isn't kept: the next upload tries again.
    opening.catch(() => {
      if (storagePromise === opening) storagePromise = undefined;
    });
    return opening;
  };

  return {
    options,
    contentDir,
    collections,
    branchId,
    staticIndexPath,
    requireDb,
    requireScope,
    requireRead,
    requireLiveWrite,
    requireDecider,
    projectContent,
    checkContent,
    searchIndex,
    getScope,
    functions,
    functionsByName,
    getFunctionsHandler,
    getDeleteHandler,
    getStorage,
    ...(remoteStore ? { remoteStore } : {}),
    storeActor,
  };
}
