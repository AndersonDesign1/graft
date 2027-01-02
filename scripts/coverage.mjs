/**
 * Per-package line coverage, with a floor each package must not fall below.
 *
 * Deliberately per-package rather than one repo-wide number. A single figure
 * hides exactly what matters here: `core` sits above 95% while `studio` — the
 * package with the most source files, and the one where the cross-document
 * overwrite lived — is far lower. Averaging those tells you nothing you can act
 * on.
 *
 * The floors below are the measured values rounded down, not aspirations. They
 * are a ratchet: they exist to stop coverage sliding, and you raise one when
 * you have earned it. Raising them all to 90 today would just mean disabling
 * the check by Friday.
 *
 * `core` and `mcp` hold parts that used to be packages, each a folder under
 * `src/`. A part has a floor of its own, `core/db` for `packages/core/src/db`,
 * and plain `core` is every file in no such folder. One figure for the whole
 * package would let a well-tested part hide a slide in another.
 *
 * Run: node scripts/coverage.mjs [--update]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "..");
const floorsPath = join(root, "scripts", "coverage-floors.json");
const floors = JSON.parse(readFileSync(floorsPath, "utf8"));
const update = process.argv.includes("--update");
const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

/** The floors by package, so a package with several runs its tests once. */
const packages = Map.groupBy(Object.keys(floors), (name) => name.split("/")[0]);

/** Line coverage of the files `name` stands for, out of its package's summary. */
function linesCovered(summary, name) {
  const [pkg, part] = name.split("/");
  const parts = packages.get(pkg).flatMap((key) => key.split("/")[1] ?? []);
  const src = join(root, "packages", pkg, "src");
  let covered = 0;
  let total = 0;
  for (const [file, { lines }] of Object.entries(summary)) {
    if (file === "total") continue;
    const folder = relative(src, file).split(sep)[0];
    if (part ? folder !== part : parts.includes(folder)) continue;
    covered += lines.covered;
    total += lines.total;
  }
  return total === 0 ? 0 : Math.round((covered / total) * 10_000) / 100;
}

const results = [];
let failed = false;
const failedSuites = [];

for (const [pkg, names] of packages) {
  try {
    execFileSync(
      pnpmBin,
      [
        "--filter",
        `@usegraft/${pkg}`,
        "exec",
        "vitest",
        "run",
        "--coverage.enabled",
        "--coverage.provider=v8",
        "--coverage.reporter=json-summary",
        "--coverage.reportsDirectory=.cov",
      ],
      // Not `shell: true`: passing args through a shell concatenates rather
      // than escapes them. Resolve the platform's binary name instead.
      // The output is shown: CI runs these packages' tests only here.
      { cwd: root, stdio: "inherit" },
    );
  } catch {
    // CI runs these packages' tests only through this script, so a failing
    // suite fails the run here rather than passing on a coverage figure.
    console.error(`${pkg}: tests failed`);
    failedSuites.push(pkg);
    failed = true;
  }

  const summary = join(root, "packages", pkg, ".cov", "coverage-summary.json");
  if (!existsSync(summary)) {
    console.error(`${pkg}: no coverage summary produced`);
    failed = true;
    continue;
  }

  const measured = JSON.parse(readFileSync(summary, "utf8"));
  for (const name of names) {
    const pct = linesCovered(measured, name);
    const ok = pct >= floors[name];
    if (!ok) failed = true;
    results.push({ name, pct, floor: floors[name], ok });
    if (update) floors[name] = Math.floor(pct);
  }
}

const width = Math.max(...results.map((r) => r.name.length));
for (const { name, pct, floor, ok } of results) {
  const mark = ok ? "ok  " : "BELOW";
  console.log(`${mark} ${name.padEnd(width)}  ${String(pct).padStart(6)}%  (floor ${floor}%)`);
}

if (update) {
  writeFileSync(floorsPath, `${JSON.stringify(floors, null, 2)}\n`);
  console.log("\nFloors updated to the measured values.");
  process.exit(0);
}

if (failedSuites.length > 0) {
  console.error(`\nTests failed in ${failedSuites.join(", ")}. The output above shows which.`);
}
if (results.some((r) => !r.ok)) {
  console.error("\nCoverage fell below a floor. Add tests, or lower the floor deliberately");
  console.error("in scripts/coverage-floors.json and say why in the commit message.");
}
if (failed) {
  process.exit(1);
}
console.log("\nEvery package is at or above its floor.");
