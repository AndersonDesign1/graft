/**
 * The Graft runtime on a host that is not `graft serve`: a Cloudflare Worker
 * (cloudflare.ts) or a server built with Nitro (nitro-runtime.ts).
 *
 * These hosts bundle graft.config ahead of time, have no checkout, and differ
 * in one thing: how long a database connection may live. So the runtime is
 * built once per process over a database handle that resolves to the current
 * request's client, and each host decides which client that is. State kept
 * per process (the catalog cache, the sign-in throttle) then lasts as long as
 * it does under `graft serve`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { GraftError, type RegistryItemDescriptor } from "@usegraft/contracts";
import type { Database, DbHandle } from "@usegraft/db";
import { configFromModule, type ProjectConfig } from "./config-module";
import {
  createGraftRuntime,
  maxBodyBytesFrom,
  type GraftRuntime,
  type UiFileReader,
} from "./runtime";

/**
 * The registry's items, written in by tsup.config.ts: a bundled server has no
 * registry directory to read. Undefined when the source runs unbundled, in
 * tests, where the directory is there.
 */
declare const GRAFT_REGISTRY_ITEMS: readonly RegistryItemDescriptor[] | undefined;
const registryItems =
  typeof GRAFT_REGISTRY_ITEMS === "undefined" ? undefined : GRAFT_REGISTRY_ITEMS;

export interface HostedRuntimeOptions {
  /** graft.config's exports, as `import * as project from "./graft.config"` gives them. */
  project: Record<string, unknown>;
  /** What the host is called in messages, such as "a Cloudflare Worker". */
  host: string;
  /** What to do instead of a git mirror on a timer, on a host where that cannot run. */
  batchMirror: { runs: true } | { runs: false; fix: string };
  /** Apply Graft's pending schema migrations when the runtime starts. */
  migrate: boolean;
  /** Mount Studio at /studio. Defaults to the GRAFT_STUDIO variable being "1". */
  studio?: boolean;
}

/** What one request brings: its database client, and what only the host knows. */
export interface RequestContext {
  handle: DbHandle;
  databaseUrl: string;
  /**
   * The client outlives the request, so work that lost track of its request
   * may use it. Bun forgets the request in some callbacks. A Worker cannot
   * allow this: there a connection dies with the request that opened it.
   */
  outlivesRequest: boolean;
  /** How many reverse proxies in front of this host are the operator's. */
  trustedProxyHops: number;
  gitSha?: string;
  /** Run a batch git mirror on a timer. Only for a process that keeps running. */
  mirrorSchedule: boolean;
  readUiFile?: UiFileReader;
}

/** Refuse a project this host cannot serve, before any request reaches it. */
export function assertHostable(
  config: ProjectConfig,
  { host, batchMirror }: Pick<HostedRuntimeOptions, "host" | "batchMirror">,
): void {
  if (config.content.source !== "database") {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `graft.config.ts keeps content in git, which ${host} cannot read or write: it has no checkout.`,
      fix: 'Export `content = { source: "database" }` from graft.config.ts so content lives in Postgres. To keep a copy in git, add `mirror: { mode: "each" }`.',
    });
  }
  if (config.content.mirror?.mode === "batch" && !batchMirror.runs) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `graft.config.ts mirrors content to git on a schedule, and ${host} has nothing that runs on one.`,
      fix: batchMirror.fix,
    });
  }
}

/**
 * A Database whose every property belongs to the client of the request in
 * progress. Built once, so handlers that captured it keep working on the
 * next request with that request's own connection.
 */
function requestScopedDatabase(current: () => Database | undefined, host: string): Database {
  const resolve = (): Database => {
    const db = current();
    if (db) return db;
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `Graft queried the database outside a request on ${host}.`,
      fix: "Run database work inside a request or a scheduled event; this host does not keep a connection between them.",
    });
  };
  // SAFETY: every property read is forwarded to a real Database, the current
  // request's, so the proxy answers exactly what that Database would.
  return new Proxy({} as Database, {
    get(_target, property) {
      const db = resolve();
      // SAFETY: a read of a property Database lacks gives undefined, as on the real one.
      const value: unknown = db[property as keyof Database];
      return typeof value === "function" ? value.bind(db) : value;
    },
    has(_target, property) {
      return Reflect.has(resolve(), property);
    },
  });
}

/** One Graft runtime per process, run with whichever database client a request brings. */
export class HostedRuntime {
  private readonly config: ProjectConfig;
  private readonly current = new AsyncLocalStorage<Database>();
  private readonly db: Database;
  /** The newest client that outlives its request, if this host has those. */
  private shared: Database | undefined;
  private ready: Promise<GraftRuntime> | undefined;

  constructor(private readonly options: HostedRuntimeOptions) {
    // Checked at import, so a bad graft.config fails the deploy's first
    // request with the same CONFIG_INVALID the CLI gives, naming the export.
    this.config = configFromModule(options.project, "/graft.config.ts");
    assertHostable(this.config, options);
    this.db = requestScopedDatabase(() => this.current.getStore() ?? this.shared, options.host);
  }

  /** Run `work` with this request's client, building the runtime the first time. */
  run<T>(context: RequestContext, work: (runtime: GraftRuntime) => Promise<T>): Promise<T> {
    if (context.outlivesRequest) this.shared = context.handle.db;
    return this.current.run(context.handle.db, async () => {
      this.ready ??= this.build(context).catch((error: unknown) => {
        // The next request tries again rather than serving a broken process.
        this.ready = undefined;
        throw error;
      });
      return work(await this.ready);
    });
  }

  /** Stop the mirror timer, if one runs. */
  async stop(): Promise<void> {
    const runtime = await this.ready?.catch(() => undefined);
    runtime?.stop();
  }

  private async build(context: RequestContext): Promise<GraftRuntime> {
    const { resolveBranchHandle, runBundledMigrations } = await import("@usegraft/db");
    if (this.options.migrate) {
      const applied = await runBundledMigrations(context.handle.sql);
      if (applied.length > 0) console.log(`graft: applied ${applied.length} schema migration(s)`);
    }
    const branch = await resolveBranchHandle(this.db, "main", { databaseUrl: context.databaseUrl });
    const runtime = await createGraftRuntime({
      config: this.config,
      control: { db: this.db },
      branch,
      loopback: false,
      studio: this.options.studio ?? process.env.GRAFT_STUDIO === "1",
      // GRAFT_MAX_BODY_BYTES, as under `graft serve`; unset, each route keeps its own.
      maxBodyBytes: maxBodyBytesFrom(undefined, process.env),
      trustedProxyHops: context.trustedProxyHops,
      gitSha: context.gitSha,
      mirrorSchedule: context.mirrorSchedule,
      readUiFile: context.readUiFile,
      registryItems,
    });
    if (runtime.studioSetup?.code) {
      console.log(
        `graft: Studio has no accounts yet. Open /studio and create the owner with setup code ${runtime.studioSetup.code}.`,
      );
    }
    return runtime;
  }
}

/** A runtime that could not start, as the JSON every other Graft failure uses. */
export function startFailure(error: unknown, what: string, fix: string): Response {
  const graft =
    error instanceof GraftError
      ? error
      : new GraftError({
          code: "FUNCTION_EXECUTION_FAILED",
          message: `${what} could not start: ${error instanceof Error ? error.message : String(error)}`,
          fix,
        });
  console.error(`graft: ${graft.message}`);
  return new Response(JSON.stringify(graft.toJSON()), {
    status: 500,
    headers: { "content-type": "application/json" },
  });
}

/** The Hyperdrive binding every Cloudflare host needs. */
export interface HyperdriveEnv {
  HYPERDRIVE?: { connectionString: string };
}

/** The Hyperdrive connection string, or how to add the binding. */
export function hyperdriveUrl(env: HyperdriveEnv | undefined): string {
  const url = env?.HYPERDRIVE?.connectionString;
  if (url) return url;
  throw new GraftError({
    code: "ENV_VAR_MISSING",
    message: "The Worker has no Hyperdrive binding named HYPERDRIVE.",
    fix: 'Add `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<your Hyperdrive id>" }]` to wrangler.jsonc. `npx wrangler hyperdrive create graft --caching-disabled --connection-string="postgres://…"` makes one and prints the id.',
    details: { binding: "HYPERDRIVE" },
  });
}

/** Where a copy of @usegraft/studio's dist/ui sits in a Worker's static assets. */
export const STUDIO_ASSETS_PREFIX = "/studio/";

/** A Worker's static assets binding. */
export interface AssetsBinding {
  fetch(input: Request | string): Promise<Response>;
}

/** Studio's UI files, from the copy in a Worker's static assets. */
export function assetReader(assets: AssetsBinding | undefined): UiFileReader {
  return async (path) => {
    if (!assets) return null;
    const response = await assets.fetch(
      new Request(new URL(`${STUDIO_ASSETS_PREFIX}${path}`, "https://assets.invalid")),
    );
    return response.ok ? response.body : null;
  };
}

/** Copy to git once, for a Cron Trigger. */
export async function runScheduledMirror(runtime: GraftRuntime): Promise<void> {
  if (!runtime.mirror) {
    console.warn(
      'graft: a Cron Trigger fired, but nothing is scheduled: set `content.mirror = { mode: "batch" }` and GRAFT_GITHUB_REPO to mirror published content to git.',
    );
    return;
  }
  const result = await runtime.mirror();
  console.log(`graft: mirror ${result.status}`);
}
