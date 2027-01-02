import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyPlan, planAdd } from "./add";
import { listItemNames, loadItem, resolveItems } from "./registry";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graft-reg-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("bundled registry", () => {
  it("lists the bundled items", () => {
    expect(listItemNames()).toEqual([
      "button",
      "callout",
      "comments",
      "commerce",
      "faq",
      "hero",
      "picture",
      "scoped-access",
      "seo",
    ]);
  });

  it("loads + validates the comments manifest", () => {
    const item = loadItem("comments");
    expect(item.type).toBe("bundle");
    expect(item.registryDependencies).toEqual(["scoped-access"]);
    expect(item.files.map((f) => f.target)).toEqual([
      "graft/comments.collections.ts",
      "graft/comments.ts",
    ]);
  });

  it("throws REGISTRY_ITEM_NOT_FOUND for an unknown item, listing what's available", () => {
    expect(() => loadItem("nope")).toThrow(
      expect.objectContaining({
        code: "REGISTRY_ITEM_NOT_FOUND",
        details: {
          name: "nope",
          available: [
            "button",
            "callout",
            "comments",
            "commerce",
            "faq",
            "hero",
            "picture",
            "scoped-access",
            "seo",
          ],
        },
      }),
    );
  });
});

describe("resolveItems", () => {
  it("pulls registryDependencies in, dependency-first and deduped", () => {
    const items = resolveItems(["comments"]);
    expect(items.map((i) => i.name)).toEqual(["scoped-access", "comments"]);
  });

  it("passes the version gate for a '*' item, and still resolves it", () => {
    // Was a bare `.not.toThrow()`, which said nothing about what came back —
    // a resolveItems that silently returned [] would have passed it.
    const items = resolveItems(["comments"], { coreVersion: "0.0.0" });
    expect(items.map((i) => i.name)).toEqual(["scoped-access", "comments"]);
  });

  it("refuses an item whose graftVersion excludes the installed core", () => {
    // Every bundled item declares "*", so the gate can only be exercised
    // against a fixture. `satisfies()` has its own tests; what is proven here
    // is that resolveItems actually consults it — the wiring, not the predicate.
    const root = mkdtempSync(join(tmpdir(), "graft-reg-fixture-"));
    try {
      mkdirSync(join(root, "needs-newer", "graft"), { recursive: true });
      writeFileSync(
        join(root, "needs-newer", "registry.item.json"),
        JSON.stringify({
          name: "needs-newer",
          type: "access",
          description: "Fixture: requires a core newer than the one installed.",
          graftVersion: ">=9.0.0",
          dependencies: {},
          registryDependencies: [],
          files: [{ source: "graft/x.ts", target: "graft/x.ts", role: "module" }],
        }),
      );
      writeFileSync(join(root, "needs-newer", "graft", "x.ts"), "export const x = 1;");

      expect(() => resolveItems(["needs-newer"], { root, coreVersion: "0.2.0" })).toThrowError(
        /needs @usegraft\/core >=9\.0\.0/,
      );

      // And the same item resolves once the installed version satisfies it,
      // so the test above is failing for the reason it claims.
      expect(
        resolveItems(["needs-newer"], { root, coreVersion: "9.1.0" }).map((i) => i.name),
      ).toEqual(["needs-newer"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("planAdd / applyPlan", () => {
  it("adds comments (+ its dep), writes the modules, regenerates the barrel, appends llms", () => {
    const plan = planAdd(["comments"], { targetDir: dir });
    expect(plan.items.map((i) => i.name)).toEqual(["scoped-access", "comments"]);
    // relPath is the manifest target verbatim — POSIX separators on every OS.
    expect(plan.files.map((f) => f.relPath).sort()).toEqual([
      "graft/comments.collections.ts",
      "graft/comments.ts",
      "graft/scoped-access.ts",
    ]);
    // Every import is in @usegraft/core, which a project with a schema has.
    expect(plan.npmDependencies).toEqual({});
    expect(plan.conflicts).toEqual([]);
    expect(plan.mdxMap).toBeNull();

    const result = applyPlan(plan);
    expect(result.written).toHaveLength(3);
    expect(existsSync(join(dir, "graft", "comments.ts"))).toBe(true);
    expect(existsSync(join(dir, "graft", "scoped-access.ts"))).toBe(true);

    const barrel = readFileSync(join(dir, "graft", "index.ts"), "utf8");
    expect(barrel).toContain('import * as comments from "./comments";');
    expect(barrel).toContain('import * as scopedAccess from "./scoped-access";');
    expect(barrel).toContain("mergePrimitives([comments, commentsCollections, scopedAccess])");

    // The browser barrel lists only the collections module: no function code.
    const browser = readFileSync(join(dir, "graft", "index.collections.ts"), "utf8");
    expect(browser).toContain(
      "export const { collections } = mergePrimitives([commentsCollections]);",
    );
    expect(browser).not.toContain('from "./comments"');
    expect(browser).not.toContain("scoped-access");

    // The collection is defined once, in a file that holds no function.
    const collections = readFileSync(join(dir, "graft", "comments.collections.ts"), "utf8");
    expect(collections).toContain("defineCollection(");
    expect(collections).not.toContain("defineFunction");
    expect(readFileSync(join(dir, "graft", "comments.ts"), "utf8")).not.toContain(
      "defineCollection(",
    );

    const llms = readFileSync(join(dir, "llms.txt"), "utf8");
    expect(llms).toContain("## comments (primitive)");
    expect(llms).toContain("## scoped-access (primitive)");
  });

  it("adds callout, writes the component, and regenerates the MDX map", () => {
    const plan = planAdd(["callout"], { targetDir: dir });
    expect(plan.items.map((i) => i.name)).toEqual(["callout"]);
    // The editor declaration ships with the component, not instead of it: the
    // Studio reads how a Callout presents from the project, so `graft add` has
    // to leave that file behind too or the card falls back to the generic one.
    expect(plan.files.map((f) => f.relPath)).toEqual([
      "components/Callout.tsx",
      "graft/editor/Callout.json",
    ]);
    expect(plan.mdxMap?.relPath.replace(/\\/g, "/")).toBe("components/mdx-components.ts");
    expect(plan.mdxMap?.content).toContain('import { Callout } from "./Callout"');

    const result = applyPlan(plan);
    expect(result.mdxMapPath?.replace(/\\/g, "/")).toBe("components/mdx-components.ts");
    expect(existsSync(join(dir, "components", "Callout.tsx"))).toBe(true);
    const map = readFileSync(join(dir, "components", "mdx-components.ts"), "utf8");
    expect(map).toContain("Callout");

    // Owned, so it is a plain file in the project — editable, and the only copy
    // that counts from here on.
    const spec = JSON.parse(
      readFileSync(join(dir, "graft", "editor", "Callout.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(spec).toMatchObject({ component: "Callout", titleProp: "title" });
    // An editor declaration is not a graft/ module, so it must not reach the barrel.
    expect(plan.barrel?.content ?? "").not.toContain("editor/Callout");
  });

  it("adds hero, picture and button with their declarations, and maps all three", () => {
    const plan = planAdd(["hero", "picture", "button"], { targetDir: dir });
    expect(plan.items.map((i) => i.name)).toEqual(["hero", "picture", "button"]);
    expect(plan.files.map((f) => f.relPath)).toEqual([
      "components/Hero.tsx",
      "graft/editor/Hero.json",
      "components/Picture.tsx",
      "graft/editor/Picture.json",
      "components/Button.tsx",
      "graft/editor/Button.json",
    ]);
    expect(plan.npmDependencies).toEqual({});
    // A declaration is not a graft/ module, so the barrel stays without one.
    expect(plan.barrel.content).not.toContain("editor/");

    applyPlan(plan);
    const map = readFileSync(join(dir, "components", "mdx-components.ts"), "utf8");
    expect(map).toContain('import { Button } from "./Button";');
    expect(map).toContain('import { Hero } from "./Hero";');
    expect(map).toContain('import { Picture } from "./Picture";');

    // The project gets the declarations Studio reads, byte for byte.
    for (const name of ["Hero", "Picture", "Button"]) {
      const item = name.toLowerCase();
      expect(readFileSync(join(dir, "graft", "editor", `${name}.json`), "utf8"), name).toBe(
        readFileSync(join(loadItem(item).dir, "editor", `${name}.json`), "utf8"),
      );
    }
    expect(
      JSON.parse(readFileSync(join(dir, "graft", "editor", "Hero.json"), "utf8")),
    ).toMatchObject({ component: "Hero", titleProp: "title", linkProp: "link" });

    const llms = readFileSync(join(dir, "llms.txt"), "utf8");
    expect(llms).toContain("## hero (primitive)");
    expect(llms).toContain("## picture (primitive)");
    expect(llms).toContain("## button (primitive)");
  });

  it("refuses to overwrite a DIFFERING file unless --overwrite, then replaces it", () => {
    mkdirSync(join(dir, "graft"), { recursive: true });
    writeFileSync(join(dir, "graft", "comments.ts"), "// my own version\n", "utf8");

    const plan = planAdd(["comments"], { targetDir: dir });
    expect(plan.conflicts).toContain("graft/comments.ts");
    expect(() => applyPlan(plan)).toThrow(
      expect.objectContaining({ code: "REGISTRY_FILE_EXISTS" }),
    );

    applyPlan(plan, { overwrite: true });
    expect(readFileSync(join(dir, "graft", "comments.ts"), "utf8")).toContain("defineFunction");
  });

  it("re-adding is a no-op on identical files (shared deps don't false-conflict)", () => {
    applyPlan(planAdd(["scoped-access"], { targetDir: dir }));
    expect(readFileSync(join(dir, "graft", "index.ts"), "utf8")).toContain(
      "mergePrimitives([scopedAccess])",
    );

    // comments brings scoped-access again — its file is already there, identical.
    const plan = planAdd(["comments"], { targetDir: dir });
    expect(plan.conflicts).toEqual([]);
    const result = applyPlan(plan);
    expect(result.skipped).toContain("graft/scoped-access.ts");
    expect(result.written).toContain("graft/comments.ts");

    const barrel = readFileSync(join(dir, "graft", "index.ts"), "utf8");
    expect(barrel).toContain("mergePrimitives([comments, commentsCollections, scopedAccess])");

    // llms didn't duplicate the scoped-access section.
    const llms = readFileSync(join(dir, "llms.txt"), "utf8");
    expect(llms.match(/## scoped-access \(primitive\)/g)).toHaveLength(1);
  });
});
