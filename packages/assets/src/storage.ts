/**
 * S3-compatible object storage (Cloudflare R2 / MinIO) via SigV4 (aws4fetch).
 *
 * Path-style addressing (`<endpoint>/<bucket>/<key>`) keeps R2 and MinIO happy.
 * This is the binary store; asset *metadata* is indexed in Postgres by the compiler.
 */
import { GraftError } from "@usegraft/contracts";
import { AwsClient } from "aws4fetch";
import { storageConfigFromEnv, type StorageConfig } from "./config";
import { resolveUploadType } from "./keys";

export interface PresignOptions {
  expiresIn?: number;
}

/** The longest an upload link lives, and how long it lives when none is asked for. */
export const MAX_PRESIGN_PUT_SECONDS = 900;

export interface PresignPutOptions extends PresignOptions {
  /** Must match the type the key's extension gives. It is signed into the link. */
  contentType?: string;
  /** Allow the link to replace an object that already exists. Off by default. */
  overwrite?: boolean;
}

export interface PutOptions {
  /**
   * Write only if nothing is stored under the key yet. Sent as
   * `If-None-Match: *`, so the store decides, not a separate existence check
   * that a concurrent upload could slip past. A taken key throws
   * AssetKeyTakenError. A store that ignores the header writes as usual.
   */
  ifAbsent?: boolean;
  /**
   * Sent as `Cache-Control` and stored with the object, so the bucket (or the
   * CDN in front of a public bucket) serves it with that header. See
   * `cacheControlFor`.
   */
  cacheControl?: string;
}

/** The key already held an object, and the put asked for `ifAbsent`. */
export class AssetKeyTakenError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`An object is already stored under "${key}".`);
    this.name = "AssetKeyTakenError";
    this.key = key;
  }
}

/** An upload link and the headers the upload must send with it, unchanged. */
export interface PresignedUpload {
  url: string;
  /** Exactly the headers that were signed into `url`. A PUT missing one, or sending another value, is refused. */
  headers: Record<string, string>;
}

export interface Storage {
  put(
    key: string,
    body: Uint8Array | string,
    contentType?: string,
    options?: PutOptions,
  ): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /**
   * A presigned PUT so a client (or agent) can upload directly: the URL and
   * the headers the request must send.
   */
  presignPut(key: string, options?: PresignPutOptions): Promise<PresignedUpload>;
  /** A presigned GET URL for reading from a private bucket. */
  presignGet(key: string, options?: PresignOptions): Promise<string>;
  /**
   * A renderable URL for the key: stable public URL when `publicBaseUrl` is
   * configured, otherwise a presigned GET (default 900s expiry).
   */
  url(key: string, options?: PresignOptions): Promise<string>;
}

/** Strip trailing slashes without a quantifier regex. `/\/+$/` on env-sourced
 *  endpoint / publicBaseUrl is what CodeQL flags as polynomial ReDoS. */
function withoutTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/**
 * Refuse a key that URL normalization could move out of the bucket: an empty,
 * `.` or `..` segment, a leading slash or a backslash.
 */
function assertSafeKey(key: string): void {
  const segments = key.split("/");
  if (
    key === "" ||
    key.includes("\\") ||
    segments.some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${key}" is not a storage key.`,
      fix: 'Use a path with "/" between named parts and no empty, "." or ".." part, such as "images/cover.jpg".',
      details: { key },
    });
  }
}

export function createStorage(config: StorageConfig = storageConfigFromEnv()): Storage {
  const aws = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    service: "s3",
  });
  const base = `${withoutTrailingSlashes(config.endpoint)}/${config.bucket}`;
  const urlFor = (key: string) => {
    assertSafeKey(key);
    return `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
  };

  const presign = async (
    key: string,
    method: "GET" | "PUT",
    options: PresignOptions,
    headers: Record<string, string> = {},
  ) => {
    const url = new URL(urlFor(key));
    const expiresIn = options.expiresIn ?? 900;
    url.searchParams.set("X-Amz-Expires", String(expiresIn));
    // An upload stores `public, max-age=31536000` (see cacheControlFor), which
    // suits a public bucket. A signed read is private access: keep it out of
    // shared caches and no longer in a browser than the link itself lives.
    if (method === "GET") {
      url.searchParams.set("response-cache-control", `private, max-age=${expiresIn}`);
    }
    const signed = await aws.sign(url.toString(), {
      method,
      headers,
      aws: { signQuery: true, allHeaders: true },
    });
    return signed.url;
  };

  return {
    async put(key, body, contentType, options = {}) {
      const headers: Record<string, string> = {};
      if (contentType) headers["content-type"] = contentType;
      if (options.cacheControl) headers["cache-control"] = options.cacheControl;
      if (options.ifAbsent) headers["if-none-match"] = "*";
      const res = await aws.fetch(urlFor(key), { method: "PUT", body, headers });
      if (res.status === 412 && options.ifAbsent) throw new AssetKeyTakenError(key);
      if (!res.ok) throw new Error(`storage put failed (${res.status}): ${await res.text()}`);
    },
    async get(key) {
      const res = await aws.fetch(urlFor(key));
      if (!res.ok) throw new Error(`storage get failed (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async delete(key) {
      const res = await aws.fetch(urlFor(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`storage delete failed (${res.status})`);
    },
    async exists(key) {
      const res = await aws.fetch(urlFor(key), { method: "HEAD" });
      return res.ok;
    },
    async presignPut(key, options = {}) {
      // The link signs the content type the key's extension gives and, unless
      // the caller replaces, `If-None-Match: *`, so a holder cannot store
      // another type or overwrite a file. It lives no longer than 15 minutes.
      const headers: Record<string, string> = {
        "content-type": resolveUploadType(key, options.contentType),
      };
      if (options.overwrite !== true) headers["if-none-match"] = "*";
      const expiresIn = Math.min(
        Math.max(1, Math.floor(options.expiresIn ?? MAX_PRESIGN_PUT_SECONDS)),
        MAX_PRESIGN_PUT_SECONDS,
      );
      return {
        url: await presign(key, "PUT", { ...options, expiresIn }, headers),
        headers,
      };
    },
    async presignGet(key, options = {}) {
      return presign(key, "GET", options);
    },
    async url(key, options = {}) {
      assertSafeKey(key);
      if (config.publicBaseUrl) {
        const publicBase = withoutTrailingSlashes(config.publicBaseUrl);
        return `${publicBase}/${key.split("/").map(encodeURIComponent).join("/")}`;
      }
      return presign(key, "GET", options);
    },
  };
}
