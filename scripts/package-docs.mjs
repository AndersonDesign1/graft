/**
 * Each published package carries its docs, so an agent reads the pages that
 * match the version installed in front of it, offline.
 *
 * The docs site's pages (examples/docs-site/content/docs) stay the only copy
 * in Git. Every package's `prepack` script runs this, so `docs/` is written
 * from the same commit as the code each time a package is packed or
 * published, and nobody copies anything. The folder is ignored by Git.
 *
 *   node ../../scripts/package-docs.mjs   # from a package folder: write docs/
 *   node scripts/package-docs.mjs --check # from the root: CI checks the plan
 *
 * Every page ships once:
 * - A framework's guide goes in that framework's package.
 * - Every other page goes in @usegraft/cli. Every project installs it by name,
 *   so pnpm links it where an agent can find it, and it is a dev dependency,
 *   so a production install stays as small as it was.
 * - Any other package gets an index of about a kilobyte, which links to the
 *   pages about it (ABOUT). When packages merge, merge their lists.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { componentsToMarkdown, renderDocMarkdown } from "../examples/docs-site/src/lib/llms.ts";

const root = resolve(import.meta.dirname, "..");
const PAGES_DIR = join(root, "examples/docs-site/content/docs");
const SITE = "https://graft.page";

/** The package that carries every page but the frameworks' guides. */
const MAIN = "cli";

/**
 * Pages that stay on the site, because nobody needs them to write code: every
 * past release, a badge, and a recorded session to read before trying Graft.
 */
const SITE_ONLY = new Set(["changelog", "powered-by-graft", "what-an-agent-sees"]);

/** The framework guides, by package folder. These pages are not in @usegraft/cli. */
const FRAMEWORK_PAGES = {
  "sdk-next": ["next"],
  "sdk-nuxt": ["nuxt"],
  "sdk-sveltekit": ["sveltekit"],
  "sdk-astro": ["astro"],
  "sdk-react-router": ["react-router"],
  "sdk-tanstack-start": ["tanstack-start"],
  "sdk-nitro": ["nitro"],
  "sdk-react": ["react"],
  "sdk-vue": ["vue"],
};

/** The pages about each other package, by package folder. Its index links to them. */
const ABOUT = {
  core: [
    "schema",
    "functions-and-access",
    "reading-content",
    "sdk-reference",
    "tiers",
    "operational-data",
    "content-api",
    "auth",
    "assets",
    "migrations",
    "mdx-safety",
    "the-model",
    "errors",
  ],
  mcp: ["mcp-tools", "connecting-agents", "owned-primitives"],
  studio: ["studio", "studio-hosting", "studio-api"],
};

/** Packages with no docs/: nobody reads them from node_modules. */
const NO_DOCS = {
  "create-graft": "npm runs it once and never installs it in a project",
  tokens: "a stylesheet, explained by its own comments",
};

/** One scalar of a page's frontmatter, quoted or not. */
function frontmatterValue(frontmatter, key) {
  const raw = new RegExp(`^${key}:[ \\t]*(.+)$`, "m").exec(frontmatter)?.[1].trim();
  return raw?.startsWith('"') ? JSON.parse(raw) : raw;
}

function readPages() {
  const pages = new Map();
  for (const file of readdirSync(PAGES_DIR).filter((name) => name.endsWith(".mdx"))) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(
      readFileSync(join(PAGES_DIR, file), "utf8"),
    );
    const slug = basename(file, ".mdx");
    if (!match) throw new Error(`${file} has no frontmatter.`);
    const page = {
      slug,
      title: frontmatterValue(match[1], "title"),
      description: frontmatterValue(match[1], "description"),
      section: frontmatterValue(match[1], "section"),
      order: Number(frontmatterValue(match[1], "order") ?? 99),
      body: match[2],
    };
    for (const key of ["title", "description", "section"]) {
      if (!page[key]) throw new Error(`${file} has no ${key} in its frontmatter.`);
    }
    pages.set(slug, page);
  }
  return pages;
}

/** The sidebar's section order, declared once on the site's `docs` collection. */
function sectionOrder() {
  const config = readFileSync(join(root, "examples/docs-site/graft.config.ts"), "utf8");
  const list = /sections:\s*\[([^\]]+)\]/.exec(config)?.[1];
  if (!list) throw new Error("examples/docs-site/graft.config.ts no longer declares `sections`.");
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

const frameworkPackageOf = (slug) =>
  Object.keys(FRAMEWORK_PAGES).find((folder) => FRAMEWORK_PAGES[folder].includes(slug));

/** Whether a page is in @usegraft/cli. */
const inMain = (slug) => !SITE_ONLY.has(slug) && !frameworkPackageOf(slug);

/** The slugs a package carries, or undefined when it has no docs/. */
function slugsFor(folder, pages) {
  if (folder === MAIN) return [...pages.keys()].filter(inMain);
  return FRAMEWORK_PAGES[folder] ?? (ABOUT[folder] ? [] : undefined);
}

/**
 * Where a `/docs/...` link goes from a page in `folder`: the page next to it,
 * the package that has it, or the site. `../../<package>/docs/` is a sibling
 * in node_modules/@usegraft, where both packages are installed by name.
 */
function linkTarget(path, folder, here) {
  const [, slug, rest] = /^\/docs\/([a-z0-9-]+)(?:\.md)?(#.*)?$/.exec(path) ?? [];
  if (!slug || SITE_ONLY.has(slug)) return `${SITE}${path}`;
  const hash = rest ?? "";
  if (here.includes(slug)) return `./${slug}.md${hash}`;
  return `../../${frameworkPackageOf(slug) ?? MAIN}/docs/${slug}.md${hash}`;
}

/** Point a page's site links at files, outside code fences. */
function localLinks(markdown, folder, here) {
  let inFence = false;
  return markdown
    .split("\n")
    .map((line) => {
      if (/^\s*(>\s*)?```/.test(line)) inFence = !inFence;
      return inFence
        ? line
        : line.replace(/\]\((\/[^)\s]*)\)/g, (_, path) => `](${linkTarget(path, folder, here)})`);
    })
    .join("\n");
}

const entry = (page, path) => `- [${page.title}](${path}): ${page.description}`;

/** docs/index.md: what is here, which version it describes, and where the rest is. */
function indexPage(folder, manifest, here, pages) {
  const head = [
    `# ${manifest.name} docs`,
    "",
    `> The documentation for ${manifest.name} ${manifest.version}, as installed. It matches this version, which the pages on ${SITE} may not.`,
    "",
  ];
  if (folder !== MAIN) {
    return [
      ...head,
      ...(ABOUT[folder] ?? here).map((slug) => {
        const page = pages.get(slug);
        if (!page)
          throw new Error(`packages/${folder} lists the docs page "${slug}", which is gone.`);
        return entry(page, linkTarget(`/docs/${slug}`, folder, here));
      }),
      "",
      `Every other page is in the Graft CLI's package: [all of the docs](../../${MAIN}/docs/index.md). Without it, they are at ${SITE}/llms.txt.`,
      "",
    ].join("\n");
  }
  const order = sectionOrder();
  const rank = (section) => (order.includes(section) ? order.indexOf(section) : order.length);
  const sections = [...new Set([...pages.values()].map((page) => page.section))].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  );
  const body = sections.flatMap((section) => [
    `## ${section}`,
    "",
    ...[...pages.values()]
      .filter((page) => page.section === section && !SITE_ONLY.has(page.slug))
      .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug))
      .map((page) => entry(page, linkTarget(`/docs/${page.slug}`, folder, here))),
    "",
  ]);
  return [
    ...head,
    "- Search every page at once: `grep -ril '<words>' node_modules/@usegraft/*/docs`.",
    "- A framework's guide comes with that framework's package, such as `@usegraft/sdk-next`. Packages you don't use are not installed, so a link to their pages has no file behind it.",
    `- What changed in each release: ${SITE}/docs/changelog.md`,
    "",
    ...body,
  ].join("\n");
}

/** Everything a package's docs/ holds, by file name; undefined when it has none. */
export function docsFor(folder, pages = readPages()) {
  const here = slugsFor(folder, pages);
  if (!here) return undefined;
  const manifest = JSON.parse(readFileSync(join(root, "packages", folder, "package.json"), "utf8"));
  const files = { "index.md": indexPage(folder, manifest, here, pages) };
  for (const slug of here) {
    const page = pages.get(slug);
    if (!page) throw new Error(`packages/${folder} lists the docs page "${slug}", which is gone.`);
    files[`${slug}.md`] = localLinks(renderDocMarkdown(page), folder, here);
  }
  return files;
}

/** Write a package's docs/, replacing what an earlier pack left. */
function write(folder) {
  const files = docsFor(folder);
  if (!files) throw new Error(`packages/${folder} has no pages in scripts/package-docs.mjs.`);
  const out = join(root, "packages", folder, "docs");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text, "utf8");
  // stderr: `pnpm pack` prints the tarball's path on stdout, and scripts read it.
  console.error(`Wrote ${Object.keys(files).length} docs pages to packages/${folder}/docs`);
}

/**
 * Links in packages' docs that no package has a page for. `all` holds each
 * package folder's files by name.
 */
export function brokenLinks(all) {
  const found = [];
  for (const [folder, files] of all) {
    for (const [name, text] of Object.entries(files)) {
      const prose = componentsToMarkdown(text).replace(/```[\s\S]*?```/g, "");
      for (const [, target] of prose.matchAll(/\]\((\.[^)#\s]+)(?:#[^)]*)?\)/g)) {
        const [, other, file] = /^\.\.\/\.\.\/([^/]+)\/docs\/(.+)$/.exec(target) ?? [];
        const held = other ? all.get(other) : files;
        const page = other ? file : target.slice(2);
        if (!held || !Object.hasOwn(held, page)) {
          found.push(`packages/${folder}/docs/${name} links to ${target}, which nothing ships.`);
        }
      }
    }
  }
  return found;
}

/** What is wrong with the plan, as sentences that say what to change. */
export function problems() {
  const found = [];
  const pages = readPages();
  const all = new Map();
  for (const folder of readdirSync(join(root, "packages"))) {
    const manifest = JSON.parse(
      readFileSync(join(root, "packages", folder, "package.json"), "utf8"),
    );
    // An old name that only forwards to its new home has nothing of its own to document.
    if (manifest.private || manifest.graft?.movedTo) continue;
    const files = docsFor(folder, pages);
    if (!files) {
      if (!NO_DOCS[folder]) {
        found.push(
          `packages/${folder} ships no docs. Give it its pages in scripts/package-docs.mjs (FRAMEWORK_PAGES or ABOUT), or a reason in NO_DOCS.`,
        );
      }
      continue;
    }
    all.set(folder, files);
    if (!manifest.files?.includes("docs")) {
      found.push(`packages/${folder}/package.json: add "docs" to "files", or npm leaves it out.`);
    }
    if (!manifest.scripts?.prepack?.includes("scripts/package-docs.mjs")) {
      found.push(
        `packages/${folder}/package.json: add a "prepack" script that runs scripts/package-docs.mjs, as packages/cli has.`,
      );
    }
  }
  return [...found, ...brokenLinks(all)];
}

if (process.argv.includes("--check")) {
  const found = problems();
  for (const line of found) console.error(line);
  if (found.length > 0) process.exit(1);
  console.log("Every published package ships its docs, and every link in them has a page.");
} else if (process.argv[1] === import.meta.filename) {
  write(basename(process.cwd()));
}
