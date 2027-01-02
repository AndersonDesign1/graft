import { onPage } from "./page";

/**
 * The changelog page, once JavaScript runs: show one package's changes, open
 * or close every change on screen, and open the change a link points at.
 *
 * The package is in the URL (`?package=sdk-next`), so a filtered page can be
 * shared and survives a reload.
 */
const PARAM = "package";

/** A release or group heading, with everything up to the next one like it. */
function blockAfter(heading: Element, stop: string): Element[] {
  const block = [heading];
  for (
    let next = heading.nextElementSibling;
    next && !next.matches(stop);
    next = next.nextElementSibling
  ) {
    block.push(next);
  }
  return block;
}

const isShownChange = (element: Element): boolean =>
  element instanceof HTMLDetailsElement && !element.hidden;

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

function setUp(signal: AbortSignal): void {
  const controls = document.querySelector<HTMLElement>("[data-change-filter]");
  const select = controls?.querySelector<HTMLSelectElement>("[data-change-package]");
  const toggle = controls?.querySelector<HTMLButtonElement>("[data-change-toggle]");
  const status = controls?.querySelector<HTMLElement>("[data-change-status]");
  const prose = controls?.parentElement;
  if (!controls || !select || !toggle || !status || !prose) return;

  const changes = [...prose.querySelectorAll<HTMLDetailsElement>("details.change")];
  const groups = [...prose.querySelectorAll("h3")].map((heading) => blockAfter(heading, "h2, h3"));
  const releases = [...prose.querySelectorAll("h2")].map((heading) => ({
    intro: blockAfter(heading, "h2, h3"),
    all: blockAfter(heading, "h2"),
  }));

  const shown = () => changes.filter(isShownChange);
  const nameToggle = () => {
    toggle.textContent = shown().every((change) => change.open) ? "Close all" : "Open all";
  };

  function filter(name: string): void {
    for (const change of changes) {
      change.hidden = name !== "" && !change.dataset.packages?.split(" ").includes(name);
    }
    for (const [heading, ...rest] of groups) {
      const empty = !rest.some(isShownChange);
      heading.toggleAttribute("hidden", empty);
      // The line on upgrading goes with the breaking changes it is about.
      for (const element of rest) {
        if (!element.matches("details.change")) element.toggleAttribute("hidden", empty);
      }
    }
    let releaseCount = 0;
    for (const { intro, all } of releases) {
      const empty = !all.some(isShownChange);
      if (!empty) releaseCount++;
      intro.forEach((element, index) => {
        // The heading and the release line stay. The summary is about the whole
        // release, which one package's changes may have nothing to do with.
        element.toggleAttribute("hidden", empty || (name !== "" && index > 1));
      });
    }
    status!.textContent =
      name === ""
        ? ""
        : `${plural(shown().length, "change")} in ${plural(releaseCount, "release")}`;
    nameToggle();
  }

  function choose(name: string): void {
    select!.value = name;
    filter(name);
    const url = new URL(location.href);
    if (name === "") url.searchParams.delete(PARAM);
    else url.searchParams.set(PARAM, name);
    history.replaceState(history.state, "", url);
  }

  /** Open the change a fragment names, and show it if the filter hides it. */
  function openTarget(): void {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (!target || !prose!.contains(target)) return;
    const change = target.closest<HTMLDetailsElement>("details.change");
    if (target.hidden || change?.hidden) choose("");
    if (change) change.open = true;
    target.scrollIntoView();
  }

  select.addEventListener("change", () => choose(select.value), { signal });
  toggle.addEventListener(
    "click",
    () => {
      const open = toggle.textContent === "Open all";
      for (const change of shown()) change.open = open;
      nameToggle();
    },
    { signal },
  );
  // `toggle` does not bubble, so listen on the way down.
  prose.addEventListener("toggle", nameToggle, { capture: true, signal });
  window.addEventListener("hashchange", openTarget, { signal });

  const asked = new URLSearchParams(location.search).get(PARAM) ?? "";
  if ([...select.options].some((option) => option.value === asked)) {
    select.value = asked;
    filter(asked);
  }
  controls.hidden = false;
  if (location.hash) openTarget();
}

let started = false;
export function startChangelog(): void {
  if (started) return;
  started = true;
  onPage(setUp);
}
