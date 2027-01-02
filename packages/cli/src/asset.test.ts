import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AssetKeyTakenError,
  IMMUTABLE_CACHE_CONTROL,
  type PutOptions,
  REPLACED_CACHE_CONTROL,
  type Storage,
} from "@usegraft/core/assets";
import { GraftError } from "@usegraft/core/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assetPutCommand, contentTypeFor, defaultKeyFor } from "./commands/asset";

describe("contentTypeFor", () => {
  it.each([
    ["hero.svg", "image/svg+xml"],
    ["photo.JPG", "image/jpeg"],
    ["doc.pdf", "application/pdf"],
    ["reel.mp4", "video/mp4"],
    ["reel.WEBM", "video/webm"],
    ["take.mov", "video/quicktime"],
    ["blob.bin", "application/octet-stream"],
  ])("%s → %s", (file, expected) => {
    expect(contentTypeFor(file)).toBe(expected);
  });
});

describe("defaultKeyFor", () => {
  it("prefixes assets/ and sanitizes to the asset-key alphabet", () => {
    expect(defaultKeyFor(join("pics", "My Hero!.PNG"))).toBe("assets/my-hero-.png");
    expect(defaultKeyFor("hero.svg")).toBe("assets/hero.svg");
  });
});

describe("assetPutCommand failures", () => {
  it("throws DOCUMENT_NOT_FOUND for a missing file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-asset-"));
    try {
      await assetPutCommand({ cwd: dir, file: join(dir, "nope.png") });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect((error as GraftError).code).toBe("DOCUMENT_NOT_FOUND");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("assetPutCommand with no bucket", () => {
  const S3 = ["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"];
  let dir: string;
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "graft-asset-"));
    saved = {};
    for (const name of [...S3, "GRAFT_ASSETS_DIR"]) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    writeFileSync(join(dir, "hero.png"), "png bytes");
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it("saves into the project's public/ folder and returns the site path", async () => {
    writeFileSync(join(dir, "graft.config.ts"), "export const collections = {};\n");
    const result = await assetPutCommand({ cwd: dir, file: join(dir, "hero.png") });
    expect(result).toEqual({
      key: "assets/hero.png",
      contentType: "image/png",
      cacheControl: IMMUTABLE_CACHE_CONTROL,
      bytes: 9,
      url: "/assets/hero.png",
      path: join("public", "assets", "hero.png"),
    });
    expect(readFileSync(join(dir, "public", "assets", "hero.png"), "utf8")).toBe("png bytes");
  });

  it("saves into static/ in a SvelteKit project", async () => {
    writeFileSync(join(dir, "graft.config.ts"), "export const collections = {};\n");
    writeFileSync(join(dir, "svelte.config.js"), "export default {};\n");
    const result = await assetPutCommand({ cwd: dir, file: join(dir, "hero.png") });
    expect(result.path).toBe(join("static", "assets", "hero.png"));
    expect(existsSync(join(dir, "static", "assets", "hero.png"))).toBe(true);
  });

  it("refuses a second file under a key the folder already holds", async () => {
    writeFileSync(join(dir, "graft.config.ts"), "export const collections = {};\n");
    await assetPutCommand({ cwd: dir, file: join(dir, "hero.png") });
    writeFileSync(join(dir, "hero.png"), "other bytes");
    await expect(assetPutCommand({ cwd: dir, file: join(dir, "hero.png") })).rejects.toMatchObject({
      code: "ASSET_EXISTS",
    });
    expect(readFileSync(join(dir, "public", "assets", "hero.png"), "utf8")).toBe("png bytes");
  });

  it("refuses a key the folder cannot hold, with a fix", async () => {
    writeFileSync(join(dir, "graft.config.ts"), "export const collections = {};\n");
    await expect(
      assetPutCommand({ cwd: dir, file: join(dir, "hero.png"), key: "../outside.png" }),
    ).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
      message: '"../outside.png" is not an asset key.',
      fix: expect.stringContaining("lowercase path"),
    });
    expect(existsSync(join(dir, "outside.png"))).toBe(false);
  });

  it("needs a project to find the folder", async () => {
    await expect(assetPutCommand({ cwd: dir, file: join(dir, "hero.png") })).rejects.toMatchObject({
      code: "CONFIG_NOT_FOUND",
    });
  });

  it("throws ENV_VAR_MISSING for a half-set bucket instead of writing to the folder", async () => {
    writeFileSync(join(dir, "graft.config.ts"), "export const collections = {};\n");
    process.env.S3_ENDPOINT = "https://example.invalid";
    try {
      await assetPutCommand({ cwd: dir, file: join(dir, "hero.png") });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect((error as GraftError).code).toBe("ENV_VAR_MISSING");
      expect((error as GraftError).message).toBe(
        "Missing required env S3_ACCESS_KEY. Set it in .env (see .env.example).",
      );
    }
    expect(existsSync(join(dir, "public"))).toBe(false);
  });
});

/**
 * An in-memory store: enough of Storage for put/exists. `blindExists` makes
 * exists() always answer false, as a HEAD does for a credential that may upload
 * but not read, so only the conditional put stands between a key and a reuse.
 */
function memoryStorage(
  initial: Record<string, string> = {},
  { blindExists = false } = {},
): Storage & {
  objects: Map<string, Uint8Array | string>;
  puts: { key: string; contentType?: string; options?: PutOptions }[];
} {
  const objects = new Map<string, Uint8Array | string>(Object.entries(initial));
  const puts: { key: string; contentType?: string; options?: PutOptions }[] = [];
  const unused = () => Promise.reject(new Error("not used by asset put"));
  return {
    objects,
    puts,
    put: async (key, body, contentType, options) => {
      puts.push({ key, contentType, options });
      if (options?.ifAbsent && objects.has(key)) throw new AssetKeyTakenError(key);
      objects.set(key, body);
    },
    exists: async (key) => !blindExists && objects.has(key),
    get: unused,
    delete: unused,
    presignPut: unused,
    presignGet: unused,
    url: async (key) => `https://cdn.test/${key}`,
  };
}

describe("assetPutCommand key guard", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "graft-asset-"));
    file = join(dir, "hero.png");
    writeFileSync(file, "new bytes");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("uploads to a free key", async () => {
    const storage = memoryStorage();
    const result = await assetPutCommand({ cwd: dir, file, storage });
    expect(result).toEqual({
      key: "assets/hero.png",
      contentType: "image/png",
      cacheControl: IMMUTABLE_CACHE_CONTROL,
      bytes: 9,
      url: "https://cdn.test/assets/hero.png",
    });
    expect(storage.objects.has("assets/hero.png")).toBe(true);
  });

  it("sends a video with its type and an immutable cache header", async () => {
    const reel = join(dir, "reel.mp4");
    writeFileSync(reel, "video bytes");
    const storage = memoryStorage();
    await assetPutCommand({ cwd: dir, file: reel, key: "case-studies/reel-v1.mp4", storage });
    expect(storage.puts).toEqual([
      {
        key: "case-studies/reel-v1.mp4",
        contentType: "video/mp4",
        options: { ifAbsent: true, cacheControl: IMMUTABLE_CACHE_CONTROL },
      },
    ]);
  });

  it("refuses a taken key with ASSET_EXISTS and leaves the stored binary alone", async () => {
    const storage = memoryStorage({ "assets/hero.png": "old bytes" });
    try {
      await assetPutCommand({ cwd: dir, file, storage });
      expect.unreachable("should have thrown");
    } catch (error) {
      expect((error as GraftError).code).toBe("ASSET_EXISTS");
      expect((error as GraftError).fix).toContain("--overwrite");
      expect((error as GraftError).details).toEqual({ key: "assets/hero.png" });
    }
    expect(storage.objects.get("assets/hero.png")).toBe("old bytes");
  });

  it("checks an explicit key too", async () => {
    const storage = memoryStorage({ "pages/home/hero.png": "old bytes" });
    await expect(
      assetPutCommand({ cwd: dir, file, key: "pages/home/hero.png", storage }),
    ).rejects.toMatchObject({ code: "ASSET_EXISTS" });
  });

  it("still refuses a taken key when exists() cannot see it, because the put is conditional", async () => {
    const storage = memoryStorage({ "assets/hero.png": "old bytes" }, { blindExists: true });
    await expect(assetPutCommand({ cwd: dir, file, storage })).rejects.toMatchObject({
      code: "ASSET_EXISTS",
    });
    expect(storage.objects.get("assets/hero.png")).toBe("old bytes");
  });

  it("replaces a taken key with overwrite", async () => {
    const storage = memoryStorage({ "assets/hero.png": "old bytes" });
    const result = await assetPutCommand({ cwd: dir, file, storage, overwrite: true });
    expect(result.cacheControl).toBe(REPLACED_CACHE_CONTROL);
    expect(storage.puts.at(-1)?.options).toEqual({
      ifAbsent: false,
      cacheControl: REPLACED_CACHE_CONTROL,
    });
    expect(new TextDecoder().decode(storage.objects.get("assets/hero.png") as Uint8Array)).toBe(
      "new bytes",
    );
  });
});
