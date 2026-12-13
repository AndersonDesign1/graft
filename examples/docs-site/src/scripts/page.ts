import { prefetch } from "astro:prefetch";

/**
 * Page lifecycle under Astro's <ClientRouter />.
 *
 * With the client router a link swaps the page in place instead of loading a
 * new document, so a component's module script runs once per visit, not once
 * per page. `onPage` runs a setup on the first load and again after every
 * swap, and hands it a signal that ends when the page is swapped out: pass it
 * to any listener on `window`, `document` or a media query so it does not
 * outlive its page.
 */
export function onPage(setup: (signal: AbortSignal) => void): void {
  document.addEventListener("astro:page-load", () => {
    const page = new AbortController();
    document.addEventListener("astro:before-swap", () => page.abort(), { once: true });
    setup(page.signal);
  });
}

/**
 * The landing pages set their scheme and motion on <html> from a script in
 * the head, before first paint. A swap brings a fresh <html>, so the same
 * decisions are made on it before it is shown. Docs pages follow the system
 * scheme on their own and are left as they come.
 */
let routed = false;
export function keepPageState(): void {
  if (routed) return;
  routed = true;
  // Links prefetch on hover, which a phone never does. There, the page
  // starts loading the moment a finger touches a link, a little before the
  // tap completes.
  if (matchMedia("(hover: none)").matches) {
    document.addEventListener(
      "touchstart",
      (event) => {
        const link = (event.target as Element | null)?.closest?.("a[href]");
        if (!(link instanceof HTMLAnchorElement)) return;
        if (link.origin !== location.origin || link.pathname === location.pathname) return;
        if (link.target && link.target !== "_self") return;
        prefetch(link.href);
      },
      { passive: true, capture: true },
    );
  }
  document.addEventListener("astro:before-swap", (event) => {
    const next = event.newDocument;
    if (!next.body.classList.contains("lab")) return;
    const html = next.documentElement;
    let theme: string | null = null;
    try {
      theme = localStorage.getItem("graft-theme");
    } catch {
      /* private mode: the system scheme stands */
    }
    html.dataset.theme =
      theme === "light" || theme === "dark"
        ? theme
        : matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) html.classList.add("motion");
    // Reached by a link, not loaded: the view transition is its entrance.
    html.dataset.arrived = "";
  });
}
