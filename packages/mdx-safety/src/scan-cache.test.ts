import { describe, expect, it } from "vitest";
import {
  findExecutableMdx,
  isPlainMarkdown,
  mdxScanPackages,
  mdxScanVersion,
  readScanVersion,
  scanMdx,
  scanVersionHolds,
  scanVersionOf,
  type MdxScanCache,
  type MdxScanResult,
} from "./index";

function memoryCache(): MdxScanCache & { gets: string[]; sets: string[] } {
  const results = new Map<string, MdxScanResult>();
  const gets: string[] = [];
  const sets: string[] = [];
  return {
    gets,
    sets,
    get(body) {
      gets.push(body);
      return results.get(body);
    },
    set(body, result) {
      sets.push(body);
      results.set(body, result);
    },
  };
}

describe("scanMdx", () => {
  it("scans once, then answers from the cache", () => {
    const cache = memoryCache();
    expect(scanMdx("Plain prose.", cache)).toEqual([]);
    expect(scanMdx("Plain prose.", cache)).toEqual([]);
    expect(cache.sets).toEqual(["Plain prose."]);
    expect(cache.gets).toEqual(["Plain prose.", "Plain prose."]);
  });

  it("caches a refusal as a refusal", () => {
    const cache = memoryCache();
    const first = scanMdx("Run {process.exit(1)} now.", cache);
    expect(scanMdx("Run {process.exit(1)} now.", cache)).toEqual(first);
    expect(first).toEqual([{ kind: "expression", line: 1, snippet: "process.exit(1)" }]);
  });

  it("records a body it cannot parse as uncheckable", () => {
    const result = scanMdx("<Open\n\nnever closed {");
    expect(result).toEqual({ uncheckable: "MDX could not be parsed for safety checking" });
  });

  it("scans without a cache", () => {
    expect(scanMdx("<script>alert(1)</script>")).toEqual([
      { kind: "scripting-element", line: 1, snippet: "<script>" },
    ]);
  });
});

describe("mdxScanVersion", () => {
  it("covers every package the scan runs, down the whole dependency tree", () => {
    const names = (mdxScanPackages() ?? []).map((id) => id.slice(0, id.lastIndexOf("@")));
    expect(names[0]).toBe("@usegraft/mdx-safety");
    expect(names).toEqual(
      expect.arrayContaining([
        "remark-parse",
        "remark-gfm",
        "remark-mdx",
        "micromark",
        "micromark-extension-gfm",
        "micromark-extension-mdxjs",
        // Nested a few levels down, and versioned on their own.
        "micromark-extension-mdx-expression",
        "micromark-extension-mdx-jsx",
        "micromark-extension-mdxjs-esm",
      ]),
    );
    expect(mdxScanVersion()).toBe(scanVersionOf(mdxScanPackages() ?? []));
  });

  it("changes when any package under the scanner changes version, in any order", () => {
    const packages = [
      "@usegraft/mdx-safety@1.0.0",
      "remark-mdx@3.1.1",
      "micromark-extension-mdx-jsx@3.0.2",
    ];
    const nestedBump = [...packages.slice(0, 2), "micromark-extension-mdx-jsx@3.0.3"];
    expect(scanVersionOf(nestedBump)).not.toBe(scanVersionOf(packages));
    expect(scanVersionOf([packages[0] ?? "", ...packages.slice(1).reverse()])).toBe(
      scanVersionOf(packages),
    );
  });
});

describe("scanVersionHolds", () => {
  it("is true until something the version was read from changes", () => {
    const read = readScanVersion();
    expect(read?.version).toBe(mdxScanVersion());
    if (!read) throw new Error("no version");
    expect(scanVersionHolds(read)).toBe(true);

    const [path = ""] = Object.keys(read.stamps).slice(-1);
    expect(scanVersionHolds({ ...read, stamps: { ...read.stamps, [path]: "1:1" } })).toBe(false);
  });

  it("is false for stamps nobody could have written", () => {
    const read = readScanVersion();
    if (!read) throw new Error("no version");
    const stamps = { ...read.stamps, "/a\u0000b": "1:1" };
    expect(scanVersionHolds({ ...read, stamps })).toBe(false);
  });

  it("is false for another copy of this package, or for stamps of nothing", () => {
    expect(scanVersionHolds({ version: "x", stamps: {} })).toBe(false);
  });
});

describe("isPlainMarkdown", () => {
  it.each([
    "Plain prose.",
    "This is important. We export it to an important place, and  import is a word.",
    "# Title\n\n- a list\n- with *emphasis*, `code` and a [link](https://example.com)",
    "| a | b |\n| - | - |\n| 1 | 2 |\n\nA note.[^1]\n\n[^1]: The note.",
    "~~~ts\nconst a = 1;\n~~~\n\n> quoted\n\nhttps://example.com and me@example.com",
    "An entity &#123;like this&#125; and &lt;script&gt; is text.",
    "",
  ])("is true only for what a scan finds nothing in: %j", (body) => {
    expect(isPlainMarkdown(body)).toBe(true);
    expect(findExecutableMdx(body)).toEqual([]);
  });

  it.each([
    "{process.exit(1)}",
    "<script>alert(1)</script>",
    "<Chart />",
    "import fs from 'node:fs'",
    "text\n\nexport const a = 1",
    "<Open\n\nnever closed {",
    "```js\nconst a = { b: 1 };\n```",
  ])("sends anything MDX might read as syntax to the scanner: %j", (body) => {
    expect(isPlainMarkdown(body)).toBe(false);
  });

  // The characters MDX and Markdown give a meaning to, in every order a seeded
  // generator puts them: with none of MDX's own, a scan never finds anything.
  it("agrees with the scanner on random Markdown", () => {
    const pieces = [
      "a",
      " ",
      "\n",
      "\n\n",
      "*",
      "_",
      "`",
      "~",
      "#",
      "- ",
      "> ",
      "|",
      "[",
      "]",
      "(",
      ")",
      "!",
      "&",
      ";",
      ":",
      "\\",
      "}",
      "$",
      "=",
      "---",
      "1. ",
      "\t",
      "import",
      "export",
      "import a",
      "\uFEFF",
      "\r",
      "port",
      "ex",
    ];
    let seed = 7;
    const next = (): number => (seed = (seed * 48271) % 2147483647);
    for (let round = 0; round < 400; round++) {
      const body = Array.from({ length: 40 }, () => pieces[next() % pieces.length]).join("");
      if (!isPlainMarkdown(body)) continue;
      expect(findExecutableMdx(body), JSON.stringify(body)).toEqual([]);
    }
  });
});
