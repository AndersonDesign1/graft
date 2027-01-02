<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/assets

**Puts images, videos and files on your website, and keeps them somewhere you own: your site's own folder, or a storage bucket such as Cloudflare R2 or Amazon S3.**

This is the file storage behind [Graft CMS](https://graft.page), an open-source CMS that lives in your own project. Your team adds an image in the editor, you add one from the terminal, and an AI agent can add one while it writes a page. They all end up in the same place.

[Documentation](https://graft.page/docs/assets) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What it can do

- **Start with no setup.** Files go in your site's public folder until you add a bucket.
- **Keep an old file safe.** An upload from the CLI, Studio or an agent never replaces a file, unless you ask it to.
- **Load fast.** A new file in your bucket gets a one-year cache header, so browsers and CDNs keep their copy.
- **Play video.** `.mp4`, `.m4v`, `.webm` and `.mov` files get the type Safari needs to play them.
- **Take uploads from anyone you allow.** You can upload from the terminal, your team from Studio, and an agent over MCP.

## Start with a folder

You don't need to install this package to begin. `graft asset put` saves a file in your site's public folder and prints the lines to paste into your content:

```bash
npm i -D @usegraft/cli
npx graft asset put hero.jpg
```

## Move to a bucket

Any S3-compatible bucket works, including Cloudflare R2, Tigris and MinIO. Add these four variables to your `.env`, and uploads from the CLI, from agents and from Studio all go there:

```sh
S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
S3_BUCKET=my-site-assets
S3_ACCESS_KEY=...
S3_SECRET_KEY=...
```

Add `S3_PUBLIC_URL` if the bucket has a public address. On AWS S3, also set `S3_REGION`. Files you saved before stay in your public folder, so run `graft asset put` again for the ones you want in the bucket.

## Show an image

```bash
npm i @usegraft/assets
```

```ts
import { createStorage } from "@usegraft/assets";

const storage = createStorage(); // reads the S3_ variables

const src = await storage.url("assets/hero.jpg");
```

With `S3_PUBLIC_URL` set, `url` returns a public address that browsers and CDNs can cache. Without it, you get a signed link that expires.

## Upload from your own code

```ts
import { readFile } from "node:fs/promises";
import { cacheControlFor, contentTypeFor, createStorage, defaultKeyFor } from "@usegraft/assets";

const storage = createStorage();
const key = defaultKeyFor("Team Photo.jpg"); // assets/team-photo.jpg

await storage.put(key, await readFile("Team Photo.jpg"), contentTypeFor(key), {
  ifAbsent: true,
  cacheControl: cacheControlFor(),
});
```

Without `ifAbsent`, `put` replaces a file that has the same name. When you mean to do that, pass `cacheControlFor({ overwrite: true })`, so browsers don't keep the old one for a year. To let a browser upload straight to the bucket, call `storage.presignPut(key)`. Send the file to the `url` it returns with the `headers` it returns, and allow your site in the bucket's CORS rules.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. Add this one when your files move to a bucket. A site that keeps its images in its public folder doesn't need it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/assets/CHANGELOG.md)
