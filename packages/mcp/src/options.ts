/**
 * How a Graft MCP server is configured.
 *
 * Split out of server.ts so tool modules can name it without importing the
 * server that hosts them.
 */
import type { RegistryItemDescriptor } from "@usegraft/core/contracts";
import type { Storage } from "@usegraft/core/assets";
import type { ContentChangeListener, ContentSource, ContentStore } from "@usegraft/core/compiler";
import type { AnyCollection, AnyGraftFunction, FunctionActor, RateLimit } from "@usegraft/core";
import type { ApprovalStore, AuditStore, BranchScope, Database } from "@usegraft/core/db";
import type { MdxTrust } from "@usegraft/core/mdx";

export interface GraftMcpOptions {
  /** Absolute path to the content root (documents live at <contentDir>/<collection>/<slug>.mdx). */
  contentDir: string;
  collections: Record<string, AnyCollection>;
  /**
   * The Postgres content index. Omit only when serving a static project via
   * `staticIndexPath` — `db` wins if both are somehow set.
   */
  db?: Database;
  /**
   * Path to a compiled static index artifact (.graft/index.db) — the
   * zero-service tier. Authoring works exactly as it does on Postgres (files
   * are the truth, write_content recompiles), and the Postgres-tier tools
   * (functions, branches, approvals, the gated delete) answer NEEDS_DATABASE
   * with the upgrade rather than being silently absent.
   */
  staticIndexPath?: string;
  /**
   * Typed functions from graft.config — enables list_functions / describe_function
   * / run_function and fills describe_schema.functions. Optional so content-only
   * projects still work.
   */
  functions?: Record<string, AnyGraftFunction>;
  /**
   * How much of MDX authored bodies may be, from `mdxTrust` in graft.config.ts.
   * Defaults to "restricted". Applies to the whole tree on every projection,
   * not just to bodies arriving through write_content, because compile re-reads
   * every authored file including the ones that came from git.
   */
  mdxTrust?: MdxTrust;
  /** Content branch to project into. Defaults to "main". */
  branchId?: string;
  /**
   * Resolved read scope for `branchId` (from resolveBranchHandle / resolveBranchScope)
   * — what makes search_content overlay-aware: an overlay branch searches its full
   * ancestor chain, so content inherited from parents is found, branch overrides
   * win, and tombstones hide. When omitted, the server resolves the scope itself
   * on first search (memoized per server instance, like sdk-core's per-client
   * memo), so a bare branchId still searches the branch's effective content.
   */
  scope?: BranchScope;
  /** Server identity reported to MCP clients. */
  name?: string;
  /** Defaults to this package's version, the Graft release serving the call. */
  version?: string;
  /**
   * Resolve the caller for run_function (and future gated tools). Same seam as
   * createFunctionsHandler / createGraftMcpHandler. Defaults to anonymous.
   */
  actor?: (request: Request) => FunctionActor | Promise<FunctionActor>;
  /**
   * The identity this connection authenticated as, already resolved.
   *
   * `actor` above resolves a *Request*, which tools do not have — they are
   * JSON-RPC calls on an established connection. Tools that need to know who
   * is calling (rather than merely forwarding a credential) read this instead.
   * The HTTP handler sets it from the bearer it already verified; `graft mcp`
   * sets it from the dev-token identity. Absent means anonymous.
   */
  connectionActor?: FunctionActor;
  /**
   * Directory `put_asset`'s `path` argument may read from, enabling that
   * argument at all.
   *
   * Unset — which is every remote mount — means `put_asset` has no `path`
   * argument: a remote agent sends bytes as base64 or nothing. It used to pass
   * the raw string to readFileSync with no containment whatsoever, upload the
   * result under a key of the caller's choosing, and return a fetchable URL, so
   * `{ path: "/srv/app/.env" }` was a one-call read of DATABASE_URL, dev tokens
   * and S3 credentials on any HTTP-mounted server.
   *
   * `graft mcp` sets it to the project directory: a local agent uploading a
   * hero image from the repo is the case the argument exists for.
   */
  localUploadRoot?: string;
  /**
   * Forwarded to createFunctionsHandler for run_function.
   *
   * Deliberately narrower than the core option, which also accepts
   * `"unattended"`. That policy exists for a deployment with no human to ask —
   * a scheduled job, a CI step — and an MCP mount is the opposite of that: it
   * exists because an agent is calling it, and the agent is the party the gate
   * is there to stop. Allowing it here would let one option turn every
   * destructive tool an agent can reach into an ungated one.
   *
   * A headless deployment that genuinely wants it still has it, on
   * `createFunctionsHandler` and through `approvalPolicy` in graft.config.ts on
   * `graft serve`'s /api/fn routes. It just does not reach the tool surface.
   */
  approvalPolicy?: "none" | "human";
  rateLimit?: RateLimit;
  gitSha?: string;
  /**
   * Bearer token applied to run_function when the tool call passes no
   * `authorization` — so the credential lives with the server (env/config),
   * not in the agent's context window or MCP transcript. An explicit
   * `authorization` argument still wins. `graft mcp` sets this from
   * GRAFT_DEV_TOKEN; the HTTP handler forwards the caller's own header.
   */
  defaultAuthorization?: string;
  /**
   * Ask the connected client's human to decide a pending approval in-band,
   * instead of failing with an id and waiting for someone to run
   * `graft approve`.
   *
   * **Off unless configured, and it belongs only on a mount whose human is
   * actually present** — a local stdio server, a desktop client. A remote or
   * public mount must never set it: there is nobody at the other end to ask,
   * and an elicitation nobody answers is a destructive call left hanging.
   *
   * The reason this needs an explicit `decider` rather than reusing the
   * connection's identity is the invariant underneath: `decideApproval`
   * enforces `requested_by_id <> decided_by` in the UPDATE's own WHERE, so a
   * requester deciding its own approval is refused by Postgres, not by a guard
   * that could be forgotten. Elicitation changes *how the human is asked*, not
   * *who is recorded as having answered*. Name the operator sitting at the
   * machine; if that operator is also the requester, the decision is refused
   * exactly as it would be from the CLI.
   *
   * Deciding is a plain UPDATE on `approvals`, which the hardened runtime role
   * deliberately cannot perform (see `graft harden`). On such a deployment this
   * fails, correctly and by construction.
   */
  approvalElicitation?: {
    /** The operator a decision is attributed to. Never the requester. */
    decider: { kind: string; id: string };
  };
  /**
   * Audit / approval stores for run_function. Defaults match createFunctionsHandler
   * (db-backed). Pass `audit: false` in unit tests that do not hit a real DB.
   */
  audit?: AuditStore | false;
  approvals?: ApprovalStore;
  /**
   * Registry root for list_registry / describe_item. Defaults to @usegraft/mcp/registry's
   * bundled primitives — the set `graft add` installs from. Tests point it at a fixture.
   */
  registryRoot?: string;
  /**
   * The registry's items, read ahead of time. For a server bundled into one
   * file, where there is no directory to read. Wins over `registryRoot`.
   */
  registryItems?: readonly RegistryItemDescriptor[];
  /**
   * Asset store for put_asset, resolved lazily so content-only servers never
   * need it. Defaults to the bucket the S3_* env vars describe. With
   * `projectDir` and no S3_* set, the folder the site serves (`public/`), as
   * `graft asset put` does.
   * Tests inject a fake.
   */
  storage?: Storage | (() => Storage | Promise<Storage>);
  /**
   * Where authored content is written. Omitted, or a filesystem store: the
   * files under `contentDir`, which the tools already write directly.
   * A remote store (GitHub) makes `write_content` and `delete_content` land as
   * draft commits on the caller's own branch instead of files, which is what
   * lets a hosted, read-only deployment accept writes. When the store also has
   * a draft workflow (`store.drafts`, which `GitHubStore` provides), the
   * server registers `list_drafts`, `publish_drafts` and `discard_drafts`: the
   * same draft model a hosted Studio uses. A remote store without one gets the
   * writes but none of those three tools.
   */
  store?: ContentStore;
  /**
   * Where authored content is authoritative. `database` (with a database
   * store) makes the server's compile read the published revisions instead
   * of the files. Defaults to `git`.
   */
  source?: ContentSource;
  /**
   * `.graft/sync.json` in the project, for `sync_status`. Only a server with
   * the project's checkout (local stdio) sets it.
   */
  syncStateFile?: string;
  /**
   * The project folder, on a server that has it (`graft mcp`). Registers
   * setup_status, which reads the free-database claim file and the content
   * folder there.
   */
  projectDir?: string;
  /**
   * Called after write_content or delete_content changed the index, with the
   * branch and ChangeSet, so the app can refresh its cache. An in-app mount
   * refreshes in-process (sdk-next: `revalidateContent(branch, changes)`);
   * `graft serve` and `graft mcp` pass a webhook built from
   * GRAFT_REVALIDATE_URL. A throw does not fail the write: the tool result
   * carries `refresh: { ok: false, … }` instead.
   */
  onContentChange?: ContentChangeListener;
  /**
   * Called after publish_drafts put drafts live as a commit the site rebuilds
   * from (content on GitHub), with the branch and the paths published.
   * `graft serve` passes the site's deploy hooks. Not called for a database
   * publish, whose store calls them itself, or for a review. A throw does not
   * fail the publish.
   */
  onPublished?: (published: { branch: string; paths: string[] }) => Promise<void> | void;
}
