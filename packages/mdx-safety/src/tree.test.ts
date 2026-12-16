import { describe, expect, it } from "vitest";
import { renderable, safeProps } from "./tree";

describe("MdxContent's render-time guard", () => {
  it("refuses the elements that load or run code, in any case", () => {
    for (const tag of [
      "script",
      "SCRIPT",
      "iframe",
      "object",
      "embed",
      "frame",
      "frameset",
      "base",
      "meta",
      "link",
      "form",
      "style",
      "animate",
      "set",
      "animateMotion",
      "animateTransform",
    ]) {
      expect(renderable(tag), tag).toBe(false);
    }
    // A name with anything around it is not an element name: Astro would
    // write `<script >` as it is.
    for (const tag of ["script ", " script", "script\t", "a b", "img/", "", "1p"]) {
      expect(renderable(tag), JSON.stringify(tag)).toBe(false);
    }
    for (const tag of ["p", "a", "img", "table", "pre", "aside", "h1", "my-widget"])
      expect(renderable(tag), tag).toBe(true);
  });

  it("drops handlers and raw-HTML attributes, and keeps the rest", () => {
    expect(
      safeProps({
        href: "/about",
        class: "box",
        onclick: "steal()",
        onError: "steal()",
        innerHTML: "<img src=x onerror=steal()>",
        outerhtml: "x",
        dangerouslySetInnerHTML: "x",
        open: true,
        // Not a handler: no letter after "on".
        "on-the-fly": "kept",
        // Not an attribute name: Astro would write it as markup.
        "x onerror": "steal()",
        'a="b"': "x",
        "": "x",
      }),
    ).toEqual({ href: "/about", class: "box", open: true, "on-the-fly": "kept" });
  });
});
