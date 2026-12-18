// @vitest-environment jsdom
/**
 * View live opens the saved site address in a new tab, from every view, and
 * never a page path Studio would have to guess. Without an address it says
 * where to set one.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SiteDto } from "../../editor-types";
import type { Resource } from "../lib/use-resource";
import { ViewLive, siteAddress } from "./view-live";

// React reports act() use only where this flag is set.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function site(url: string | null): Resource<SiteDto> {
  return {
    data: { settings: { name: "Shop", url }, hooks: [] },
    error: null,
    loading: false,
    refresh: () => {},
  };
}

const notLoaded: Resource<SiteDto> = { data: null, error: null, loading: true, refresh: () => {} };

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(node: React.ReactNode): void {
  act(() => root.render(node));
}

/** The control in the top bar: a link when there is an address, else a button. */
function control(): HTMLElement | null {
  return host.querySelector<HTMLElement>(".top-live");
}

describe("siteAddress", () => {
  it("opens the address as saved, path and trailing slash included", () => {
    expect(siteAddress("https://example.com")).toEqual({
      href: "https://example.com/",
      label: "example.com",
    });
    expect(siteAddress("https://example.com/blog/")).toEqual({
      href: "https://example.com/blog/",
      label: "example.com/blog",
    });
    expect(siteAddress("  http://localhost:3000/  ")).toEqual({
      href: "http://localhost:3000/",
      label: "localhost:3000",
    });
  });

  it("names a non-Latin address as it was typed, and opens its encoded form", () => {
    expect(siteAddress("https://bücher.example/книги")).toEqual({
      href: "https://xn--bcher-kva.example/%D0%BA%D0%BD%D0%B8%D0%B3%D0%B8",
      label: "bücher.example/книги",
    });
  });

  it("shortens a long address in the middle, where two pages of one site still differ", () => {
    const url =
      "https://northwind-industries-holdings.example.com/en-gb/regional-offices/lagos-and-accra/spring-catalogue";
    expect(siteAddress(url)).toEqual({
      href: url,
      label: "northwind-industries-holdings.example.com/e…cra/spring-catalogue",
    });
    expect(Array.from(siteAddress(url)?.label ?? "")).toHaveLength(64);
  });

  it("refuses anything a link must not open", () => {
    expect(siteAddress(null)).toBeNull();
    expect(siteAddress("")).toBeNull();
    expect(siteAddress("   ")).toBeNull();
    expect(siteAddress("example.com")).toBeNull();
    expect(siteAddress("javascript:alert(1)")).toBeNull();
    expect(siteAddress("data:text/html,hi")).toBeNull();
    expect(siteAddress("ftp://example.com")).toBeNull();
  });
});

describe("ViewLive", () => {
  it("links to the site's address in a new tab", () => {
    render(<ViewLive database site={site("https://example.com/blog/")} canManageSite={false} />);
    const link = control();
    expect(link?.tagName).toBe("A");
    expect(link?.getAttribute("href")).toBe("https://example.com/blog/");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noreferrer");
    expect(link?.getAttribute("aria-label")).toBe("View live site");
    expect(link?.textContent).toBe("View live");
  });

  it("opens nothing from an address that isn't a web address", () => {
    render(<ViewLive database site={site("javascript:alert(1)")} canManageSite />);
    expect(control()?.tagName).toBe("BUTTON");
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("shows nothing until it knows whether there is a database and an address", () => {
    render(<ViewLive database={undefined} site={notLoaded} canManageSite />);
    expect(control()).toBeNull();
    render(<ViewLive database site={notLoaded} canManageSite />);
    expect(control()).toBeNull();
  });

  it("tells an admin with no address where to set it, and closes on the way there", () => {
    render(<ViewLive database site={site(null)} canManageSite />);
    const button = control();
    expect(button?.tagName).toBe("BUTTON");
    act(() => button?.click());
    const popup = document.querySelector(".live-pop");
    expect(popup?.querySelector(".live-pop-title")?.textContent).toBe("Add the site's address");
    expect(popup?.querySelector(".live-pop-body")?.textContent).toBe(
      "Set it in Settings, under Site. View live then opens the site in a new tab.",
    );
    const settings = popup?.querySelector<HTMLAnchorElement>('a[href="#/dev/settings"]');
    expect(settings?.textContent).toBe("Open Settings");
    act(() => settings?.click());
    expect(button?.getAttribute("aria-expanded")).toBe("false");
  });

  it("sends anyone else to an admin, with no link to Settings they can't change", () => {
    render(<ViewLive database site={site(null)} canManageSite={false} />);
    act(() => control()?.click());
    const popup = document.querySelector(".live-pop");
    expect(popup?.querySelector(".live-pop-body")?.textContent).toBe(
      "Ask an admin to set it in Settings, under Site. View live then opens the site in a new tab.",
    );
    expect(popup?.querySelector("a")).toBeNull();
  });

  it("says the address needs a database when Studio has none", () => {
    render(<ViewLive database={false} site={notLoaded} canManageSite />);
    act(() => control()?.click());
    const popup = document.querySelector(".live-pop");
    expect(popup?.querySelector(".live-pop-title")?.textContent).toBe(
      "The site's address needs a database",
    );
    expect(popup?.querySelector('a[href="#/dev/settings"]')).not.toBeNull();
  });
});
