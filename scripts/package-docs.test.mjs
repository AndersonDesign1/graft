import { test } from "node:test";
import assert from "node:assert/strict";
import { brokenLinks, docsFor, problems } from "./package-docs.mjs";

const files = (pages) => new Map(Object.entries(pages));

test("finds a link to a page its own package lacks", () => {
  const all = files({ cli: { "index.md": "[a](./a.md) [b](./b.md#part)", "a.md": "" } });
  assert.deepEqual(brokenLinks(all), [
    "packages/cli/docs/index.md links to ./b.md, which nothing ships.",
  ]);
});

test("finds a link to a page another package lacks, or to a package with no docs", () => {
  const all = files({
    cli: { "schema.md": "" },
    core: {
      "index.md":
        "[ok](../../cli/docs/schema.md) [typo](../../cli/docs/schemma.md) [gone](../../tokens/docs/x.md)",
    },
  });
  assert.deepEqual(brokenLinks(all), [
    "packages/core/docs/index.md links to ../../cli/docs/schemma.md, which nothing ships.",
    "packages/core/docs/index.md links to ../../tokens/docs/x.md, which nothing ships.",
  ]);
});

test("ignores links shown in code", () => {
  const all = files({ cli: { "a.md": "```md\n[x](./missing.md)\n```\n" } });
  assert.deepEqual(brokenLinks(all), []);
});

test("links a framework's guide and the shared pages to each other's packages", () => {
  const next = docsFor("sdk-next");
  assert.deepEqual(Object.keys(next), ["index.md", "next.md"]);
  assert.match(next["next.md"], /\]\(\.\.\/\.\.\/cli\/docs\/getting-started\.md\)/);
  assert.match(docsFor("cli")["index.md"], /\]\(\.\.\/\.\.\/sdk-next\/docs\/next\.md\)/);
  // Nothing in a package points at a path only the website has.
  assert.doesNotMatch(next["next.md"].replace(/```[\s\S]*?```/g, ""), /\]\(\/docs\//);
});

test("gives any other package an index alone, so no page ships twice", () => {
  const core = docsFor("core");
  assert.deepEqual(Object.keys(core), ["index.md"]);
  assert.match(core["index.md"], /\]\(\.\.\/\.\.\/cli\/docs\/schema\.md\)/);
});

test("every published package has its place in the plan", () => {
  assert.deepEqual(problems(), []);
});
