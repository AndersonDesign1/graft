// @vitest-environment jsdom
/**
 * Add a block: which components it offers, what it says about each, and what
 * lands in the document. The inserter is the real one-slot registry a mounted
 * editor fills, so the assertion is on the exact text the editor would get.
 */
import type { EditorComponentSpec } from "@usegraft/core/contracts";
import { EditorComponentSpec as Spec } from "@usegraft/core/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerInserter, type InsertAt } from "../lib/editor-insert";
import type { BlockPickerRequest } from "../lib/studio";
import { BlockPicker } from "./block-picker";
import { setEditorComponentSpecs } from "./mdx-card";

// React reports act() use only where this flag is set.
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const CALLOUT_SNIPPET = '<Callout type="info">\nSomething worth pulling out.\n</Callout>';
const NOTE_SNIPPET = '<Note title="Heads up">\nText.\n</Note>';

// Parsed the way Studio parses a project's graft/editor/*.json.
const components: EditorComponentSpec[] = [
  Spec.parse({
    component: "Callout",
    label: "Callout",
    snippet: CALLOUT_SNIPPET,
    about: "A box that sets one point apart from the text around it.",
    useFor: "A tip, a warning or a fact readers must not miss.",
    howTo: ["Type your point inside the box.", "Keep it to a sentence or two."],
  }),
  // Written before about, useFor and howTo existed.
  Spec.parse({ component: "Note", snippet: NOTE_SNIPPET }),
  // Rendered in the canvas, but nothing to insert.
  Spec.parse({ component: "DocCard", label: "Card", about: "One card." }),
];

let host: HTMLDivElement;
let root: Root;
let inserted: Array<{ mdx: string; at: InsertAt }>;
let unregister: () => void;
let closed: number;

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  setEditorComponentSpecs(components);
  inserted = [];
  closed = 0;
  unregister = registerInserter((mdx, at) => {
    inserted.push({ mdx, at });
    return true;
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  unregister();
});

function open(request: BlockPickerRequest, list: EditorComponentSpec[] = components) {
  act(() =>
    root.render(<BlockPicker request={request} components={list} onClose={() => closed++} />),
  );
}

const options = () =>
  [...document.querySelectorAll('[role="option"]')].map(
    (option) => option.querySelector(".block-picker-option-label")?.textContent,
  );
/** The label of the dialog's Add button, which names the highlighted block. */
const addLabel = () => document.querySelector(".block-picker-add")?.textContent;
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]')!;

function press(key: string) {
  act(() => {
    listbox().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

describe("BlockPicker", () => {
  it("lists the components that have a snippet, and only those", () => {
    open({ at: "end" });
    expect(options()).toEqual(["Callout", "Note"]);
  });

  it("shows what the block is, when to use it and how, under its example", () => {
    open({ at: "end" });
    const shown = document.querySelector(".block-picker-detail")!;
    expect(shown.querySelector(".block-example [data-mdx-component]")?.textContent).toContain(
      "Something worth pulling out.",
    );
    expect(shown.querySelector(".block-picker-about")?.textContent).toBe(
      "A box that sets one point apart from the text around it.",
    );
    expect(shown.querySelector(".block-picker-use")?.textContent).toBe(
      "Use it for: A tip, a warning or a fact readers must not miss.",
    );
    expect(
      [...shown.querySelectorAll(".block-picker-steps li")].map((li) => li.textContent),
    ).toEqual(["Type your point inside the box.", "Keep it to a sentence or two."]);
    expect(addLabel()).toBe("Add Callout");
  });

  it("shows a block declared without help words with its example alone", () => {
    open({ at: "end", component: "Note" });
    const shown = document.querySelector(".block-picker-detail")!;
    expect(shown.querySelector(".block-example [data-mdx-component='Note']")).not.toBeNull();
    expect(shown.querySelector(".block-picker-about")).toBeNull();
    expect(shown.querySelector(".block-picker-use")).toBeNull();
    expect(shown.querySelector(".block-picker-steps")).toBeNull();
    expect(addLabel()).toBe("Add Note");
  });

  it("moves with the arrows and adds the highlighted block's exact snippet on Enter", () => {
    open({ at: "end" });
    press("ArrowDown");
    expect(addLabel()).toBe("Add Note");
    press("ArrowDown");
    expect(addLabel()).toBe("Add Note");
    press("ArrowUp");
    expect(addLabel()).toBe("Add Callout");
    press("End");
    press("Enter");
    expect(inserted).toEqual([{ mdx: NOTE_SNIPPET, at: "end" }]);
    expect(closed).toBe(1);
  });

  it("adds at the cursor when opened from the palette", () => {
    open({ at: "selection", component: "Callout" });
    act(() => document.querySelector<HTMLButtonElement>(".block-picker-add")!.click());
    expect(inserted).toEqual([{ mdx: CALLOUT_SNIPPET, at: "selection" }]);
  });

  it("stays open and inserts nothing when no editor is mounted", () => {
    unregister();
    open({ at: "end" });
    press("Enter");
    expect(inserted).toEqual([]);
    expect(closed).toBe(0);
  });

  it("stays open when the editor cannot read the snippet, and can add once it does", () => {
    unregister();
    let reads = false;
    unregister = registerInserter((mdx, at) => {
      if (!reads) return false;
      inserted.push({ mdx, at });
      return true;
    });
    open({ at: "end" });
    press("Enter");
    expect(closed).toBe(0);
    reads = true;
    press("Enter");
    expect(inserted).toEqual([{ mdx: CALLOUT_SNIPPET, at: "end" }]);
    expect(closed).toBe(1);
  });

  it("says so when the project has no blocks to add", () => {
    open({ at: "end" }, [components[2]!]);
    expect(options()).toEqual([]);
    expect(document.querySelector(".block-picker-empty")?.textContent).toContain(
      "no blocks to add yet",
    );
  });

  it("adds once however fast Enter is pressed, and again after the next open", () => {
    open({ at: "end" });
    press("Enter");
    press("Enter");
    expect(inserted).toEqual([{ mdx: CALLOUT_SNIPPET, at: "end" }]);

    // Opened again before the close finished, on another block.
    open({ at: "selection", component: "Note" });
    expect(addLabel()).toBe("Add Note");
    press("Enter");
    expect(inserted).toEqual([
      { mdx: CALLOUT_SNIPPET, at: "end" },
      { mdx: NOTE_SNIPPET, at: "selection" },
    ]);
  });

  describe("on a phone, where the list and the detail are two steps", () => {
    beforeEach(() => {
      // jsdom has no matchMedia; the picker reads only `matches`.
      Reflect.set(window, "matchMedia", (query: string) => ({
        matches: query === "(max-width: 48rem)",
      }));
    });
    afterEach(() => {
      Reflect.deleteProperty(window, "matchMedia");
    });

    const step = () => document.querySelector(".block-picker")?.getAttribute("data-step");
    const back = () => document.querySelector<HTMLButtonElement>(".block-picker-back")!;
    /** One frame, the one the picker moves focus in. */
    const frame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

    it("opens the highlighted block's detail on the right arrow, and Back returns to the list", async () => {
      open({ at: "end" });
      expect(step()).toBe("list");
      press("ArrowDown");
      press("ArrowRight");
      await frame();
      expect(step()).toBe("detail");
      expect(addLabel()).toBe("Add Note");
      expect(document.activeElement).toBe(back());
      expect(inserted).toEqual([]);

      act(() => back().click());
      await frame();
      expect(step()).toBe("list");
      expect(document.activeElement).toBe(listbox());
      expect(listbox().getAttribute("aria-activedescendant")).toBe(
        document.querySelectorAll('[role="option"]')[1]!.id,
      );
    });

    it("tells a screen reader which keys open and add a block", () => {
      open({ at: "end" });
      const hint = document.getElementById(listbox().getAttribute("aria-describedby")!);
      expect(hint?.textContent).toBe("Right arrow shows a block’s details. Enter adds it.");
    });

    it("starts focus on the detail when opened on one block from the palette", async () => {
      open({ at: "selection", component: "Note" });
      expect(step()).toBe("detail");
      await frame();
      expect(document.activeElement).toBe(back());
    });
  });

  it("lists a component declared twice once, as the later file has it", () => {
    const later = Spec.parse({ component: "Callout", label: "Notice", snippet: NOTE_SNIPPET });
    open({ at: "end" }, [...components, later]);
    expect(options()).toEqual(["Notice", "Note"]);
  });
});
