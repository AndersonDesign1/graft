import { describe, expect, it } from "vitest";
import { SITE_FRAMEWORKS, type Framework } from "../registry";
import { AGENT_RULES, newAgentFiles } from "../agents";
import { scaffoldFiles, type ScaffoldOptions } from "./scaffold";

const base: ScaffoldOptions = {
  name: "site",
  template: "blog",
  framework: "sveltekit",
  source: "git",
  index: "static",
  graftVersion: "1.0.0",
};

describe("the SvelteKit site", () => {
  it("reads the static index with no environment to declare", () => {
    const files = scaffoldFiles(base);
    expect(files["src/lib/server/graft.ts"]).toContain("openStaticIndex");
    expect(files["src/env.ts"]).toBeUndefined();
  });

  it("on Postgres, declares DATABASE_URL the way SvelteKit 3 reads it", () => {
    const files = scaffoldFiles({ ...base, source: "database", index: "postgres" });
    // SvelteKit 3 removed $env/static/private: variables come from src/env.ts.
    expect(files["src/lib/server/graft.ts"]).toContain('from "$app/env/private"');
    expect(files["src/lib/server/graft.ts"]).not.toContain("$env/");
    expect(files["src/env.ts"]).toContain("defineEnvVars");
    expect(files["src/env.ts"]).toContain("DATABASE_URL");
  });

  it("imports through #lib, since SvelteKit 3 has no $lib", () => {
    const sources = Object.entries(scaffoldFiles(base))
      .filter(([path]) => path.startsWith("src/"))
      .map(([, body]) => body)
      .join("\n");
    expect(sources).toContain("#lib/");
    expect(sources).not.toContain("$lib");
  });
});

describe("the dev script", () => {
  it("runs the site's dev server and Studio under graft dev, so content edits recompile", () => {
    for (const [framework, dev] of [
      ["next", "graft dev --studio -- next dev"],
      ["nuxt", "graft dev --studio -- nuxt dev"],
      ["sveltekit", "graft dev --studio -- vite dev --port 3000"],
      // Astro 7 moves astro dev to the background when an agent runs it, unless --ignore-lock.
      ["astro", "graft dev --studio -- astro dev --ignore-lock"],
      ["react-router", "graft dev --studio -- react-router dev --port 3000"],
      ["tanstack-start", "graft dev --studio -- vite dev --port 3000"],
    ] as const) {
      const files = scaffoldFiles({ ...base, framework });
      expect(JSON.parse(files["package.json"] ?? "{}").scripts.dev, framework).toBe(dev);
    }
  });
});

describe("AGENTS.md", () => {
  it("says files recompile as they are saved, and database content shows when published", () => {
    for (const { name: framework } of SITE_FRAMEWORKS) {
      const fromFiles = scaffoldFiles({ ...base, framework })["AGENTS.md"];
      expect(fromFiles, framework).toContain(
        "and Studio, the editor, at http://localhost:4983. Content recompiles as you save, in Studio or a file",
      );
      expect(fromFiles, framework).not.toContain("npx graft compile` after editing");
      const live = scaffoldFiles({ ...base, framework, source: "database", index: "postgres" })[
        "AGENTS.md"
      ];
      expect(live, framework).toContain("a publish in Studio shows on the next page load");
      expect(live, framework).not.toContain("recompiles");
    }
  });
});

describe("a new site's agent setup", () => {
  it("is there in every framework: the block, and the MCP server for each agent", () => {
    for (const framework of [...SITE_FRAMEWORKS.map((site) => site.name), "none"] as const) {
      const files = scaffoldFiles({ ...base, framework });
      expect(files["AGENTS.md"], framework).toContain(AGENT_RULES);
      expect(files, framework).toMatchObject(newAgentFiles());
      expect(JSON.parse(files["package.json"] ?? "{}").devDependencies, framework).toHaveProperty(
        "@usegraft/cli",
      );
    }
  });
});

describe("the Astro, React Router and TanStack Start sites", () => {
  it("read Postgres at DATABASE_URL, which graft dev loads from .env", () => {
    for (const [framework, reader] of [
      ["astro", "src/lib/graft.ts"],
      ["react-router", "app/lib/graft.server.ts"],
      ["tanstack-start", "src/lib/graft.server.ts"],
    ] as const) {
      const files = scaffoldFiles({ ...base, framework, source: "database", index: "postgres" });
      expect(files[reader], framework).toContain("process.env.DATABASE_URL");
      expect(files[reader], framework).not.toContain("openStaticIndex");
      expect(scaffoldFiles({ ...base, framework })[reader], framework).toContain("openStaticIndex");
    }
  });

  it("never let a TanStack Start route import the reader, since its loader runs in the browser too", () => {
    const files = scaffoldFiles({ ...base, framework: "tanstack-start" });
    const routes = Object.entries(files).filter(([path]) => path.startsWith("src/routes/"));
    expect(routes.length).toBeGreaterThan(0);
    for (const [path, body] of routes) {
      expect(body, path).not.toMatch(/graft\.server|content\.server/);
    }
    expect(files["src/lib/content.ts"]).toContain("createServerFn");
  });

  it("keep React Router's reads in .server.ts modules, which it refuses to bundle for the browser", () => {
    const files = scaffoldFiles({ ...base, framework: "react-router" });
    const readers = Object.entries(files)
      .filter(([, body]) => body.includes("graft.listContent") || body.includes("createGraft("))
      .map(([path]) => path);
    expect(readers.sort()).toEqual(["app/lib/content.server.ts", "app/lib/graft.server.ts"]);
  });
});

describe("the project's mdxTrust", () => {
  const readers = [
    ["next", "lib/graft.ts"],
    ["sveltekit", "src/lib/server/graft.ts"],
    ["react-router", "app/lib/graft.server.ts"],
    ["tanstack-start", "src/lib/graft.server.ts"],
  ] as const;

  it("is exported by graft.config.ts and passed to createGraft on either index", () => {
    for (const [framework, reader] of readers) {
      for (const options of [
        { ...base, framework },
        { ...base, framework, source: "database", index: "postgres" },
      ] as const) {
        const files = scaffoldFiles(options);
        expect(files["graft.config.ts"], framework).toContain(
          'export const mdxTrust = "restricted"',
        );
        expect(files[reader], framework).toMatch(/import \{ collections, mdxTrust \} from/);
        expect(files[reader], framework).toMatch(/createGraft\(\{[^}]*mdxTrust/s);
      }
    }
  });

  it("renders through the instance, so the body is read the way graft compile checked it", () => {
    const next = scaffoldFiles({ ...base, framework: "next" });
    expect(next["app/page.tsx"]).toContain("<graft.MdxBody");
    expect(next["app/page.tsx"]).not.toContain('from "@usegraft/sdk-next"');
    const svelte = scaffoldFiles({ ...base, framework: "sveltekit" });
    expect(svelte["src/lib/server/site.ts"]).toContain("graft.prepareMdx(doc.body");
    const router = scaffoldFiles({ ...base, framework: "react-router" });
    expect(router["app/lib/content.server.ts"]).toContain("graft.prepareMdx(doc.body");
    const start = scaffoldFiles({ ...base, framework: "tanstack-start" });
    expect(start["src/lib/content.server.ts"]).toContain("graft.prepareMdx(doc.body");
  });
});

/** An import of graft.config, with or without the extension. */
const IMPORTS_CONFIG = /from "[^"]*graft\.config(\.ts)?"/;

/** The files that import graft.config.ts, per framework: server code only. */
const CONFIG_IMPORTERS = {
  next: ["lib/graft.ts"],
  nuxt: [],
  sveltekit: ["src/lib/server/graft.ts"],
  astro: ["src/lib/graft.ts"],
  "react-router": ["app/lib/graft.server.ts"],
  "tanstack-start": ["src/lib/graft.server.ts"],
} as const;

describe("every site's collections", () => {
  for (const { name: framework } of SITE_FRAMEWORKS) {
    const files = scaffoldFiles({ ...base, framework });

    it(`${framework}: are in a file the browser can import, with the primitives' and no functions`, () => {
      const collections = files["graft.collections.ts"] ?? "";
      expect(collections).toContain("export const { collections }");
      expect(collections).toContain("export const siteCollections");
      expect(collections).toContain('from "./graft/index.collections"');
      expect(collections).not.toContain('from "./graft"');
      expect(collections).not.toContain("defineFunction");
      expect(collections).not.toMatch(IMPORTS_CONFIG);
      expect(files["graft.config.ts"]).toContain('from "./graft.collections"');
      expect(files["graft.config.ts"]).not.toContain("defineCollection");
      expect(files["graft.config.ts"]).toContain("mergePrimitives");
    });

    it(`${framework}: no file but the server's reader imports graft.config.ts`, () => {
      const importers = Object.entries(files)
        .filter(([path]) => /\.(ts|tsx|vue|svelte|astro)$/.test(path))
        .filter(([path]) => path !== "graft.config.ts")
        .filter(([, source]) => IMPORTS_CONFIG.test(source))
        .map(([path]) => path);
      expect(importers).toEqual(CONFIG_IMPORTERS[framework]);
    });

    it(`${framework}: AGENTS.md says where the collections are`, () => {
      expect(files["AGENTS.md"]).toContain("`graft.collections.ts`: the collections");
      expect(files["AGENTS.md"]).toContain("never from `graft.config.ts`");
    });
  }

  it("the site module every browser page imports takes its collections from graft.collections", () => {
    const sites: [Framework, string][] = [
      ["next", "lib/site.ts"],
      ["nuxt", "app/lib/site.ts"],
      ["sveltekit", "src/lib/site.ts"],
      ["astro", "src/lib/site.ts"],
      ["react-router", "app/lib/site.ts"],
      ["tanstack-start", "src/lib/site.ts"],
    ];
    for (const [framework, path] of sites) {
      const source = scaffoldFiles({ ...base, framework })[path];
      expect(source, `${framework} ${path}`).toMatch(/from "[^"]*graft\.collections"/);
    }
  });
});
