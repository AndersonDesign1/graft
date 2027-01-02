/**
 * graft asset put — upload a binary to the asset store and print the
 * frontmatter reference. The "add image" path for agents and humans:
 * upload, paste the printed snippet into a document, compile.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  AssetKeyTakenError,
  cacheControlFor,
  contentTypeFor,
  defaultKeyFor,
  type Storage,
} from "@usegraft/core/assets";
import { assetStoreFor, namesBucket } from "@usegraft/core/assets/local";
import { GraftError } from "@usegraft/core/contracts";
import { findConfig, loadProjectEnv } from "../config";

// Shared with the MCP put_asset tool — one inference/sanitization rule per store.
export { contentTypeFor, defaultKeyFor };

export interface AssetPutOptions {
  cwd: string;
  file: string;
  key?: string;
  /** Replace a binary already stored under the key. Without it, a taken key is ASSET_EXISTS. */
  overwrite?: boolean;
  /**
   * The store to write to. Defaults to the bucket the S3_* env vars describe,
   * or with none set, the folder the site serves (`public/`).
   */
  storage?: Storage;
}

export interface AssetPutResult {
  key: string;
  contentType: string;
  cacheControl: string;
  bytes: number;
  /** Where a page loads it from. */
  url: string;
  /** The file written, relative to the project, when the store is a local folder. */
  path?: string;
}

export async function assetPutCommand(options: AssetPutOptions): Promise<AssetPutResult> {
  loadProjectEnv(options.cwd);

  let body: Uint8Array;
  try {
    statSync(options.file);
    body = readFileSync(options.file);
  } catch {
    throw new GraftError({
      code: "DOCUMENT_NOT_FOUND",
      message: `File not found: ${options.file}`,
      fix: "Pass a path to an existing file: graft asset put <file> [key].",
      details: { file: options.file },
    });
  }

  const store = options.storage
    ? { storage: options.storage, dir: undefined }
    : storeFromEnv(options.cwd);
  const { storage } = store;
  const key = options.key ?? defaultKeyFor(options.file);

  // The same guard the MCP put_asset tool applies. The store keeps no version
  // history, so a reused key would replace a binary that published pages still
  // point at, with nothing to restore it from. exists() answers the common
  // case early. The put itself carries If-None-Match, so the store also refuses
  // a key taken by a concurrent upload, or when credentials cannot HEAD.
  const keyTaken = () =>
    new GraftError({
      code: "ASSET_EXISTS",
      message: `Asset key "${key}" already holds a binary.`,
      fix: "Pick a distinct key (the store keeps no version history), or pass --overwrite if replacing the existing binary is the actual intent.",
      details: { key },
    });
  const overwrite = options.overwrite === true;
  if (!overwrite && (await storage.exists(key))) throw keyTaken();

  const contentType = contentTypeFor(options.file);
  const cacheControl = cacheControlFor({ overwrite });
  try {
    await storage.put(key, body, contentType, { ifAbsent: !overwrite, cacheControl });
  } catch (error) {
    if (error instanceof AssetKeyTakenError) throw keyTaken();
    throw error;
  }

  const url = await storage.url(key);
  const result: AssetPutResult = { key, contentType, cacheControl, bytes: body.byteLength, url };
  if (store.dir !== undefined) {
    result.path = relative(store.root, join(store.dir, ...key.split("/")));
  }
  return result;
}

/**
 * The bucket the S3_* variables describe, or with none set, the folder the
 * project's site serves. A folder needs the project, found by its
 * graft.config; a bucket does not.
 */
function storeFromEnv(
  cwd: string,
): { storage: Storage; dir: undefined } | { storage: Storage; dir: string; root: string } {
  if (!namesBucket()) {
    const root = dirname(findConfig(cwd));
    const store = assetStoreFor(root);
    if (store.kind === "local") return { storage: store.storage, dir: store.dir, root };
  }
  try {
    return { storage: assetStoreFor(cwd).storage, dir: undefined };
  } catch (error) {
    // A half-set bucket: translate its plain Error into the agent-actionable shape.
    throw new GraftError({
      code: "ENV_VAR_MISSING",
      message: error instanceof Error ? error.message : String(error),
      fix: "Set all four of S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY and S3_BUCKET in the project's .env (any parent directory works), or unset them all to save files in the site's public/ folder.",
      details: { variables: ["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"] },
    });
  }
}
