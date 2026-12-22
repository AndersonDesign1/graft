import type { DraftChangeDto } from "../../editor-types";

/**
 * The draft version of each change the person was looking at, to send with a
 * publish or a discard. A deletion carries `null`, so a draft that has content
 * by the time the request lands is refused rather than published or dropped.
 */
export function reviewedVersions(
  changes: ReadonlyArray<Pick<DraftChangeDto, "path" | "version">>,
): Record<string, string | null> {
  return Object.fromEntries(changes.map((change) => [change.path, change.version]));
}

/**
 * The body that publishes or discards one entry from its editor, with the draft version the
 * editor holds after its last save. An entry with no saved version yet sends
 * no `expected`, as there is nothing to compare against.
 */
export function entryDraftBody(
  path: string,
  version: string | null | undefined,
): { paths: string[]; expected?: Record<string, string> } {
  return version ? { paths: [path], expected: { [path]: version } } : { paths: [path] };
}
