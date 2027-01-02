// @vitest-environment jsdom
/**
 * A selected component block shows a bar built from its declaration, and
 * every change in it rewrites one prop of the block's source and nothing
 * else. Driven through a real ProseMirror view with the card node view, so
 * selection, the write and the re-render are the ones the editor runs.
 */
import { EditorComponentSpec } from "@usegraft/core/contracts";
import { baseKeymap } from "@milkdown/kit/prose/commands";
import { keymap } from "@milkdown/kit/prose/keymap";
import { Schema, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { EditorState, NodeSelection, TextSelection } from "@milkdown/kit/prose/state";
import { EditorView } from "@milkdown/kit/prose/view";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mdxNodeViews, setEditorComponentSpecs } from "./mdx-card";

// React reports act() use only where this flag is set.
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

/** The shape Milkdown gives an unbroken JSX block: an inline atom holding its source. */
const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*", group: "block", toDOM: () => ["p", 0] },
    text: { group: "inline" },
    html: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { value: { default: "" } },
      toDOM: (node) => ["span", String(node.attrs.value)],
    },
  },
});

const CALLOUT = EditorComponentSpec.parse({
  component: "Callout",
  label: "Callout",
  titleProp: "title",
  hideProps: ["type"],
  settings: [
    {
      kind: "choice",
      prop: "type",
      label: "Kind",
      options: [
        { value: "info", label: "Note", help: "Something worth knowing" },
        { value: "warning", label: "Warning" },
        { value: "tip", label: "Tip" },
      ],
      default: "info",
    },
    {
      kind: "text",
      prop: "title",
      label: "Title",
      help: "Leave it empty to show the kind's name.",
    },
  ],
});

const HERO = EditorComponentSpec.parse({
  component: "Hero",
  settings: [
    {
      kind: "px",
      prop: "size",
      label: "Size",
      min: 16,
      max: 96,
      step: 2,
      presets: [24, 32, 48],
      default: 32,
      full: { value: "full", label: "Full width" },
    },
  ],
});

const PLAIN = EditorComponentSpec.parse({ component: "Plain" });

let host: HTMLElement;
let view: EditorView;

function mount(...sources: string[]): void {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("Before.")]),
    ...sources.map((value) => schema.node("paragraph", null, [schema.node("html", { value })])),
  ]);
  host = document.createElement("div");
  document.body.append(host);
  view = new EditorView(host, {
    // The editor's own keys, so a key that leaks out of the bar shows.
    state: EditorState.create({ doc, plugins: [keymap(baseKeymap)] }),
    nodeViews: mdxNodeViews,
  });
}

/** Where a block sits in the document: the first one, unless told otherwise. */
function blockPos(index = 0): number {
  const found: number[] = [];
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === "html") found.push(pos);
  });
  return found[index]!;
}

function block(index = 0): ProseNode {
  return view.state.doc.nodeAt(blockPos(index))!;
}

function select(index = 0): void {
  act(() => {
    view.dispatch(
      view.state.tr.setSelection(NodeSelection.create(view.state.doc, blockPos(index))),
    );
  });
}

function bar(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".block-bar");
}

function button(name: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
  if (!found) throw new Error(`no button "${name}"`);
  return found;
}

function click(element: HTMLElement): void {
  act(() => {
    element.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    element.click();
  });
}

function option(name: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((item) =>
    item.textContent?.startsWith(name),
  );
  if (!found) throw new Error(`no option "${name}"`);
  return found;
}

/** Sets an input's value the way React hears typing. */
function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function key(target: HTMLElement, init: KeyboardEventInit): void {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
}

function sizeBox(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[aria-label="Size in pixels"]')!;
}

beforeEach(() => {
  setEditorComponentSpecs([CALLOUT, HERO, PLAIN]);
});

afterEach(() => {
  act(() => view.destroy());
  host.remove();
  document.body.replaceChildren();
  setEditorComponentSpecs([]);
});

describe("the block's settings bar", () => {
  it("shows when the block is selected and goes when it is not", () => {
    mount('<Callout type="warning">\nMind the gap.\n</Callout>');
    expect(bar()).toBeNull();

    select();
    expect(bar()?.getAttribute("aria-label")).toBe("Callout settings");
    expect(button("KindWarning").textContent).toBe("KindWarning");
    expect(button("Title").getAttribute("aria-haspopup")).toBe("dialog");

    act(() => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    });
    expect(bar()).toBeNull();
  });

  it("keeps a press in the bar from moving the editor's selection, but lets a field take it", () => {
    mount('<Callout type="warning" title="Careful">\nMind the gap.\n</Callout>');
    select();
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button("KindWarning").dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);

    click(button("Title"));
    const field = document.querySelector<HTMLInputElement>(".block-bar-field input");
    const fieldPress = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    field?.dispatchEvent(fieldPress);
    expect(fieldPress.defaultPrevented).toBe(false);
  });

  it("lays the bar over the block from outside the editor, and Tab moves into it", () => {
    mount('<Callout type="warning" title="Careful">\nMind the gap.\n</Callout>');
    select();
    const barHost = document.querySelector<HTMLElement>(".mdx-card-bar")!;
    // A dropdown marks everything outside itself inert; inside the editor
    // those marks would read as edits and move the selection off the block.
    expect(view.dom.contains(barHost)).toBe(false);
    expect(barHost.style.top).not.toBe("");

    view.focus();
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => {
      view.dom.dispatchEvent(tab);
    });
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button("KindWarning"));
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
  });

  it("keeps the phone bar inside the host that follows the block", () => {
    const real = globalThis.matchMedia;
    globalThis.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof matchMedia;
    try {
      mount('<Callout type="warning" title="Careful">\nMind the gap.\n</Callout>');
      select();
      const barHost = document.querySelector<HTMLElement>(".mdx-card-bar")!;
      expect(bar()?.classList.contains("is-docked")).toBe(true);
      // Hiding the host, as scrolling the block away does, hides the bar too.
      expect(barHost.contains(bar())).toBe(true);
    } finally {
      globalThis.matchMedia = real;
    }
  });

  it("leaves a block with no settings as it was", () => {
    mount("<Plain>\nWords.\n</Plain>");
    select();
    expect(bar()).toBeNull();
    expect(document.querySelector(".mdx-card-bar")).toBeNull();
  });

  it("writes a picked choice into that prop and nowhere else", () => {
    mount("<Callout   type=\"warning\" title='Heads up'>\nMind the gap.\n</Callout>");
    select();
    click(button("KindWarning"));
    expect(document.querySelector('[role="menu"]')?.textContent).toContain(
      "Something worth knowing",
    );
    click(option("Tip"));

    expect(block().attrs.value).toBe(
      "<Callout   type=\"tip\" title='Heads up'>\nMind the gap.\n</Callout>",
    );
    // The bar stays with the block and shows the new value.
    expect(button("KindTip").textContent).toBe("KindTip");
  });

  it("shows the default for a missing prop and adds it when picked", () => {
    mount("<Callout>\nMind the gap.\n</Callout>");
    select();
    expect(button("KindNote").textContent).toBe("KindNote");
    click(button("KindNote"));
    click(option("Warning"));
    expect(block().attrs.value).toBe('<Callout type="warning">\nMind the gap.\n</Callout>');
  });

  it("writes the words as they are typed, and removes the prop when emptied", () => {
    mount('<Callout type="tip">\nMind the gap.\n</Callout>');
    select();
    click(button("Title"));
    const title = document.querySelector<HTMLInputElement>(".block-bar-words input")!;
    expect(title.value).toBe("");

    type(title, "Before you start");
    expect(block().attrs.value).toBe(
      '<Callout type="tip" title="Before you start">\nMind the gap.\n</Callout>',
    );

    type(title, 'Say "hi"');
    expect(block().attrs.value).toBe(
      '<Callout type="tip" title=\'Say "hi"\'>\nMind the gap.\n</Callout>',
    );

    // Both quote marks can't sit in one value: the field keeps the text and
    // says why, and the file keeps its last good value.
    type(title, `It's "fine"`);
    expect(title.value).toBe(`It's "fine"`);
    expect(document.querySelector(".block-bar-words")?.textContent).toContain(
      "Use either ' or \", not both.",
    );
    expect(block().attrs.value).toBe(
      '<Callout type="tip" title=\'Say "hi"\'>\nMind the gap.\n</Callout>',
    );

    type(title, "");
    expect(block().attrs.value).toBe('<Callout type="tip">\nMind the gap.\n</Callout>');
  });

  it("clamps a typed size, steps it, and writes a plain number", () => {
    mount('<Hero size="40" />');
    select();
    expect(sizeBox().value).toBe("40");

    type(sizeBox(), "500");
    key(sizeBox(), { key: "Enter" });
    expect(block().attrs.value).toBe('<Hero size="96" />');

    click(button("Decrease size"));
    expect(block().attrs.value).toBe('<Hero size="94" />');

    key(sizeBox(), { key: "ArrowDown", shiftKey: true });
    expect(block().attrs.value).toBe('<Hero size="74" />');

    key(sizeBox(), { key: "ArrowUp" });
    expect(block().attrs.value).toBe('<Hero size="76" />');

    type(sizeBox(), "3");
    key(sizeBox(), { key: "Enter" });
    expect(block().attrs.value).toBe('<Hero size="16" />');
    expect(button("Decrease size").disabled).toBe(true);
  });

  it("keeps the editor's keys away from the bar", () => {
    mount('<Hero size="40" />');
    select();
    // In the editor, Backspace deletes the selected block. In the size box it
    // only edits the number.
    key(sizeBox(), { key: "Backspace" });
    expect(block().attrs.value).toBe('<Hero size="40" />');
  });

  it("puts a typed size back on Escape without writing", () => {
    mount('<Hero size="40" />');
    select();
    type(sizeBox(), "60");
    key(sizeBox(), { key: "Escape" });
    expect(sizeBox().value).toBe("40");
    expect(block().attrs.value).toBe('<Hero size="40" />');
  });

  it("writes a common size, or full width as its declared value", () => {
    mount("<Hero />");
    select();
    expect(sizeBox().value).toBe("32");

    click(button("Size: common sizes"));
    click(option("48"));
    expect(block().attrs.value).toBe('<Hero size="48" />');

    click(button("Size: common sizes"));
    click(option("Full width"));
    expect(block().attrs.value).toBe('<Hero size="full" />');
    expect(sizeBox().value).toBe("Full width");

    // A step from full width starts at the largest size.
    click(button("Decrease size"));
    expect(block().attrs.value).toBe('<Hero size="94" />');
  });

  it("can't set a prop the source writes as code, and says why", () => {
    mount("<Hero size={big} />");
    select();
    expect(sizeBox()).toBeNull();
    const off = button("SizeCode");
    expect(off.getAttribute("aria-disabled")).toBe("true");
    const reason = document.getElementById(off.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe("Set by code in the source. Use Edit source to change it.");
    click(off);
    expect(block().attrs.value).toBe("<Hero size={big} />");
  });

  it("disables a words field whose prop is code", () => {
    mount("<Callout title={heading}>\nMind the gap.\n</Callout>");
    select();
    click(button("Title"));
    const title = document.querySelector<HTMLInputElement>(".block-bar-words input")!;
    expect(title.disabled).toBe(true);
    expect(document.querySelector(".block-bar-words")?.textContent).toContain(
      "Set by code in the source.",
    );
  });

  it("closes an open list when another block is selected, and writes nothing", () => {
    mount('<Callout type="tip">\nOne.\n</Callout>', '<Callout type="warning">\nTwo.\n</Callout>');
    select(0);
    click(button("KindTip"));
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    select(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelectorAll(".block-bar")).toHaveLength(1);
    expect(button("KindWarning").textContent).toBe("KindWarning");
    expect(block(0).attrs.value).toBe('<Callout type="tip">\nOne.\n</Callout>');
  });

  it("closes a list on Escape and gives focus back to its button", async () => {
    mount('<Callout type="tip">\nOne.\n</Callout>');
    select();
    const trigger = button("KindTip");
    act(() => trigger.focus());
    act(() => trigger.click());
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    // A browser moves focus into the list as it opens; jsdom does not.
    act(() => menu.focus());
    key(menu, { key: "Escape" });
    await act(async () => {
      await new Promise((done) => requestAnimationFrame(done));
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
    expect(bar()).not.toBeNull();
  });

  it("gives the keys back to the editor on Escape, with the block still selected", () => {
    mount('<Hero size="40" />');
    select();
    act(() => sizeBox().focus());
    key(sizeBox(), { key: "Escape" });
    expect(document.activeElement).toBe(view.dom);
    expect(bar()).not.toBeNull();
  });

  it("hides while the source is open and comes back after", () => {
    mount('<Callout type="tip">\nMind the gap.\n</Callout>');
    select();
    // The card's own buttons are ProseMirror's to see; only the click matters here.
    act(() => button("Edit source").click());
    expect(bar()).toBeNull();
    act(() => button("Cancel").click());
    expect(bar()).not.toBeNull();
  });
});
