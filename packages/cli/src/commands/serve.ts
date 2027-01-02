/**
 * graft serve — the headless Graft runtime (P7.1).
 *
 * The stateless Web-standard handlers the packages already ship (functions,
 * MCP over Streamable HTTP) bound to a plain Node http server — the thin Node
 * adapter the P3 runtime invariant planned for. This is what a self-host
 * container runs: the frontend app deploys wherever it wants and talks to
 * these endpoints (or embeds the same handlers itself — both topologies serve
 * identical bytes because the handlers are the same code).
 *
 * Endpoints:
 *   POST /api/fn/<name>  — typed function RPC (access/audit/limits/approvals)
 *   POST /api/mcp        — MCP Streamable HTTP (content + function + registry tools)
 *   GET  /api/content/v1/* — read-only authored content
 *   GET  /healthz        — liveness + a real DB round-trip
 *   GET  /studio (+ /api/studio/v1/*) — opt-in when --studio / GRAFT_STUDIO=1
 *
 * The routes themselves are built by createGraftRuntime (../runtime.ts), which
 * a Cloudflare Worker builds too; this file is the Node half: the listener,
 * the Host allowlist and the server's lifetime.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  bodyLimit,
  DEFAULT_MAX_MCP_BODY_BYTES,
  GraftError,
  payloadTooLarge,
} from "@usegraft/contracts";
import { resolveGitSha } from "@usegraft/compiler/static";
import { setRequestPeer } from "@usegraft/core";
import { findConfig, loadConfig, loadProjectEnv, requireDatabaseUrl } from "../config";
import { announceService, type Address } from "./service";
import {
  createGraftRuntime,
  maxBodyBytesFrom,
  trustedProxyHopsFrom,
  type FetchHandler,
  type GraftRuntime,
} from "../runtime";

// Connection-level headers that must not be copied between the Node request
// and the Web-standard Request/Response (the runtimes manage these).
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-length",
  "upgrade",
  "proxy-connection",
]);

/**
 * The thin Node adapter: node:http request/response ↔ Web-standard
 * Request/Response. Bodies are buffered — every mounted handler speaks small
 * JSON payloads, not streams.
 */
export interface NodeListenerOptions {
  /**
   * Host values this server answers to. A request whose `Host` is not one of
   * them is refused with 400.
   *
   * The adapter builds the request URL from `req.headers.host`, so without this
   * an attacker-chosen Host flows into every handler — and into the Studio's
   * shell redirect, which reflects it in `Location` before any authorization
   * runs. It is also what makes DNS rebinding work against a loopback bind: the
   * browser resolves an attacker's domain to 127.0.0.1 and the server happily
   * answers to that name.
   *
   * Omitted means answer to anything, which is only appropriate behind a proxy
   * that already validates Host.
   */
  allowedHosts?: readonly string[];
  /**
   * The largest body this adapter buffers, in bytes, before any route sees the
   * request. Defaults to 32 MiB, the largest any mounted route accepts (MCP);
   * each route then applies its own, smaller limit.
   */
  maxBodyBytes?: number;
}

/**
 * Host values a server bound to `host` should answer to.
 *
 * A loopback bind is reachable only from this machine, but a browser will
 * happily resolve any name to 127.0.0.1 — which is exactly how DNS rebinding
 * turns a drive-by page into a client of the local Studio. Naming the hosts we
 * answer to closes that, and stops an attacker-chosen Host being reflected in
 * the shell redirect's Location.
 *
 * Binding to a wildcard means "reachable however the operator arranged it", so
 * there is no meaningful allowlist to build.
 */
export function allowedHostsFor(host: string): readonly string[] | undefined {
  if (host === "0.0.0.0" || host === "::" || host === "") return undefined;
  if (host === "127.0.0.1" || host === "localhost" || host === "::1") {
    return ["127.0.0.1", "localhost", "[::1]"];
  }
  return [host];
}

/** `Host` may carry a port; compare on the hostname alone. */
function hostname(host: string): string {
  const trimmed = host.trim().toLowerCase();
  // IPv6 literals are bracketed: [::1]:4983
  if (trimmed.startsWith("[")) return trimmed.slice(0, trimmed.indexOf("]") + 1);
  const colon = trimmed.lastIndexOf(":");
  return colon === -1 ? trimmed : trimmed.slice(0, colon);
}

/**
 * The request body as a Web stream, read only as fast as the route reads it
 * and cut off with PAYLOAD_TOO_LARGE once it passes `limit`.
 *
 * Streamed rather than buffered so each route's own, smaller limit applies as
 * the bytes arrive: a function call refused at 1 MiB stops the read there,
 * instead of after this server has buffered up to its 32 MiB ceiling. A route
 * that stops reading cancels the stream, which pauses the socket; the
 * connection is closed once the response is out, so the rest is never read.
 */
function bodyStream(req: IncomingMessage, limit: number): ReadableStream<Uint8Array> {
  const chunks = req[Symbol.asyncIterator]();
  let total = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) return controller.close();
        // SAFETY: an IncomingMessage with no encoding set yields Buffers.
        const chunk = next.value as Buffer;
        total += chunk.byteLength;
        if (total > limit) return controller.error(payloadTooLarge(limit));
        controller.enqueue(new Uint8Array(chunk));
      },
      cancel() {
        req.pause();
      },
    },
    { highWaterMark: 0 },
  );
}

export function createNodeListener(handler: FetchHandler, options: NodeListenerOptions = {}) {
  const allowed = options.allowedHosts?.map(hostname);
  const limit = bodyLimit(options.maxBodyBytes, DEFAULT_MAX_MCP_BODY_BYTES);
  /** 413 as a GraftError, then drop the connection so the rest is never read. */
  const refuseTooLarge = (res: ServerResponse): void => {
    res.writeHead(413, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify(payloadTooLarge(limit).toJSON()), () => res.socket?.destroy());
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      if (allowed && !allowed.includes(hostname(req.headers.host ?? ""))) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: "INPUT_VALIDATION_FAILED",
            message: `This server does not answer to Host "${req.headers.host ?? ""}".`,
            fix: `Reach it at one of: ${allowed.join(", ")}. A mismatched Host is either a misconfigured proxy or a DNS-rebinding attempt.`,
          }),
        );
        return;
      }
      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > limit) return refuseTooLarge(res);

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined || HOP_BY_HOP.has(key)) continue;
        if (Array.isArray(value)) for (const v of value) headers.append(key, v);
        else headers.set(key, value);
      }
      const method = req.method ?? "GET";
      const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : bodyStream(req, limit),
        // Node's fetch needs this for a stream body.
        duplex: "half",
      });

      // The real socket peer, registered against the Request object rather than
      // written as a header. A header would travel with the request and be
      // indistinguishable from one a client sent.
      const peer = req.socket.remoteAddress;
      if (peer) setRequestPeer(request, peer);

      const response = await handler(request);
      const outHeaders: Record<string, string | string[]> = {};
      response.headers.forEach((value, key) => {
        if (!HOP_BY_HOP.has(key) && key !== "set-cookie") outHeaders[key] = value;
      });
      // Each cookie is its own header line. Headers#forEach hands set-cookie
      // over joined (or, per entry, as the last one only), which silently
      // dropped Studio's session cookie when sign-in cleared a second one.
      const cookies = response.headers.getSetCookie();
      if (cookies.length > 0) outHeaders["set-cookie"] = cookies;
      const payload = Buffer.from(await response.arrayBuffer());
      // The route answered without reading the whole body (refused it as too
      // large, or never needed it). Close the connection after the response
      // rather than read the rest of an upload nobody wants.
      const unread = !req.complete;
      if (unread) outHeaders.connection = "close";
      res.writeHead(response.status, outHeaders);
      res.end(payload, () => {
        if (unread) res.socket?.destroy();
      });
    } catch (error) {
      // A route that read the body itself, past this server's limit.
      if (error instanceof GraftError && error.code === "PAYLOAD_TOO_LARGE") {
        return refuseTooLarge(res);
      }
      // The mounted handlers convert their own failures to GraftError JSON;
      // reaching here means the adapter itself broke. Say so, still as JSON.
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: "FUNCTION_EXECUTION_FAILED",
          message: "graft serve failed to relay the request.",
          fix: "Check the server logs; if this reproduces, file it. The adapter should never throw.",
        }),
      );
    }
  };
}

export interface ServeCommandOptions {
  cwd: string;
  branchId?: string;
  port?: number;
  host?: string;
  /** Mount opt-in Studio at /studio + /api/studio/v1/* */
  studio?: boolean;
  /**
   * One body limit for every route, in bytes. Unset, each route keeps its own
   * default: 1 MiB for functions, 32 MiB for MCP.
   */
  maxBodyBytes?: number;
}

export interface RunningGraftServer {
  port: number;
  host: string;
  branch: string;
  /** Where MCP clients find how to sign in, when GRAFT_MCP_PUBLIC_URL is set. */
  protectedResourceMetadataUrl?: string;
  /**
   * Studio accounts are on and nobody has created the owner yet: what the
   * first visit needs. `code` is absent on a loopback bind, which needs none.
   */
  studioSetup?: { code?: string };
  close(): Promise<void>;
}

/** Build the runtime and start listening; the caller owns the lifetime. */
export async function startServe(options: ServeCommandOptions): Promise<RunningGraftServer> {
  loadProjectEnv(options.cwd);
  const maxBodyBytes = maxBodyBytesFrom(options.maxBodyBytes, process.env);
  const trustedProxyHops = trustedProxyHopsFrom(process.env);
  const config = await loadConfig(findConfig(options.cwd));
  const url = requireDatabaseUrl();
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const loopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
  const requestedPort = options.port ?? Number(process.env.PORT ?? 3903);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${options.port ?? process.env.PORT}" is not a valid port.`,
      fix: "Pass --port <0-65535> (0 picks a free port) or set PORT.",
    });
  }

  const { createDb, resolveBranchHandle } = await import("@usegraft/db");
  const control = createDb(url);
  const branchName = options.branchId ?? "main";
  let branch: Awaited<ReturnType<typeof resolveBranchHandle>> | undefined;
  let runtime: GraftRuntime;
  try {
    branch = await resolveBranchHandle(control.db, branchName, { databaseUrl: url });
    runtime = await createGraftRuntime({
      config,
      control,
      branch,
      loopback,
      studio: options.studio === true || process.env.GRAFT_STUDIO === "1",
      maxBodyBytes,
      trustedProxyHops,
      gitSha: resolveGitSha(options.cwd) ?? undefined,
      mirrorSchedule: true,
    });
  } catch (error) {
    await branch?.close();
    await control.close();
    throw error;
  }
  const serving = branch;

  const server = createServer(
    createNodeListener(runtime.handler, { allowedHosts: allowedHostsFor(host), maxBodyBytes }),
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : requestedPort;

  return {
    port,
    host,
    branch: branchName,
    protectedResourceMetadataUrl: runtime.protectedResource?.metadataUrl,
    ...(runtime.studioSetup ? { studioSetup: runtime.studioSetup } : {}),
    close: async () => {
      runtime.stop();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await serving.close();
      await control.close();
    },
  };
}

/**
 * The revalidate URL as the banner prints it: origin and path only, because a
 * query string or userinfo can carry a token. startServe already refused a URL
 * that does not parse.
 */
function revalidateTarget(raw: string): string {
  const url = new URL(raw.trim());
  return `${url.origin}${url.pathname}`;
}

/** `graft serve` — start and block until SIGINT/SIGTERM, then shut down cleanly. */
export async function serveCommand(options: ServeCommandOptions): Promise<void> {
  const running = await startServe(options);
  const base = `http://${running.host}:${running.port}`;
  const studioOn = options.studio === true || process.env.GRAFT_STUDIO === "1";
  const addresses: Address[] = [
    { name: "functions", method: "POST", url: `${base}/api/fn/<name>` },
    { name: "mcp", method: "POST", url: `${base}/api/mcp` },
    { name: "documents", method: "GET", url: `${base}/api/content/v1/documents` },
    { name: "search", method: "GET", url: `${base}/api/content/v1/search` },
    { name: "health", method: "GET", url: `${base}/healthz` },
  ];
  if (running.protectedResourceMetadataUrl) {
    addresses.push({ name: "sign-in", method: "GET", url: running.protectedResourceMetadataUrl });
  }
  if (studioOn) {
    addresses.push(
      { name: "studio", method: "GET", url: `${base}/studio` },
      { name: "openapi", method: "GET", url: `${base}/api/studio/v1/openapi.json` },
    );
  }
  const revalidate = process.env.GRAFT_REVALIDATE_URL?.trim();
  if (revalidate) {
    addresses.push({
      name: "refresh",
      method: "POST",
      url: revalidateTarget(revalidate),
      note: "after each write",
    });
  }
  const notes: string[] = [];
  if (running.studioSetup) {
    notes.push(
      running.studioSetup.code
        ? `Studio has no accounts yet. Open /studio and create the owner with setup code ${running.studioSetup.code}.`
        : "Studio has no accounts yet. Open /studio to create the owner account.",
    );
  }
  announceService({ command: "graft serve", branch: running.branch, addresses, notes });
  await new Promise<void>((resolve) => {
    const stop = (): void => resolve();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await running.close();
}
