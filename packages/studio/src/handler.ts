/**
 * Full Studio mount: OpenAPI API + static SPA shell.
 */
import { readFileSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { GraftError } from "@usegraft/core/contracts";
import { createStudioApiHandler, type StudioApiOptions, type StudioFetchHandler } from "./api";
import { createEditorAuth, type EditorAuthOptions } from "./editor-auth";

export interface StudioHandlerOptions extends StudioApiOptions {
  /**
   * URL prefix for the UI when hosted under serve (e.g. "/studio").
   * Empty string = UI at `/` (local `graft studio`).
   */
  uiBasePath?: string;
  /**
   * Let people sign in: Studio accounts, GitHub, invite links. When set,
   * every API request needs a session or a bearer credential, and a signed-out
   * browser is shown the sign-in screen instead of a wall of 401s.
   */
  editors?: Omit<EditorAuthOptions, "uiBasePath">;
  /**
   * Where the UI's files come from, for a runtime with no filesystem to read
   * dist/ui from, such as a Cloudflare Worker serving them as static assets.
   * Given a path inside dist/ui (`index.html`, `assets/app-1a2b.js`), the
   * file's bytes, or null when there is no such file. The path is checked
   * before the call: it never climbs out of dist/ui. Omitted, Studio reads
   * dist/ui beside this module.
   */
  readUiFile?: (path: string) => Promise<BodyInit | null>;
}

function uiRoot(): string {
  // dist/ui next to this module when built; src/ui fallback in tests/dev.
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "ui");
}

const CONTENT_TYPES: Record<string, string> = {
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const HARDENING_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
} as const;

function contentType(path: string): string {
  const dot = path.lastIndexOf(".");
  return (dot === -1 ? undefined : CONTENT_TYPES[path.slice(dot)]) ?? "text/html; charset=utf-8";
}

/**
 * A request path as a path inside dist/ui, or null if it would leave it.
 *
 * Vite emits hashed assets under `assets/`, so a flat "no slashes" allowlist
 * can't be used. Any `..` segment, backslash or NUL is refused outright, which
 * also covers absolute paths, so the result is safe to join under any root,
 * on disk or in a Worker's static assets.
 */
function cleanUiPath(rel: string): string | null {
  // A malformed escape used to throw URIError straight out of the handler, and
  // the adapter reported it as a 500 "the adapter should never throw". It is a
  // bad request for a file that cannot exist: 404.
  let decoded: string;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  const cleaned = decoded.replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("\0") || cleaned.includes("\\")) return null;
  const segments = cleaned.split("/");
  if (segments.some((segment) => segment === ".." || segment === ".")) return null;
  return cleaned;
}

/** dist/ui beside this module: the files a Node host serves Studio's UI from. */
async function readUiFileFromDisk(path: string): Promise<BodyInit | null> {
  const root = resolve(uiRoot());
  const candidate = resolve(root, normalize(path));
  // Belt and braces over cleanUiPath: the resolved file is still under the root.
  if (candidate !== root && !candidate.startsWith(root + sep)) return null;
  try {
    return readFileSync(candidate);
  } catch {
    return null;
  }
}

async function serveUiAsset(
  pathname: string,
  uiBase: string,
  readUiFile: (path: string) => Promise<BodyInit | null>,
): Promise<Response | null> {
  let rel: string;
  if (uiBase && (pathname === uiBase || pathname === `${uiBase}/`)) {
    rel = "index.html";
  } else if (uiBase && pathname.startsWith(`${uiBase}/`)) {
    rel = pathname.slice(uiBase.length + 1) || "index.html";
  } else if (!uiBase && (pathname === "/" || pathname === "")) {
    rel = "index.html";
  } else if (!uiBase && pathname.startsWith("/")) {
    rel = pathname.slice(1);
  } else {
    return null;
  }
  if (rel === "" || rel.endsWith("/")) rel = `${rel}index.html`;

  const file = cleanUiPath(rel);
  if (file === null) return null;
  const body = await readUiFile(file);
  if (body === null) {
    if (rel !== "index.html") return null;
    return new Response(
      JSON.stringify({
        error: "CONFIG_INVALID",
        message: "Studio UI assets are missing from the @usegraft/studio package build.",
        fix: "Rebuild @usegraft/studio (pnpm --filter @usegraft/studio build). On a Cloudflare Worker, copy its dist/ui into the static assets the Worker serves Studio from.",
      }),
      { status: 500, headers: { "content-type": "application/json" } },
    );
  }
  const isHtml = rel.endsWith(".html");
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": contentType(rel),
      // Hashed filenames are immutable; the shell must never be cached.
      "cache-control": isHtml
        ? "no-cache"
        : rel.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "public, max-age=3600",
    },
  });
}

/**
 * Combines API + SPA. API paths are always absolute `/api/studio/v1/*`.
 * UI lives at `/` (local) or `uiBasePath` (hosted).
 */
export function createStudioHandler(options: StudioHandlerOptions): StudioFetchHandler {
  const uiBase = (options.uiBasePath ?? "").replace(/\/$/, "");
  const readUiFile = options.readUiFile ?? readUiFileFromDisk;
  const editors = options.editors
    ? createEditorAuth({
        ...options.editors,
        uiBasePath: uiBase,
        maxBodyBytes: options.editors.maxBodyBytes ?? options.maxBodyBytes,
      })
    : undefined;
  const bearer = options.authenticate;
  const api = createStudioApiHandler(
    editors
      ? {
          ...options,
          // A session first, then whatever credential the mount already took
          // (an agent's bearer token keeps working beside people's cookies).
          // With neither, refuse: configuring sign-in makes it required.
          authenticate: async (request) =>
            (await editors.authenticate(request)) ?? (bearer ? await bearer(request) : null),
          ...(options.editors?.accounts
            ? {
                accounts: {
                  uiBasePath: uiBase,
                  ...(options.editors.publicUrl ? { publicUrl: options.editors.publicUrl } : {}),
                  autoJoin: options.editors.autoJoin ?? [],
                },
              }
            : {}),
        }
      : options,
  );

  const respond: StudioFetchHandler = async (request) => {
    const url = new URL(request.url);
    const { pathname } = url;

    if (editors) {
      const answered = await editors.handle(request);
      if (answered) return answered;
    }

    if (pathname.startsWith("/api/studio/v1")) {
      return api(request);
    }

    // Two things happen on the way into the shell:
    //  1. force a trailing slash, so the relative ./assets/* refs resolve;
    //  2. pin ?branch to the branch this handler was actually mounted on.
    // (2) is a real bug fix: the SPA reads ?branch from the URL, so without it
    // `graft serve --studio --branch preview` silently served `main`.
    // Guarded on defaultBranch being set, and the redirect always adds the
    // param, so this can't loop.
    const isShell = uiBase ? pathname === uiBase || pathname === `${uiBase}/` : pathname === "/";
    if (isShell) {
      const needsSlash = Boolean(uiBase) && pathname === uiBase;
      const needsBranch = !url.searchParams.has("branch") && Boolean(options.defaultBranch);
      if (needsSlash || needsBranch) {
        if (needsSlash) url.pathname = `${uiBase}/`;
        if (needsBranch) url.searchParams.set("branch", options.defaultBranch as string);
        // no-store because this URL is built from the request's own Host. The
        // adapter validates Host against the bind address, so it should already
        // be ours — but a cached 302 keyed on path alone would outlive that
        // check, and this redirect fires before any authorization runs.
        return new Response(null, {
          status: 302,
          headers: { location: url.toString(), "cache-control": "no-store" },
        });
      }
    }

    const asset = await serveUiAsset(pathname, uiBase, readUiFile);
    if (asset) return asset;

    return new Response(
      JSON.stringify(
        new GraftError({
          code: "ROUTE_NOT_FOUND",
          message: `Nothing is mounted at ${pathname}.`,
          fix: uiBase
            ? `Open ${uiBase}/ for the Studio UI, or GET /api/studio/v1/openapi.json.`
            : "Open / for the Studio UI, or GET /api/studio/v1/openapi.json.",
          details: { pathname },
        }).toJSON(),
      ),
      { status: 404, headers: { "content-type": "application/json" } },
    );
  };

  // Every answer, UI, sign-in page and API alike, refuses to be sniffed into
  // another type or shown inside another site's frame.
  return async (request) => {
    const answer = await respond(request);
    const headers = new Headers(answer.headers);
    for (const [name, value] of Object.entries(HARDENING_HEADERS)) headers.set(name, value);
    return new Response(answer.body, {
      status: answer.status,
      statusText: answer.statusText,
      headers,
    });
  };
}
