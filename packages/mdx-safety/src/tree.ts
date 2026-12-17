/**
 * @usegraft/mdx-safety/tree: the shape of a prepared MDX body, and the guard
 * every renderer of one applies.
 *
 * `prepareMdx` (from `@usegraft/mdx-safety/prepare`) parses a body into this
 * tree on the server. Each framework's `MdxContent` renders it: Next.js,
 * Vue, Svelte, React and Astro alike. Nothing in the tree is evaluated, so a renderer needs no
 * MDX compiler and no `new Function`.
 *
 * Safe to import in the browser: this file has no dependencies.
 */

/** An attribute value the tree carries. `true` is an attribute with no value. */
export type MdxPropValue = string | number | boolean;

/** One node of a prepared body. */
export type MdxNode =
  | { readonly type: "text"; readonly value: string }
  | {
      readonly type: "element";
      /** An HTML element name, such as `p`, `a` or `table`. */
      readonly tag: string;
      /**
       * Set on an element the body wrote as JSX (`<a href="/x">`), as opposed
       * to one Markdown made (`[text](/x)`). A component map's entry for the
       * tag replaces Markdown's elements only, as it does in compiled MDX.
       */
      readonly jsx?: true;
      readonly props: Readonly<Record<string, MdxPropValue>>;
      readonly children: readonly MdxNode[];
    }
  | {
      readonly type: "component";
      /** The name the body uses, such as `Callout`, looked up in `components`. */
      readonly name: string;
      readonly props: Readonly<Record<string, MdxPropValue>>;
      readonly children: readonly MdxNode[];
    };

/** A prepared body: what `prepareMdx` returns and `MdxContent` renders. */
export type MdxTree = readonly MdxNode[];

/*
 * A second check at render, for a tree that did not come from prepareMdx: one
 * stored, edited or built by hand. prepareMdx refuses these at parse time;
 * a renderer drops them, so MdxContent never puts a script on the page.
 */

/**
 * Elements a body may not use: ones that load or run code, redirect the page,
 * pull in outside styles, post a form, rewrite relative URLs, or animate a
 * link's target. Lowercase, compared case-insensitively. The one list for the
 * checker at write time and every renderer at render time.
 */
export const BLOCKED_ELEMENTS: ReadonlySet<string> = new Set([
  "script",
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
  "animatemotion",
  "animatetransform",
]);

/** `on…` handlers, and attributes a renderer may treat as raw HTML. */
const UNSAFE_ATTRIBUTE = /^(on[a-z]|innerhtml$|outerhtml$|dangerouslysetinnerhtml$)/i;

/** An HTML or custom element name. Anything else (`script `, `a b`) is refused. */
const ELEMENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/i;

/** Whether an element may render at all: a plain element name that is not blocked. */
export function renderable(tag: string): boolean {
  return ELEMENT_NAME.test(tag) && !BLOCKED_ELEMENTS.has(tag.toLowerCase());
}

/** An attribute name with nothing a renderer could write as markup around it. */
const ATTRIBUTE_NAME = /^[a-z_:][a-z0-9_.:-]*$/i;

/** The props without handlers, raw-HTML attributes, or names that are not attribute names. */
export function safeProps(
  props: Readonly<Record<string, MdxPropValue>>,
): Record<string, MdxPropValue> {
  return Object.fromEntries(
    Object.entries(props).filter(
      ([name]) => ATTRIBUTE_NAME.test(name) && !UNSAFE_ATTRIBUTE.test(name),
    ),
  );
}

/**
 * For the one renderer that runs the MDX compiler's output instead of this
 * tree (sdk-next's `MdxBody`, in a Server Component): the export a compiled body lists the component
 * names it uses in, such as `["Callout"]`. `remarkExportComponentNames` (from
 * `@usegraft/mdx-safety`) writes it; the renderer gives each name its
 * `components` lacks a stand-in that renders only the content, which is what
 * `renderable` and the tree renderers do for a missing component.
 */
export const COMPONENT_NAMES_EXPORT = "graftComponentNames";
