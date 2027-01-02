import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { readTokens, schemeValues } from "./design-tokens";

const require = createRequire(import.meta.url);
const css = readFileSync(require.resolve("@usegraft/tokens/tokens.css"), "utf8");

describe("readTokens", () => {
  const tokens = readTokens(css);
  const byName = new Map(tokens.map((token) => [token.name, token]));

  it("keeps each token's layer", () => {
    expect(byName.get("--n-0")?.layer).toBe("palette");
    expect(byName.get("--background")?.layer).toBe("semantic");
    expect(byName.get("--paper")?.layer).toBe("aliases");
  });

  it("joins a value written over several lines", () => {
    expect(byName.get("--primary-hover")?.value).toMatch(/^light-dark\(/);
    expect(byName.get("--primary-hover")?.value).not.toContain("\n");
  });

  it("finds every token the stylesheet declares", () => {
    const declared = new Set(
      css
        .slice(0, css.indexOf("\n}"))
        .match(/^\s*--[a-z0-9-]+(?=:)/gm)
        ?.map((name) => name.trim()),
    );
    expect(new Set(tokens.map((token) => token.name))).toEqual(declared);
  });
});

describe("schemeValues", () => {
  it("splits light-dark() at its top-level comma", () => {
    expect(schemeValues("light-dark(rgb(1 2 3 / 0.1), var(--n-0))")).toEqual({
      light: "rgb(1 2 3 / 0.1)",
      dark: "var(--n-0)",
    });
  });

  it("gives a plain value to both schemes", () => {
    expect(schemeValues("var(--primary)")).toEqual({
      light: "var(--primary)",
      dark: "var(--primary)",
    });
  });
});
