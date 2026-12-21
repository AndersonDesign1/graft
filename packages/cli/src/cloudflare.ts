/**
 * Graft on a Cloudflare Worker, with Postgres reached through Hyperdrive.
 *
 *   import * as project from "../graft.config";
 *   import { createGraftWorker } from "@usegraft/cli/cloudflare";
 *
 *   export default createGraftWorker({ project });
 *
 * The Worker serves what `graft serve` serves, from the same runtime
 * (runtime.ts): functions, MCP, the content API, /healthz and Studio. Three
 * things differ because a Worker is not a long-running process:
 *
 * - The database. A Worker cannot carry a connection from one request to the
 *   next, so each request opens a client on the Hyperdrive binding, which
 *   keeps the real pool, and closes it after. The runtime is built once per
 *   isolate over a database handle that resolves to the current request's
 *   client, so per-isolate state (the catalog cache, the sign-in throttle)
 *   lasts as long as it does under `graft serve`.
 * - The schema. Each isolate applies Graft's pending migrations on its first
 *   request, from data bundled into the Worker (`runBundledMigrations`).
 * - The git mirror. `mirror: { mode: "batch" }` runs from a Cron Trigger
 *   (`scheduled`) instead of a timer.
 *
 * Content must live in the database (`content = { source: "database" }`):
 * a Worker has no checkout to read files from or write them to.
 *
 * Turn Hyperdrive's query caching off for this configuration. Hyperdrive
 * does not clear a cached read when the Worker writes, so with caching on a
 * publish, a sign-in or a save could read rows from up to a minute before.
 * `wrangler hyperdrive create … --caching-disabled`, or `update <id>
 * --caching-disabled` for one that exists.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { GraftError, setRequestPeer } from "@usegraft/contracts";
import type { Database, DbHandle } from "@usegraft/db";
import { configFromModule } from "./config-module";
import {
  createGraftRuntime,
  maxBodyBytesFrom,
  type GraftRuntime,
  type UiFileReader,
} from "./runtime";

/** The bindings the Worker reads. Name them this way in wrangler.jsonc. */
export interface GraftWorkerEnv {
  /** The Hyperdrive configuration in front of the project's Postgres. */
  HYPERDRIVE: { connectionString: string };
  /**
   * The Worker's static assets, holding a copy of @usegraft/studio's dist/ui
   * under `studio/`. Needed only when Studio is on.
   */
  ASSETS?: { fetch(input: Request | string): Promise<Response> };
}

/** The part of Cloudflare's ExecutionContext the Worker uses. */
export interface GraftWorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface GraftWorkerOptions {
  /** graft.config's exports, as `import * as project from "./graft.config"` gives them. */
  project: Record<string, unknown>;
  /**
   * Apply Graft's pending schema migrations on each isolate's first request.
   * On by default. Turn it off when the Worker connects as a hardened runtime
   * role, which may not create tables, and migrate from CI instead.
   */
  migrate?: boolean;
  /** Mount Studio at /studio. Defaults to the GRAFT_STUDIO variable being "1". */
  studio?: boolean;
}

export interface GraftWorker {
  fetch(request: Request, env: GraftWorkerEnv, ctx: GraftWorkerContext): Promise<Response>;
  scheduled(controller: unknown, env: GraftWorkerEnv, ctx: GraftWorkerContext): Promise<void>;
}

/** Where a copy of @usegraft/studio's dist/ui sits in the Worker's static assets. */
export const STUDIO_ASSETS_PREFIX = "/studio/";

/**
 * A Database whose every property belongs to the client of the request in
 * progress. Built once, so handlers that captured it keep working on the
 * next request with that request's own connection.
 */
function requestScopedDatabase(current: AsyncLocalStorage<Database>): Database {
  const resolve = (): Database => {
    const db = current.getStore();
    if (db) return db;
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: "The Graft Worker queried the database outside a request.",
      fix: "Run database work inside the Worker's fetch or scheduled handler; a Worker cannot keep a connection between requests.",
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

/** Studio's UI files, from the copy in the Worker's static assets. */
function assetReader(env: GraftWorkerEnv): UiFileReader {
  return async (path) => {
    if (!env.ASSETS) return null;
    const response = await env.ASSETS.fetch(
      new Request(new URL(`${STUDIO_ASSETS_PREFIX}${path}`, "https://assets.invalid")),
    );
    return response.ok ? response.body : null;
  };
}

/** The Worker's default export: fetch for every route, scheduled for the git mirror. */
export function createGraftWorker(options: GraftWorkerOptions): GraftWorker {
  // Checked at import, so a bad graft.config fails the deploy's first request
  // with the same CONFIG_INVALID the CLI gives, naming the export.
  const config = configFromModule(options.project, "/graft.config.ts");
  if (config.content.source !== "database") {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message:
        "graft.config.ts keeps content in git, which a Cloudflare Worker cannot read or write: it has no checkout.",
      fix: 'Export `content = { source: "database" }` from graft.config.ts so content lives in Postgres. To keep a copy in git, add `mirror: { mode: "batch" }` and a Cron Trigger.',
    });
  }

  const current = new AsyncLocalStorage<Database>();
  const db = requestScopedDatabase(current);
  let ready: Promise<GraftRuntime> | undefined;

  const build = async (env: GraftWorkerEnv, handle: DbHandle): Promise<GraftRuntime> => {
    const { resolveBranchHandle, runBundledMigrations } = await import("@usegraft/db");
    if (options.migrate !== false) {
      const applied = await runBundledMigrations(handle.sql);
      if (applied.length > 0) console.log(`graft: applied ${applied.length} schema migration(s)`);
    }
    const branch = await resolveBranchHandle(db, "main", {
      databaseUrl: env.HYPERDRIVE.connectionString,
    });
    const runtime = await createGraftRuntime({
      config,
      control: { db },
      branch,
      loopback: false,
      studio: options.studio ?? process.env.GRAFT_STUDIO === "1",
      // GRAFT_MAX_BODY_BYTES, as under `graft serve`; unset, each route keeps its own.
      maxBodyBytes: maxBodyBytesFrom(undefined, process.env),
      trustedProxyHops: 0,
      gitSha: process.env.GRAFT_DEPLOYED_SHA,
      mirrorSchedule: false,
      readUiFile: assetReader(env),
    });
    if (runtime.studioSetup?.code) {
      console.log(
        `graft: Studio has no accounts yet. Open /studio and create the owner with setup code ${runtime.studioSetup.code}.`,
      );
    }
    return runtime;
  };

  /** Run `work` with this request's client, building the runtime on the isolate's first request. */
  const withRuntime = async <T>(
    env: GraftWorkerEnv,
    ctx: GraftWorkerContext,
    work: (runtime: GraftRuntime) => Promise<T>,
  ): Promise<T> => {
    if (!env.HYPERDRIVE?.connectionString) {
      throw new GraftError({
        code: "ENV_VAR_MISSING",
        message: "The Worker has no Hyperdrive binding named HYPERDRIVE.",
        fix: 'Add `"hyperdrive": [{ "binding": "HYPERDRIVE", "id": "<your Hyperdrive id>" }]` to wrangler.jsonc. `npx wrangler hyperdrive create graft --caching-disabled --connection-string="postgres://…"` makes one and prints the id.',
        details: { binding: "HYPERDRIVE" },
      });
    }
    const { createHyperdriveDb } = await import("@usegraft/db");
    const handle = createHyperdriveDb(env.HYPERDRIVE.connectionString);
    try {
      return await current.run(handle.db, async () => {
        ready ??= build(env, handle).catch((error: unknown) => {
          // The next request tries again rather than serving a broken isolate.
          ready = undefined;
          throw error;
        });
        return work(await ready);
      });
    } finally {
      ctx.waitUntil(handle.close());
    }
  };

  return {
    async fetch(request, env, ctx) {
      try {
        return await withRuntime(env, ctx, (runtime) => {
          // Cloudflare sets this header itself; a client cannot choose it.
          const peer = request.headers.get("cf-connecting-ip");
          if (peer) setRequestPeer(request, peer);
          return runtime.handler(request);
        });
      } catch (error) {
        const graft =
          error instanceof GraftError
            ? error
            : new GraftError({
                code: "FUNCTION_EXECUTION_FAILED",
                message: `The Graft Worker could not start: ${error instanceof Error ? error.message : String(error)}`,
                fix: "Check the Worker's logs. A database the Hyperdrive binding cannot reach, or a credential that may not create tables while `migrate` is on, are the usual causes.",
              });
        console.error(`graft: ${graft.message}`);
        return new Response(JSON.stringify(graft.toJSON()), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
    },
    async scheduled(_controller, env, ctx) {
      await withRuntime(env, ctx, async (runtime) => {
        if (!runtime.mirror) {
          console.warn(
            'graft: a Cron Trigger fired, but nothing is scheduled: set `content.mirror = { mode: "batch" }` and GRAFT_GITHUB_REPO to mirror published content to git.',
          );
          return;
        }
        const result = await runtime.mirror();
        console.log(`graft: mirror ${result.status}`);
      });
    },
  };
}
