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

/**
 * The publish body for one entry from its editor, with the draft version the
 * editor holds after its last save. An entry with no saved version yet sends
 * no `expected`, as there is nothing to compare against.
 */
export function entryPublishBody(
  path: string,
  version: string | null | undefined,
): { paths: string[]; expected?: Record<string, string> } {
  return version ? { paths: [path], expected: { [path]: version } } : { paths: [path] };
}
