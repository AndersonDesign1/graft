/**
 * Reads `@usegraft/tokens/tokens.css` at build time for the /design page, so
 * the page lists exactly the tokens the product ships and cannot drift from
 * them. Each token keeps its layer (palette, semantic, alias) and the note
 * written beside it in the file.
 */
import tokensCss from "@usegraft/tokens/tokens.css?raw";

export type TokenLayer = "palette" | "semantic" | "aliases";

export interface Token {
  name: string;
  value: string;
  note: string;
  layer: TokenLayer;
}

const LAYER_MARK = /=+\s*(\d)\.\s*(palette|semantic|aliases)\s*=+/;
const DECLARATION = /^\s*(--[a-z0-9-]+):\s*([^;]+);\s*(?:\/\*\s*(.*?)\s*\*\/)?/;

/** Every custom property declared in the first `:root` block, in file order. */
export function readTokens(css: string = tokensCss): Token[] {
  const root = css.slice(css.indexOf(":root {"), css.indexOf("\n}", css.indexOf(":root {")));
  const tokens: Token[] = [];
  let layer: TokenLayer = "palette";
  // A value can run over several lines: gather a declaration until its ";".
  let pending = "";
  for (const line of root.split("\n")) {
    const mark = LAYER_MARK.exec(line);
    // SAFETY: LAYER_MARK only matches the three layer names.
    if (mark) layer = mark[2] as TokenLayer;
    if (!pending && !/^\s*--[a-z0-9-]+:/.test(line)) continue;
    pending = pending ? `${pending} ${line.trim()}` : line;
    if (!line.includes(";")) continue;
    const found = DECLARATION.exec(pending.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")"));
    pending = "";
    if (found)
      tokens.push({ name: found[1]!, value: found[2]!.trim(), note: found[3] ?? "", layer });
  }
  return tokens;
}

/** The tokens whose names start with one of `prefixes`, in file order. */
export function tokensNamed(tokens: Token[], ...prefixes: string[]): Token[] {
  return tokens.filter((token) => prefixes.some((prefix) => token.name.startsWith(prefix)));
}

/** A value as each scheme reads it. */
export interface SchemeValues {
  light: string;
  dark: string;
}

/** The light and dark halves of a `light-dark(a, b)` value, or the value twice. */
export function schemeValues(value: string): SchemeValues {
  const match = /^light-dark\((.*)\)$/.exec(value);
  if (!match) return { light: value, dark: value };
  let depth = 0;
  const inner = match[1]!;
  for (let i = 0; i < inner.length; i++) {
    const char = inner[i];
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) {
      return { light: inner.slice(0, i).trim(), dark: inner.slice(i + 1).trim() };
    }
  }
  return { light: value, dark: value };
}
