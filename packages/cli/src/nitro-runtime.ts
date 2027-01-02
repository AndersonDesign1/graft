/**
 * Graft inside a built Nitro server. The module (nitro.ts) generates the
 * import of this file; nothing else uses it.
 *
 * The routes are the ones `graft serve` mounts, from the same runtime
 * (runtime.ts). What changes by host is how long a database connection lasts:
 *
 * - `server`: one process that keeps running (Node, Bun, Deno, a container).
 *   One pool for the life of the process, as under `graft serve`.
 * - `function`: a platform that pauses the process between requests (AWS
 *   Lambda, Vercel, Netlify, Azure). Connections are reused while requests
 *   keep coming, and replaced after a pause, because the database may have
 *   dropped them while the process could not notice.
 * - `worker`: Cloudflare, where a connection belongs to one request. Each
 *   request opens its own through the Hyperdrive binding, which keeps the pool.
 */
import { GraftError, setRequestPeer } from "@usegraft/core/contracts";
import type { DbHandle } from "@usegraft/core/db";
import {
  assetReader,
  HostedRuntime,
  hyperdriveUrl,
  runScheduledMirror,
  startFailure,
  type HyperdriveEnv,
  type RequestContext,
} from "./hosted";
import { BATCH_MIRROR, HOST_NAMES, type GraftNitroHost } from "./nitro-hosts";
import { trustedProxyHopsFrom, type GraftRuntime, type UiFileReader } from "./runtime";
import type { AssetsBinding } from "./studio-assets";

export type { GraftNitroHost } from "./nitro-hosts";

/** What Nitro's Cloudflare presets put on a request. */
interface CloudflareRuntime {
  env: HyperdriveEnv & { ASSETS?: AssetsBinding };
  context: { waitUntil(promise: Promise<unknown>): void };
}

/** The parts of a Nitro 3 (h3 2) event Graft reads. */
export interface GraftNitroEvent {
  readonly req: Request & {
    /** The caller's address, from the socket or the platform, never from a header a caller sets. */
    readonly ip?: string;
    readonly runtime?: { readonly cloudflare?: Partial<CloudflareRuntime> };
  };
}

export interface GraftNitroOptions {
  /** graft.config's exports. */
  project: Record<string, unknown>;
  host: GraftNitroHost;
  studio?: boolean;
  migrate?: boolean;
  /** The commit the server was built from. GRAFT_DEPLOYED_SHA wins over it. */
  gitSha?: string;
  /** Studio's UI files, bundled by the module. */
  readUiFile?: UiFileReader;
}

export interface GraftNitro {
  /** Answer one request on any of Graft's routes. */
  handle(event: GraftNitroEvent): Promise<Response>;
  /** Build the runtime before the first request. A failure is logged, and the next request retries. */
  start(): Promise<void>;
  /** A Cron Trigger fired on Cloudflare. */
  scheduled(runtime: CloudflareRuntime): Promise<void>;
  /** Stop the mirror timer and close the connections. */
  close(): Promise<void>;
}

/** A database client, and what to do when the request is done with it. */
export interface Lease {
  handle: DbHandle;
  release(): void;
}

/**
 * How long a paused process may keep a connection, in seconds. Databases and
 * the networks in front of them drop idle connections after a minute or more,
 * so this stays well under that.
 */
export const FUNCTION_IDLE_SECONDS = 20;

/**
 * One pool, lent to each request, replaced when nobody has used it for
 * `idleSeconds`. A replaced pool closes once the requests holding it finish.
 */
export function createLeasedPool(
  open: () => DbHandle,
  idleSeconds: number,
  now: () => number = Date.now,
): { lease(): Lease; close(): Promise<void> } {
  interface Pool {
    handle: DbHandle;
    leases: number;
    usedAt: number;
    retired: boolean;
  }
  let pool: Pool | undefined;
  const closeQuietly = (retired: Pool): Promise<void> =>
    retired.handle.close().catch((error: unknown) => {
      console.warn(
        `graft: closing an idle database connection failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  const retire = async (): Promise<void> => {
    const retired = pool;
    pool = undefined;
    if (!retired) return;
    retired.retired = true;
    if (retired.leases === 0) await closeQuietly(retired);
  };
  return {
    lease() {
      if (pool && now() - pool.usedAt > idleSeconds * 1000) void retire();
      pool ??= { handle: open(), leases: 0, usedAt: now(), retired: false };
      const leased = pool;
      leased.leases += 1;
      leased.usedAt = now();
      return {
        handle: leased.handle,
        release() {
          leased.leases -= 1;
          leased.usedAt = now();
          if (leased.retired && leased.leases === 0) void closeQuietly(leased);
        },
      };
    },
    close: retire,
  };
}

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url) return url;
  throw new GraftError({
    code: "ENV_VAR_MISSING",
    message: "DATABASE_URL is not set.",
    fix: "Set DATABASE_URL=postgres://… in the environment variables of the host that runs this server.",
    details: { variable: "DATABASE_URL" },
  });
}

/** Graft's routes for one Nitro server. */
export function createGraftNitro(options: GraftNitroOptions): GraftNitro {
  const { host } = options;
  const hosted = new HostedRuntime({
    project: options.project,
    host: HOST_NAMES[host],
    batchMirror: BATCH_MIRROR[host],
    migrate: options.migrate !== false,
    studio: options.studio,
  });
  let pool: Promise<ReturnType<typeof createLeasedPool>> | undefined;

  const pooled = async (): Promise<Lease> => {
    const url = databaseUrl();
    pool ??= import("@usegraft/core/db").then(({ createDb }) =>
      host === "function"
        ? createLeasedPool(
            () => createDb(url, { max: 5, idle_timeout: FUNCTION_IDLE_SECONDS }),
            FUNCTION_IDLE_SECONDS,
          )
        : createLeasedPool(() => createDb(url), Number.POSITIVE_INFINITY),
    );
    return (await pool).lease();
  };

  const perRequest = async (cloudflare: Partial<CloudflareRuntime> | undefined): Promise<Lease> => {
    const url = hyperdriveUrl(cloudflare?.env);
    const { createHyperdriveDb } = await import("@usegraft/core/db");
    const handle = createHyperdriveDb(url);
    return {
      handle,
      release: () => {
        const closing = handle.close();
        cloudflare?.context?.waitUntil(closing);
      },
    };
  };

  const withRuntime = async <T>(
    cloudflare: Partial<CloudflareRuntime> | undefined,
    work: (runtime: GraftRuntime) => Promise<T>,
  ): Promise<T> => {
    const lease = host === "worker" ? await perRequest(cloudflare) : await pooled();
    // Inside the try: a setting that does not parse still releases the lease.
    try {
      const context: RequestContext = {
        handle: lease.handle,
        databaseUrl: host === "worker" ? hyperdriveUrl(cloudflare?.env) : databaseUrl(),
        outlivesRequest: host !== "worker",
        // A Worker and most functions name the caller themselves; a server
        // behind your own proxy needs the count, as `graft serve` does.
        trustedProxyHops: trustedProxyHopsFrom(process.env),
        gitSha: process.env.GRAFT_DEPLOYED_SHA ?? options.gitSha,
        mirrorSchedule: host === "server",
        readUiFile: uiReader(options.readUiFile, cloudflare?.env?.ASSETS),
      };
      return await hosted.run(context, work);
    } finally {
      lease.release();
    }
  };

  const failure = (error: unknown): Response =>
    startFailure(
      error,
      "Graft",
      "Check the server's logs. A database this host cannot reach, or a credential that may not create tables while `migrate` is on, are the usual causes.",
    );

  return {
    async handle(event) {
      try {
        return await withRuntime(event.req.runtime?.cloudflare, (runtime) => {
          if (event.req.ip) setRequestPeer(event.req, event.req.ip);
          return runtime.handler(event.req);
        });
      } catch (error) {
        return failure(error);
      }
    },
    async start() {
      try {
        await withRuntime(undefined, async () => undefined);
      } catch (error) {
        failure(error);
      }
    },
    scheduled: (runtime) => withRuntime(runtime, runScheduledMirror),
    async close() {
      await hosted.stop();
      await (await pool)?.close();
    },
  };
}

/** The bundled files first; on a Worker, the rest come from its static assets. */
function uiReader(
  bundled: UiFileReader | undefined,
  assets: AssetsBinding | undefined,
): UiFileReader | undefined {
  if (!bundled || !assets) return bundled;
  const fromAssets = assetReader(assets);
  return async (path) => (await bundled(path)) ?? (await fromAssets(path));
}
