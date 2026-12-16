import { afterEach, describe, expect, it, vi } from "vitest";
import { createStorage, MAX_PRESIGN_PUT_SECONDS } from "./storage";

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
    const put = new URL((await storage.presignPut("reel.mp4")).url);
    expect(put.searchParams.has("response-cache-control")).toBe(false);
  });

  it("binds the content type, no-overwrite and a capped lifetime into an upload link", async () => {
    const storage = createStorage(baseConfig);
    const put = new URL((await storage.presignPut("a/b.png", { expiresIn: 86_400 })).url);
    const signed = (put.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
    expect(signed).toContain("content-type");
    expect(signed).toContain("if-none-match");
    expect(put.searchParams.get("X-Amz-Expires")).toBe(String(MAX_PRESIGN_PUT_SECONDS));
    expect(MAX_PRESIGN_PUT_SECONDS).toBe(900);
    const defaulted = new URL((await storage.presignPut("a/b.png")).url);
    expect(defaulted.searchParams.get("X-Amz-Expires")).toBe("900");
  });

  it("leaves if-none-match unsigned when the caller overwrites", async () => {
    const storage = createStorage(baseConfig);
    const put = new URL((await storage.presignPut("a/b.png", { overwrite: true })).url);
    const signed = (put.searchParams.get("X-Amz-SignedHeaders") ?? "").split(";");
    expect(signed).toContain("content-type");
    expect(signed).not.toContain("if-none-match");
  });

  it("returns exactly the headers it signed, and a PUT with them is the one the link allows", async () => {
    const storage = createStorage(baseConfig);
    const upload = await storage.presignPut("a/b.png");
    expect(upload.headers).toEqual({
      "content-type": "image/png",
      "if-none-match": "*",
    });
    const signedNames = (new URL(upload.url).searchParams.get("X-Amz-SignedHeaders") ?? "")
      .split(";")
      .filter((name) => name !== "host")
      .sort();
    expect(Object.keys(upload.headers).sort()).toEqual(signedNames);

    const seen: Request[] = [];
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Request(input, init));
      return new Response(null, { status: 200 });
    });
    try {
      await fetch(upload.url, {
        method: "PUT",
        body: "png",
        headers: upload.headers,
      });
    } finally {
      vi.unstubAllGlobals();
    }
    const sent = seen[0];
    expect(sent?.method).toBe("PUT");
    for (const name of signedNames) {
      expect(sent?.headers.get(name)).toBe(upload.headers[name]);
    }
  });

  it("returns only the content type when the caller overwrites", async () => {
    const storage = createStorage(baseConfig);
    const upload = await storage.presignPut("a/b.png", { overwrite: true });
    expect(upload.headers).toEqual({ "content-type": "image/png" });
  });

  it("types the upload from the key and refuses a key with no known type", async () => {
    const storage = createStorage(baseConfig);
    await expect(storage.presignPut("a/b.html")).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
    });
    await expect(storage.presignPut("a/b.png", { contentType: "text/html" })).rejects.toMatchObject(
      { code: "INPUT_VALIDATION_FAILED" },
    );
  });

  it("presignGet and presignPut sign for different methods", async () => {
    const storage = createStorage(baseConfig);
    const get = new URL(await storage.presignGet("a/b.png"));
    const put = new URL((await storage.presignPut("a/b.png")).url);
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
