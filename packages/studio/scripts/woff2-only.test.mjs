import { describe, expect, it } from "vitest";
import { woff2Only } from "./woff2-only.mjs";

describe("woff2Only", () => {
  it("drops the older formats of a font that has a woff2", () => {
    const katex =
      'url(fonts/KaTeX_Main.woff2) format("woff2"),url(fonts/KaTeX_Main.woff) format("woff"),url(fonts/KaTeX_Main.ttf) format("truetype")';
    expect(woff2Only(katex)).toBe('url(fonts/KaTeX_Main.woff2) format("woff2")');
  });

  it("keeps a local font and a font with no woff2", () => {
    const local =
      'local("Plex"), url(./plex.woff2) format("woff2"), url(./plex.woff) format("woff")';
    expect(woff2Only(local)).toBe('local("Plex"), url(./plex.woff2) format("woff2")');
    expect(woff2Only("url(./old.ttf) format('truetype')")).toBe(
      "url(./old.ttf) format('truetype')",
    );
  });
});
