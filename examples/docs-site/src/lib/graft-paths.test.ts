/**
 * Where the docs find their index and their authored content.
 *
 * Both are looked up from the working directory, not from the code's own
 * location: bundled code does not sit next to content/. Deriving contentDir
 * from import.meta.dirname left the docs MCP's list_content, get_content and
 * resources empty in the build output while search (the index) still worked.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { contentDir, findFirst } from "./graft";

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("findFirst", () => {
  it("finds a path from the package, as `astro build` runs", () => {
    dir = mkdtempSync(join(tmpdir(), "graft-paths-"));
    mkdirSync(join(dir, "content"));
    expect(findFirst("content", dir).found).toBe(join(dir, "content"));
  });

  it("finds a path from the repository root, as a Vercel function runs", () => {
    dir = mkdtempSync(join(tmpdir(), "graft-paths-"));
    mkdirSync(join(dir, "examples", "docs-site", "content"), { recursive: true });
    expect(findFirst("content", dir).found).toBe(join(dir, "examples", "docs-site", "content"));
  });

  it("reports every path it tried when nothing is there", () => {
    dir = mkdtempSync(join(tmpdir(), "graft-paths-"));
    const { found, tried } = findFirst("content", dir);
    expect(found).toBeNull();
    expect(tried).toEqual([join(dir, "content"), join(dir, "examples", "docs-site", "content")]);
  });
});

describe("contentDir", () => {
  it("is the authored docs, so the docs MCP has documents to list", () => {
    expect(readdirSync(join(contentDir, "docs")).some((file) => file.endsWith(".mdx"))).toBe(true);
  });
});
