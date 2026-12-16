import type { GraftError } from "@usegraft/contracts";
import { describe, expect, it } from "vitest";
import { assertCanOverwrite, resolveUploadType } from "./keys";

describe("resolveUploadType", () => {
  it("takes the type from the key's extension", () => {
    expect(resolveUploadType("a/b.PNG")).toBe("image/png");
    expect(resolveUploadType("a/doc.pdf", "application/pdf")).toBe("application/pdf");
    expect(resolveUploadType("a/clip.mp4")).toBe("video/mp4");
    expect(resolveUploadType("a/b.svg", "image/svg+xml; charset=utf-8")).toBe("image/svg+xml");
  });

  it("refuses a requested type that disagrees, and says the type follows the extension", () => {
    try {
      resolveUploadType("a/x.png", "text/html");
      expect.unreachable();
    } catch (error) {
      expect((error as GraftError).fix).toContain("follows the file extension");
    }
  });

  it("refuses an extension with no known type", () => {
    expect(() => resolveUploadType("a/x.html")).toThrow(/no upload type/);
    expect(() => resolveUploadType("a/noext")).toThrow(/no upload type/);
  });
});

describe("assertCanOverwrite", () => {
  it("needs the named scope, and lets an unidentified local caller through", () => {
    expect(() => assertCanOverwrite("a.png", ["content:write"], "content:publish")).toThrow(
      /content:publish/,
    );
    expect(() => assertCanOverwrite("a.png", ["content:publish"], "content:publish")).not.toThrow();
    expect(() => assertCanOverwrite("a.png", null, "content:publish")).not.toThrow();
  });
});
