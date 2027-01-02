/**
 * Which store a project's uploads go to. With any `S3_*` variable set, the
 * bucket those describe; with none, a folder the site serves, so images work
 * the moment a project exists.
 */
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { storageConfigFromEnv } from "./config";
import { createLocalStorage } from "./folder";
import { createStorage, type Storage } from "./storage";

export type AssetStore =
  | { kind: "s3"; storage: Storage; bucket: string }
  | { kind: "local"; storage: Storage; dir: string };

// The optional two count: someone who set only S3_PUBLIC_URL meant a bucket,
// and gets the missing-variable error rather than a file in the folder.
const S3_VARIABLES = [
  "S3_ENDPOINT",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_BUCKET",
  "S3_REGION",
  "S3_PUBLIC_URL",
] as const;

/** Whether the environment names a bucket at all, even half of one. */
export function namesBucket(env: Record<string, string | undefined> = process.env): boolean {
  return S3_VARIABLES.some((name) => env[name]);
}

/**
 * The folder a framework serves at the site root: `static/` for SvelteKit,
 * `public/` for the rest. `GRAFT_ASSETS_DIR` names another, relative to the
 * project.
 */
export function localAssetDir(
  projectRoot: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const named = env.GRAFT_ASSETS_DIR;
  if (named) return isAbsolute(named) ? named : join(projectRoot, named);
  const svelteKit = ["svelte.config.js", "svelte.config.ts", "svelte.config.mjs"].some((file) =>
    existsSync(join(projectRoot, file)),
  );
  return join(projectRoot, svelteKit ? "static" : "public");
}

/**
 * The project's asset store. A half-set bucket (some `S3_*` variables, not
 * all) throws as `storageConfigFromEnv` does, rather than quietly writing to
 * the folder: someone who set one meant to use the bucket.
 */
export function assetStoreFor(
  projectRoot: string,
  env: Record<string, string | undefined> = process.env,
): AssetStore {
  if (namesBucket(env)) {
    const config = storageConfigFromEnv(env);
    return { kind: "s3", storage: createStorage(config), bucket: config.bucket };
  }
  const dir = localAssetDir(projectRoot, env);
  return { kind: "local", storage: createLocalStorage({ dir }), dir };
}
