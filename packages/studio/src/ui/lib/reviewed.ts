import type { DraftChangeDto } from "../../editor-types";

/**
 * The draft version of each change the person was looking at, to send with a
 * publish. A deletion carries `null`, so a draft that has content by the time
 * the publish lands is refused rather than published.
 */
export function reviewedVersions(
  changes: ReadonlyArray<Pick<DraftChangeDto, "path" | "version">>,
): Record<string, string | null> {
  return Object.fromEntries(changes.map((change) => [change.path, change.version]));
}
