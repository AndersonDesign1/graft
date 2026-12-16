import { describe, expect, it } from "vitest";
import { createStorage } from "./storage";

const store = createStorage({
  endpoint: "https://s3.example.com",
  bucket: "site",
  region: "auto",
  accessKeyId: "id",
  secretAccessKey: "secret",
});

describe("storage keys", () => {
  it.each(["../other/x.png", "a/../../x.png", "a/./b.png", "/a.png", "a//b.png", "a\\b.png", ""])(
    "refuses %j before building a URL",
    async (key) => {
      await expect(store.presignGet(key)).rejects.toMatchObject({
        code: "INPUT_VALIDATION_FAILED",
      });
      await expect(store.put(key, "x")).rejects.toMatchObject({ code: "INPUT_VALIDATION_FAILED" });
      await expect(store.url(key)).rejects.toMatchObject({ code: "INPUT_VALIDATION_FAILED" });
    },
  );

  it("still signs an ordinary key", async () => {
    const url = await store.presignGet("images/Cover 1.png");
    expect(url).toContain("https://s3.example.com/site/images/Cover%201.png");
  });
});
