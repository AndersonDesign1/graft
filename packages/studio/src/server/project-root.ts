import { dirname } from "node:path";

/** The project folder: given, or the content folder's parent as `graft init` lays it out. */
export function projectRootOf(options: { projectRoot?: string; contentDir: string }): string {
  return options.projectRoot ?? dirname(options.contentDir);
}
