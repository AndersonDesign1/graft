/**
 * The address a request actually arrived from.
 *
 * Deliberately NOT a header. The first attempt at this used `x-graft-peer`,
 * set by Graft's Node adapter after stripping any inbound copy — which is
 * sound for `graft serve` and worthless everywhere else, because a Next.js or
 * Astro route hands the handler the browser's Request untouched. A client could
 * then send `x-graft-peer: <anything>` and pick its own rate-limit bucket:
 * exactly the `x-forwarded-for` bug, relocated to a header nobody knew they had
 * to strip.
 *
 * A WeakMap keyed by the Request object cannot be forged over the wire. Only
 * code holding the object can write to it, which means the adapter that built
 * it. Requests that no adapter registered simply have no peer, and the caller
 * decides what that means.
 */
const peers = new WeakMap<Request, string>();

/**
 * Record the socket address a request came from. Called by an adapter that owns
 * the connection — never from anything that merely receives a Request.
 */
export function setRequestPeer(request: Request, address: string): void {
  peers.set(request, address);
}

/** The recorded peer address, or undefined when no adapter registered one. */
export function getRequestPeer(request: Request): string | undefined {
  return peers.get(request);
}

/**
 * The rate-limit identity for a caller with no verified actor.
 *
 * Lives here rather than beside one handler because more than one surface
 * needs it — `createFunctionsHandler` for anonymous function calls, and
 * `createContentApiHandler` for a read endpoint that never authenticates at
 * all — and the rule it encodes is the kind that must not be reimplemented
 * twice. `.greptile/rules.md` names it as a security invariant precisely
 * because the obvious reading of `x-forwarded-for` is the wrong one.
 *
 * Never reads the header unless the deployment declares how many proxies it
 * controls, and then counts from the RIGHT: entries are appended, so the
 * rightmost were added by infrastructure closest to us. A client can prepend
 * anything it likes and never reach that far.
 */
export function rateIdentity(request: Request, trustedProxyHops: number): string {
  const address = rawIdentity(request, trustedProxyHops);
  return address === "unknown" ? address : groupAddress(address);
}

/**
 * One caller per IPv6 /64, which is what a single subscriber is routinely
 * given: counting each address separately would hand them a fresh budget per
 * request. IPv4 and IPv4-mapped addresses stay whole, and anything that does
 * not parse as IPv6 is returned as it came.
 */
function groupAddress(address: string): string {
  let text = address.trim();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  if (!text.includes(":")) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(text);
  if (mapped?.[1]) return mapped[1];

  const halves = text.split("::");
  if (halves.length > 2) return address;
  const head = halves[0] === "" ? [] : (halves[0] ?? "").split(":");
  const tail = halves.length === 2 && halves[1] !== "" ? (halves[1] ?? "").split(":") : [];
  const groups = [...head, ...tail];
  const fill = 8 - groups.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return address;
  const full = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  if (full.length !== 8 || !full.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return address;
  const prefix = full.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16));
  return `${prefix.join(":")}::/64`;
}

/**
 * True for a loopback, private, link-local or unique-local address: one that
 * belongs to a proxy or a neighbour on the same network, never to a visitor
 * on the public internet. Text that is not an address is false.
 */
export function isPrivateAddress(address: string): boolean {
  let text = address.trim().toLowerCase();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (mapped?.[1]) text = mapped[1];

  if (!text.includes(":")) {
    const parts = text.split(".");
    if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
    const [a = 0, b = 0] = parts.map(Number);
    if (parts.some((part) => Number(part) > 255)) return false;
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (text === "::1") return true;
  const first = text.split(":")[0] ?? "";
  if (!/^[0-9a-f]{1,4}$/.test(first)) return false;
  const high = Number.parseInt(first, 16);
  // fc00::/7 unique local, fe80::/10 link local.
  return (high & 0xfe00) === 0xfc00 || (high & 0xffc0) === 0xfe80;
}

function rawIdentity(request: Request, trustedProxyHops: number): string {
  if (trustedProxyHops > 0) {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      const hops = forwarded
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);
      const trusted = hops[hops.length - trustedProxyHops];
      if (trusted) return trusted;
    }
  }
  // No header fallback. A peer is something an adapter registers in-process;
  // anything arriving over the wire is the caller's word for it. "unknown"
  // shares one bucket across every unidentified caller, which is strict rather
  // than permissive — a deployment that wants per-caller limits declares its
  // proxy depth instead.
  return getRequestPeer(request) ?? "unknown";
}
