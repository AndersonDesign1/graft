/**
 * What the browser build may know about the project's config.
 *
 * The page composables re-validate documents against the project's
 * collections, so the browser needs them. `graft.config.ts` is also where
 * `functions` live, and their source must never ship to a visitor. So the
 * browser build reads `collections` from `graft.collections.ts`, next to the
 * config, and resolving `graft.config.ts` itself in the browser build is an
 * error. That file holds the site's collections and the primitives' (through
 * `graft/index.collections.ts`, which holds no functions).
 */
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { GraftError } from "@usegraft/core/contracts";

/** The alias the runtime files import the project's collections through. */
export const CONFIG_ALIAS = "#graft/config";
/** The file the browser build reads `collections` from, next to the config. */
export const COLLECTIONS_FILE = "graft.collections.ts";

const MISSING_COLLECTIONS = "\0graft:missing-collections";

/**
 * Matches an import that could name the config file, with or without its
 * extension, whatever the project calls it. Only a match is resolved.
 */
function configNameFor(configPath: string): RegExp {
  const stem = basename(configPath).replace(/\.[cm]?[jt]s$/, "");
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[\\\\/])${escaped}(\\.[cm]?[jt]s)?$`);
}

/** The path of `graft.collections.ts` for a config path. */
export function collectionsPathFor(configPath: string): string {
  return join(dirname(configPath), COLLECTIONS_FILE);
}

function moveCollectionsError(configPath: string, importer?: string): GraftError {
  return new GraftError({
    code: "CONFIG_INVALID",
    message: `The browser build would include ${configPath}${importer ? `, imported by ${importer}` : ""}, which also holds your functions.`,
    fix: `Move your collections into ${COLLECTIONS_FILE} next to graft.config.ts, import them in graft.config.ts, and import ${COLLECTIONS_FILE} (not graft.config.ts) from code that runs in the browser.`,
    details: { config: configPath, importer: importer ?? null },
  });
}

interface ResolveContext {
  resolve(
    id: string,
    importer: string | undefined,
    options: { skipSelf: boolean },
  ): Promise<{ id: string } | null>;
  /** Set by Vite's environment API (Nuxt 5); absent on older builds. */
  environment?: { config: { consumer?: string } };
}

/** Graft's own runtime files, which import the collections through the alias. */
const GRAFT_RUNTIME = /[\\/]sdk-nuxt[\\/]dist[\\/]runtime[\\/]/;

/** Whether this resolution is for the browser build, on either Vite API. */
function forBrowser(context: ResolveContext, options?: { ssr?: boolean }): boolean {
  const consumer = context.environment?.config.consumer;
  if (consumer !== undefined) return consumer === "client";
  return options?.ssr !== true;
}

/**
 * A Vite plugin for the browser build. Graft's own runtime reads the
 * collections through `#graft/config`, which Vite's alias has already turned
 * into the path of `graft.config.ts` by the time a plugin sees it, so an
 * import from that runtime is sent to `graft.collections.ts` instead. Any
 * other browser import that resolves to `graft.config.ts` fails the build.
 * The server build is left alone.
 */
export function clientConfigGuard(configPath: string) {
  const collectionsPath = collectionsPathFor(configPath);
  const configName = configNameFor(configPath);
  const collections = () => (existsSync(collectionsPath) ? collectionsPath : MISSING_COLLECTIONS);
  return {
    name: "graft:no-config-in-the-browser",
    enforce: "pre" as const,
    async resolveId(
      this: ResolveContext,
      id: string,
      importer: string | undefined,
      options?: { ssr?: boolean },
    ) {
      if (!forBrowser(this, options)) return undefined;
      if (id === MISSING_COLLECTIONS) return id;
      if (id === CONFIG_ALIAS) return collections();
      if (id !== configPath && !configName.test(id)) return undefined;
      const resolved = await this.resolve(id, importer, { skipSelf: true });
      if (resolved?.id !== configPath) return undefined;
      if (importer && GRAFT_RUNTIME.test(importer)) return collections();
      throw moveCollectionsError(configPath, importer);
    },
    load(id: string) {
      if (id !== MISSING_COLLECTIONS) return undefined;
      throw new GraftError({
        code: "CONFIG_INVALID",
        message: `The browser build needs your collections, and ${COLLECTIONS_FILE} does not exist.`,
        fix: `Create ${COLLECTIONS_FILE} next to graft.config.ts: move your defineCollection calls into it and export \`collections\`, then import it in graft.config.ts.`,
      });
    },
  };
}
