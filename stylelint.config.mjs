/**
 * Stylelint, for the CSS itself: invalid values, deprecated properties,
 * selectors written twice and shorthands that wipe out a longhand above them.
 *
 * Tokens are checked by `pnpm check:design`, which knows DESIGN.md's rules
 * (colors from @usegraft/tokens, Studio spacing from the `--space-*` scale).
 * This file does not repeat them.
 *
 * Run: pnpm lint:css
 */
export default {
  extends: ["stylelint-config-recommended"],
  ignoreFiles: ["**/node_modules/**", "**/dist/**", "**/.astro/**", "**/.next/**"],
  rules: {
    // Compares unrelated selectors anywhere in a file. Studio and the docs
    // order rules by component, so it reported 108 pairs and no bugs.
    "no-descending-specificity": null,
    "declaration-property-value-no-unknown": true,
    "declaration-property-value-keyword-no-deprecated": true,
    "property-no-deprecated": true,
  },
  overrides: [
    {
      // The marketing pages change only after the person who owns them has
      // seen a preview (see the graft-landing skill), so their findings are
      // reported without failing the run.
      files: ["examples/docs-site/src/styles/marketing.css"],
      rules: {
        "no-duplicate-selectors": [true, { severity: "warning" }],
        "declaration-block-no-shorthand-property-overrides": [true, { severity: "warning" }],
      },
    },
  ],
};
