/**
 * Graft as a Nitro 3 module: everything `graft serve` answers, built for any
 * host Nitro deploys to.
 *
 *   // nitro.config.ts, beside graft.config.ts
 *   import { defineConfig } from "nitro/config";
 *   import { graft } from "@usegraft/cli/nitro";
 *
 *   export default defineConfig({ modules: [graft({ studio: true })] });
 *
 * `nitro build` then bundles graft.config and mounts functions, MCP, the
 * content API, /healthz and, when asked, Studio. Nitro's preset picks the
 * host, and nitro-hosts.ts what the host changes. The routes come from the
 * same runtime as `graft serve` and the Cloudflare Worker (runtime.ts).
 *
 * This file runs at build time. The server it builds runs nitro-runtime.ts.
 * Nitro's types are described structurally, so the CLI depends on no Nitro
 * version and a project that never uses this installs nothing for it.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveGitSha } from "@usegraft/core/compiler/static";
import { GraftError } from "@usegraft/core/contracts";
import { findConfig, loadConfig } from "./config";
import { assertHostable } from "./hosted";
import {
  BATCH_MIRROR,
  HOST_NAMES,
  hostForPreset,
  presetName,
  UNSUPPORTED_PRESETS,
  type GraftNitroHost,
} from "./nitro-hosts";
import { STUDIO_ASSETS_PREFIX } from "./studio-assets";

export interface GraftNitroModuleOptions {
  /** Path to graft.config, relative to Nitro's rootDir. Found by walking up from there when omitted. */
  config?: string;
  /** Mount Studio at /studio, with its screens bundled into the server. Off by default. */
  studio?: boolean;
  /**
   * Apply Graft's pending schema migrations when the server starts. On by
   * default. Turn it off when the server connects as a hardened runtime
   * role, which may not create tables, and migrate from CI instead.
   */
  migrate?: boolean;
}

interface NitroRoute {
  route?: string;
  handler: string;
  lazy?: boolean;
  middleware?: boolean;
}

/** The parts of a Nitro 3 instance the module reads and changes. */
export interface NitroLike {
  meta?: { majorVersion?: number };
  options: {
    rootDir: string;
    preset?: string;
    dev?: boolean;
    static?: boolean;
    handlers: NitroRoute[];
    plugins: string[];
    virtual: Record<string, string | (() => string | Promise<string>)>;
    serverAssets: { baseName: string; dir: string }[];
    publicAssets: {
      dir: string;
      baseURL?: string;
      fallthrough?: boolean;
      ignore?: false | string[];
    }[];
    serverEntry?: false | { handler?: string };
    renderer?: false | { handler?: string; template?: string };
    services?: Record<string, unknown>;
  };
  scannedHandlers: NitroRoute[];
  routing: { sync?: () => void };
  hooks: { hook(name: "build:before", run: () => void): () => void };
}

export interface GraftNitroModule {
  name: string;
  setup(nitro: NitroLike): Promise<void>;
}

const SERVER_ID = "#graft/server";
const HANDLER_ID = "#graft/handler";
const PLUGIN_ID = "#graft/plugin";
const STUDIO_ASSETS = "graft-studio";

/** The routes createServeRouter (runtime.ts) answers, in Nitro's pattern syntax. */
const ROUTES = [
  "/healthz",
  "/.well-known/oauth-protected-resource/**",
  "/api/mcp",
  "/api/fn/**",
  "/api/content/v1/**",
];
const STUDIO_ROUTES = ["/studio/**", "/api/studio/**"];

/** The Nitro module. Add it to `modules` in nitro.config.ts. */
export function graft(options: GraftNitroModuleOptions = {}): GraftNitroModule {
  return {
    name: "graft",
    async setup(nitro) {
      assertNitro(nitro);
      const preset = nitro.options.preset ?? "node-server";
      // `nitro dev` runs on this machine whatever it will be deployed to.
      const host = nitro.options.dev ? "server" : hostForPreset(preset);
      const configPath = resolveConfig(nitro.options.rootDir, options.config);
      // The server checks this too, on its first request. Checking here fails
      // the build instead, before anything is deployed.
      assertHostable(await loadConfig(configPath), {
        host: HOST_NAMES[host],
        batchMirror: BATCH_MIRROR[host],
      });

      const ui = options.studio ? studioUi() : undefined;
      if (ui) mountStudioAssets(nitro, host, ui);
      nitro.options.virtual[SERVER_ID] = serverSource({ configPath, host, options, ui });
      nitro.options.virtual[HANDLER_ID] = handlerSource();
      const routes = options.studio ? [...ROUTES, ...STUDIO_ROUTES] : ROUTES;
      for (const route of routes) {
        nitro.options.handlers.push({ route, handler: HANDLER_ID, lazy: true });
      }
      if (host !== "function") {
        nitro.options.virtual[PLUGIN_ID] = pluginSource(host);
        nitro.options.plugins.push(PLUGIN_ID);
      }
      // `graft serve` answers any other path with the list of its routes. Do
      // the same, unless the app has pages of its own there.
      nitro.hooks.hook("build:before", () => {
        if (answersEverything(nitro)) return;
        nitro.options.handlers.push({ route: "/**", handler: HANDLER_ID, lazy: true });
        nitro.routing.sync?.();
      });
    },
  };
}

function assertNitro(nitro: NitroLike): void {
  if (nitro.meta?.majorVersion !== 3) {
    throw new GraftError({
      code: "FRAMEWORK_VERSION_UNSUPPORTED",
      message: "@usegraft/cli/nitro needs Nitro 3.",
      fix: "Install nitro@^3 (the package was called nitropack before version 3). In a Nuxt app, use @usegraft/sdk-nuxt instead, which mounts the same routes.",
    });
  }
  if (nitro.options.static) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `The Nitro preset "${nitro.options.preset}" builds files only, and Graft's routes need a server.`,
      fix: "Build with a preset that runs a server, such as `nitro build --preset node-server`. A static site needs no Graft server: see https://graft.page/docs/deploy.",
      details: { preset: nitro.options.preset },
    });
  }
  const unsupported = UNSUPPORTED_PRESETS[presetName(nitro.options.preset ?? "")];
  if (unsupported) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      ...unsupported,
      details: { preset: nitro.options.preset },
    });
  }
}

function resolveConfig(rootDir: string, config: string | undefined): string {
  if (config === undefined) return findConfig(rootDir);
  const path = resolve(rootDir, config);
  if (existsSync(path)) return path;
  throw new GraftError({
    code: "CONFIG_NOT_FOUND",
    message: `graft({ config: "${config}" }) in nitro.config points at ${path}, which does not exist.`,
    fix: "Give the path to graft.config.ts relative to nitro.config.ts, or leave `config` out to have it found.",
    details: { path },
  });
}

/** @usegraft/studio's built screens, which sit beside its entry. */
function studioUi(): string {
  const ui = join(dirname(fileURLToPath(import.meta.resolve("@usegraft/studio"))), "ui");
  if (existsSync(join(ui, "index.html"))) return ui;
  throw new GraftError({
    code: "CONFIG_INVALID",
    message: `Studio's screens are missing: there is no ${join(ui, "index.html")}.`,
    fix: "Reinstall @usegraft/cli, or in the Graft repository run `pnpm --filter @usegraft/studio build`.",
  });
}

/**
 * Put Studio's screens where the host can read them. A Worker's size is
 * limited, so there they are static assets. Everywhere else they are bundled
 * into the server, because some hosts (AWS Lambda) serve no files at all.
 *
 * The HTML shell is never a static asset: Studio sends it with headers that
 * stop another site framing it.
 */
function mountStudioAssets(nitro: NitroLike, host: GraftNitroHost, ui: string): void {
  if (host === "worker") {
    nitro.options.publicAssets.push({
      dir: ui,
      baseURL: STUDIO_ASSETS_PREFIX.slice(0, -1),
      // Without it Nitro answers every /studio path from the assets, and
      // Studio's own pages would all be 404.
      fallthrough: true,
      // Nitro reads a bare name from its rootDir, so give the whole path.
      ignore: [join(ui, "index.html")],
    });
    return;
  }
  nitro.options.serverAssets.push({ baseName: STUDIO_ASSETS, dir: ui });
}

interface ServerSourceInput {
  configPath: string;
  host: GraftNitroHost;
  options: GraftNitroModuleOptions;
  ui: string | undefined;
}

/** A path as an import specifier: forward slashes, quoted. */
function specifier(path: string): string {
  return JSON.stringify(path.replaceAll("\\", "/"));
}

function serverSource({ configPath, host, options, ui }: ServerSourceInput): string {
  const runtime = join(dirname(fileURLToPath(import.meta.url)), "nitro-runtime.js");
  const settings = {
    host,
    studio: options.studio === true,
    migrate: options.migrate !== false,
    gitSha: resolveGitSha(dirname(configPath)) ?? undefined,
  };
  const lines = [
    `import * as project from ${specifier(configPath)};`,
    `import { createGraftNitro } from ${specifier(runtime)};`,
  ];
  if (ui && host === "worker") {
    lines.push(
      `const shell = ${JSON.stringify(readFileSync(join(ui, "index.html"), "utf8"))};`,
      `const readUiFile = async (path) => (path === "index.html" ? shell : null);`,
    );
  } else if (ui) {
    lines.push(
      `import { useStorage } from "nitro/storage";`,
      `const readUiFile = (path) => useStorage("assets:${STUDIO_ASSETS}").getItemRaw(path);`,
    );
  }
  lines.push(
    `export const graft = createGraftNitro({ project, ...${JSON.stringify(settings)}${ui ? ", readUiFile" : ""} });`,
  );
  return lines.join("\n");
}

function handlerSource(): string {
  return [
    `import { defineHandler } from "nitro";`,
    `import { graft } from "${SERVER_ID}";`,
    `export default defineHandler((event) => graft.handle(event));`,
  ].join("\n");
}

/**
 * A server starts Graft when it starts, so a setup code is logged and a
 * batch mirror runs before the first request, and closes its connections
 * when it stops. A Worker has neither moment, only Cron Triggers.
 */
function pluginSource(host: "server" | "worker"): string {
  const body =
    host === "worker"
      ? `nitro.hooks.hook("cloudflare:scheduled", ({ env, context }) => graft.scheduled({ env, context }));`
      : `void graft.start();\n  nitro.hooks.hook("close", () => graft.close());`;
  return [
    `import { definePlugin } from "nitro";`,
    `import { graft } from "${SERVER_ID}";`,
    `export default definePlugin((nitro) => {`,
    // Nitro also runs plugins while it prerenders pages, with no database.
    `  if (import.meta.prerender) return;`,
    `  ${body}`,
    `});`,
  ].join("\n");
}

/** Whether the app already answers paths nothing else matches: a catch-all route, pages or a server entry. */
function answersEverything(nitro: NitroLike): boolean {
  const { handlers, renderer, serverEntry, services } = nitro.options;
  return (
    [...handlers, ...nitro.scannedHandlers].some(
      (entry) => !entry.middleware && entry.route === "/**",
    ) ||
    Boolean(renderer && (renderer.handler || renderer.template)) ||
    Boolean(serverEntry && serverEntry.handler) ||
    services?.ssr !== undefined
  );
}
