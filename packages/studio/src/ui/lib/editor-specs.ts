/**
 * The project's component declarations as Studio reads them.
 *
 * The server fills the list fields in (`hideProps`, `children`, `settings`,
 * `howTo`), but a reply from an older server, or a recorded one replayed in a
 * demo, can leave them out. Reading `.length` of a field that is not there
 * stops all of Studio, so a missing list reads as an empty one.
 */
import type { EditorComponentSpec } from "@usegraft/core/contracts";

const list = <T>(value: readonly T[] | undefined): T[] => (Array.isArray(value) ? [...value] : []);

export function withListDefaults(
  specs: readonly Partial<EditorComponentSpec>[] | undefined,
): EditorComponentSpec[] {
  if (!Array.isArray(specs)) return [];
  return specs
    .filter(
      (spec): spec is Partial<EditorComponentSpec> & Pick<EditorComponentSpec, "component"> =>
        typeof spec?.component === "string",
    )
    .map(
      (spec) =>
        // SAFETY: the filter checked `component`; every list field is set just
        // below; the rest of a declaration is optional.
        ({
          ...spec,
          hideProps: list(spec.hideProps),
          children: list(spec.children),
          settings: list(spec.settings),
          howTo: list(spec.howTo),
        }) as EditorComponentSpec,
    );
}
