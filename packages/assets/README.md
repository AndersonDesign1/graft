# @usegraft/assets

> S3-compatible object storage for binary assets. Cloudflare R2, MinIO, Tigris, or anything speaking the same API.

Part of [Graft](https://github.com/AndersonDesign1/graft), a CMS built so an AI agent is the primary operator.

## Install

```bash
npm i @usegraft/assets
```

## Use

```ts
import { createStorage, storageConfigFromEnv } from "@usegraft/assets";

const storage = createStorage(storageConfigFromEnv());
await storage.put(key, bytes, { contentType });
const url = await storage.url(key);
```

To let a client upload directly, `presignPut` returns the link and the headers the PUT must send with it. They are signed into the link, so send them unchanged.

```ts
const { url, headers } = await storage.presignPut("images/cover.png");
await fetch(url, { method: "PUT", headers, body: bytes });
```

`storageConfigFromEnv` reads `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and the optional `S3_PUBLIC_URL` and `S3_REGION` (default `auto`). Set `S3_PUBLIC_URL` for a stable public base; without it, reads come back as presigned GETs.

## Keys

`defaultKeyFor` and `contentTypeFor` derive a content-addressed key and a MIME type from a filename, so an agent uploading a file does not have to invent either.

```ts
import { defaultKeyFor, contentTypeFor } from "@usegraft/assets";
```

Videos (`.mp4`, `.m4v`, `.webm`, `.mov`) get a video type too, so Safari plays them from the bucket.

`cacheControlFor` picks the `Cache-Control` an upload stores with the object: a year and `immutable` for a new key, five minutes for a replacement. `graft asset put` and `put_asset` send it. Cached copies of a replaced file stay until they expire, so give a changed file a new key (`hero-v2.mp4`) on a live page.

Upload from the CLI with `graft asset put <file> [key]`, and reference the result from a collection with `field.asset()`.

---

MIT. [Repository](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/assets/CHANGELOG.md)
