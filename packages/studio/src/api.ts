/**
 * HTTP handler for the Studio OpenAPI surface.
 * Shared by `graft studio` and `graft serve --studio`.
 * Reads + mutations (edit content, decide approvals) — same ops as MCP/CLI.
 */
import {
  compile,
  notifyContentChange,
  writingContent,
  type CompileResult,
  type ContentChangeListener,
  type ContentStore,
  type ContentSource,
} from "@usegraft/core/compiler";
import type { AnyCollection } from "@usegraft/core";
import type { MdxTrust } from "@usegraft/core/mdx";
import {
  canDecideApprovals,
  decideApproval,
  type ApprovalDecider,
  listBranches,
  listCompilations,
  listPendingApprovals,
  openStaticIndex,
  readContent,
  resolveBranchScope,
  type ContentRow,
  type Database,
} from "@usegraft/core/db";
import {
  bodyLimit,
  DEFAULT_MAX_BODY_BYTES,
  EditorComponentSpec,
  GraftError,
  type EditorComponentList,
} from "@usegraft/core/contracts";
import { readJson } from "./body";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readCollectionDocs } from "./content";
import { STUDIO_OPENAPI } from "./openapi";
import { commitChanges, readChanges, readFileDiff } from "./git";
import { preflightRevert, revertContentTo } from "./revert";
import { compileIndex } from "./server/compile-index";
import { needsDatabase, requireDatabase } from "./server/needs-database";
import { EDITOR_ROUTES } from "./server/editor-routes";
import { PEOPLE_ROUTES } from "./server/people-routes";
import { projectRootOf } from "./server/project-root";
import { assetStoreOf, urlOf, WORKSPACE_ROUTES } from "./server/workspace-routes";
import type {
  ApprovalList,
  DecideBlock,
  BranchList,
  CommitResultDto,
  CompilationList,
  CompileResultDto,
  ContentTree,
  ContentTreeCollection,
  ContentTreeDoc,
  DocumentState,
  RevertPreviewDto,
  RevertResultDto,
  SchemaCollectionDto,
  SchemaFieldDto,
  SchemaList,
} from "./types";

export type StudioFetchHandler = (request: Request) => Promise<Response>;

export interface StudioApiOptions {
  /**
   * The largest JSON body a Studio route reads, in bytes. Defaults to 1 MiB.
   * Asset uploads allow at least 14 MiB, so a 10 MB file fits as base64.
   */
  maxBodyBytes?: number;
  /**
   * Postgres: the index, and everything else Studio keeps (approvals, the
   * compile history, branches, accounts, agent tokens, the media library,
   * site settings). Optional: without it Studio still edits the files, and
   * the views that need it say so with NEEDS_DATABASE.
   */
  db?: Database;
  /**
   * The static engine's index (`.graft/index.db`), for a project with
   * `export const index = "static"`. A save and Compile update it, and
   * index health reads it. Ignored when `db` is set.
   */
  staticIndexPath?: string;
  /**
   * The project's own database, for what belongs to no branch: accounts,
   * the media library, agent tokens, site settings and deploy hooks.
   * Defaults to `db`; `graft serve` passes its control connection, so a
   * Studio on a preview branch still sees the project's people and agents.
   */
  workspaceDb?: Database;
  /**
   * This host accepts agent tokens on its MCP endpoint and API. `graft serve`
   * does; `graft studio` on a laptop has no MCP endpoint, so Settings says
   * where the tokens it makes will work.
   */
  agentTokens?: boolean;
  collections: Record<string, AnyCollection>;
  /** Absolute content root — required for get/put document. */
  contentDir: string;
  /**
   * Absolute project root — where `graft/` lives. Used to read the project's
   * own `graft/editor/*.json` component declarations. Defaults to the content
   * directory's parent, which is the layout `graft init` scaffolds.
   */
  projectRoot?: string;
  /**
   * How much of MDX authored bodies may be, from `mdxTrust` in graft.config.ts.
   * Defaults to "restricted". A Studio save is already checked on the way in;
   * this governs the whole-tree recompile that follows, which re-reads every
   * authored file including the ones that came from git.
   */
  mdxTrust?: MdxTrust;
  /**
   * Called after a save, compile or revert changed the index, with the branch
   * and ChangeSet, so the app can refresh its cache. `graft studio` and
   * `graft serve --studio` pass a webhook built from GRAFT_REVALIDATE_URL. A
   * throw does not fail the request: the response carries
   * `refresh: { ok: false, … }` instead.
   */
  onContentChange?: ContentChangeListener;
  /** Branch used for compile + tree default. */
  defaultBranch?: string;
  /**
   * Identity that content writes are attributed to when no one is signed in,
   * resolved when the Studio is mounted, never from the request. Approval
   * decisions never use it: they need a signed-in caller, because
   * `decided_by` is what the separation-of-duties check compares against
   * `requested_by_id`.
   */
  decider?: ApprovalDecider | (() => ApprovalDecider);
  /**
   * Resolve who is calling, or `null` to refuse the request.
   *
   * Deliberately not `(request) => boolean`. "May this actor do *this
   * particular thing*" cannot be expressed in one boolean decided per handler,
   * so callers of the boolean version invented their own policy — and what
   * `graft serve` invented was `actor.kind !== "anonymous"`, which admitted
   * every agent to the approve/deny surface.
   *
   * Omitted means the mount is unauthenticated, which is only appropriate on
   * loopback.
   */
  authenticate?: (request: Request) => StudioPrincipal | null | Promise<StudioPrincipal | null>;
  /**
   * Where saves land. Defaults to the files under `contentDir`; a GitHub
   * store makes a hosted Studio writable on a read-only filesystem.
   */
  store?: ContentStore;
  /**
   * Studio accounts are on: people sign in with an email and password, and an
   * admin manages them under Settings. Set by the Studio handler when sign-in
   * is configured with accounts.
   */
  accounts?: {
    /** The public origin invitation links point at; the request's own otherwise. */
    publicUrl?: string;
    /** Where the UI is mounted, so a link opens it. */
    uiBasePath: string;
    /** Domains whose people join on their own, shown in People. */
    autoJoin?: readonly { domain: string; role: string }[];
  };
}

/** Where the mounted project's content is authoritative, read from its store. */
function sourceOf(options: StudioApiOptions): ContentSource {
  return options.store?.kind === "database" ? "database" : "git";
}

/** The identity a Studio request authenticated as. */
export interface StudioPrincipal {
  kind: string;
  id: string;
  /** For commit attribution when a save lands in git on this person's behalf. */
  name?: string;
  email?: string;
  /** Scopes the credential carries. An empty list means none, never "all". */
  scopes: readonly string[];
}

/**
 * Decode a path segment, or refuse the request.
 *
 * A malformed escape used to throw URIError past the GraftError catch (URIError
 * is not a GraftError, so it was rethrown) and surfaced as a generic 500. A
 * route id that cannot be decoded is a bad request, and saying so is more
 * useful than "the adapter should never throw".
 */
function decodeRouteId(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${raw}" is not a valid id: it contains malformed percent-encoding.`,
      fix: "Use an id exactly as the API reported it; percent-escapes must be well formed.",
      details: { id: raw },
    });
  }
}

/**
 * Refuse a state-changing request that a foreign page drove.
 *
 * On a loopback mount there is no authentication by design, so anything that
 * can reach 127.0.0.1 can act. Browsers let a page do exactly that: every
 * mutation here is a plain POST/PUT parsed with `request.json()`, and
 * `Request.json()` does not care about Content-Type — so a cross-origin
 * "simple request" carrying `text/plain` executes without a CORS preflight.
 * The response is unreadable to the attacker, but the side effect already
 * happened: an approval decided, a document overwritten, a commit made.
 *
 * Two checks, because either alone has a gap. Origin catches the browser cases
 * and is present on every cross-origin fetch. Requiring JSON Content-Type
 * forces a preflight for anything that omits Origin, which the browser will
 * then refuse on our behalf.
 */
export function assertSameOrigin(request: Request, url: URL): void {
  if (request.method === "GET" || request.method === "HEAD") return;

  const origin = request.headers.get("origin");
  if (origin !== null) {
    // Compare HOST, not the whole origin.
    //
    // The Node adapter synthesises the request URL as `http://<host>`, because
    // that is all a plain HTTP server knows. Behind an HTTPS-terminating proxy
    // the browser's Origin is `https://…`, so comparing whole origins rejected
    // every legitimate save, compile, commit and approval decision in that
    // topology. The scheme here is an artifact of how the URL was built, not a
    // fact about the request; the host is the part that says who is calling,
    // and a cross-origin attacker necessarily has a different one.
    //
    // `Origin: null` — a sandboxed iframe, some redirect chains — has no host
    // and is refused rather than treated as absent.
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host || null;
    } catch {
      originHost = null;
    }
    if (originHost !== url.host) {
      throw new GraftError({
        code: "UNAUTHORIZED",
        message: `Refusing a ${request.method} from origin "${origin}".`,
        fix: "The Studio API only accepts state-changing requests from its own host. If you are calling it from a script, omit the Origin header or send it from the same host.",
        details: { origin, expected: url.host },
      });
    }
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `${request.method} ${url.pathname} requires \`Content-Type: application/json\`.`,
      fix: "Send `Content-Type: application/json`. This is a CSRF control as much as a parsing one: a cross-origin form or text/plain POST is a simple request that browsers dispatch without a preflight, and requiring JSON forces one.",
      details: { contentType },
    });
  }
}

/**
 * What a route permits.
 *
 * Reads and writes are separated because an agent that may read the content
 * tree has no business committing it, and deciding approvals is separated from
 * both: it is the human gate, and no agent runtime token should carry it.
 */
export type StudioScope =
  | "studio:read"
  | "studio:write"
  | "studio:publish"
  | "approvals:decide"
  | "studio:people"
  | "studio:settings";

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function errorResponse(error: GraftError, status: number): Response {
  return new Response(JSON.stringify(error.toJSON()), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function statusFor(error: GraftError): number {
  switch (error.code) {
    case "UNAUTHORIZED":
    case "TOKEN_INVALID":
      return 401;
    case "DOCUMENT_NOT_FOUND":
    case "COLLECTION_NOT_FOUND":
    case "APPROVAL_INVALID":
    case "ROUTE_NOT_FOUND":
      return 404;
    case "METHOD_NOT_ALLOWED":
      return 405;
    case "APPROVAL_SELF_DECISION":
    case "APPROVAL_NEEDS_OPERATOR":
      return 403;
    // Neither is a malformed request nor a server fault: the repository is in
    // a state that cannot satisfy it, which is what 409 is for.
    case "GIT_UNAVAILABLE":
    case "COMMIT_FAILED":
    case "CONTENT_CONFLICT":
    case "SLUG_NOT_UNIQUE":
    case "CONTENT_REFERENCE_NOT_FOUND":
    case "CONTENT_TREE_READ_ONLY":
    case "ASSET_EXISTS":
      return 409;
    // The request is fine; this server isn't set up for it yet.
    case "ENV_VAR_MISSING":
    case "MIGRATION_REQUIRED":
    case "NEEDS_DATABASE":
      return 503;
    case "REMOTE_STORE_FAILED":
      return 502;
    case "RATE_LIMITED":
      return 429;
    case "PAYLOAD_TOO_LARGE":
      return 413;
    case "SCHEMA_VALIDATION_FAILED":
    case "INPUT_VALIDATION_FAILED":
    case "INVALID_SLUG":
    case "AUTHORITY_MISMATCH":
      return 400;
    default:
      return 500;
  }
}

function titleOf(data: Record<string, unknown>): string | undefined {
  if (typeof data.title === "string") return data.title;
  if (typeof data.name === "string") return data.name;
  return undefined;
}

/** Conventional ordering frontmatter, when the collection uses it. */
function placementOf(data: Record<string, unknown>): {
  section?: string;
  order?: number;
} {
  return {
    ...(typeof data.section === "string" ? { section: data.section } : {}),
    ...(typeof data.order === "number" ? { order: data.order } : {}),
  };
}

/**
 * Publication order: section (in the collection's declared reading order),
 * then explicit order, then title.
 *
 * This is the default the Studio lists in, because it is the order the
 * operator sees on the site — alphabetical is only useful for hunting a known
 * name, which is what search is for.
 *
 * Section order cannot be inferred from the documents: `order` restarts inside
 * each section, so every section has a "1". It has to be declared, which is
 * what `collection.sections` is for. Without it we fall back to alphabetical,
 * which is at least stable. Documents with no `order` sort after those that
 * have one, so adding `order` to a single page promotes it rather than
 * reshuffling everything around it.
 */
function bySiteOrder(sections: readonly string[] | undefined) {
  const rank = (section: string | undefined): number => {
    if (!sections?.length) return 0;
    const i = sections.indexOf(section ?? "");
    // Unlisted sections sort last rather than vanishing.
    return i === -1 ? sections.length : i;
  };

  return (a: ContentTreeDoc, b: ContentTreeDoc): number => {
    const byRank = rank(a.section) - rank(b.section);
    if (byRank !== 0) return byRank;
    const byName = (a.section ?? "").localeCompare(b.section ?? "");
    if (byName !== 0) return byName;
    const ao = a.order ?? Number.POSITIVE_INFINITY;
    const bo = b.order ?? Number.POSITIVE_INFINITY;
    if (ao !== bo) return ao - bo;
    return (a.title ?? a.slug).localeCompare(b.title ?? b.slug);
  };
}

/**
 * One collection's documents, merging what is on disk with what is indexed.
 *
 * This is deliberately filesystem-first. Graft content is git-authoritative:
 * the `.mdx` files are truth and `content_index` is a projection that only
 * exists after `graft compile`. Reading the index alone — which is what this
 * used to do — meant a project that had authored content but never compiled
 * showed zero documents, with no way to tell that apart from genuinely having
 * none. Now every on-disk file appears immediately and carries its own state.
 */
async function buildFileCollection(
  indexedRows: IndexedRows,
  contentDir: string,
  name: string,
  collection: AnyCollection,
): Promise<ContentTreeDoc[]> {
  const disk = readCollectionDocs(contentDir, name, collection);
  const indexed = await indexedRows(name);
  const bySlug = new Map(indexed.map((row) => [row.slug, row]));

  const docs: ContentTreeDoc[] = disk.map((doc) => {
    const row = bySlug.get(doc.slug);
    bySlug.delete(doc.slug);
    const state: DocumentState = !row
      ? "unindexed"
      : row.contentHash === doc.contentHash
        ? "synced"
        : "drifted";
    return {
      slug: doc.slug,
      sourcePath: doc.sourcePath,
      state,
      ...(titleOf(doc.data) ? { title: titleOf(doc.data) } : {}),
      ...(row?.updatedAt ? { updatedAt: row.updatedAt.toISOString() } : {}),
      ...placementOf(doc.data),
    };
  });

  // Whatever is left in the index has no file behind it any more. Showing it
  // as `orphaned` beats silently dropping it — a stale index is the operator's
  // problem to see, not ours to hide.
  for (const row of bySlug.values()) {
    const data = row.data as Record<string, unknown>;
    docs.push({
      slug: row.slug,
      sourcePath: row.sourcePath,
      state: "orphaned",
      ...(titleOf(data) ? { title: titleOf(data) } : {}),
      updatedAt: row.updatedAt.toISOString(),
      ...placementOf(data),
    });
  }

  return docs.sort(bySiteOrder(collection.sections));
}

/** One collection's rows in whichever index this Studio reads. */
type IndexedRows = (
  collection: string,
) => Promise<Array<Pick<ContentRow, "slug" | "contentHash" | "sourcePath" | "data" | "updatedAt">>>;

/**
 * The tree, with each document's state against the index this Studio has:
 * the branch's Postgres rows, the static artifact, or none at all, where
 * every document reads as not indexed yet.
 */
async function buildTree(options: StudioApiOptions, branch: string): Promise<ContentTree> {
  const { db, staticIndexPath } = options;
  if (db) {
    const scope = await resolveBranchScope(db, branch);
    return treeFrom(
      (collection) => readContent(db, scope, { collection }),
      options,
      branch,
      "postgres",
    );
  }
  if (!staticIndexPath) return treeFrom(async () => [], options, branch, "none");
  // Not compiled yet is a state to show, not an error.
  const reader = await openStaticIndex(staticIndexPath).catch((error: unknown) => {
    if (error instanceof GraftError && error.code === "STATIC_INDEX_NOT_FOUND") return null;
    throw error;
  });
  try {
    return await treeFrom(
      async (collection) => (reader ? reader.readContent({ collection }) : []),
      options,
      branch,
      "static",
    );
  } finally {
    await reader?.close();
  }
}

async function treeFrom(
  indexedRows: IndexedRows,
  { collections, contentDir }: StudioApiOptions,
  branch: string,
  index: ContentTree["index"],
): Promise<ContentTree> {
  const out: ContentTreeCollection[] = [];

  for (const [name, collection] of Object.entries(collections)) {
    const descriptor = collection.describe();
    const isDb = collection.authority === "db-authoritative";
    let documents: ContentTreeDoc[] = [];
    let error: string | undefined;

    try {
      if (isDb) {
        // Rows live in data_records, reached through typed functions — there
        // are no files to compare against, so state is not meaningful here.
        documents = [];
      } else {
        documents = await buildFileCollection(indexedRows, contentDir, name, collection);
      }
    } catch (err) {
      // One unparseable document must degrade its own collection, not blank
      // the entire tree — the old behaviour 500'd the whole request.
      error = err instanceof Error ? err.message : String(err);
    }

    out.push({
      name,
      ...(descriptor.description ? { description: descriptor.description } : {}),
      authority: isDb ? "db" : "file",
      documents,
      driftCount: documents.filter((d) => d.state !== "synced").length,
      ...(error ? { error } : {}),
    });
  }

  out.sort((a, b) => a.name.localeCompare(b.name));

  const all = out.flatMap((c) => c.documents);
  const count = (state: DocumentState): number =>
    all.reduce((n, d) => n + (d.state === state ? 1 : 0), 0);
  const drifted = count("drifted");
  const unindexed = count("unindexed");
  const orphaned = count("orphaned");

  return {
    branch,
    index,
    collections: out,
    summary: {
      documents: all.length,
      synced: count("synced"),
      drifted,
      unindexed,
      orphaned,
      drift: drifted + unindexed + orphaned,
    },
  };
}

function toSchemaField(field: SchemaFieldDto): SchemaFieldDto {
  // Every key the descriptor carries (label, options, constraints, the
  // reference target) reaches the form; only empty ones are dropped.
  const { fields: nested, items, description, ...rest } = field;
  return {
    ...rest,
    ...(description ? { description } : {}),
    ...(nested ? { fields: nested.map(toSchemaField) } : {}),
    ...(items ? { items: toSchemaField(items) } : {}),
  };
}

/**
 * The project's own component declarations, from `graft/editor/*.json`.
 *
 * Read from the project, never from `@usegraft/mcp/registry`. That is the whole
 * point of the owned-primitive model: `graft add callout` copies the
 * declaration in alongside the component, and from then on it is the
 * operator's file — rename a prop, retone it, delete it. A Studio that read
 * the registry's copy instead would silently ignore those edits and reintroduce
 * exactly the plugin-black-box coupling `graft add` exists to avoid.
 *
 * A malformed file is skipped rather than fatal: one bad declaration should
 * cost you one styled card, not the editor.
 */
function readEditorComponents(projectRoot: string): EditorComponentList {
  const dir = join(projectRoot, "graft", "editor");
  if (!existsSync(dir)) return { components: [] };

  const components: EditorComponentSpec[] = [];
  for (const entry of readdirSync(dir).sort()) {
    if (!entry.endsWith(".json")) continue;
    try {
      const parsed = EditorComponentSpec.safeParse(
        JSON.parse(readFileSync(join(dir, entry), "utf8")),
      );
      if (parsed.success) components.push(parsed.data);
    } catch {
      // Unreadable or not JSON — same treatment as invalid.
    }
  }
  return { components };
}

/**
 * A loadable URL for an asset key, or null with the reason.
 *
 * The storage client is built per request and the module imported lazily: most
 * Studio sessions never open a document with an asset field, and a static-tier
 * project has no credentials to build one from at all. Both the missing-config
 * throw and a signing failure resolve to `url: null` — the form degrades to
 * showing the key, which is what it had before this endpoint existed.
 */
async function resolveAssetUrl(
  options: StudioApiOptions,
  key: string,
): Promise<{
  key: string;
  url: string | null;
  reason?: string;
}> {
  try {
    // The same store an upload from this Studio writes to.
    return { key, url: await urlOf(await assetStoreOf(options), key) };
  } catch (error) {
    return { key, url: null, reason: "storage_unavailable" };
  }
}

function buildSchema(collections: Record<string, AnyCollection>): SchemaList {
  const out: SchemaCollectionDto[] = Object.values(collections).map((collection) => {
    const descriptor = collection.describe();
    return {
      name: descriptor.name,
      ...(descriptor.description ? { description: descriptor.description } : {}),
      authority: descriptor.authority === "db-authoritative" ? "db" : "file",
      authorityRaw: descriptor.authority,
      fields: descriptor.fields.map(toSchemaField),
    };
  });
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { collections: out };
}

/**
 * Why `principal` could not decide approvals on this Studio, in the order a
 * decision checks: who is asking, their role, then the database login.
 */
async function decideBlock(
  db: Parameters<typeof canDecideApprovals>[0],
  principal: StudioPrincipal | undefined,
): Promise<DecideBlock | null> {
  if (!principal) return "not-signed-in";
  if (principal.kind === "agent") return "no-permission";
  if (!(principal.scopes ?? []).includes("approvals:decide")) return "no-permission";
  return (await canDecideApprovals(db)) ? null : "database-login";
}

/**
 * Who a decision is attributed to: the signed-in caller. A mount with no
 * sign-in has no caller to attribute to, and a fixed mount identity would let
 * any local process, the agent that filed the request included, decide it.
 */
function decidingPrincipal(principal: StudioPrincipal | undefined): ApprovalDecider {
  if (principal) return { kind: principal.kind, id: principal.id };
  throw new GraftError({
    code: "UNAUTHORIZED",
    message: "Approvals are decided by a signed-in person, and this request has none.",
    fix: "Sign in to Studio to decide this, or run `graft approve <approval-id>` on the machine that holds the database credential.",
  });
}

/** Everything a route handler is given. */
export interface RouteContext {
  request: Request;
  url: URL;
  options: StudioApiOptions;
  defaultBranch: string;
  principal: StudioPrincipal | undefined;
  /** The captured segment, for parameterised routes; "" otherwise. */
  id: string;
}

/**
 * One mounted route.
 *
 * `scope` is a required field rather than something derived from the method, so
 * a route cannot be added without deciding what it permits — and the whole
 * authorization surface reads as a table instead of being spread through a
 * sixteen-branch if/else chain. That absence is what let
 * `actor.kind !== "anonymous"` stand in for authorization for as long as it did.
 */
export interface Route {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Exact pathname, or a pattern with exactly one capture group. */
  path: string | RegExp;
  scope: StudioScope;
  /**
   * Writes the files under `contentDir` directly. Refused when saves go to a
   * remote store, where the checkout is the deployment and not the draft.
   */
  writesCheckout?: true;
  /**
   * The route still applies in a database-sourced project, where the
   * revisions in Postgres are the source rather than the checkout: compile
   * reads them, and revert refuses with its own reason.
   */
  databaseSource?: true;
  handle: (ctx: RouteContext) => Promise<Response> | Response;
}

const V1 = "/api/studio/v1";
const APPROVAL_DECIDE_PATH = /^\/api\/studio\/v1\/approvals\/([^/]+)\/decide$/;
const COMPILATION_REVERT_PATH = /^\/api\/studio\/v1\/compilations\/([^/]+)\/revert$/;

/** What each scope lets someone do, in the words a refusal uses. */
const SCOPE_ACTIONS: Readonly<Record<StudioScope, string>> = {
  "studio:read": "open Studio",
  "studio:write": "save changes",
  "studio:publish": "publish",
  "approvals:decide": "decide what agents ask to do",
  "studio:people": "manage who can sign in",
  "studio:settings": "change the site's settings",
};

/**
 * A refusal in the caller's terms. A person signed in with a role, and
 * changes it by asking an admin; a token was made with an access level, and
 * a new one is made under Developer, Agents. Neither mints scope claims.
 */
function scopeRefusal(
  principal: StudioPrincipal,
  scope: StudioScope,
): { message: string; fix: string } {
  const action = SCOPE_ACTIONS[scope] ?? `use "${scope}"`;
  if (principal.kind === "human") {
    return {
      message: `Your role can't ${action}.`,
      fix: "Ask an admin to change your role under Settings, People.",
    };
  }
  return {
    message: `This token can't ${action}: it doesn't carry the "${scope}" scope.`,
    fix: `Make a token with the access it needs under Developer, Agents. For the dev token of \`graft serve\`, add "${scope}" to GRAFT_DEV_SCOPES. Approval decisions are a person's, so no token carries them.`,
  };
}

/** Revert restores a commit's files, and database-sourced content has no commit. */
function assertRevertible(options: StudioApiOptions, compilation: string): void {
  if (sourceOf(options) !== "database") return;
  throw new GraftError({
    code: "CONTENT_SOURCE_MISMATCH",
    message: "This project keeps its content in the database, so there is no commit to go back to.",
    fix: "Restore an earlier version of each document from its history instead.",
    details: { compilation },
  });
}

/** The compilation a revert route names, or a miss the operator can act on. */
async function requireCompilation(
  options: StudioApiOptions,
  id: string,
): Promise<Awaited<ReturnType<typeof listCompilations>>[number]> {
  const rows = await listCompilations(requireDatabase(options, "The compile history"), {
    limit: 500,
  });
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) {
    throw new GraftError({
      code: "DOCUMENT_NOT_FOUND",
      message: `No compilation "${id}".`,
      fix: "Refresh History; the trail may have been pruned.",
      details: { id },
    });
  }
  return row;
}

/** The editor API (entries, drafts, publishing) lives in server/editor-routes.ts. */
const ROUTES: readonly Route[] = [
  {
    method: "GET",
    path: `${V1}/openapi.json`,
    scope: "studio:read",
    handle: () => json(STUDIO_OPENAPI),
  },
  {
    method: "GET",
    path: `${V1}/tree`,
    scope: "studio:read",
    handle: async ({ options, url, defaultBranch }) => {
      const branch = url.searchParams.get("branch")?.trim() || defaultBranch;
      return json(await buildTree(options, branch));
    },
  },
  {
    method: "GET",
    path: `${V1}/collections`,
    scope: "studio:read",
    handle: ({ options }) => json(buildSchema(options.collections)),
  },
  {
    // How the project's components present in the canvas. Owned files, so read
    // per request: editing one should show up on reload, not on restart.
    method: "GET",
    path: `${V1}/editor-components`,
    scope: "studio:read",
    handle: ({ options }) => json(readEditorComponents(projectRootOf(options))),
  },
  {
    // Resolve an asset key to something an <img> can load, so the frontmatter
    // form shows what the document points at instead of a path.
    //
    // Never an error when no store is configured: a static-tier project has no
    // S3 credentials by design, and an asset field there is a key the author
    // maintains by hand. `url: null` lets the form show the key and move on — a
    // 500 would make an unconfigured project look broken.
    method: "GET",
    path: `${V1}/asset-url`,
    scope: "studio:read",
    handle: async ({ url, options }) => {
      const key = url.searchParams.get("key")?.trim() ?? "";
      if (!key) return json({ key, url: null, reason: "no key" });
      return json(await resolveAssetUrl(options, key));
    },
  },
  {
    // Operator-triggered compile. The Studio surfaces drift, so it has to be
    // able to resolve it too — sending someone to a terminal to fix a thing the
    // dashboard just told them about is a dead end.
    method: "POST",
    path: `${V1}/compile`,
    scope: "studio:write",
    writesCheckout: true,
    databaseSource: true,
    handle: async ({ request, url, options, defaultBranch }) => {
      const payload = ((await readJson(request, options.maxBodyBytes)) ?? {}) as {
        branch?: string;
      };
      const branch =
        payload.branch?.trim() || url.searchParams.get("branch")?.trim() || defaultBranch;
      const result = await compileIndex(options, {
        contentDir: options.contentDir,
        collections: options.collections,
        mdxTrust: options.mdxTrust,
        branchId: branch,
        source: sourceOf(options),
      });
      if (!result) throw needsDatabase("The index");
      const refresh = await tellApp(options, branch, result);
      const body: CompileResultDto = {
        branch,
        gitSha: result.gitSha ?? null,
        added: result.changes.added.length,
        changed: result.changes.changed.length,
        removed: result.changes.removed.length,
        docCount: result.count,
        ...(refresh ? { refresh } : {}),
      };
      return json(body);
    },
  },
  {
    // The Changes drawer: git surfaced in the editor's language.
    //
    // Reading never fails for the absence of git — a project without a
    // repository is unusual but legitimate, and `tracked: false` lets the
    // drawer explain instead of the pane erroring. Committing does fail,
    // loudly, because there the operator asked for something specific.
    method: "GET",
    path: `${V1}/changes`,
    scope: "studio:read",
    handle: async ({ options }) => json(await readChanges(options.contentDir)),
  },
  {
    method: "GET",
    path: `${V1}/changes/diff`,
    scope: "studio:read",
    handle: async ({ url, options }) => {
      const path = url.searchParams.get("path")?.trim() ?? "";
      if (!path) {
        throw new GraftError({
          code: "INPUT_VALIDATION_FAILED",
          message: "path query param is required.",
          fix: "GET /api/studio/v1/changes/diff?path=docs/getting-started.mdx",
        });
      }
      return json(await readFileDiff(options.contentDir, path));
    },
  },
  {
    method: "POST",
    path: `${V1}/changes/commit`,
    // A commit is a publish on a local checkout: the same right as
    // POST /drafts/publish, so a contributor can't take this way around it.
    scope: "studio:publish",
    writesCheckout: true,
    handle: async ({ request, options }) => {
      const payload = ((await readJson(request, options.maxBodyBytes)) ?? {}) as {
        paths?: unknown;
        message?: unknown;
      };
      const paths = Array.isArray(payload.paths)
        ? payload.paths.filter((path): path is string => typeof path === "string")
        : [];
      const result: CommitResultDto = await commitChanges(options.contentDir, {
        paths,
        message: typeof payload.message === "string" ? payload.message : "",
      });
      return json(result);
    },
  },
  {
    method: "GET",
    path: `${V1}/compilations`,
    scope: "studio:read",
    handle: async ({ url, options }) => {
      const branch = url.searchParams.get("branch")?.trim() || undefined;
      const limitRaw = url.searchParams.get("limit");
      const limit = limitRaw ? Number(limitRaw) : undefined;
      const rows = await listCompilations(requireDatabase(options, "The compile history"), {
        branchId: branch,
        limit: Number.isFinite(limit) ? limit : undefined,
      });
      const body: CompilationList = {
        compilations: rows.map((row) => ({
          id: row.id,
          branchId: row.branchId,
          gitSha: row.gitSha,
          docCount: row.docCount,
          added: row.added,
          changed: row.changed,
          removed: row.removed,
          createdAt: row.createdAt.toISOString(),
        })),
      };
      return json(body);
    },
  },
  {
    method: "GET",
    path: `${V1}/branches`,
    scope: "studio:read",
    handle: async ({ options }) => {
      const rows = await listBranches(requireDatabase(options, "Branches"));
      const body: BranchList = {
        branches: rows.map((row) => ({
          name: row.name,
          parent: row.parent,
          backend: row.backend,
          status: row.status,
          createdAt: row.createdAt.toISOString(),
          endpointHost: row.endpointHost,
        })),
      };
      return json(body);
    },
  },
  {
    method: "GET",
    path: `${V1}/approvals`,
    scope: "studio:read",
    handle: async ({ options, principal }) => {
      const db = requireDatabase(options, "Approvals");
      const rows = await listPendingApprovals(db);
      // What a request carries is for the people who can decide it. A reader
      // still sees that something is waiting, and who asked.
      const showInput = !principal || principal.scopes.includes("approvals:decide");
      const body: ApprovalList = {
        // The inbox shows buttons only when a decision would go through, and
        // otherwise says how to decide.
        cannotDecide: await decideBlock(db, principal),
        approvals: rows.map((row) => ({
          id: row.id,
          branchId: row.branchId,
          functionName: row.functionName,
          input: showInput ? row.input : {},
          requestedByKind: row.requestedByKind,
          requestedById: row.requestedById,
          correlationId: row.correlationId,
          createdAt: row.createdAt.toISOString(),
        })),
      };
      return json(body);
    },
  },
  {
    method: "POST",
    path: APPROVAL_DECIDE_PATH,
    scope: "approvals:decide",
    handle: async ({ request, options, principal, id }) => {
      // Note there is no `decidedBy` here: the decision is attributed to the
      // signed-in caller, so a request cannot name a decider other than itself
      // and defeat the requester-cannot-decide check.
      const decidedBy = decidingPrincipal(principal);
      const payload = ((await readJson(request, options.maxBodyBytes)) ?? {}) as {
        decision?: string;
      };
      if (payload.decision !== "approved" && payload.decision !== "denied") {
        throw new GraftError({
          code: "INPUT_VALIDATION_FAILED",
          message: `decision must be "approved" or "denied".`,
          fix: 'POST { "decision": "approved" } or { "decision": "denied" }.',
        });
      }
      const row = await decideApproval(
        requireDatabase(options, "Approvals"),
        id,
        payload.decision,
        decidedBy,
      );
      if (!row) {
        throw new GraftError({
          code: "APPROVAL_INVALID",
          message: `No PENDING approval "${id}" exists.`,
          fix: "Refresh the approvals list; only pending rows can be decided.",
          details: { id },
        });
      }
      return json({
        id: row.id,
        status: row.status,
        decidedBy: row.decidedBy,
        functionName: row.functionName,
      });
    },
  },
  {
    // Revert is the payoff of git-authoritative content: a compilation records
    // the SHA it read, so "go back" restores real files rather than replaying an
    // undo stack. GET previews whether it is safe; POST does it — which is why
    // they are two routes carrying two different scopes.
    method: "GET",
    path: COMPILATION_REVERT_PATH,
    scope: "studio:read",
    handle: async ({ options, id }) => {
      assertRevertible(options, id);
      const row = await requireCompilation(options, id);
      const pre = await preflightRevert(options.contentDir, row.gitSha);
      const body: RevertPreviewDto = {
        compilationId: row.id,
        gitSha: row.gitSha,
        shortSha: pre.shortSha,
        reachable: pre.reachable,
        dirty: pre.dirty,
        canRevert: pre.reachable && pre.dirty.length === 0,
        createdAt: row.createdAt.toISOString(),
      };
      return json(body);
    },
  },
  {
    method: "POST",
    path: COMPILATION_REVERT_PATH,
    // Rewrites the checkout to an older commit, so it needs publish rights.
    scope: "studio:publish",
    writesCheckout: true,
    databaseSource: true,
    handle: async ({ options, id }) => {
      assertRevertible(options, id);
      const row = await requireCompilation(options, id);
      // In turn with saves: one landing after the check for uncommitted work
      // would be overwritten by the checkout.
      const { changed, result } = await writingContent(options.contentDir, async () => {
        const changed = await revertContentTo(options.contentDir, row.gitSha as string);
        // Recompile only after the files landed, so the index can never describe
        // content that failed to write.
        const result = await compile({
          contentDir: options.contentDir,
          collections: options.collections,
          db: requireDatabase(options, "The compile history"),
          mdxTrust: options.mdxTrust,
          branchId: row.branchId,
        });
        return { changed, result };
      });
      // The files now match the compilation's commit, not HEAD (which compile
      // records), so the app is told the SHA the content was restored to.
      const refresh = await tellApp(options, row.branchId, {
        gitSha: row.gitSha,
        changes: result.changes,
      });
      const body: RevertResultDto = {
        compilationId: row.id,
        gitSha: row.gitSha,
        branch: row.branchId,
        filesChanged: changed,
        added: result.changes.added.length,
        changed: result.changes.changed.length,
        removed: result.changes.removed.length,
        docCount: result.count,
        ...(refresh ? { refresh } : {}),
      };
      return json(body);
    },
  },
  ...EDITOR_ROUTES,
  ...PEOPLE_ROUTES,
  ...WORKSPACE_ROUTES,
];

/** Tell the app the index changed. Undefined when there is no listener or no change. */
function tellApp(
  options: StudioApiOptions,
  branch: string,
  result: Pick<CompileResult, "gitSha" | "changes">,
) {
  return notifyContentChange(options.onContentChange, {
    branch,
    gitSha: result.gitSha ?? null,
    changes: result.changes,
  });
}

/** The route this request targets, with any captured segment decoded. */
function matchRoute(method: string, pathname: string): { route: Route; id: string } | undefined {
  for (const route of ROUTES) {
    if (route.method !== method) continue;
    if (typeof route.path === "string") {
      if (route.path === pathname) return { route, id: "" };
      continue;
    }
    const captured = route.path.exec(pathname);
    if (captured) return { route, id: decodeRouteId(captured[1] ?? "") };
  }
  return undefined;
}

/** Implements /api/studio/v1/* from openapi.yaml. */
export function createStudioApiHandler(options: StudioApiOptions): StudioFetchHandler {
  const defaultBranch = options.defaultBranch ?? "main";
  // Checked here so a bad limit stops Studio starting, rather than turning
  // the limit off on the first request.
  bodyLimit(options.maxBodyBytes, DEFAULT_MAX_BODY_BYTES);

  return async (request) => {
    try {
      const url = new URL(request.url);
      const { pathname } = url;
      const method = request.method;

      assertSameOrigin(request, url);

      const matched = matchRoute(method, pathname);
      if (!matched) {
        throw new GraftError({
          code: "ROUTE_NOT_FOUND",
          message: `Nothing is mounted at ${method} ${pathname}.`,
          fix: "See GET /api/studio/v1/openapi.json for the Studio surface.",
          details: { pathname, method },
        });
      }

      let principal: StudioPrincipal | undefined;
      if (options.authenticate) {
        const resolved = await options.authenticate(request);
        if (resolved === null) {
          throw new GraftError({
            code: "UNAUTHORIZED",
            message: "Studio API requires authentication on this host.",
            fix: "Send Authorization: Bearer <token>, or bind to loopback.",
          });
        }
        principal = resolved;

        if (!resolved.scopes.includes(matched.route.scope)) {
          throw new GraftError({
            code: "UNAUTHORIZED",
            ...scopeRefusal(resolved, matched.route.scope),
            details: {
              pathname,
              method,
              required: matched.route.scope,
              held: resolved.scopes,
            },
          });
        }
      }

      if (
        matched.route.writesCheckout &&
        options.store &&
        options.store.kind !== "filesystem" &&
        !(options.store.kind === "database" && matched.route.databaseSource)
      ) {
        throw new GraftError({
          code: "CONTENT_TREE_READ_ONLY",
          message: `${method} ${pathname} writes the deployed files, and this Studio saves to ${options.store.kind} instead.`,
          fix: "Save with PUT /api/studio/v1/entry and publish with POST /api/studio/v1/drafts/publish; the host compiles when it redeploys.",
          details: { pathname, method, storage: options.store.kind },
        });
      }

      return await matched.route.handle({
        request,
        url,
        options,
        defaultBranch,
        principal,
        id: matched.id,
      });
    } catch (error) {
      if (error instanceof GraftError) {
        return errorResponse(error, statusFor(error));
      }
      if (sqlState(error) === "42P01") {
        // undefined_table: the database is older than this Studio.
        const where = {
          pathname: new URL(request.url).pathname,
          method: request.method,
        };
        const missing = new GraftError({
          code: "MIGRATION_REQUIRED",
          message: `${where.method} ${where.pathname} needs a table this database doesn't have yet.`,
          fix: "Run `graft db migrate` against this database, then reload Studio.",
          details: where,
        });
        return errorResponse(missing, statusFor(missing));
      }
      throw error;
    }
  };
}

/** The Postgres SQLSTATE behind an error. Drizzle wraps it, so walk the causes. */
function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth += 1) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = cause;
  }
  return undefined;
}
