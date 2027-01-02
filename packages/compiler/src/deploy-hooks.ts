/**
 * Deploy hooks: URLs an admin adds in Studio, called after every publish. A
 * host's build hook rebuilds a static site; a site's revalidate route drops
 * what it cached. Each call's outcome is recorded on the hook, so Studio can
 * say whether the site heard about the last publish.
 *
 * A hook never fails a publish: the content is live (or committed) either
 * way, and the record says what went wrong.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { GraftError } from "@usegraft/contracts";
import type { Database, DeployHookRow } from "@usegraft/db";
import { isLoopbackHost } from "./notify";
import { readStart } from "./read-start";

export interface DeployHookEvent {
  /** `publish` after a publish; `test` when someone presses Send a test. */
  event: "publish" | "test";
  branch: string;
  /** The documents that went live, content-relative. */
  paths: string[];
}

export interface DeployHookDelivery {
  id: string;
  name: string;
  status: number | null;
  error: string | null;
}

/** How a hook's address is judged. */
export interface DeployHookUrlOptions {
  /**
   * Take the machine itself (localhost, 127.0.0.1, [::1]), over http or https.
   * For a Studio that runs on this machine, where a hook that rebuilds a dev
   * site lives. Off by default: a hosted Studio's own loopback is not a site.
   */
  allowLoopback?: boolean;
  /** For tests. Defaults to the system resolver. */
  lookup?: (hostname: string) => Promise<readonly { address: string }[]>;
}

/**
 * Why a hook URL can't be used, or null when it can: https, with no password
 * in it. Plain http, and the machine itself, only with `allowLoopback`. The
 * host is judged separately by `deployHookHostProblem`, which needs DNS.
 */
export function deployHookUrlProblem(
  raw: string,
  options: Pick<DeployHookUrlOptions, "allowLoopback"> = {},
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "That isn't a URL. Paste the hook's full address, starting with https://.";
  }
  if (url.username || url.password) {
    return "Remove the user:password@ part. Give the hook a secret instead, sent as a bearer header.";
  }
  const local = Boolean(options.allowLoopback) && isLoopbackHost(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    return options.allowLoopback
      ? "Use an https address. Plain http is allowed only to this machine (localhost)."
      : "Use an https address.";
  }
  return null;
}

/**
 * Why a hook can't be called at this host, or null when it can: the name must
 * resolve, and every address it resolves to must be a public one. Private,
 * loopback, link-local, unique-local, shared (CGNAT) and unspecified
 * addresses are refused, IPv4 and IPv6, mapped forms included, so a hook can't
 * be pointed at a service inside the network Studio runs in.
 */
export async function deployHookHostProblem(
  raw: string,
  options: DeployHookUrlOptions = {},
): Promise<string | null> {
  const target = await resolveHookTarget(raw, options);
  return "problem" in target ? target.problem : null;
}

/**
 * Resolve a hook's host once and judge every address it resolves to. The
 * address returned is one that passed, so a request can connect to exactly
 * what was checked. No address means "connect as usual": a literal address,
 * or this machine when `allowLoopback` takes it.
 */
async function resolveHookTarget(
  raw: string,
  options: DeployHookUrlOptions,
): Promise<{ problem: string } | { address: string | null }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      problem: "That isn't a URL. Paste the hook's full address, starting with https://.",
    };
  }
  if (options.allowLoopback && isLoopbackHost(url.hostname)) return { address: null };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const internal =
    "That address points inside a private network. Use the public address of the site.";
  if (isIP(host)) return isInternalAddress(host) ? { problem: internal } : { address: null };
  const unresolved = {
    problem: `The host "${host}" didn't resolve. Check the address.`,
  };
  let addresses: readonly { address: string }[];
  try {
    addresses = await (options.lookup ?? ((name) => dnsLookup(name, { all: true })))(host);
  } catch {
    return unresolved;
  }
  const first = addresses[0];
  if (!first) return unresolved;
  if (addresses.some(({ address }) => isInternalAddress(address))) return { problem: internal };
  return { address: first.address };
}

/** Whether an IP address is one a public site would never have. */
export function isInternalAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4)
    return isInternalV4(address.split(".").map(Number) as [number, number, number, number]);
  if (kind !== 6) return true;
  const groups = expandV6(address);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const embedded = [g6 >> 8, g6 & 255, g7 >> 8, g7 & 255] as [number, number, number, number];
  // ::, ::1, and the IPv4-compatible ::a.b.c.d
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return g6 === 0 || isInternalV4(embedded);
  }
  // ::ffff:a.b.c.d (mapped), ::ffff:0:a.b.c.d (translated), 64:ff9b::a.b.c.d (NAT64)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isInternalV4(embedded);
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isInternalV4(embedded);
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isInternalV4(embedded);
  }
  // 2002::/16 (6to4) carries an IPv4 address in the next 32 bits.
  if (g0 === 0x2002) return isInternalV4([g1 >> 8, g1 & 255, g2 >> 8, g2 & 255]);
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

function isInternalV4([a, b, c]: readonly [number, number, number, number]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Eight 16-bit groups of an IPv6 address, or null if it doesn't parse. */
function expandV6(address: string): number[] | null {
  let text = address.split("%")[0] ?? "";
  // A dotted IPv4 tail can only be the last group, so match that group alone.
  const lastGroup = text.lastIndexOf(":") + 1;
  const tail = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text.slice(lastGroup));
  if (tail) {
    const [, a, b, c, d] = tail.map(Number) as [number, number, number, number, number];
    text = `${text.slice(0, lastGroup)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...rest].map((g) =>
    Number.parseInt(g, 16),
  );
  return groups.length === 8 && groups.every((g) => Number.isInteger(g)) ? groups : null;
}

/** One call to a hook, already judged: connect to `address`, not to whatever the name says now. */
export interface PinnedRequest {
  url: URL;
  /** The checked address to connect to; null connects as usual (literal address, or this machine). */
  address: string | null;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

type DeliveryOptions = DeployHookUrlOptions & {
  /** Replaces the whole call, address pinning included. For tests. */
  fetch?: typeof fetch;
  /** Replaces the connection only; receives the checked address. For tests. */
  transport?: (request: PinnedRequest) => Promise<Response>;
  timeoutMs?: number;
};

/** Call every hook with the event, in parallel, and record each outcome. Never throws. */
export async function fireDeployHooks(
  db: Database,
  event: DeployHookEvent,
  options: DeliveryOptions = {},
): Promise<DeployHookDelivery[]> {
  let hooks: DeployHookRow[];
  try {
    hooks = await (await import("@usegraft/db")).listDeployHooks(db);
  } catch (error) {
    // A database without the table (not migrated yet) has no hooks to call.
    console.warn(`graft: deploy hooks were not read: ${errorText(error)}`);
    return [];
  }
  return Promise.all(hooks.map((hook) => deliver(db, hook, event, options)));
}

/** Call one hook, as Send a test does. */
export async function sendDeployHook(
  db: Database,
  hook: DeployHookRow,
  event: DeployHookEvent,
  options: DeliveryOptions = {},
): Promise<DeployHookDelivery> {
  return deliver(db, hook, event, options);
}

async function deliver(
  db: Database,
  hook: DeployHookRow,
  event: DeployHookEvent,
  options: DeliveryOptions,
): Promise<DeployHookDelivery> {
  const result = await call(hook, event, options);
  try {
    await (await import("@usegraft/db")).recordDeployHookDelivery(db, hook.id, result);
  } catch (error) {
    console.warn(
      `graft: the "${hook.name}" deploy hook's result was not recorded: ${errorText(error)}`,
    );
  }
  return { id: hook.id, name: hook.name, ...result };
}

async function call(
  hook: DeployHookRow,
  event: DeployHookEvent,
  options: DeliveryOptions,
): Promise<{ status: number | null; error: string | null }> {
  // Judged again here, not only when the hook was saved: a name can come to
  // point somewhere else, and a hook can be stored by other means.
  const urlProblem = deployHookUrlProblem(hook.url, options);
  if (urlProblem) return { status: null, error: urlProblem };
  const target = await resolveHookTarget(hook.url, options);
  if ("problem" in target) return { status: null, error: target.problem };
  const url = new URL(hook.url);
  // Errors name origin and path only: a hook URL often carries its token in
  // the query, and errors reach logs and Studio.
  const where = `${url.origin}${url.pathname}`;
  const redact = (text: string): string => {
    let out = text.split(url.href).join(where);
    if (url.search) out = out.split(url.search).join("");
    return out;
  };
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "graft-deploy-hook",
  };
  if (hook.secret) headers.authorization = `Bearer ${hook.secret}`;
  try {
    const body = JSON.stringify({ ...event, at: new Date().toISOString() });
    const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
    const response = options.fetch
      ? await options.fetch(url, {
          method: "POST",
          headers,
          body,
          signal,
          redirect: "error",
        })
      : await (options.transport ?? pinnedRequest)({
          url,
          address: target.address,
          headers,
          body,
          signal,
        });
    if (response.ok) {
      await response.body?.cancel().catch(() => {});
      return { status: response.status, error: null };
    }
    const detail = redact(await readStart(response, 200)).trim();
    return {
      status: response.status,
      error: detail || response.statusText || null,
    };
  } catch (error) {
    return { status: null, error: redact(errorText(error)) };
  }
}

/**
 * POST over node:http(s), connecting to the checked address while the Host
 * header and the TLS server name stay the hook's own. A redirect is not
 * followed: the 3xx is the hook's answer, so its secret goes nowhere else.
 */
async function pinnedRequest({
  url,
  address,
  headers,
  body,
  signal,
}: PinnedRequest): Promise<Response> {
  // Loaded to call a hook, not with the module: importing node:http loads
  // Node's whole fetch stack, 30 ms of every command that compiles.
  const { default: transport } =
    url.protocol === "https:" ? await import("node:https") : await import("node:http");
  return new Promise((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: "POST",
        headers: {
          ...headers,
          "content-length": String(Buffer.byteLength(body)),
        },
        lookup: address
          ? (_name, lookupOptions, callback) => {
              const family = isIP(address);
              if (lookupOptions.all) callback(null, [{ address, family }]);
              else callback(null, address, family);
            }
          : undefined,
      },
      (incoming) => {
        const status = incoming.statusCode ?? 0;
        const empty = status === 204 || status === 205 || status === 304;
        // Response refuses a status outside 200 to 599, and a throw here
        // would escape the promise, so such an answer is a failed call.
        if (status < 200 || status > 599) {
          incoming.destroy();
          reject(new Error(`the hook answered with status ${status}`));
          return;
        }
        // SAFETY: Readable.toWeb of an IncomingMessage yields byte chunks.
        resolve(
          new Response(empty ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), {
            status,
            statusText: incoming.statusMessage ?? "",
          }),
        );
      },
    );
    const abort = (): void => {
      request.destroy();
      reject(signal.reason);
    };
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    request.on("error", reject);
    request.end(body);
  });
}

function errorText(error: unknown): string {
  if (error instanceof GraftError) return error.message;
  if (!(error instanceof Error)) return String(error);
  if (error.name === "TimeoutError") return "It didn't answer in time.";
  // fetch says only "fetch failed"; the reason (refused, no such host) is the cause.
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return cause ? `${error.message}: ${cause}` : error.message;
}
