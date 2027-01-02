/**
 * Server library + the React embed surface (`@usegraft/studio/panels`).
 *
 * A config file rather than CLI flags because the externals need regexes:
 * the UI imports deep subpaths (`@base-ui-components/react/menu`), which an
 * exact-name `--external` does not match — so they were being inlined and the
 * embed bundle carried a copy of CodeMirror and the icon set.
 *
 * Everything listed here is an optional peer: a host embedding a panel brings
 * its own React and UI libraries, exactly as it already did for React.
 */
import { defineConfig, type Options } from "tsup";

const shared = {
  format: ["esm"],
  dts: true,
  /**
   * Cleaning is handled by scripts/clean-lib.mjs, which removes only the
   * top-level files in dist/. Both `clean: true` and its glob form reach into
   * `dist/ui` — the Vite bundle that lives in the same directory — and wiping
   * it left the Studio serving a 500 until the UI was rebuilt.
   */
  clean: false,
  external: [
    "react",
    "react-dom",
    /^react\//,
    /^react-dom\//,
    /^@base-ui-components\//,
    /^lucide-react/,
    /^@codemirror\//,
    /^@lezer\//,
  ],
} satisfies Options;

export default defineConfig([
  // The server library: readable, because its stack traces end up in logs.
  { ...shared, entry: ["src/index.ts"] },
  // The panels carry the Markdown editor inside them, so they are minified.
  { ...shared, entry: ["src/panels-entry.ts"], minify: true },
]);
