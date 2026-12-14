import { afterEach, describe, expect, it, vi } from "vitest";
import { createStorage } from "./storage";

const baseConfig = {
  endpoint: "https://accountid.r2.cloudflarestorage.com",
  region: "auto",
  accessKeyId: "key",
  secretAccessKey: "secret",
  bucket: "graft-assets",
};

describe("storage.url", () => {
  it("returns a stable public URL when publicBaseUrl is configured", async () => {
    const storage = createStorage({ ...baseConfig, publicBaseUrl: "https://assets.example.com/" });
    expect(await storage.url("pages/home/hero.svg")).toBe(
      "https://assets.example.com/pages/home/hero.svg",
    );
  });

  it("strips any number of trailing slashes on the public base", async () => {
    const storage = createStorage({
      ...baseConfig,
      publicBaseUrl: "https://assets.example.com////",
    });
    expect(await storage.url("pages/home/hero.svg")).toBe(
      "https://assets.example.com/pages/home/hero.svg",
    );
  });

  it("falls back to a presigned GET without publicBaseUrl", async () => {
    const storage = createStorage(baseConfig);
    const url = new URL(await storage.url("pages/home/hero.svg", { expiresIn: 60 }));
    expect(url.origin).toBe(baseConfig.endpoint);
    expect(url.pathname).toBe("/graft-assets/pages/home/hero.svg");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
  });

  it("signs a private cache override into a read link, so it never outlives its expiry", async () => {
    const storage = createStorage(baseConfig);
    const viaUrl = new URL(await storage.url("reel.mp4", { expiresIn: 60 }));
    const viaGet = new URL(await storage.presignGet("reel.mp4"));
    expect(viaUrl.searchParams.get("response-cache-control")).toBe("private, max-age=60");
    expect(viaGet.searchParams.get("response-cache-control")).toBe("private, max-age=900");
    expect(viaUrl.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
  });

  it("leaves a presigned upload link without a cache override", async () => {
    const storage = createStorage(baseConfig);
    const put = new URL(await storage.presignPut("reel.mp4"));
    expect(put.searchParams.has("response-cache-control")).toBe(false);
  });

  it("presignGet and presignPut sign for different methods", async () => {
    const storage = createStorage(baseConfig);
    const get = new URL(await storage.presignGet("a/b.png"));
    const put = new URL(await storage.presignPut("a/b.png"));
    expect(get.searchParams.get("X-Amz-Signature")).not.toBe(
      put.searchParams.get("X-Amz-Signature"),
    );
  });
});

describe("storage.put", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function headersOfPut(options?: Parameters<ReturnType<typeof createStorage>["put"]>[3]) {
    const seen: Headers[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (request: Request) => {
        seen.push(request.headers);
        return new Response(null, { status: 200 });
      }),
    );
    await createStorage(baseConfig).put("reel.mp4", "bytes", "video/mp4", options);
    expect(seen).toHaveLength(1);
    return seen[0];
  }

  it("sends the cache header it is given with the upload", async () => {
    const headers = await headersOfPut({ cacheControl: "public, max-age=31536000, immutable" });
    expect(headers?.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(headers?.get("content-type")).toBe("video/mp4");
  });

  it("sends no cache header when none is given", async () => {
    const headers = await headersOfPut();
    expect(headers?.has("cache-control")).toBe(false);
  });
});
