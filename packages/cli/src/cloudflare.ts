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
import { setRequestPeer } from "@usegraft/core/contracts";
import {
  assetReader,
  HostedRuntime,
  hyperdriveUrl,
  runScheduledMirror,
  startFailure,
} from "./hosted";
import type { GraftRuntime } from "./runtime";
import type { AssetsBinding } from "./studio-assets";

export { STUDIO_ASSETS_PREFIX } from "./studio-assets";

/** The bindings the Worker reads. Name them this way in wrangler.jsonc. */
export interface GraftWorkerEnv {
  /** The Hyperdrive configuration in front of the project's Postgres. */
  HYPERDRIVE: { connectionString: string };
  /**
   * The Worker's static assets, holding a copy of @usegraft/studio's dist/ui
   * under `studio/`. Needed only when Studio is on.
   */
  ASSETS?: AssetsBinding;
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

/** The Worker's default export: fetch for every route, scheduled for the git mirror. */
export function createGraftWorker(options: GraftWorkerOptions): GraftWorker {
  const hosted = new HostedRuntime({
    project: options.project,
    host: "a Cloudflare Worker",
    batchMirror: { runs: true },
    migrate: options.migrate !== false,
    studio: options.studio,
  });

  /** Run `work` with this request's client, building the runtime on the isolate's first request. */
  const withRuntime = async <T>(
    env: GraftWorkerEnv,
    ctx: GraftWorkerContext,
    work: (runtime: GraftRuntime) => Promise<T>,
  ): Promise<T> => {
    const databaseUrl = hyperdriveUrl(env);
    const { createHyperdriveDb } = await import("@usegraft/core/db");
    const handle = createHyperdriveDb(databaseUrl);
    try {
      return await hosted.run(
        {
          handle,
          databaseUrl,
          outlivesRequest: false,
          trustedProxyHops: 0,
          gitSha: process.env.GRAFT_DEPLOYED_SHA,
          mirrorSchedule: false,
          readUiFile: assetReader(env.ASSETS),
        },
        work,
      );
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
        return startFailure(
          error,
          "The Graft Worker",
          "Check the Worker's logs. A database the Hyperdrive binding cannot reach, or a credential that may not create tables while `migrate` is on, are the usual causes.",
        );
      }
    },
    async scheduled(_controller, env, ctx) {
      await withRuntime(env, ctx, runScheduledMirror);
    },
  };
}
