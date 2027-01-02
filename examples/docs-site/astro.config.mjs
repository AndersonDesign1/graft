// @ts-check
import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import vercel from "@astrojs/vercel";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

// Env layering, most specific wins: repo-root .env fills shared values, then
// this app's own .env overrides on top. Both loads are harmless when the file
// is absent (CI, prod) — and this site needs no DATABASE_URL at all now that it
// reads the compiled static index.
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseEnv } from "node:util";

for (const rel of ["../../.env", "./.env"]) {
  try {
    const parsed = parseEnv(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8"));
    Object.assign(process.env, parsed);
  } catch {
    /* file absent — rely on the ambient environment */
  }
}

/**
 * Serve a doc as Markdown when the request asks for it with
 * `Accept: text/markdown`, the convention agents and nextjs.org follow. Every
 * page already prerenders a `/docs/<slug>.md` twin, so this is a routing rule,
 * not a function: a header-matched rewrite in Vercel's Build Output config,
 * ahead of the filesystem phase so the HTML file does not answer first.
 *
 * The adapter offers no option for a header-conditioned route, and edge
 * middleware would put a function call in front of every page view. So this
 * runs after the adapter has written .vercel/output/config.json and inserts
 * two routes at the top: one that adds `Vary: Accept` to every doc response,
 * so a cache never hands the HTML to an agent or the Markdown to a browser, and
 * one that performs the rewrite.
 */
/** @returns {import("astro").AstroIntegration} */
function markdownNegotiation() {
  return {
    name: "graft-docs:markdown-negotiation",
    hooks: {
      "astro:build:done": async ({ logger }) => {
        const path = fileURLToPath(new URL("./.vercel/output/config.json", import.meta.url));
        let config;
        try {
          config = JSON.parse(readFileSync(path, "utf8"));
        } catch {
          logger.warn("no .vercel/output/config.json; skipping Accept: text/markdown routing");
          return;
        }
        const doc = "^/docs/([a-z0-9-]+)/?$";
        if (config.routes.some((/** @type {{ src?: string }} */ route) => route.src === doc))
          return;
        config.routes.unshift(
          { src: doc, headers: { Vary: "Accept" }, continue: true },
          {
            src: doc,
            has: [{ type: "header", key: "accept", value: ".*text/markdown.*" }],
            dest: "/docs/$1.md",
            check: true,
          },
        );
        writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
        logger.info("routed Accept: text/markdown on /docs/<slug> to /docs/<slug>.md");
      },
    },
  };
}

/**
 * Every file under content/, relative to this package. /mcp's document tools
 * (list_content, get_content, resources) read the authored MDX, not the index,
 * so the Vercel function needs the files as well as `.graft/index.db`.
 * Listed one by one because `includeFiles` copies files, not directories.
 */
function authoredContentFiles() {
  const root = fileURLToPath(new URL(".", import.meta.url));
  return readdirSync(join(root, "content"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));
}

/**
 * Opt-in static build for Cloudflare (Workers Static Assets), selected with
 * DEPLOY_TARGET=cloudflare. Vercel never sets it, so the Vercel build above is
 * unchanged. See CLOUDFLARE.md.
 *
 * /api/search and /mcp read `.graft/index.db` through node:sqlite, which the
 * Workers runtime does not provide, so Astro builds no server here: those two
 * routes are switched to prerender (so no adapter is needed) and their output
 * is deleted. Instead:
 * - search runs in the browser against a Pagefind index built below;
 * - /mcp is a small Worker (cloudflare/worker.ts) that replays a snapshot of
 *   the real docs MCP taken at build time (cloudflare/mcp-snapshot.ts) and
 *   computes search_content itself;
 * - the same Worker does the Accept: text/markdown rewrite on /docs/<slug>;
 * - /docs is a `_redirects` rule.
 */
const isCloudflare = process.env.DEPLOY_TARGET === "cloudflare";
const ON_DEMAND = ["src/pages/api/search.ts", "src/pages/mcp.ts"];

/** @returns {import("astro").AstroIntegration} */
function cloudflareStatic() {
  return {
    name: "graft-docs:cloudflare-static",
    hooks: {
      "astro:config:setup": ({ injectRoute }) => {
        injectRoute({
          pattern: "/_cf/mcp-snapshot.json",
          entrypoint: new URL("./cloudflare/mcp-snapshot.ts", import.meta.url),
          prerender: true,
        });
      },
      "astro:route:setup": ({ route }) => {
        if (ON_DEMAND.includes(route.component)) route.prerender = true;
      },
      "astro:build:done": async ({ dir, logger }) => {
        const out = fileURLToPath(dir);
        // The two on-demand routes, plus the meta-refresh page Astro writes for
        // the /docs redirect (the _redirects rule below replaces it).
        // The MCP snapshot is bundled into the Worker, not served as an asset.
        const generated = fileURLToPath(new URL("./cloudflare/.generated/", import.meta.url));
        mkdirSync(generated, { recursive: true });
        const snapshotPath = join(generated, "mcp-snapshot.json");
        renameSync(join(out, "_cf/mcp-snapshot.json"), snapshotPath);

        // Docs search: a Pagefind index of the docs collection, written to
        // dist/pagefind and queried in the browser (src/lib/pagefind-search.ts).
        const { documents } = JSON.parse(readFileSync(snapshotPath, "utf8"));
        const pagefind = await import("pagefind");
        const { index, errors } = await pagefind.createIndex({});
        if (!index) throw new Error(`Pagefind could not start: ${errors.join("; ")}`);
        for (const doc of documents) {
          if (doc.collection !== "docs") continue;
          await index.addCustomRecord({
            url: `/docs/${doc.slug}`,
            content: [doc.title, doc.description, doc.body].filter(Boolean).join("\n\n"),
            language: "en",
            meta: { title: doc.title, slug: doc.slug },
          });
        }
        await index.writeFiles({ outputPath: join(out, "pagefind") });
        await pagefind.close();
        for (const file of ["_cf", "api", "mcp", "docs/index.html"]) {
          rmSync(join(out, file), { force: true, recursive: true });
        }
        writeFileSync(join(out, "_redirects"), "/docs /docs/what-is-graft 308\n");
        logger.info(
          "Cloudflare build: Pagefind index in dist/pagefind, MCP snapshot in cloudflare/.generated, /docs redirect in _redirects",
        );
      },
    },
  };
}

// https://astro.build/config
export default defineConfig({
  // Prerendered by default. Content is MDX in git compiled to a SQLite
  // artifact, so every page can be built once and served from the CDN: the docs
  // cannot go down with a database they no longer have, and a page view costs
  // nothing. `graft compile` runs before `astro build` (see package.json) so
  // the artifact exists when the prerender pass reads it.
  //
  // Two routes opt out with `export const prerender = false` because they take
  // input rather than a slug: /api/search and /mcp, the public docs MCP. Both
  // read the same artifact.
  // The canonical origin, and load-bearing rather than decorative: /llms.txt
  // and /llms-full.txt render absolute links, and prerendering gives them no
  // request to read an origin from. Without this they build against Astro's
  // placeholder and ship pointing at http://localhost:4321.
  //
  // Apex, not www — www.graft.page redirects here.
  site: "https://graft.page",

  // Every page here is a static file on a CDN, so the only cost left in a
  // navigation is the round trip. Hovering a sidebar link starts it early.
  //
  // prefetchAll because the sidebar is the whole point of a docs site and
  // opting in link by link through a fumadocs React island is not reachable
  // from here. "hover" rather than "viewport": the sidebar puts 36 links on
  // screen at once, and viewport strategy would fetch all of them to serve
  // the one someone actually wants.
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },

  output: "static",

  // /docs is a signpost, not a page. It used to be src/pages/docs/index.astro
  // calling Astro.redirect(), which worked when this site was server-rendered
  // and stopped working the moment it went static (db5abe6): a prerendered
  // route cannot emit an HTTP status, so Astro fell back to writing a
  // <meta http-equiv="refresh" content="2;url=..."> page. Readers got two
  // seconds of unstyled black-on-white text before the docs appeared.
  //
  // Declared here instead, the Vercel adapter turns it into a routing rule in
  // .vercel/output/config.json, so it is a real 308 at the edge with no HTML,
  // no delay, and no function invocation.
  //
  // The target is written out rather than derived from docsNav()[0]. Config is
  // evaluated before the content index is guaranteed to exist, and a redirect
  // that reads a database is a redirect that can fail to build. nav.test.ts
  // pins this slug against the real nav so the two cannot drift apart.
  redirects: {
    "/docs": "/docs/what-is-graft",
  },
  // The prerendered pages need no artifact at runtime, but the two on-demand
  // routes do: /api/search and /mcp both read the compiled index. Vercel traces
  // imports, not data files, so it has to be named or the functions deploy
  // without the thing they read.
  adapter: isCloudflare
    ? undefined
    : vercel({ includeFiles: [".graft/index.db", ...authoredContentFiles()] }),
  integrations: [react(), isCloudflare ? cloudflareStatic() : markdownNegotiation()],
  vite: {
    // The Cloudflare build answers docs search from Pagefind in the browser.
    ...(isCloudflare && {
      define: { "import.meta.env.PUBLIC_GRAFT_SEARCH": JSON.stringify("pagefind") },
    }),
    // Tailwind v4 processes the fumadocs-ui stylesheet (docs shell only; the
    // landing + tokens stay hand-written CSS).
    plugins: [tailwindcss()],
    ssr: {
      // @usegraft/mcp/registry reads its bundled primitives from disk at runtime
      // (path-form registryRoot()) — never inline it into the SSR bundle.
      // Same reason sdk-next's withGraft sets serverExternalPackages.
      external: ["@usegraft/mcp/registry"],
    },
  },
});
