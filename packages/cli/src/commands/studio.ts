/**
 * graft studio — opt-in local Studio window (Drizzle-style).
 * Serves the OpenAPI surface + interactive SPA on loopback by default.
 */
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { userInfo } from "node:os";
import { secretsMatch } from "@usegraft/auth";
import { revalidateWebhookFromEnv } from "@usegraft/compiler/static";
import { GraftError } from "@usegraft/contracts";
import { findConfig, loadConfig, loadProjectEnv, requireDatabaseUrl } from "../config";
import { parseSiteOrigin } from "../site";
import { databaseStoreFor } from "../content-source";
import { assertNoStaticBranch } from "./compile";
import { announceService } from "./service";
import { byLocality } from "../runtime";
import { allowedHostsFor, createNodeListener } from "./serve";

export interface StudioCommandOptions {
  cwd: string;
  branchId?: string;
  port?: number;
  host?: string;
}

function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

/**
 * Who approval decisions are attributed to: the OS user running `graft studio`.
 * A local Studio is a person at a terminal, so this is the real identity — and
 * unlike a request field, the caller cannot choose it.
 */
function operatorIdentity(): { kind: string; id: string } {
  try {
    return { kind: "human", id: userInfo().username };
  } catch {
    return { kind: "human", id: process.env.USERNAME ?? process.env.USER ?? "operator" };
  }
}

/**
 * `git check-ref-format --allow-onelevel`, plus an ASCII allowlist so the
 * value can enter `execFile` argv (CodeQL `js/shell-command-constructed-from-input`).
 * `@` is legal in a git ref (`release@2026`); `~` is not.
 */
function isGitPreviewBranch(branch: string): boolean {
  if (branch === "" || branch === "@") return false;
  if (
    branch.includes("..") ||
    branch.includes("@{") ||
    branch.includes("//") ||
    branch.includes("\\")
  ) {
    return false;
  }
  if (branch.startsWith("/") || branch.endsWith("/") || branch.endsWith(".")) return false;
  if (!/^[A-Za-z0-9._/@+-]+$/.test(branch)) return false;
  return branch
    .split("/")
    .every((part) => part.length > 0 && !part.startsWith(".") && !part.endsWith(".lock"));
}

function assertGitPreviewBranch(branch: string): void {
  if (isGitPreviewBranch(branch)) return;
  throw new GraftError({
    code: "INPUT_VALIDATION_FAILED",
    message: `Branch "${branch}" is not a safe preview query value.`,
    fix: "Use a git-ref-shaped branch name (letters, digits, . _ / @ + -).",
  });
}

/** Loopback preview URL only. Host/port/branch stay out of the shell argv
 *  until they pass this check — CodeQL `js/shell-command-constructed-from-input`
 *  on `execFile` otherwise. */
export function studioPreviewUrl(port: number, branch: string): string {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${port}" is not a valid bound port.`,
      fix: "Pass --port <1-65535> (0 picks a free port, then we read the one that bound).",
    });
  }
  assertGitPreviewBranch(branch);
  const preview = new URL(`http://127.0.0.1:${port}/`);
  preview.searchParams.set("branch", branch);
  if (preview.protocol !== "http:" || preview.hostname !== "127.0.0.1") {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `Preview URL is not loopback http.`,
      fix: "graft studio only opens http://127.0.0.1.",
    });
  }
  return preview.href;
}

function openBrowser(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") return;
  const platform = process.platform;
  const cmd = platform === "win32" ? "cmd" : platform === "darwin" ? "open" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", parsed.href] : [parsed.href];
  execFile(cmd, args, () => {
    /* best-effort */
  });
}

/** A Studio that is serving, from `startStudio`. */
export interface RunningStudio {
  /** Where it answers, such as http://127.0.0.1:4983. */
  origin: string;
  /** What Studio can do without a database, or undefined when it has one. */
  note?: string;
  /** Stop serving and close its database connections. */
  close: () => Promise<void>;
}

/**
 * `graft studio` until SIGINT or SIGTERM. `graft dev --studio` runs the same
 * Studio with `startStudio`, and stops it with the dev server.
 */
export async function studioCommand(options: StudioCommandOptions): Promise<void> {
  const studio = await startStudio(options);
  const branchName = options.branchId ?? "main";
  try {
    announceService({
      command: "graft studio",
      branch: branchName,
      aside: "(opt-in)",
      addresses: [
        { name: "ui", method: "GET", url: `${studio.origin}/` },
        { name: "openapi", method: "GET", url: `${studio.origin}/api/studio/v1/openapi.json` },
      ],
      notes: [
        studio.note?.trim() ?? "Edit content, approve or deny: the same as over MCP and the CLI.",
      ],
    });
    const { hostname, port } = new URL(studio.origin);
    if (hostname === "127.0.0.1") openBrowser(studioPreviewUrl(Number(port), branchName));
    await new Promise<void>((resolve) => {
      const stop = (): void => resolve();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
  } finally {
    await studio.close();
  }
}

/** Serve Studio and return once it is listening; `close` stops it. */
export async function startStudio(options: StudioCommandOptions): Promise<RunningStudio> {
  loadProjectEnv(options.cwd);
  const config = await loadConfig(findConfig(options.cwd));
  // Built before any connection opens, so a bad GRAFT_REVALIDATE_URL stops the
  // start instead of surfacing on the first write.
  const onContentChange = revalidateWebhookFromEnv();

  const branchName = options.branchId ?? "main";
  // Fail before listen: resolveBranchHandle accepts unregistered overlay ids,
  // including git refs with `@`, and the preview URL must too.
  assertGitPreviewBranch(branchName);

  const { createStudioHandler } = await import("@usegraft/studio");
  const base = {
    collections: config.collections,
    contentDir: config.contentDir,
    // Where public/ is. Not always the content folder's parent: content can
    // live in src/content.
    projectRoot: config.projectDir,
    mdxTrust: config.mdxTrust,
    decider: operatorIdentity,
    onContentChange,
  };

  // No database: Studio edits the files, and keeps the static index when the
  // project has one. A static project never uses one, as with `graft mcp`, so
  // a DATABASE_URL in a parent .env can't send its index somewhere else.
  // Content kept in the database has nothing to edit without it.
  const isStatic = config.index.driver === "static";
  if (isStatic) assertNoStaticBranch(options.branchId);
  if (isStatic || (!process.env.DATABASE_URL && config.content.source !== "database")) {
    const staticIndexPath = config.index.driver === "static" ? config.index.path : undefined;
    const server = await listenStudio(options, (authenticate) =>
      createStudioHandler({
        ...base,
        ...(staticIndexPath ? { staticIndexPath } : {}),
        defaultBranch: branchName,
        authenticate,
      }),
    );
    return {
      origin: server.origin,
      note: staticIndexPath
        ? "  No database: saves write your files and update .graft/index.db, and Media keeps images in public/. Approvals, branches and accounts need one."
        : "  No DATABASE_URL: saves go to your files, and the index waits for `graft compile`.",
      close: server.close,
    };
  }

  const url = requireDatabaseUrl();
  const { createDb, resolveBranchHandle, scopeWriteBranch } = await import("@usegraft/db");
  const control = createDb(url);
  let branch: Awaited<ReturnType<typeof resolveBranchHandle>> | undefined;
  try {
    branch = await resolveBranchHandle(control.db, branchName, { databaseUrl: url });
    const opened = branch;
    const writeBranch = scopeWriteBranch(opened.scope);
    const store = await databaseStoreFor(
      config,
      opened.db,
      writeBranch,
      opened.db,
      isLoopback(options.host ?? process.env.HOST ?? "127.0.0.1"),
    );
    const server = await listenStudio(options, (authenticate) =>
      createStudioHandler({
        ...base,
        db: opened.db,
        defaultBranch: writeBranch,
        ...(store ? { store } : {}),
        authenticate,
      }),
    );
    return {
      origin: server.origin,
      close: async () => {
        try {
          await server.close();
        } finally {
          await opened.close();
          await control.close();
        }
      },
    };
  } catch (error) {
    await branch?.close();
    await control.close();
    throw error;
  }
}

type StudioAuthenticate = Parameters<
  typeof import("@usegraft/studio").createStudioHandler
>[0]["authenticate"];

/**
 * Who may use `graft studio`. It is the operator's own tool, so the dev token
 * identifies the operator rather than an agent, and carries every scope an
 * admin has. Anything else is refused; this command has no notion of a lesser
 * caller. On loopback nobody signs in. None of this needs a database: the
 * token is compared, not looked up.
 */
export function operatorAuthenticate(
  loopback: boolean,
  devToken: string | undefined,
  scopes: readonly string[],
): StudioAuthenticate {
  if (loopback) return undefined;
  if (!devToken) return () => null;
  return (request: Request) => {
    const header = request.headers.get("authorization") ?? "";
    if (!secretsMatch(header, `Bearer ${devToken}`)) return null;
    return { ...operatorIdentity(), scopes: [...scopes] };
  };
}

/** Serve a Studio on loopback unless told otherwise, and return where it listens. */
async function listenStudio(
  options: StudioCommandOptions,
  handlerFor: (
    authenticate: StudioAuthenticate,
  ) => ReturnType<typeof import("@usegraft/studio").createStudioHandler>,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const requestedPort = options.port ?? Number(process.env.GRAFT_STUDIO_PORT ?? 4983);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${options.port ?? process.env.GRAFT_STUDIO_PORT}" is not a valid port.`,
      fix: "Pass --port <0-65535> (0 picks a free port).",
    });
  }

  const loopback = isLoopback(host);
  const devToken = process.env.GRAFT_DEV_TOKEN;
  if (!loopback && !devToken) {
    console.warn(
      "[graft studio] WARNING: binding beyond loopback with no GRAFT_DEV_TOKEN — " +
        "set a bearer token before exposing Studio to a network.",
    );
  }

  const { ROLE_SCOPES } = await import("@usegraft/studio");
  const scopes = ROLE_SCOPES.admin;
  // A request through a proxy on this host is not the operator at the
  // terminal, so it is held to the token like one on a network bind.
  const handler = loopback
    ? byLocality(
        handlerFor(operatorAuthenticate(true, devToken, scopes)),
        handlerFor(operatorAuthenticate(false, devToken, scopes)),
      )
    : handlerFor(operatorAuthenticate(false, devToken, scopes));
  const server: Server = createServer(
    createNodeListener(handler, { allowedHosts: allowedHostsFor(host) }),
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : requestedPort;
  return {
    origin: loopback ? `http://127.0.0.1:${port}` : `http://${host}:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (!server.listening) return resolve();
        server.close((err) => (err ? reject(err) : resolve()));
        // A browser keeps its connection open; without this, close waits for it.
        server.closeAllConnections();
      }),
  };
}

export interface StudioInviteOptions {
  cwd: string;
  email: string;
  name?: string;
  role?: string;
  days?: number;
  /** Public base URL of the hosted Studio; GRAFT_STUDIO_URL otherwise. */
  url?: string;
}

/**
 * `graft studio invite <email>`: a sign-in link for someone with no GitHub
 * account. Signed with GRAFT_STUDIO_SECRET, so it is only valid on a Studio
 * that shares the secret, and it expires. Nothing is sent; the person running
 * the command passes the link on.
 */
export async function studioInviteCommand(
  options: StudioInviteOptions,
): Promise<{ url: string; expiresAt: Date; role: string }> {
  loadProjectEnv(options.cwd);
  const { createInviteLink, isStudioRole, STUDIO_ROLES } = await import("@usegraft/studio");
  const role = options.role ?? "editor";
  if (!isStudioRole(role)) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${role}" is not a Studio role.`,
      fix: `Use --role with one of: ${STUDIO_ROLES.join(", ")}.`,
    });
  }
  const baseUrl = options.url ?? process.env.GRAFT_STUDIO_URL;
  if (!baseUrl) {
    throw new GraftError({
      code: "ENV_VAR_MISSING",
      message: "No public URL to build the link from.",
      fix: "Pass --url https://your-site.com (where Studio is served), or set GRAFT_STUDIO_URL.",
    });
  }
  const days = options.days ?? 7;
  if (!Number.isInteger(days) || days < 1 || days > 30) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `--days ${days} is out of range.`,
      fix: "Invite links last 1 to 30 days.",
    });
  }
  // The sign-in route is at the site's root (/api/studio/v1/auth/link), so a
  // URL pasted with a path, like https://shop.example.com/studio, is cut back
  // to its origin. The link carries a sign-in token, and the session cookie is
  // Secure off loopback, so plain http would leak the token and still fail.
  const origin = parseSiteOrigin(baseUrl, { sends: "sign-in token", passIt: "Pass --url" });
  const link = createInviteLink({
    secret: process.env.GRAFT_STUDIO_SECRET ?? "",
    baseUrl: origin,
    email: options.email,
    name: options.name,
    role,
    ttlMs: days * 24 * 60 * 60 * 1000,
  });
  return { ...link, role };
}

/**
 * `graft studio setup-code`: the code a hosted Studio asks for before it
 * creates its owner account. It is derived from GRAFT_STUDIO_SECRET, so it
 * prints the same code the deployment expects when run with its environment.
 */
export async function studioSetupCodeCommand(options: { cwd: string }): Promise<string> {
  loadProjectEnv(options.cwd);
  const { requireSecret, setupCode } = await import("@usegraft/studio");
  return setupCode(requireSecret(process.env.GRAFT_STUDIO_SECRET));
}
