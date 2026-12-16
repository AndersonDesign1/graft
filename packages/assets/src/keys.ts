/**
 * Asset key, content-type and cache helpers shared by every upload surface
 * (`graft asset put`, the MCP `put_asset` tool).
 */
import { basename, extname } from "node:path";
import { GraftError } from "@usegraft/contracts";

const CONTENT_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

/** MIME type inferred from a file path or asset key extension. */
export function contentTypeFor(fileOrKey: string): string {
  return CONTENT_TYPES[extname(fileOrKey).toLowerCase()] ?? "application/octet-stream";
}

/** Default key: assets/<lowercased filename>, sanitized to the asset-key alphabet. */
export function defaultKeyFor(file: string): string {
  const name = basename(file)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+/, "");
  return `assets/${name}`;
}

/**
 * `Cache-Control` for an object written to a new key: a year, immutable. A key
 * is refused once it holds a file, so the bytes behind it never change and a
 * CDN or browser may keep them. Safari also needs a typed, cacheable response
 * to play a video from the bucket.
 */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * `Cache-Control` for an object written over an existing key. Short, so the
 * replacement shows within minutes wherever it was not cached before. Copies
 * cached under the immutable header keep the old bytes until they expire, so
 * a new key is still the way to change a file on a live page.
 */
export const REPLACED_CACHE_CONTROL = "public, max-age=300";

/** The `Cache-Control` an upload sends: immutable for a new key, short for a replacement. */
export function cacheControlFor(options: { overwrite?: boolean } = {}): string {
  return options.overwrite === true ? REPLACED_CACHE_CONTROL : IMMUTABLE_CACHE_CONTROL;
}

/**
 * The content type an upload is stored with. It follows the key's extension,
 * never the caller: a file stored as text/html would be served as a page from
 * the asset address. A caller-supplied type that differs is refused, and so
 * is an extension with no known type.
 */
export function resolveUploadType(key: string, requested?: string): string {
  const type = contentTypeFor(key);
  if (type === "application/octet-stream") {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${key}" has no upload type: its extension is not one Graft stores.`,
      fix: `Use a key that ends in ${Object.keys(CONTENT_TYPES).join(", ")}.`,
      details: { key },
    });
  }
  if (requested !== undefined && requested.split(";")[0]!.trim().toLowerCase() !== type) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `Content type "${requested}" does not match "${key}", which is stored as ${type}.`,
      fix: `The content type follows the file extension. Leave contentType out, or name the key with the extension that matches ${requested}.`,
      details: { key, requested, expected: type },
    });
  }
  return type;
}

/**
 * Replacing a stored file changes every live page that shows it, with no
 * review, so it takes the publish scope. `held` is null where nothing
 * identifies the caller (an unauthenticated local mount) and nothing is
 * refused.
 */
export function assertCanOverwrite(
  key: string,
  held: readonly string[] | null,
  publishScope: string,
): void {
  if (held === null || held.includes(publishScope)) return;
  throw new GraftError({
    code: "UNAUTHORIZED",
    message: `Replacing "${key}" changes the live site at once, and needs the "${publishScope}" scope.`,
    fix: "Upload it under a new name and reference that, or ask someone who can publish to replace it.",
    details: { key, required: publishScope, held },
  });
}
