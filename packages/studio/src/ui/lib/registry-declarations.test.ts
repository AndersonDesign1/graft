/**
 * Every editor declaration the registry ships, read the way Studio reads it.
 *
 * `graft add` copies these JSON files into a project and Studio parses them
 * with `EditorComponentSpec`. A declaration that fails to parse is skipped,
 * so the block quietly loses its settings bar. A snippet that does not read
 * as one block is inserted as loose source. Both failures are silent in
 * Studio, which is why they are checked here, against the files themselves.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EditorComponentSpec } from "@usegraft/core/contracts";
import { describe, expect, it } from "vitest";
import { propValue, readBlock, splitSegments } from "./component-block";

const registry = fileURLToPath(new URL("../../../../registry/registry/", import.meta.url));

const declarations = readdirSync(registry).flatMap((item) => {
  const dir = join(registry, item, "editor");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => ({
      file: `${item}/editor/${name}`,
      raw: JSON.parse(readFileSync(join(dir, name), "utf8")),
    }));
});

const specs = declarations.map(({ file, raw }) => ({ file, spec: EditorComponentSpec.parse(raw) }));

describe("registry editor declarations", () => {
  it("finds every block that ships one", () => {
    expect(declarations.map((d) => d.file).sort()).toEqual([
      "button/editor/Button.json",
      "callout/editor/Callout.json",
      "faq/editor/Faq.json",
      "hero/editor/Hero.json",
      "picture/editor/Picture.json",
    ]);
  });

  it("parses each one as Studio does", () => {
    for (const { file, raw } of declarations) {
      const parsed = EditorComponentSpec.safeParse(raw);
      expect(parsed.error?.issues ?? [], file).toEqual([]);
    }
  });

  it("names the settings each new block offers, in the order the bar shows them", () => {
    const settings = Object.fromEntries(
      specs.map(({ spec }) => [spec.component, spec.settings.map((s) => `${s.kind}:${s.prop}`)]),
    );
    expect(settings).toMatchObject({
      Hero: ["px:size", "choice:align", "choice:background", "text:button", "link:link"],
      Picture: ["link:src", "text:alt", "px:width"],
      Button: ["link:link", "choice:variant", "choice:align"],
    });
  });

  it("gives each pixel setting the sizes the editor agreed", () => {
    const px = specs.flatMap(({ spec }) =>
      spec.settings.flatMap((s) =>
        s.kind === "px"
          ? [
              {
                at: `${spec.component}.${s.prop}`,
                min: s.min,
                max: s.max,
                step: s.step,
                presets: s.presets,
                default: s.default,
                full: s.full,
              },
            ]
          : [],
      ),
    );
    expect(px).toEqual([
      {
        at: "Hero.size",
        min: 20,
        max: 96,
        step: 2,
        presets: [28, 36, 44, 52, 64, 72],
        default: 52,
        full: undefined,
      },
      {
        at: "Picture.width",
        min: 160,
        max: 960,
        step: 20,
        presets: [320, 480, 640, 720, 800],
        default: 800,
        full: { value: "full", label: "Full width" },
      },
    ]);
  });

  it("keeps every default and preset inside its own setting", () => {
    // A preset the number box cannot reach, or a default that is not one of the
    // choices, shows the editor a value the bar then refuses to keep.
    for (const { file, spec } of specs) {
      for (const s of spec.settings) {
        if (s.kind === "choice" && s.default !== undefined) {
          expect(
            s.options.map((o) => o.value),
            `${file} ${s.prop}`,
          ).toContain(s.default);
        }
        if (s.kind === "px") {
          for (const size of [s.default, ...s.presets]) {
            expect(size >= s.min && size <= s.max, `${file} ${s.prop} ${size}`).toBe(true);
            expect((size - s.min) % s.step, `${file} ${s.prop} ${size} on step`).toBe(0);
          }
        }
      }
    }
  });
});

describe("registry snippets", () => {
  const withSnippet = specs.filter(({ spec }) => spec.snippet !== undefined);

  it("covers every block offered for insert", () => {
    expect(withSnippet.map(({ spec }) => spec.component).sort()).toEqual([
      "Button",
      "Callout",
      "Hero",
      "Picture",
    ]);
  });

  it("reads each snippet as exactly one block of its own component", () => {
    for (const { file, spec } of withSnippet) {
      const snippet = spec.snippet ?? "";
      const segments = splitSegments(snippet);
      expect(
        segments.map((s) => [s.kind, s.name]),
        file,
      ).toEqual([["component", spec.component]]);
      const block = readBlock(snippet);
      expect(block?.name, file).toBe(spec.component);
      // Markdown reads a tag as one block only when nothing shares its line.
      // `<Hero>Text</Hero>` on one line splits into three pieces of source.
      expect(snippet.split("\n")[0], `${file}: opening tag alone on its line`).toBe(
        snippet.slice(0, (block?.openEnd ?? -1) + 1),
      );
      // The rich editor splits a block at a blank line inside it, so the
      // inserted block would show as loose source instead of one card.
      expect(snippet, `${file}: no blank line inside the block`).not.toMatch(/\n\s*\n/);
    }
  });

  it("starts each snippet with values its own settings accept", () => {
    for (const { file, spec } of withSnippet) {
      const block = readBlock(spec.snippet ?? "");
      if (!block) throw new Error(`${file}: the snippet does not read as a block`);
      for (const s of spec.settings) {
        const value = propValue(block, s.prop);
        if (value === undefined) continue;
        if (s.kind === "choice") {
          expect(
            s.options.map((o) => o.value),
            `${file} ${s.prop}`,
          ).toContain(value);
        }
        if (s.kind === "px" && value !== s.full?.value) {
          const size = Number(value);
          expect(size >= s.min && size <= s.max, `${file} ${s.prop}="${value}"`).toBe(true);
        }
      }
    }
  });
});
