/**
 * The project's owned component declarations.
 *
 * The contract that matters here is *where they come from*: the project, not
 * the registry. `graft add` copies a declaration in beside the component, and
 * from that moment the operator's copy is the only one that counts — which is
 * what makes it owned code rather than a plugin's opinion.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { EditorComponentSpec } from "@usegraft/core/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { createStudioHandler } from "./handler";

const roots: string[] = [];

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "graft-editor-"));
  roots.push(root);
  mkdirSync(join(root, "content"), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }
  return root;
}

function handlerFor(root: string) {
  return createStudioHandler({
    // The endpoint touches neither, and constructing a real Database would make
    // this an integration test for no added coverage.
    db: {} as never,
    collections: {},
    contentDir: join(root, "content"),
    projectRoot: root,
  });
}

const get = async (root: string): Promise<{ components: unknown[] }> => {
  const res = await handlerFor(root)(
    new Request("http://localhost/api/studio/v1/editor-components"),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { components: unknown[] };
};

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("GET /editor-components", () => {
  it("reads the project's declarations", async () => {
    const root = project({
      "graft/editor/Callout.json": JSON.stringify({
        component: "Callout",
        label: "Callout",
        titleProp: "label",
      }),
    });
    const body = await get(root);
    expect(body.components).toHaveLength(1);
    expect(body.components[0]).toMatchObject({ component: "Callout", titleProp: "label" });
  });

  it("is empty, not an error, for a project that has never run graft add", async () => {
    expect((await get(project({}))).components).toEqual([]);
  });

  it("skips a malformed declaration instead of failing the editor", async () => {
    // One bad file should cost one styled card, not every card.
    const root = project({
      "graft/editor/Good.json": JSON.stringify({ component: "Good" }),
      "graft/editor/Bad.json": "{ not json",
      "graft/editor/Wrong.json": JSON.stringify({ label: "no component field" }),
    });
    const body = await get(root);
    expect(body.components).toHaveLength(1);
    expect(body.components[0]).toMatchObject({ component: "Good" });
  });

  it("ignores non-JSON files in the directory", async () => {
    const root = project({
      "graft/editor/Callout.json": JSON.stringify({ component: "Callout" }),
      "graft/editor/README.md": "# notes",
    });
    expect((await get(root)).components).toHaveLength(1);
  });

  it("refuses a tone the theme does not define", async () => {
    // The closed tone set is the reason a third-party declaration cannot
    // introduce a colour; if this ever parses, that guarantee is gone.
    const parsed = EditorComponentSpec.safeParse({
      component: "X",
      tone: { prop: "type", map: { danger: "hotpink" } },
    });
    expect(parsed.success).toBe(false);
  });

  it("serves a block's help words, and parses a declaration written before them", async () => {
    const root = project({
      "graft/editor/Callout.json": JSON.stringify({
        component: "Callout",
        snippet: "<Callout>\nText.\n</Callout>",
        about: "A box that sets one point apart.",
        useFor: "A warning.",
        howTo: ["Type the point."],
      }),
      "graft/editor/Older.json": JSON.stringify({ component: "Older", snippet: "<Older />" }),
    });
    expect((await get(root)).components).toEqual([
      expect.objectContaining({
        component: "Callout",
        about: "A box that sets one point apart.",
        useFor: "A warning.",
        howTo: ["Type the point."],
      }),
      expect.objectContaining({ component: "Older", howTo: [] }),
    ]);
  });
});

/**
 * The declarations Graft ships, from the registry and the docs site. Their
 * help words are what an editor reads in the Add a block picker, so they keep
 * to its limits: at most four steps, short lines, no em dashes.
 */
describe("shipped editor declarations", () => {
  const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const registry = join(repo, "packages", "registry", "registry");
  const files = [
    ...readdirSync(registry).flatMap((item) => {
      const dir = join(registry, item, "editor");
      return existsSync(dir) ? readdirSync(dir).map((name) => join(dir, name)) : [];
    }),
    ...readdirSync(join(repo, "examples", "docs-site", "graft", "editor")).map((name) =>
      join(repo, "examples", "docs-site", "graft", "editor", name),
    ),
  ]
    .filter((file) => file.endsWith(".json"))
    .map((file) => relative(repo, file));

  it("finds them", () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it.each(files)("%s says what the block is, when to use it and how", (file) => {
    const spec = EditorComponentSpec.parse(JSON.parse(readFileSync(join(repo, file), "utf8")));
    expect(spec.about).toMatch(/^[A-Z].*\.$/);
    expect(spec.useFor).toMatch(/^[A-Z].*\.$/);
    expect(spec.howTo.length).toBeGreaterThan(0);
    expect(spec.howTo.length).toBeLessThanOrEqual(4);
    for (const line of [spec.about!, spec.useFor!, ...spec.howTo]) {
      expect(line.length).toBeLessThanOrEqual(90);
      expect(line).not.toContain("\u2014");
    }
  });
});

describe("the declarations the repository ships", () => {
  // A declaration that fails the schema is skipped without a word, so the
  // block loses its card and its settings bar. Check every shipped copy.
  const repo = fileURLToPath(new URL("../../../", import.meta.url));
  const dirs = [
    ...readdirSync(join(repo, "packages/registry/registry")).map((item) =>
      join(repo, "packages/registry/registry", item, "editor"),
    ),
    ...readdirSync(join(repo, "examples")).map((example) =>
      join(repo, "examples", example, "graft/editor"),
    ),
  ];
  const files = dirs.flatMap((dir) => {
    try {
      return readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => join(dir, name));
    } catch {
      return [];
    }
  });

  it("finds them", () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });

  it.each(files)("%s parses", (file) => {
    const parsed = EditorComponentSpec.safeParse(JSON.parse(readFileSync(file, "utf8")));
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
});
