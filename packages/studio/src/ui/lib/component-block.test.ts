/**
 * A component block is edited by splicing its source, never by rebuilding it.
 * These tests hold that line against every MDX file in the repo: cutting a
 * page into blocks and joining it again gives the same bytes, a block saved
 * without changes is the same bytes, and an edit that is undone gives the
 * original file back.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  childSegments,
  propValue,
  readBlock,
  splitSegments,
  withChildren,
  writeBlock,
} from "./component-block";

const repo = fileURLToPath(new URL("../../../../../", import.meta.url));

function mdxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...mdxFiles(path));
    else if (name.endsWith(".mdx")) out.push(path);
  }
  return out;
}

const files = [
  ...mdxFiles(join(repo, "examples")),
  ...mdxFiles(join(repo, "packages/mcp/registry")),
];
const pages = files.map((path) => ({ path, text: readFileSync(path, "utf8") }));
const callouts = pages.flatMap((p) =>
  splitSegments(p.text)
    .filter((s) => s.name === "Callout")
    .map((s) => s.source),
);

describe("splitSegments", () => {
  it("finds the repo's pages and their callouts", () => {
    expect(pages.length).toBeGreaterThan(20);
    expect(callouts.length).toBeGreaterThan(10);
  });

  it("gives back every page byte for byte when joined", () => {
    for (const { path, text } of pages) {
      expect(
        splitSegments(text)
          .map((s) => s.source)
          .join(""),
        path,
      ).toBe(text);
    }
  });

  it("leaves a tag inside fenced code alone", () => {
    const body = "Before.\n\n```mdx\n<Callout>\nnot a block\n</Callout>\n```\n\nAfter.\n";
    expect(splitSegments(body)).toEqual([{ kind: "markdown", source: body }]);
  });

  it("keeps a block that never closes as markdown", () => {
    const body = '<Callout label="Open">\nNo end tag.\n';
    expect(splitSegments(body)).toEqual([{ kind: "markdown", source: body }]);
  });

  it("matches a dotted name only as written", () => {
    // An unescaped dot in the pattern would count <AxB> as another <A.B>.
    const body = "<A.B>\n<AxB>\ninner\n</AxB>\n</A.B>\nafter\n";
    expect(splitSegments(body).map((s) => s.source)).toEqual([
      "<A.B>\n<AxB>\ninner\n</AxB>\n</A.B>\n",
      "after\n",
    ]);
  });

  it("ends a block at its own closing tag when the same name nests", () => {
    const body = "<Box>\n<Box>\ninner\n</Box>\n</Box>\nafter\n";
    const [block, rest] = splitSegments(body);
    expect(block).toEqual({
      kind: "component",
      name: "Box",
      source: "<Box>\n<Box>\ninner\n</Box>\n</Box>\n",
    });
    expect(rest?.source).toBe("after\n");
  });
});

describe("writeBlock on every callout in the repo", () => {
  it("reads each one", () => {
    for (const source of callouts) expect(readBlock(source), source).not.toBeNull();
  });

  it("saves the same bytes when nothing changed", () => {
    for (const source of callouts) {
      const block = readBlock(source)!;
      const props = Object.fromEntries(
        block.props.filter((p) => p.kind === "string").map((p) => [p.name, p.value]),
      );
      expect(writeBlock(source, {}), source).toBe(source);
      expect(writeBlock(source, { props, body: block.body }), source).toBe(source);
    }
  });

  it("gives the original back after an edit is undone", () => {
    for (const source of callouts) {
      const block = readBlock(source)!;
      const type = propValue(block, "type");
      const other = type === "danger" ? "note" : "danger";
      const changed = writeBlock(source, { props: { type: other } })!;
      expect(changed).not.toBe(source);
      const back = writeBlock(changed, { props: { type: type ?? null } });
      expect(back, source).toBe(source);
    }
  });

  it("changes only the one line a prop is on", () => {
    for (const source of callouts) {
      const changed = writeBlock(source, { props: { label: "A new label" } })!;
      const before = source.split("\n");
      const after = changed.split("\n");
      expect(after.length).toBe(before.length);
      expect(after.filter((line, i) => line !== before[i]).length).toBe(1);
    }
  });
});

describe("writeBlock", () => {
  const open = '<Callout label="Run a dry run first" type="danger">';
  const callout = `${open}\n\nIt cannot be undone.\n\n</Callout>\n`;

  it("replaces a value inside its own quotes", () => {
    expect(writeBlock(callout, { props: { type: "warning" } })).toBe(
      callout.replace('type="danger"', 'type="warning"'),
    );
  });

  it("adds a prop after the last one and removes one with its space", () => {
    const bare = "<Callout>\nText.\n</Callout>\n";
    const added = writeBlock(bare, { props: { type: "note" } })!;
    expect(added).toBe('<Callout type="note">\nText.\n</Callout>\n');
    expect(writeBlock(added, { props: { type: null } })).toBe(bare);
  });

  it("keeps the blank lines around a body it replaces", () => {
    expect(writeBlock(callout, { body: "Check the list first." })).toBe(
      `${open}\n\nCheck the list first.\n\n</Callout>\n`,
    );
  });

  it("switches quote marks only when the value needs it", () => {
    expect(writeBlock(callout, { props: { label: 'Say "yes" first' } })).toBe(
      `<Callout label='Say "yes" first' type="danger">\n\nIt cannot be undone.\n\n</Callout>\n`,
    );
  });

  it("reads spaces around = and splices only the value", () => {
    const source = '<Callout type = "warning" title =\n  "Heads up">\nText.\n</Callout>\n';
    const block = readBlock(source)!;
    expect(block.props.map((p) => [p.name, p.value, p.kind])).toEqual([
      ["type", "warning", "string"],
      ["title", "Heads up", "string"],
    ]);
    expect(writeBlock(source, { props: { type: "danger", title: "Careful" } })).toBe(
      '<Callout type = "danger" title =\n  "Careful">\nText.\n</Callout>\n',
    );
    expect(writeBlock(source, { props: { type: null } })).toBe(
      '<Callout title =\n  "Heads up">\nText.\n</Callout>\n',
    );
  });

  it("keeps a bare flag that a later prop follows", () => {
    const source = '<Callout open type="note">\nText.\n</Callout>\n';
    expect(readBlock(source)!.props.map((p) => [p.name, p.kind])).toEqual([
      ["open", "flag"],
      ["type", "string"],
    ]);
    expect(writeBlock(source, { props: { open: null } })).toBe(
      '<Callout type="note">\nText.\n</Callout>\n',
    );
  });

  it("edits a block with whitespace before its tag and keeps that whitespace", () => {
    const source = '\n  <Callout type="note">\nText.\n</Callout>\n';
    expect(readBlock(source)?.body).toBe("Text.");
    expect(writeBlock(source, { props: { type: "danger" } })).toBe(
      '\n  <Callout type="danger">\nText.\n</Callout>\n',
    );
    expect(writeBlock("\n  <Callout>\nText.\n</Callout>\n", { props: { type: "note" } })).toBe(
      '\n  <Callout type="note">\nText.\n</Callout>\n',
    );
  });

  it("reads a closing tag with space before its >", () => {
    const source = '<Callout type="note">\nText.\n</Callout >\n';
    expect(readBlock(source)?.body).toBe("Text.");
    expect(writeBlock(source, { body: "New text." })).toBe(
      '<Callout type="note">\nNew text.\n</Callout >\n',
    );
    expect(splitSegments(`${source}after\n`).map((s) => s.kind)).toEqual(["component", "markdown"]);
  });

  it("steps over an escaped quote inside an expression prop", () => {
    const source = '<Callout meta={"a\\" }"} type="warning">\nText.\n</Callout>\n';
    expect(readBlock(source)?.props.map((p) => p.name)).toEqual(["meta", "type"]);
    expect(writeBlock(source, { props: { type: "tip" } })).toBe(
      '<Callout meta={"a\\" }"} type="tip">\nText.\n</Callout>\n',
    );
  });

  it("refuses to overwrite an expression", () => {
    const source = "<Callout open={true}>\nx\n</Callout>\n";
    expect(writeBlock(source, { props: { open: "false" } })).toBeNull();
  });
});

describe("childSegments", () => {
  it("edits one step and leaves the others' bytes alone", () => {
    const steps = [
      "<Steps>",
      "",
      '<Step title="Install">',
      "",
      "Run the installer.",
      "",
      "</Step>",
      "",
      '<Step title="Compile">',
      "",
      "Run compile.",
      "",
      "</Step>",
      "",
      "</Steps>",
      "",
    ].join("\n");
    const block = readBlock(steps)!;
    const children = childSegments(block);
    const second = children.findIndex((c) => c.name === "Step" && c.source.includes("Compile"));
    children[second] = {
      ...children[second]!,
      source: writeBlock(children[second]!.source, { props: { title: "Build" } })!,
    };
    expect(withChildren(block, children)).toBe(steps.replace('title="Compile"', 'title="Build"'));
    expect(withChildren(block, childSegments(block))).toBe(steps);
  });
});
