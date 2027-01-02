/**
 * What each published package adds to a project's `node_modules`, held under a
 * limit, so a package cannot grow without somebody deciding that it should.
 *
 * Studio once shipped every web font in three formats and its editor panels
 * unminified, and nobody saw it: no test reads a tarball's size. The limits in
 * package-sizes.json are in kilobytes, unpacked, a little above the measured
 * size. Going over one usually means a file that should not ship, or a library
 * that got bundled. When the growth is worth it, raise the limit in the same
 * pull request and say why.
 *
 * `docs/` is left out. It is text for agents, it is written when a package is
 * packed, and it grows as the docs do.
 *
 * Build the packages first.
 * Run: node scripts/check-package-size.mjs [--update]
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const root = resolve(import.meta.dirname, "..");
const limitsPath = join(root, "scripts", "package-sizes.json");
const limits = JSON.parse(readFileSync(limitsPath, "utf8"));
const update = process.argv.includes("--update");

/** The measured size with room above it, so an ordinary change does not touch the limits. */
const limitFor = (kb) => kb + Math.max(5, Math.ceil(kb * 0.05));

const packages = readdirSync(join(root, "packages"))
  .map((folder) => ({ folder, path: join(root, "packages", folder, "package.json") }))
  .filter(({ path }) => existsSync(path))
  .map(({ folder, path }) => ({ folder, manifest: JSON.parse(readFileSync(path, "utf8")) }))
  // A package that moved only forwards to its new home, in two lines.
  .filter(({ manifest }) => !manifest.private && !manifest.graft?.movedTo);

/** Kilobytes that `npm pack` would put in the tarball, unpacked, without docs/. */
async function measure({ folder, manifest }) {
  const dir = join(root, "packages", folder);
  if (manifest.files?.includes("dist") && !existsSync(join(dir, "dist"))) {
    throw new Error(`${manifest.name} has no dist/. Run pnpm build first.`);
  }
  const { stdout } = await promisify(execFile)(
    "npm",
    ["pack", "--dry-run", "--json", "--ignore-scripts"],
    { cwd: dir, maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" },
  );
  const [{ files }] = JSON.parse(stdout);
  const shipped = files.filter(({ path }) => !path.startsWith("docs/"));
  return {
    name: manifest.name,
    kb: Math.ceil(shipped.reduce((sum, { size }) => sum + size, 0) / 1024),
    largest: shipped.toSorted((a, b) => b.size - a.size).slice(0, 3),
  };
}

const sizes = await Promise.all(packages.map(measure));

if (update) {
  const next = Object.fromEntries(sizes.map(({ name, kb }) => [name, limitFor(kb)]));
  writeFileSync(limitsPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log("Limits set to the measured sizes, with 5% of room and 5 KB at least.");
  process.exit(0);
}

const problems = [];
for (const { name, kb, largest } of sizes) {
  const limit = limits[name];
  const over = limit === undefined || kb > limit;
  console.log(
    `${over ? "OVER" : "ok  "} ${name.padEnd(28)} ${String(kb).padStart(6)} KB  (limit ${limit})`,
  );
  if (limit === undefined) problems.push(`${name} has no limit. Add one to package-sizes.json.`);
  else if (over) {
    const files = largest.map(({ path, size }) => `${path} (${Math.ceil(size / 1024)} KB)`);
    problems.push(`${name} is ${kb - limit} KB over. Its largest files: ${files.join(", ")}.`);
  }
}
for (const name of Object.keys(limits)) {
  if (!sizes.some((size) => size.name === name)) {
    problems.push(`${name} has a limit and is not a package. Remove it from package-sizes.json.`);
  }
}

if (problems.length > 0) {
  console.error(`\ncheck:package-size failed.\n${problems.map((line) => `- ${line}`).join("\n")}`);
  console.error(
    "\nFind what grew with `npm pack --dry-run` in the package's folder. If it should ship,\n" +
      "run `node scripts/check-package-size.mjs --update` and say why in the pull request.",
  );
  process.exit(1);
}
console.log("\nEvery package is under its limit.");
