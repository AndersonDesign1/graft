import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyPlan, planAdd } from "@usegraft/registry";
import { createJiti } from "jiti";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config";
import { scaffoldFiles } from "./scaffold";

// Inside the package so the scaffolded project resolves @usegraft/core through
// this package's node_modules, as a real project resolves it through its own.
const SCRATCH = resolve(dirname(fileURLToPath(import.meta.url)), "../../.test-tmp");

let dir: string;
beforeEach(() => {
  mkdirSync(SCRATCH, { recursive: true });
  dir = mkdtempSync(join(SCRATCH, "browser-collections-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function scaffoldNuxt(postgres = false): void {
  const files = scaffoldFiles({
    name: "site",
    template: "blog",
    framework: "nuxt",
    source: postgres ? "database" : "git",
    index: postgres ? "postgres" : "static",
    graftVersion: "1.0.0",
  });
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body, "utf8");
  }
}

/** Every project file `entry` reaches by relative import, itself included. */
function importGraph(entry: string): string[] {
  const seen = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/from "(\.[^"]+)"/g)) {
      const target = resolve(dirname(file), match[1] ?? "");
      visit(existsSync(`${target}.ts`) ? `${target}.ts` : join(target, "index.ts"));
    }
  };
  visit(entry);
  return [...seen];
}

describe("the Nuxt site after `graft add`", () => {
  it("gives the browser the primitives' collections and no function code", async () => {
    scaffoldNuxt();
    applyPlan(planAdd(["comments", "commerce"], { targetDir: dir }));

    const browserEntry = join(dir, "graft.collections.ts");
    const { collections } = (await createJiti(browserEntry, { moduleCache: false }).import(
      browserEntry,
    )) as { collections: Record<string, unknown> };
    expect(Object.keys(collections).sort()).toEqual([
      "comments",
      "orders",
      "pages",
      "posts",
      "products",
    ]);

    const graph = importGraph(browserEntry).map((file) => file.slice(dir.length + 1));
    expect(graph.sort()).toEqual([
      "graft.collections.ts",
      "graft/comments.collections.ts",
      "graft/commerce.collections.ts",
      "graft/index.collections.ts",
    ]);
    for (const file of graph) {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source, file).not.toContain("defineFunction");
      expect(source, file).not.toContain("handler");
      expect(source, file).not.toMatch(/from "@usegraft\/(auth|contracts)"/);
    }
  });

  it("merges every collection into the server config exactly once, with the functions", async () => {
    // Functions need the Postgres index.
    scaffoldNuxt(true);
    applyPlan(planAdd(["comments"], { targetDir: dir }));

    const config = await loadConfig(join(dir, "graft.config.ts"));
    expect(Object.keys(config.collections).sort()).toEqual(["comments", "pages", "posts"]);
    expect(Object.keys(config.functions ?? {}).sort()).toEqual([
      "deleteComment",
      "listComments",
      "moderateComment",
      "postComment",
    ]);
  });
});
