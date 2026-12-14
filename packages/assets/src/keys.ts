/**
 * Asset key, content-type and cache helpers shared by every upload surface
 * (`graft asset put`, the MCP `put_asset` tool).
 */
import { basename, extname } from "node:path";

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
