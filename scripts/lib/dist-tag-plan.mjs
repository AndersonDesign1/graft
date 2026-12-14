/**
 * Decide which dist-tags sync-dist-tags moves, from what the registry said.
 *
 * Kept apart from the script so it can be tested without a registry. The input
 * is one `fetchDistTags` answer per package, in the same order.
 *
 * A package whose registry entry lacks the release version is held back as
 * `unpublished`, never planned. npm refuses a tag onto a version it does not
 * have, but it says only "Dist-tag request rejected", once per tag. A release
 * run dispatched while changesets are waiting versions the working tree to a
 * release nobody has published yet, and the move turned into 50 of those
 * refusals with nothing in them that named the cause.
 */
export function planTagMoves(packages, results, version, tags) {
  const planned = [];
  const skipped = [];
  const unreadable = [];
  const unpublished = [];

  for (const [i, pkg] of packages.entries()) {
    const result = results[i];
    // "Absent" is grouped with "failed" on purpose: this moves a tag onto a
    // published version, and a package with nothing on the registry has no tag
    // to move. Either way it is untouched and worth saying so.
    if (result.kind !== "tags") {
      unreadable.push(`${pkg.name}${result.reason ? ` (${result.reason})` : " (not published)"}`);
      continue;
    }
    if (!result.versions.includes(version)) {
      unpublished.push(pkg.name);
      continue;
    }
    for (const tag of tags) {
      if (result.tags[tag] === version) skipped.push(`${pkg.name} ${tag}`);
      else planned.push({ name: pkg.name, tag, from: result.tags[tag] ?? "(unset)" });
    }
  }

  return { planned, skipped, unreadable, unpublished };
}
