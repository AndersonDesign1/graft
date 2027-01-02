/**
 * ChangeGroup, Change and ChangeFilter: the changelog page's parts, written by
 * scripts/gen-changelog.mjs.
 *
 * A `<ChangeGroup>` is one line per kind of change in a release ("Fixes 34").
 * It opens to its changes, so a release reads as a summary and three lines
 * instead of sixty titles.
 *
 * A `<Change>` is one row a reader can scan: what changed, and which packages
 * it touched. Opening it shows the detail. Both are native `<details>`, so they
 * work from the keyboard and with no JavaScript. The title is a Markdown
 * heading in the body, not an attribute, so rehype-slug gives it an id, search
 * lists it, and the Markdown twin reads as a document.
 */
import { ChevronRight } from "lucide-react";
import { Children, isValidElement, type ReactNode } from "react";
import { commitUrl } from "../../lib/llms";
import { Select } from "../select";

const names = (packages: string): string[] => packages.split(",").map((name) => name.trim());

const elements = (children: ReactNode) =>
  Children.toArray(children).filter((child) => isValidElement<{ id?: string }>(child));

/** The turning chevron that says a line opens. */
const chevron = (
  <ChevronRight className="change-chevron" size={16} strokeWidth={1.75} aria-hidden="true" />
);

export interface ChangeGroupProps {
  /** How many changes it holds. */
  count: string;
  /** Start open. The generator opens the newest release's groups that fit on a screen. */
  open?: boolean;
  /** The kind of change as a heading, then its changes. */
  children: ReactNode;
}

export function ChangeGroup({ count, open = false, children }: ChangeGroupProps) {
  const [title, ...changes] = elements(children);
  return (
    <details className="change-group" open={open}>
      <summary>
        {title}
        <span className="change-count" data-change-count>
          {count}
        </span>
        {chevron}
      </summary>
      <div className="change-fold">
        <div className="change-list">{changes}</div>
      </div>
    </details>
  );
}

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
  const [title, ...detail] = elements(children);
  const id = title?.props.id;

  return (
    <details className="change" data-packages={all.join(" ")}>
      <summary>
        {title}
        <span className="change-packages">
          {all[0]}
          {all.length > 1 && ` +${all.length - 1}`}
        </span>
        {chevron}
      </summary>
      <div className="change-fold">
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
      <Select
        id="change-package"
        label="Package"
        options={[
          { value: "", label: "All packages" },
          ...names(packages).map((name) => ({ value: name, label: name })),
        ]}
      />
      <span className="change-filter-status" role="status" data-change-status />
      <button type="button" data-change-toggle>
        Open all
      </button>
    </div>
  );
}
