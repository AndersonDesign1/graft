/**
 * Move `latest` (and the prerelease tag) onto the version this repo just
 * released, on every publishable package.
 *
 * The fixer half of check-dist-tags.mjs. That script detects the drift and
 * refuses to call a release finished; this one closes it. release.yml runs this
 * and then the check after every publish. It authenticates through OIDC
 * trusted publishing, which can move dist-tags once a package's trusted
 * publisher has "Allow npm dist-tag" ticked (npm 11.21.0 or later). Run it by
 * hand, logged in, only when CI could not: a package missing that permission
 * fails here with a 403 or 404 until it is ticked.
 *
 * The package list and the version are both derived, never typed. The obvious
 * alternative is a shell loop over 21 hardcoded names against a hardcoded
 * version, which is wrong the first time a package is added, removed, or
 * renamed, and wrong again at the next release — and wrong silently, because a
 * name that is simply absent from the list is one nobody notices going unpushed.
 *
 * Usage:
 *   node scripts/sync-dist-tags.mjs --dry-run   # say what would change
 *   node scripts/sync-dist-tags.mjs             # do it
 *   node scripts/sync-dist-tags.mjs --settle 600  # wait for a fresh publish to show
 */
import {
  NPM_NAME,
  fetchDistTags,
  npm,
  publishablePackages,
  releaseChannel,
  releaseVersion,
} from "./lib/workspace.mjs";
import { planTagMoves } from "./lib/dist-tag-plan.mjs";

const dryRun = process.argv.includes("--dry-run");

const packages = publishablePackages();
if (packages.length === 0) {
  console.error("Found no publishable workspace packages. Refusing to guess.");
  process.exit(1);
}

let version;
try {
  version = releaseVersion(packages);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

// `--settle <seconds>`: while the release version is missing from the
// registry, keep re-reading up to this long before calling it unpublished.
// release.yml runs this straight after a publish, and the registry's read side
// lags its writes: for 1.0.0-beta.8 a tag write took over two minutes to show
// (see check-dist-tags.mjs). Without the flag a missing version is reported at
// once, which is right for a run by hand.
const settleArg = process.argv.indexOf("--settle");
const settleSeconds = settleArg === -1 ? 0 : Number(process.argv[settleArg + 1]);
if (!Number.isFinite(settleSeconds) || settleSeconds < 0) {
  console.error("--settle takes a number of seconds.");
  process.exit(1);
}

const { name: channelName, tags } = releaseChannel();

console.log(
  `Pointing ${tags.join(" and ")} at ${version} across ${packages.length} package(s) ` +
    `(${channelName} channel).${dryRun ? "  DRY RUN — nothing will change." : ""}\n`,
);

// Read over HTTP and in parallel — the registry is only being asked what a tag
// points at, which needs no npm and no subprocess. Writing still does.
async function readPlan() {
  const current = await Promise.all(packages.map((pkg) => fetchDistTags(pkg.name)));
  return planTagMoves(packages, current, version, tags);
}

const deadline = Date.now() + settleSeconds * 1000;
let plan = await readPlan();
while (plan.unpublished.length > 0 && plan.unreadable.length === 0 && Date.now() < deadline) {
  console.log(
    `${version} not visible yet for ${plan.unpublished.length} package(s). Reading again in 10s.`,
  );
  await new Promise((resolve) => setTimeout(resolve, 10_000));
  plan = await readPlan();
}
const { planned, skipped, unreadable, unpublished } = plan;

if (unreadable.length > 0) {
  console.log(`Could not read, so not touched: ${unreadable.join(", ")}\n`);
}
if (unpublished.length > 0) {
  console.log(
    `${version} is not on npm for ${unpublished.length} package(s), so their tags were not touched: ` +
      `${unpublished.join(", ")}\n` +
      "Either the release has not published it (with changesets waiting on main, a release run\n" +
      "only updates the release PR; merge that PR to publish), or the publish failed for these\n" +
      'packages (look for them under "packages failed to publish" in the release log).\n',
  );
}
if (skipped.length > 0) {
  console.log(`Already correct, skipped: ${skipped.length}\n`);
}

if (planned.length === 0) {
  if (unpublished.length === 0) {
    console.log("Nothing to move. Every tag already points at this version.");
  }
  process.exit(unreadable.length > 0 || unpublished.length > 0 ? 1 : 0);
}

for (const p of planned) console.log(`  ${p.name}  ${p.tag}: ${p.from} -> ${version}`);
console.log("");

if (dryRun) {
  console.log(`Dry run: ${planned.length} tag(s) would move. Re-run without --dry-run to apply.`);
  process.exit(0);
}

const failed = [];
let done = 0;

for (const p of planned) {
  if (!NPM_NAME.test(p.name)) {
    failed.push({ ...p, reason: "not a package name npm would accept" });
    continue;
  }
  process.stdout.write(`  ${p.name} ${p.tag} ... `);
  try {
    // stdio inherited so a 2FA prompt is visible and answerable. npm is
    // passkey-only here, and a prompt swallowed into a pipe would look like a
    // hang with no way to respond.
    npm(["dist-tag", "add", `${p.name}@${version}`, p.tag], { stdio: "inherit" });
    done++;
  } catch (error) {
    failed.push({ ...p, reason: `npm exited ${error.status ?? "non-zero"}` });
  }
}

console.log(`\n${done} moved, ${failed.length} failed, ${skipped.length} already correct.`);

if (failed.length > 0) {
  console.error("\nFailed:\n");
  for (const f of failed) console.error(`  ${f.name}  ${f.tag}  ${f.reason}`);
  console.error("\nRe-run to retry — moves already made are skipped as already correct.");
  process.exit(1);
}

// A package whose tags could not be read is one whose tag was not moved, and
// whose state is unknown. Exiting 0 here would report a complete run over an
// incomplete one, which is the failure this pair of scripts keeps being written
// to avoid.
if (unpublished.length > 0) {
  console.error(`\n${unpublished.length} package(s) do not have ${version} on npm yet.`);
  process.exit(1);
}

if (unreadable.length > 0) {
  console.error(`\n${unreadable.length} package(s) went unread, so their tags were not moved.`);
  console.error("This run is incomplete. Re-run once the registry answers.");
  process.exit(1);
}

console.log("\nVerify with `pnpm check:dist-tags`.");
