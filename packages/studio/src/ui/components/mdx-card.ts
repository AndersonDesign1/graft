/**
 * Render an MDX component block as a card instead of as its source.
 *
 * Milkdown keeps an unbroken JSX block in an inline `html` atom whose `value`
 * attribute holds the raw bytes. That is a gift: a node view can change what the
 * block *looks* like without touching what it *is*, so the serialiser still
 * writes the author's exact source and the round trip stays byte-identical by
 * construction. Nothing here can corrupt a file. Two paths write: the explicit
 * source edit below, which writes precisely what the operator typed, and the
 * settings bar, which splices one prop's value with `writeBlock` and leaves
 * every other byte alone.
 *
 * A block that the parser cannot fully understand keeps its old raw rendering.
 * Falling back is always safe; a card that quietly hid part of a document is not.
 */
// Types only. rich-editor.tsx warns that importing *values* from @milkdown/kit
// and @milkdown/core mixes two module instances and breaks Slice identity; type
// imports are erased at build time, so the kit path is safe here — and it is
// the one @milkdown/prose subpath this package can resolve.
import type { EditorComponentSpec } from "@usegraft/core/contracts";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorView, NodeView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { readBlock } from "../lib/component-block";
import {
  elementSummary,
  parseInline,
  parseMdxElement,
  type MdxElement,
  type MdxNode,
} from "../lib/mdx-element";
import { mountBlockBar, type MountedBlockBar } from "./block-bar";

/** Attributes that read as the element's label rather than as configuration. */
const TITLE_ATTRS = ["title", "label", "name", "heading"];
/** Attributes worth showing as a destination chip. */
const LINK_ATTRS = ["href", "to", "url"];

/**
 * The project's own declarations, by component name.
 *
 * A registry item ships one alongside its component and `graft add` copies both
 * in, so this is the operator's file by the time we read it. It replaces the
 * heuristics above with the component author's actual intent: which prop is the
 * title, which value means "warning". Absent, the heuristics stand — every
 * component rendered fine before declarations existed and still does.
 *
 * Module-level rather than threaded through: node views are constructed by
 * ProseMirror, which has nowhere to put application state, and the alternative
 * is rebuilding the editor whenever the map loads.
 */
let specs: ReadonlyMap<string, EditorComponentSpec> = new Map();

export function setEditorComponentSpecs(list: readonly EditorComponentSpec[]): void {
  specs = new Map(list.map((spec) => [spec.component, spec]));
}

function specFor(name: string): EditorComponentSpec | undefined {
  return specs.get(name);
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const INLINE_TAG = { strong: "strong", code: "code" } as const;

/** A paragraph whose inline markdown is rendered rather than shown as syntax. */
function textBlock(className: string, value: string): HTMLElement {
  const node = el("p", className);
  for (const token of parseInline(value)) {
    if (token.kind === "text") node.append(token.value);
    else node.append(el(INLINE_TAG[token.kind], undefined, token.value));
  }
  return node;
}

function pick(element: MdxElement, names: string[]): string | undefined {
  return element.attributes.find((a) => names.includes(a.name) && !a.expression)?.value;
}

/** The declared title prop when the project named one, else the heuristic. */
function titleOf(element: MdxElement): string | undefined {
  const declared = specFor(element.name)?.titleProp;
  if (declared) return pick(element, [declared]);
  return pick(element, TITLE_ATTRS);
}

function linkOf(element: MdxElement): string | undefined {
  const declared = specFor(element.name)?.linkProp;
  if (declared) return pick(element, [declared]);
  return pick(element, LINK_ATTRS);
}

/** The card's chip text — the declared label, else the component's own name. */
function labelOf(element: MdxElement): string {
  return specFor(element.name)?.label ?? element.name;
}

/**
 * The tone a declaration assigns from one of the element's props, so
 * `type="warning"` on a Callout actually looks like a warning. Unmapped values
 * get no tone rather than a guessed one.
 */
function toneOf(element: MdxElement): string | undefined {
  const tone = specFor(element.name)?.tone;
  if (!tone) return undefined;
  const value = pick(element, [tone.prop]);
  return value ? tone.map[value] : undefined;
}

/** Attributes that are not already shown as the title, the link, or hidden by declaration. */
function restAttributes(element: MdxElement): MdxElement["attributes"] {
  const shown = new Set<string>(specFor(element.name)?.hideProps ?? []);
  const declared = specFor(element.name);
  const titleName =
    declared?.titleProp ??
    element.attributes.find((a) => TITLE_ATTRS.includes(a.name) && !a.expression)?.name;
  const linkName =
    declared?.linkProp ??
    element.attributes.find((a) => LINK_ATTRS.includes(a.name) && !a.expression)?.name;
  if (titleName && pick(element, [titleName]) !== undefined) shown.add(titleName);
  if (linkName && pick(element, [linkName]) !== undefined) shown.add(linkName);
  return element.attributes.filter((a) => !shown.has(a.name));
}

function renderChild(node: MdxNode): HTMLElement {
  if (node.kind === "text") return textBlock("mdx-card-text", node.value);

  const card = el("div", "mdx-card-item");
  const tone = toneOf(node);
  if (tone) card.dataset.tone = tone;
  const title = titleOf(node);
  const head = el("div", "mdx-card-item-head");
  head.append(el("span", "mdx-card-item-name", title ?? labelOf(node)));
  if (title) head.append(el("span", "mdx-card-tag", labelOf(node)));
  card.append(head);

  const link = linkOf(node);
  if (link) card.append(el("span", "mdx-card-link", link));

  const summary = elementSummary(node);
  if (summary) card.append(textBlock("mdx-card-text", summary));

  const rest = restAttributes(node);
  if (rest.length > 0) card.append(renderAttributes(rest));

  for (const child of node.children) {
    if (child.kind === "element") card.append(renderChild(child));
  }
  return card;
}

function renderAttributes(attributes: MdxElement["attributes"]): HTMLElement {
  const list = el("dl", "mdx-card-attrs");
  for (const attribute of attributes) {
    list.append(el("dt", undefined, attribute.name));
    const value = el("dd", attribute.expression ? "is-expression" : undefined, attribute.value);
    list.append(value);
  }
  return list;
}

/** The bar's height and the gap under it, in pixels: what it needs above a block. */
const BAR_ROOM = 56;

/** The nearest box that scrolls this element, or null for the page itself. */
function scrollerOf(node: HTMLElement): HTMLElement | null {
  let scroller = node.parentElement;
  while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement;
  }
  return scroller;
}

/**
 * The node view. Read-only as a card; "Edit source" swaps in a textarea holding
 * the block's own source, which is a far smaller surface than sending the
 * operator to the whole-document Raw MDX tab for one component.
 */
class MdxCardView implements NodeView {
  dom: HTMLElement;
  private editing = false;
  private selected = false;
  /** What `render` replaces. The bar's host sits beside it, so a re-render never moves focus out of the bar. */
  private readonly content: HTMLElement;
  /** The settings bar, while the block is selected and its declaration lists settings. */
  private bar: { host: HTMLElement; view: MountedBlockBar; stop: () => void } | null = null;

  constructor(
    private node: ProseNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
    private element: MdxElement,
  ) {
    this.dom = el("div", "mdx-card");
    this.dom.setAttribute("data-mdx-component", element.name);
    const tone = toneOf(element);
    if (tone) this.dom.dataset.tone = tone;
    // An atom's interior is not editable text; without this ProseMirror would
    // try to place a cursor inside the card's markup.
    this.dom.contentEditable = "false";
    this.content = el("div");
    this.dom.append(this.content);
    this.render();
  }

  private source(): string {
    return String(this.node.attrs.value ?? "");
  }

  private render(): void {
    this.content.replaceChildren(this.editing ? this.renderEditor() : this.renderCard());
    this.syncBar();
  }

  /**
   * Show the bar while the block is selected, not being edited as source,
   * the editor is editable, and its declaration lists settings the block's
   * source can take. Otherwise the card is exactly what it was before.
   */
  private syncBar(): void {
    const settings = specFor(this.element.name)?.settings ?? [];
    const show =
      this.selected &&
      !this.editing &&
      this.view.editable &&
      settings.length > 0 &&
      readBlock(this.source()) !== null;
    if (!show) {
      this.unmountBar();
      return;
    }
    if (!this.bar) {
      // The bar lives outside the editor's markup, laid over the block. A
      // dropdown marks the rest of the page inert while it is open, and inside
      // the editor those marks land on its paragraphs: ProseMirror reads them
      // as edits, moves the selection off this block and the bar closes.
      const host = el("div", "mdx-card-bar");
      // A press in the bar must not move the editor's selection or focus.
      // Fields keep their press so they can take focus.
      host.addEventListener("mousedown", (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest("input, textarea, select")) event.preventDefault();
      });
      this.dom.ownerDocument.body.append(host);
      this.bar = { host, view: mountBlockBar(host), stop: this.followBlock(host) };
    }
    this.bar.view.render({
      source: this.source(),
      name: labelOf(this.element),
      settings,
      onChange: (next) => this.write(next),
      onLeave: () => this.view.focus(),
    });
  }

  /**
   * Keep the bar on the block: above it, or below it when the block sits at
   * the top of what scrolls; hidden while the block is scrolled out of view.
   * Tab from the selected block moves into the bar, so it can be reached
   * without a pointer. Returns what stops all of it.
   */
  private followBlock(host: HTMLElement): () => void {
    const scroller = scrollerOf(this.dom);
    let frame = 0;
    const place = () => {
      frame = 0;
      const block = this.dom.getBoundingClientRect();
      const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
      const below = block.top - box.top < BAR_ROOM;
      host.classList.toggle("is-below", below);
      host.style.left = `${block.left}px`;
      host.style.width = `${block.width}px`;
      host.style.top = `${below ? block.bottom : block.top}px`;
      host.hidden = block.bottom < box.top || block.top > box.bottom;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.shiftKey || !this.selected) return;
      const first = host.querySelector<HTMLElement>("button, input");
      if (!first) return;
      event.preventDefault();
      first.focus();
    };
    place();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    resize?.observe(this.dom);
    resize?.observe(this.view.dom);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    this.view.dom.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      this.view.dom.removeEventListener("keydown", onKey);
    };
  }

  private unmountBar(): void {
    if (!this.bar) return;
    this.bar.stop();
    this.bar.view.unmount();
    this.bar.host.remove();
    this.bar = null;
  }

  /**
   * Write a new source for this block. An attribute step rather than
   * `setNodeMarkup`: that replaces a leaf node outright, which drops the
   * selection and with it the bar the editor is using.
   */
  private write(next: string): void {
    if (next === this.source()) return;
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeAttribute(pos, "value", next));
  }

  selectNode(): void {
    this.selected = true;
    this.dom.classList.add("ProseMirror-selectednode");
    this.syncBar();
  }

  deselectNode(): void {
    this.selected = false;
    this.dom.classList.remove("ProseMirror-selectednode");
    this.unmountBar();
  }

  destroy(): void {
    this.unmountBar();
  }

  private renderCard(): HTMLElement {
    const wrap = el("div", "mdx-card-body");

    const head = el("div", "mdx-card-head");
    head.append(el("span", "mdx-card-name", labelOf(this.element)));
    const edit = el("button", "mdx-card-edit", "Edit source");
    edit.type = "button";
    edit.addEventListener("click", () => {
      this.editing = true;
      this.render();
      this.dom.querySelector("textarea")?.focus();
    });
    head.append(edit);
    wrap.append(head);

    const rest = restAttributes(this.element);
    if (rest.length > 0) wrap.append(renderAttributes(rest));

    const children = el("div", "mdx-card-children");
    for (const child of this.element.children) children.append(renderChild(child));
    if (this.element.children.length > 0) wrap.append(children);

    return wrap;
  }

  private renderEditor(): HTMLElement {
    const wrap = el("div", "mdx-card-body");
    const head = el("div", "mdx-card-head");
    head.append(el("span", "mdx-card-name", labelOf(this.element)));

    const area = el("textarea", "mdx-card-source");
    area.value = this.source();
    area.rows = Math.min(20, this.source().split("\n").length + 1);
    area.spellcheck = false;

    const cancel = el("button", "mdx-card-edit", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => {
      this.editing = false;
      this.render();
    });

    const done = el("button", "mdx-card-edit", "Done");
    done.type = "button";
    done.addEventListener("click", () => {
      const next = area.value;
      this.editing = false;
      // Only dispatch when the bytes actually differ: an open-and-close must
      // not mark the document dirty, the same rule the save path already keeps.
      if (next !== this.source()) {
        const pos = this.getPos();
        if (pos !== undefined) {
          const tr = this.view.state.tr.setNodeMarkup(pos, undefined, {
            ...this.node.attrs,
            value: next,
          });
          this.view.dispatch(tr);
          return; // the update triggers a fresh view
        }
      }
      this.render();
    });

    head.append(cancel, done);
    wrap.append(head, area);
    return wrap;
  }

  /**
   * Keep ProseMirror out of the textarea while it is open. The bar sits
   * outside the editor, so keys typed there never reach its keymap.
   */
  stopEvent(): boolean {
    return this.editing;
  }

  ignoreMutation(): boolean {
    return true;
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) return false;
    const parsed = parseMdxElement(String(node.attrs.value ?? ""));
    // No longer a single component: hand back to the default view so the
    // operator sees their source rather than a card that no longer fits it.
    if (!parsed) return false;

    const changed = node.attrs.value !== this.node.attrs.value;
    this.node = node;
    this.element = parsed;
    // An edit can change the prop the tone reads from, so re-derive it.
    const tone = toneOf(parsed);
    if (tone) this.dom.dataset.tone = tone;
    else delete this.dom.dataset.tone;
    // Re-render on a real change. Without this the DOM kept whatever it was
    // showing when the transaction was dispatched — which, after an edit, is
    // the source textarea, leaving the card stuck in editing state.
    if (changed) this.render();
    return true;
  }
}

/**
 * ProseMirror node views for the editor. Returns a card only for `html` nodes
 * that parse as exactly one component; everything else gets the default view.
 */
// ProseMirror falls back to its default rendering when a node-view constructor
// returns a falsy value, which is exactly what an unparseable block should get.
// `NodeViewConstructor` does not admit that, so the real contract is declared
// here and narrowed once on export rather than lied about at every return.
type FallbackNodeViewConstructor = (
  node: ProseNode,
  view: EditorView,
  getPos: () => number | undefined,
) => NodeView | null;

const nodeViews: Record<string, FallbackNodeViewConstructor> = {
  html: (node, view, getPos) => {
    const parsed = parseMdxElement(String(node.attrs.value ?? ""));
    if (!parsed) return null;
    return new MdxCardView(node, view, getPos, parsed);
  },
};

export const mdxNodeViews = nodeViews as Record<string, NodeViewConstructor>;

/**
 * The card a component block becomes in the canvas, built from its source
 * alone: the Add a block picker shows it as the example of what lands on the
 * page. Read-only, so it has no Edit source button. Null when the source is
 * not exactly one component, which is when the canvas shows raw source too.
 */
export function renderComponentPreview(source: string): HTMLElement | null {
  const element = parseMdxElement(source);
  if (!element) return null;
  const card = el("div", "mdx-card");
  card.setAttribute("data-mdx-component", element.name);
  const tone = toneOf(element);
  if (tone) card.dataset.tone = tone;

  const body = el("div", "mdx-card-body");
  const head = el("div", "mdx-card-head");
  head.append(el("span", "mdx-card-name", labelOf(element)));
  body.append(head);
  const rest = restAttributes(element);
  if (rest.length > 0) body.append(renderAttributes(rest));
  if (element.children.length > 0) {
    const children = el("div", "mdx-card-children");
    for (const child of element.children) children.append(renderChild(child));
    body.append(children);
  }
  card.append(body);
  return card;
}
