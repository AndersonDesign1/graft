import { GraftError } from "@usegraft/contracts";

/** Refuse a write whose caller read a version that is no longer current. */
export function assertBaseVersion(
  path: string,
  baseVersion: string | null | undefined,
  current: string | null,
): void {
  if (baseVersion === undefined || baseVersion === current) return;
  throw new GraftError({
    code: "CONTENT_CONFLICT",
    message:
      current === null
        ? `"${path}" was deleted after it was opened.`
        : baseVersion === null
          ? `"${path}" already exists.`
          : `"${path}" changed after it was opened.`,
    fix: "Read the document again and reapply the change to the current version. Nothing was written.",
    details: { path, baseVersion, currentVersion: current },
  });
}

/**
 * Refuse to discard drafts that were saved after the person looked at them.
 * `versionOf` is a path's draft version now, or undefined when it has no
 * draft left, which leaves nothing to lose.
 */
export function assertDiscardable(
  paths: string[],
  expected: Record<string, string | null> | undefined,
  versionOf: (path: string) => string | null | undefined,
): void {
  if (!expected) return;
  const stale = paths.filter((path) => {
    const current = versionOf(path);
    return (
      current !== undefined && Object.hasOwn(expected, path) && current !== (expected[path] ?? null)
    );
  });
  if (stale.length > 0) throw discardConflict(stale);
}

/** The refusal for drafts that changed after the person chose to discard them. */
export function discardConflict(stale: string[]): GraftError {
  return new GraftError({
    code: "CONTENT_CONFLICT",
    message: `${stale.map((path) => `"${path}"`).join(", ")} changed since you looked. Nothing was discarded.`,
    fix: "Reload the list of changes, check the latest version, then discard again if you still want to.",
    details: { stale },
  });
}
