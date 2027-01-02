/**
 * Keep the woff2 file of each web font, and drop the older formats beside it.
 *
 * KaTeX and Fontsource list every font as woff2, then woff, and KaTeX as ttf
 * too. A browser takes the first it can read, and every browser that runs
 * Studio (it is built for ES2022) reads woff2, so the others were megabytes
 * in the package that nothing downloads.
 *
 * Both builds read it from postcss.config.mjs.
 */

/** A `src` value without its woff and ttf entries, when it also has a woff2. */
export function woff2Only(src) {
  if (!/\.woff2\b/.test(src)) return src;
  const kept = src
    .split(/,(?![^(]*\))/)
    .filter((entry) => !/\.(?:woff|ttf)(?![0-9a-z])/.test(entry));
  return kept.join(",").trim();
}

/** @type {import("postcss").Plugin} */
export const woff2OnlyPlugin = {
  postcssPlugin: "woff2-only",
  AtRule: {
    "font-face": (rule) => {
      rule.walkDecls("src", (decl) => {
        decl.value = woff2Only(decl.value);
      });
    },
  },
};
