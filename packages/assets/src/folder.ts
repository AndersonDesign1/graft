/**
 * A folder the site already serves, as the asset store: `public/` in Next,
 * Nuxt, Astro and React Router, `static/` in SvelteKit. An upload writes
 * `<dir>/<key>` and the page loads it from `/<key>`, so a project shows images
 * with no bucket and no credentials, and the files are committed with the
 * content that uses them.
 */
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { contentTypeFor } from "./keys";
import { AssetKeyTakenError, type Storage } from "./storage";

export interface LocalStorageConfig {
  /** The folder files are written to, absolute. */
  dir: string;
  /** What `url()` puts before the key. Defaults to `/`, the site root. */
  baseUrl?: string;
}

// Mirrors the asset key rule in @usegraft/core, which this package does not
// depend on: no leading slash, no empty or dot-led segment, so no `..`.
const KEY = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/;

// The site serves this folder from its own origin, so only files a browser
// shows without running them are written: raster images, PDF and video.
const PASSIVE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "video/mp4",
  "video/quicktime",
  "video/webm",
]);

function codeOf(error: unknown): string | undefined {
  return error instanceof Error && "code" in error ? String(error.code) : undefined;
}

/** The store the files of a local folder make, read and written in place. */
export function createLocalStorage(config: LocalStorageConfig): Storage {
  const base = config.baseUrl ?? "/";
  const prefix = base.endsWith("/") ? base : `${base}/`;

  /**
   * The file a key names, inside the folder. The key rule keeps `..` out; the
   * realpath check keeps a symlinked folder inside `public/` from sending a
   * write anywhere else on the machine.
   */
  const pathOf = (key: string, create: boolean): string => {
    if (!KEY.test(key)) {
      throw new GraftError({
        code: "INPUT_VALIDATION_FAILED",
        message: `"${key}" is not an asset key.`,
        fix: 'Use a lowercase path of letters, digits, ".", "_" and "-", with "/" between parts, such as "images/cover.jpg".',
        details: { key },
      });
    }
    const file = join(config.dir, ...key.split("/"));
    if (create) mkdirSync(config.dir, { recursive: true });
    if (!existsSync(config.dir)) return file;
    // Checked on the nearest folder that exists, before any is created:
    // mkdir would follow a link and make folders wherever it points.
    let existing = dirname(file);
    while (!existsSync(existing)) existing = dirname(existing);
    const inside = relative(realpathSync(config.dir), realpathSync(existing));
    if (inside.startsWith("..") || isAbsolute(inside)) {
      throw new GraftError({
        code: "INPUT_VALIDATION_FAILED",
        message: `"${key}" leads outside ${config.dir} through a link.`,
        fix: "Pick a key whose folders are real folders inside the asset folder, not links to somewhere else.",
        details: { key, dir: config.dir },
      });
    }
    if (create) mkdirSync(dirname(file), { recursive: true });
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new GraftError({
        code: "INPUT_VALIDATION_FAILED",
        message: `"${key}" is a link, and the asset store does not follow links.`,
        fix: "Pick another key, or replace the link with the file itself.",
        details: { key },
      });
    }
    return file;
  };

  return {
    async put(key, body, _contentType, options = {}) {
      if (KEY.test(key) && !PASSIVE_TYPES.has(contentTypeFor(key))) {
        const svg = key.toLowerCase().endsWith(".svg");
        throw new GraftError({
          code: "INPUT_VALIDATION_FAILED",
          message: svg
            ? `"${key}" is an SVG, and the asset folder is served from the site's own origin, where an SVG can run script.`
            : `"${key}" is not a file type the asset folder stores.`,
          fix: svg
            ? "Convert the SVG to PNG or WebP, or set the S3_* variables to use a bucket store, which serves SVG from its own origin."
            : "Use a key that ends in .avif, .gif, .jpg, .jpeg, .png, .webp, .pdf, .mp4, .m4v, .mov or .webm.",
          details: { key },
        });
      }
      const file = pathOf(key, true);
      const bytes = typeof body === "string" ? Buffer.from(body) : body;
      if (options.ifAbsent) {
        // `wx` creates the file or fails, in one step: two uploads racing for
        // a key cannot both win.
        try {
          writeFileSync(file, bytes, { flag: "wx" });
        } catch (error) {
          if (codeOf(error) === "EEXIST") throw new AssetKeyTakenError(key);
          throw error;
        }
        return;
      }
      // A replacement is written beside the file and renamed over it, so a
      // page never loads half of it.
      const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        writeFileSync(temp, bytes);
        renameSync(temp, file);
      } catch (error) {
        rmSync(temp, { force: true });
        throw error;
      }
    },
    async get(key) {
      return new Uint8Array(readFileSync(pathOf(key, false)));
    },
    async delete(key) {
      try {
        unlinkSync(pathOf(key, false));
      } catch (error) {
        if (codeOf(error) !== "ENOENT") throw error;
      }
    },
    async exists(key) {
      return existsSync(pathOf(key, false));
    },
    async presignPut() {
      throw new GraftError({
        code: "NOT_IMPLEMENTED",
        message: "A local asset folder takes no upload links.",
        fix: "Write the file with `graft asset put` or the put_asset tool, or set the S3_* variables to use a bucket, which can sign upload links.",
      });
    },
    async presignGet(key) {
      return `${prefix}${key}`;
    },
    async url(key) {
      return `${prefix}${key}`;
    },
  };
}
