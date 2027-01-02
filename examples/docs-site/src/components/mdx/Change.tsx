/**
 * Change and ChangeFilter: the changelog page's two parts, written by
 * scripts/gen-changelog.mjs.
 *
 * A `<Change>` is one row a reader can scan: what changed, and which packages
 * it touched. Opening it shows the detail. It is a native `<details>`, so it
 * works from the keyboard and with no JavaScript. The title is a Markdown
 * heading in the body, not an attribute, so rehype-slug gives it an id, search
 * lists it, and the Markdown twin reads as a document.
 */
import { ChevronRight } from "lucide-react";
import { Children, isValidElement, type ReactNode } from "react";
import { commitUrl } from "../../lib/llms";

/** How many package names fit beside a title before the rest become a count. */
const SHOWN = 2;

const names = (packages: string): string[] => packages.split(",").map((name) => name.trim());

export interface ChangeProps {
  /** Package names without their scope, comma-separated. */
  packages: string;
  /** Short SHA of the commit that made the change. */
  commit?: string;
  /** The title as a heading, then the detail. */
  children: ReactNode;
}

export function Change({ packages, commit, children }: ChangeProps) {
  const all = names(packages);
  const [title, ...detail] = Children.toArray(children).filter((child) =>
    isValidElement<{ id?: string }>(child),
  );
  const id = title?.props.id;
  const hidden = all.length - SHOWN;

  return (
    <details className="change" data-packages={all.join(" ")}>
      <summary>
        <ChevronRight size={16} strokeWidth={1.75} className="change-chevron" aria-hidden />
        {title}
        <span className="change-packages">
          {all.slice(0, SHOWN).join(", ")}
          {hidden > 0 && ` and ${hidden} more`}
        </span>
      </summary>
      <div className="change-detail">
        {detail}
        <p className="change-source">
          {all.length === 1 ? "Package" : "Packages"}: {all.join(", ")}
          {commit && (
            <>
              . Commit: <a href={commitUrl(commit)}>{commit}</a>
            </>
          )}
          {id && (
            <>
              . <a href={`#${id}`}>Link to this change</a>
            </>
          )}
        </p>
      </div>
    </details>
  );
}

/**
 * "What changed in the packages I use?" The script in ChangelogScript.astro
 * answers it. Hidden until that script runs, because without it the controls
 * would do nothing.
 */
export function ChangeFilter({ packages }: { packages: string }) {
  return (
    <div className="change-filter" data-change-filter hidden>
      <label>
        <span>Package</span>
        <select data-change-package>
          <option value="">All packages</option>
          {names(packages).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <button type="button" data-change-toggle>
        Open all
      </button>
      <span className="change-filter-status" role="status" data-change-status />
    </div>
  );
}
