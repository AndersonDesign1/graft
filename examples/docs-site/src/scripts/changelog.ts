import { foldDetails, isUnfolded, setDetails } from "./fold";
import { onPage } from "./page";
import { setUpSelect } from "./select";

/**
 * The changelog page, once JavaScript runs: show one package's changes, open
 * or close every group on screen, and open the change a link points at.
 *
 * The package is in the URL (`?package=sdk-next`), so a filtered page can be
 * shared and survives a reload.
 */
const PARAM = "package";

/** A release's heading, with everything up to the next one. */
function releaseAfter(heading: Element): Element[] {
  const block = [heading];
  for (
    let next = heading.nextElementSibling;
    next && !next.matches("h2");
    next = next.nextElementSibling
  ) {
    block.push(next);
  }
  return block;
}

const isShown = (element: HTMLElement): boolean => !element.hidden;

const foldBody = (details: HTMLDetailsElement) =>
  details.querySelector<HTMLElement>(":scope > .change-fold");

/** One fold, on a click, moves. Many at once, or one a link opens, do not. */
const set = (details: HTMLDetailsElement, open: boolean) =>
  setDetails(details, foldBody(details), open);

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

function setUp(signal: AbortSignal): void {
  const controls = document.querySelector<HTMLElement>("[data-change-filter]");
  const selectRoot = controls?.querySelector<HTMLElement>("[data-select]");
  const toggle = controls?.querySelector<HTMLButtonElement>("[data-change-toggle]");
  const status = controls?.querySelector<HTMLElement>("[data-change-status]");
  const prose = controls?.parentElement;
  if (!controls || !selectRoot || !toggle || !status || !prose) return;

  const select = setUpSelect(selectRoot, { signal, onChange: choose });
  if (!select) return;

  const groups = [...prose.querySelectorAll<HTMLDetailsElement>("details.change-group")].map(
    (element) => ({
      element,
      changes: [...element.querySelectorAll<HTMLDetailsElement>("details.change")],
      count: element.querySelector("[data-change-count]"),
      startsOpen: element.open,
    }),
  );
  const releases = [...prose.querySelectorAll("h2")].map(releaseAfter);

  const shownGroups = () => groups.map(({ element }) => element).filter(isShown);
  const nameToggle = () => {
    toggle.textContent = shownGroups().every(isUnfolded) ? "Close all" : "Open all";
  };

  function filter(name: string): void {
    prose!.toggleAttribute("data-package", name !== "");
    let changeCount = 0;
    for (const { element, changes, count, startsOpen } of groups) {
      for (const change of changes) {
        change.hidden = name !== "" && !change.dataset.packages?.split(" ").includes(name);
      }
      const shown = changes.filter(isShown).length;
      changeCount += shown;
      element.hidden = shown === 0;
      // One package's changes are few, and they are what was asked for.
      set(element, name !== "" || startsOpen);
      if (count) count.textContent = String(shown);
    }
    let releaseCount = 0;
    for (const release of releases) {
      const empty = !release.some(
        (element) => element instanceof HTMLDetailsElement && isShown(element),
      );
      if (!empty) releaseCount++;
      release.forEach((element, index) => {
        if (element instanceof HTMLDetailsElement) return;
        // The heading and the date stay. The summary is about the whole
        // release, which one package's changes may have nothing to do with.
        element.toggleAttribute("hidden", empty || (name !== "" && index > 1));
      });
    }
    status!.textContent =
      name === "" ? "" : `${plural(changeCount, "change")} in ${plural(releaseCount, "release")}`;
    nameToggle();
  }

  function choose(name: string): void {
    filter(name);
    const url = new URL(location.href);
    if (name === "") url.searchParams.delete(PARAM);
    else url.searchParams.set(PARAM, name);
    history.replaceState(history.state, "", url);
  }

  /** Open what a fragment names and what it sits in, and show it if the filter hides it. */
  function openTarget(): void {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!target || !prose!.contains(target)) return;
    const change = target.closest<HTMLDetailsElement>("details.change");
    const group = target.closest<HTMLDetailsElement>("details.change-group");
    if (target.hidden || change?.hidden || group?.hidden) {
      select!.show("");
      choose("");
    }
    if (group) set(group, true);
    if (change) set(change, true);
    target.scrollIntoView();
  }

  toggle.addEventListener(
    "click",
    () => {
      const open = toggle.textContent === "Open all";
      for (const { element, changes } of groups) {
        if (!isShown(element)) continue;
        set(element, open);
        if (!open) for (const change of changes) set(change, false);
      }
      nameToggle();
    },
    { signal },
  );
  for (const details of prose.querySelectorAll<HTMLDetailsElement>(".change-group, .change")) {
    details.querySelector("summary")?.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        foldDetails(details, foldBody(details), !isUnfolded(details));
        nameToggle();
      },
      { signal },
    );
  }
  // For what opens without a click, such as the browser's find in page.
  // `toggle` does not bubble, so listen on the way down.
  prose.addEventListener("toggle", nameToggle, { capture: true, signal });
  window.addEventListener("hashchange", openTarget, { signal });

  const asked = new URLSearchParams(location.search).get(PARAM) ?? "";
  if (asked !== "" && select.show(asked)) filter(asked);
  controls.hidden = false;
  if (location.hash) openTarget();
}

let started = false;
export function startChangelog(): void {
  if (started) return;
  started = true;
  onPage(setUp);
}
