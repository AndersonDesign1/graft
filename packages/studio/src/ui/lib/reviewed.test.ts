import { describe, expect, it } from "vitest";
import { entryPublishBody, reviewedVersions } from "./reviewed";

describe("reviewedVersions", () => {
  it("sends the version of each listed change, and null for a deletion", () => {
    expect(
      reviewedVersions([
        { path: "posts/a.mdx", version: "sha-a" },
        { path: "posts/gone.mdx", version: null },
      ]),
    ).toEqual({ "posts/a.mdx": "sha-a", "posts/gone.mdx": null });
  });
});

describe("entryPublishBody", () => {
  it("sends the draft version the editor holds", () => {
    expect(entryPublishBody("posts/a.mdx", "draft-sha")).toEqual({
      paths: ["posts/a.mdx"],
      expected: { "posts/a.mdx": "draft-sha" },
    });
  });

  it("sends no expected version for an entry with no saved version yet", () => {
    expect(entryPublishBody("posts/new.mdx", undefined)).toEqual({ paths: ["posts/new.mdx"] });
  });
});
