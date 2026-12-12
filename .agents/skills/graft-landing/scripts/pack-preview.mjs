// Make a copy of the built marketing pages (or the /lab drafts, when there
// are any) that works from any folder: every absolute path becomes relative,
// and links to pages outside the copy go to graft.page.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";

const [src, out] = process.argv.slice(2);
rmSync(out, { recursive: true, force: true });
const put = (rel, data) => { const to = join(out, rel); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, data); };
const copy = (rel) => { const to = join(out, rel); mkdirSync(dirname(to), { recursive: true }); cpSync(join(src, rel), to); };
const copyDir = (rel) => { if (existsSync(join(src, rel))) for (const file of readdirSync(join(src, rel))) copy(`${rel}/${file}`); };

// Drafts live under /lab while they are being made; once shipped, the pages
// are the marketing routes. Pack whichever the build has.
const labRoutes = existsSync(join(src, "lab"))
  ? ["lab", ...readdirSync(join(src, "lab"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(src, "lab", e.name, "index.html")))
      .map((e) => `lab/${e.name}`)].filter((route) => existsSync(join(src, route, "index.html")))
  : [];
const routes = labRoutes.length ? labRoutes : ["", "agents", "studio", "start", "why", "security", "compare"]
  .filter((route) => existsSync(join(src, route, "index.html")));
if (!routes.length) throw new Error(`No pages to pack in ${src}: build the docs site first.`);
const fileOf = (route) => (route ? `${route}/index.html` : "index.html");

for (const route of routes) {
  const page = fileOf(route);
  const up = "../".repeat(page.split("/").length - 1);
  let html = readFileSync(join(src, page), "utf8");
  html = html.replace(/\b(href|src|poster|data-demo)="\/([^"/][^"]*|)"/g, (_, attr, path) => {
    const [, bare, rest] = path.match(/^([^?#]*)(.*)$/);
    const route = bare.replace(/\/$/, "");
    if (routes.includes(route)) return `${attr}="${up}${fileOf(route)}${rest}"`;
    // The host reserves names that start with "_", so Astro's folder is renamed.
    if (path.startsWith("_astro/")) return `${attr}="${up}${path.replace("_astro/", "site-assets/")}"`;
    if (/^(agents|marketing|lab|studio-demo|favicon)/.test(path)) return `${attr}="${up}${path}"`;
    return `${attr}="https://graft.page/${path}"`;
  });
  put(page, html);
}
for (const file of readdirSync(join(src, "_astro"))) {
  if (file.endsWith(".woff")) continue;
  if (file.endsWith(".css")) put(`site-assets/${file}`, readFileSync(join(src, "_astro", file), "utf8").replaceAll("url(/_astro/", "url(./"));
  // Page scripts and their shared chunks carry hashed names; take every one.
  else if (file.endsWith(".woff2") || file.endsWith(".js")) { const to = join(out, "site-assets", file); mkdirSync(dirname(to), { recursive: true }); cpSync(join(src, "_astro", file), to); }
}
copyDir("agents");
copyDir("marketing");
copy("favicon.svg");
if (labRoutes.length) for (const file of readdirSync(join(src, "lab"))) if (file.endsWith(".jpg")) copy(`lab/${file}`);
for (const file of ["index.html", "demo-shim.js", "demo-fixtures.json"]) copy(`studio-demo/${file}`);
for (const file of readdirSync(join(src, "studio-demo/assets"))) {
  if (file.endsWith(".ttf") || file.endsWith(".woff")) continue;
  copy(`studio-demo/assets/${file}`);
}
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
const all = walk(out).map((f) => f.slice(out.length + 1));
const size = all.reduce((n, f) => n + statSync(join(out, f)).size, 0);
writeFileSync(join(out, "..", "files-site.json"), JSON.stringify(all.filter((f) => !f.startsWith("studio-demo/"))));
writeFileSync(join(out, "..", "files-studio.json"), JSON.stringify(all.filter((f) => f.startsWith("studio-demo/"))));
console.log(all.length, "files", (size / 1e6).toFixed(1), "MB; site", all.filter((f) => !f.startsWith("studio-demo/")).length, "studio", all.filter((f) => f.startsWith("studio-demo/")).length);
