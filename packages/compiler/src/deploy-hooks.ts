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
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "That isn't a URL. Paste the hook's full address, starting with https://.";
  }
  if (options.allowLoopback && isLoopbackHost(url.hostname)) return null;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const internal =
    "That address points inside a private network. Use the public address of the site.";
  if (isIP(host)) return isInternalAddress(host) ? internal : null;
  let addresses: readonly { address: string }[];
  try {
    addresses = await (options.lookup ?? ((name) => dnsLookup(name, { all: true })))(host);
  } catch {
    return `The host "${host}" didn't resolve. Check the address.`;
  }
  if (addresses.length === 0) return `The host "${host}" didn't resolve. Check the address.`;
  return addresses.some(({ address }) => isInternalAddress(address)) ? internal : null;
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

type DeliveryOptions = DeployHookUrlOptions & {
  fetch?: typeof fetch;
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
  const problem =
    deployHookUrlProblem(hook.url, options) ?? (await deployHookHostProblem(hook.url, options));
  if (problem) return { status: null, error: problem };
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
    const response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...event, at: new Date().toISOString() }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
      // A redirect would resend the secret to wherever the hook points it.
      redirect: "error",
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

function errorText(error: unknown): string {
  if (error instanceof GraftError) return error.message;
  if (!(error instanceof Error)) return String(error);
  if (error.name === "TimeoutError") return "It didn't answer in time.";
  // fetch says only "fetch failed"; the reason (refused, no such host) is the cause.
  const cause = error.cause instanceof Error ? error.cause.message : "";
  return cause ? `${error.message}: ${cause}` : error.message;
}
