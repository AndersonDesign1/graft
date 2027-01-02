/**
 * `validateTree` is `validateDocuments` for a caller that can wait. The two
 * accept the same trees and refuse the others with the same error.
 */
import { GraftError } from "@usegraft/contracts";
import { defineCollection, field } from "@usegraft/core";
import { scanMdx, type MdxScanCache, type MdxScanResult } from "@usegraft/mdx-safety";
import { describe, expect, it } from "vitest";
import { validateDocuments } from "./compile";
import { validateTree, type ReadDocsOptions, type SourceFile } from "./validate";

const collections = {
  pages: defineCollection({
    name: "pages",
    fields: { title: field.string(), parent: field.reference({ to: "pages", optional: true }) },
  }),
};

const page = (slug: string, body = "Plain.", extra = ""): SourceFile => ({
  sourcePath: `pages/${slug}.mdx`,
  raw: `---\ntitle: ${slug}\n${extra}---\n\n${body}\n`,
});

async function outcome(work: () => unknown) {
  try {
    return { docs: await work() };
  } catch (error) {
    if (!(error instanceof GraftError)) throw error;
    return { error: error.toJSON() };
  }
}

describe("validateTree", () => {
  it.each<[string, SourceFile[], ReadDocsOptions?]>([
    ["a good tree, in index order", [page("b", "Uses <Chart />."), page("a")]],
    ["an executable body", [page("a"), page("b", "Run {process.exit(1)}")]],
    ["several executable bodies", [page("a", "{1}"), page("b", "<script>x</script>")]],
    ["a body the parser can't read", [page("a", "<Open\n\nnever closed {")]],
    ["an executable body a project trusts", [page("a", "{1}")], { mdxTrust: "full" }],
    ["a document that breaks its schema", [{ sourcePath: "pages/a.mdx", raw: "No title." }]],
    ["a slug used twice", [page("a"), page("b", "", "slug: a\n")]],
    ["an unknown collection", [{ sourcePath: "posts/a.mdx", raw: "---\ntitle: A\n---\n" }]],
    ["a broken reference", [page("a", "", "parent: gone\n")], { references: "files" }],
  ])("matches validateDocuments on %s", async (_name, files, options) => {
    const expected = await outcome(() => validateDocuments(files, collections, options));
    expect(await outcome(() => validateTree(files, collections, options))).toEqual(expected);
  });

  it("scans only the bodies with no cached result, and keeps each with its own document", async () => {
    const results = new Map<string, MdxScanResult>();
    const sets: string[] = [];
    const mdxScanCache: MdxScanCache = {
      get: (body) => results.get(body),
      set(body, result) {
        sets.push(body);
        results.set(body, result);
      },
    };
    const known = validateDocuments([page("a", "Known <A />.")], collections)[0]?.body ?? "";
    results.set(known, scanMdx(known));
    const files = [page("a", "Known <A />."), page("b", "New {1}."), page("c", "Plain.")];
    await expect(validateTree(files, collections, { mdxScanCache })).rejects.toThrow("pages/b.mdx");
    expect(sets).toHaveLength(1);
    expect(sets[0]).toContain("New {1}.");
  });
});
