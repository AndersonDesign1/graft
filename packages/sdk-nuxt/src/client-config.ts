/**
 * What the browser build may know about the project's config.
 *
 * The page composables re-validate documents against the project's
 * collections, so the browser needs them. `graft.config.ts` is also where
 * `functions` live, and their source must never ship to a visitor. So the
 * browser build reads `collections` from `graft.collections.ts`, next to the
 * config, and resolving `graft.config.ts` itself in the browser build is an
 * error.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { GraftError } from "@usegraft/contracts";

/** The alias the runtime files import the project's collections through. */
export const CONFIG_ALIAS = "#graft/config";
/** The file the browser build reads `collections` from, next to the config. */
export const COLLECTIONS_FILE = "graft.collections.ts";

const MISSING_COLLECTIONS = "\0graft:missing-collections";
const CONFIG_NAME = /graft\.config(\.[cm]?[jt]s)?$/;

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

interface AliasConfig {
  resolve?: {
    alias?: Record<string, string> | readonly { find: string | RegExp; replacement: string }[];
  };
}

/**
 * Point the config alias at the collections file in the client build. Both
 * shapes of Vite's `resolve.alias` are handled. With no collections file the
 * alias leads to a module that fails to load, so a build that never imports
 * the config in the browser still works.
 */
export function aliasClientCollections(config: AliasConfig, configPath: string): void {
  const collectionsPath = collectionsPathFor(configPath);
  const target = existsSync(collectionsPath) ? collectionsPath : MISSING_COLLECTIONS;
  const resolve = (config.resolve ??= {});
  const alias = resolve.alias;
  if (Array.isArray(alias)) {
    resolve.alias = [
      { find: CONFIG_ALIAS, replacement: target },
      ...alias.filter((entry) => entry.find !== CONFIG_ALIAS),
    ];
  } else {
    resolve.alias = { ...alias, [CONFIG_ALIAS]: target };
  }
}

interface ResolveContext {
  resolve(
    id: string,
    importer: string | undefined,
    options: { skipSelf: boolean },
  ): Promise<{ id: string } | null>;
}

/**
 * A Vite plugin for the client build only: it fails the build when anything
 * resolves to `graft.config.ts`, however it is imported.
 */
export function clientConfigGuard(configPath: string) {
  return {
    name: "graft:no-config-in-the-browser",
    enforce: "pre" as const,
    async resolveId(
      this: ResolveContext,
      id: string,
      importer: string | undefined,
      options?: { ssr?: boolean },
    ) {
      if (options?.ssr === true) return undefined;
      if (id === MISSING_COLLECTIONS) return id;
      if (!CONFIG_NAME.test(id)) return undefined;
      const resolved = await this.resolve(id, importer, { skipSelf: true });
      if (resolved?.id === configPath) throw moveCollectionsError(configPath, importer);
      return undefined;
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
