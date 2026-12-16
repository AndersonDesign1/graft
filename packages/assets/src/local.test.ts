import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assetStoreFor, createLocalStorage, localAssetDir } from "./local";
import { AssetKeyTakenError } from "./storage";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "graft-local-assets-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("createLocalStorage", () => {
  it("writes the file under its key and serves it from the site root", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    await store.put("pages/home/hero.png", new Uint8Array([1, 2, 3]), "image/png", {
      ifAbsent: true,
    });
    expect([...readFileSync(join(root, "public", "pages", "home", "hero.png"))]).toEqual([1, 2, 3]);
    expect(await store.exists("pages/home/hero.png")).toBe(true);
    expect([...(await store.get("pages/home/hero.png"))]).toEqual([1, 2, 3]);
    expect(await store.url("pages/home/hero.png")).toBe("/pages/home/hero.png");
  });

  it("stores only passive file types, so nothing active is served from the site origin", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    for (const key of ["a/logo.svg", "a/page.html", "a/run.js", "a/data.xml", "a/noext"]) {
      await expect(store.put(key, "<svg onload=alert(1)/>", "image/svg+xml")).rejects.toMatchObject(
        { code: "INPUT_VALIDATION_FAILED" },
      );
      expect(existsSync(join(root, "public", ...key.split("/")))).toBe(false);
    }
    for (const key of ["a.png", "a.jpg", "a.webp", "a.avif", "a.gif", "a.pdf", "a.mp4", "a.webm"]) {
      await store.put(key, new Uint8Array([1]), "application/octet-stream");
      expect(await store.exists(key)).toBe(true);
    }
  });

  it("tells the caller to use a bucket or convert when it refuses an SVG", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    await expect(store.put("logo.svg", "<svg/>", "image/svg+xml")).rejects.toMatchObject({
      fix: expect.stringMatching(/bucket.*SVG|SVG.*bucket/s),
    });
  });

  it("puts a base path before the key", async () => {
    const store = createLocalStorage({ dir: join(root, "public"), baseUrl: "/docs" });
    expect(await store.url("a.png")).toBe("/docs/a.png");
  });

  it("refuses a taken key with ifAbsent and leaves the file alone", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    await store.put("a.png", "first", undefined, { ifAbsent: true });
    await expect(
      store.put("a.png", "second", undefined, { ifAbsent: true }),
    ).rejects.toBeInstanceOf(AssetKeyTakenError);
    expect(readFileSync(join(root, "public", "a.png"), "utf8")).toBe("first");
  });

  it("replaces the file without ifAbsent, leaving no temporary file", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    await store.put("img/a.png", "first");
    await store.put("img/a.png", "second");
    expect(readFileSync(join(root, "public", "img", "a.png"), "utf8")).toBe("second");
    expect(readdir(join(root, "public", "img"))).toEqual(["a.png"]);
  });

  it.each(["../escape.png", "/etc/passwd", "a/../../b.png", "Upper.png", ".env", "a//b.png"])(
    "refuses the key %s",
    async (key) => {
      const store = createLocalStorage({ dir: join(root, "public") });
      await expect(store.put(key, "x")).rejects.toMatchObject({
        code: "INPUT_VALIDATION_FAILED",
        message: `"${key}" is not an asset key.`,
      });
    },
  );

  it("refuses to write through a linked folder that leads out of the folder", async () => {
    const outside = join(root, "outside");
    mkdirSync(outside);
    mkdirSync(join(root, "public"));
    symlinkSync(outside, join(root, "public", "linked"));
    const store = createLocalStorage({ dir: join(root, "public") });
    await expect(store.put("linked/deep/x.png", "x")).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
    });
    await expect(store.put("linked/x.png", "x")).rejects.toThrow("through a link");
    expect(existsSync(join(outside, "deep"))).toBe(false);
    expect(existsSync(join(outside, "x.png"))).toBe(false);
  });

  it("refuses to replace a file that is a link", async () => {
    mkdirSync(join(root, "public"));
    writeFileSync(join(root, "secret"), "keep");
    symlinkSync(join(root, "secret"), join(root, "public", "a.png"));
    const store = createLocalStorage({ dir: join(root, "public") });
    await expect(store.put("a.png", "x")).rejects.toThrow("is a link");
    expect(readFileSync(join(root, "secret"), "utf8")).toBe("keep");
  });

  it("deletes a file, and a missing one is not an error", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    await store.put("a.png", "x");
    await store.delete("a.png");
    await store.delete("a.png");
    expect(existsSync(join(root, "public", "a.png"))).toBe(false);
  });

  it("answers exists without creating the folder", async () => {
    const store = createLocalStorage({ dir: join(root, "public") });
    expect(await store.exists("a.png")).toBe(false);
    expect(existsSync(join(root, "public"))).toBe(false);
  });
});

describe("assetStoreFor", () => {
  it("uses public/ when no S3 variable is set", () => {
    const store = assetStoreFor(root, {});
    expect(store.kind).toBe("local");
    expect(store.kind === "local" && store.dir).toBe(join(root, "public"));
  });

  it("uses static/ in a SvelteKit project", () => {
    writeFileSync(join(root, "svelte.config.js"), "export default {};");
    expect(localAssetDir(root, {})).toBe(join(root, "static"));
  });

  it("uses GRAFT_ASSETS_DIR, relative to the project", () => {
    expect(localAssetDir(root, { GRAFT_ASSETS_DIR: "site/assets" })).toBe(
      join(root, "site", "assets"),
    );
  });

  it("uses the bucket when all four S3 variables are set", () => {
    const store = assetStoreFor(root, {
      S3_ENDPOINT: "https://example.invalid",
      S3_ACCESS_KEY: "k",
      S3_SECRET_KEY: "s",
      S3_BUCKET: "b",
    });
    expect(store.kind).toBe("s3");
  });

  it.each(["S3_PUBLIC_URL", "S3_REGION"])(
    "treats %s alone as a half-set bucket, not as no bucket",
    (name) => {
      expect(() => assetStoreFor(root, { [name]: "x" })).toThrow(
        "Missing required env S3_ENDPOINT",
      );
    },
  );

  it("throws for a half-set bucket rather than writing to the folder", () => {
    expect(() => assetStoreFor(root, { S3_BUCKET: "b" })).toThrow(
      "Missing required env S3_ENDPOINT",
    );
  });
});

function readdir(dir: string): string[] {
  return readdirSync(dir).sort();
}
