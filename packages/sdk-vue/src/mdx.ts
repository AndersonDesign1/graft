/**
 * MdxContent: render a body that `prepareMdx` (from `@usegraft/sdk-vue/server`)
 * prepared on the server.
 *
 * Vue renders a page on the server and again in the browser to hydrate it, so
 * this component cannot be async and cannot carry the MDX compiler. The body
 * travels as a tree of plain JSON (see `@usegraft/mdx-safety/tree`), in a
 * server route's response or Nuxt's `useAsyncData` payload, and this turns it
 * back into Vue nodes on both sides with nothing but Vue itself.
 *
 * Nothing in the tree is evaluated: text is text, HTML elements are elements,
 * and a component the body names renders only if `components` has it under
 * that name. When `components` lacks it, its content renders without the
 * wrapper. A page needs no `'unsafe-eval'` in its Content-Security-Policy.
 */
import {
  renderable,
  safeProps,
  type MdxNode,
  type MdxPropValue,
  type MdxTree,
} from "@usegraft/mdx-safety/tree";
import {
  createVNode,
  defineComponent,
  Fragment,
  type Component,
  type PropType,
  type VNode,
  type VNodeArrayChildren,
} from "vue";

export type { MdxNode, MdxTree };

/** Components the MDX body may use, by the name it uses them under. */
export type MdxComponents = Record<string, Component>;

/** HTML elements that cannot hold content. */
const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/** Names Vue reads as instructions to itself, not as attributes. */
const VUE_RESERVED = new Set(["key", "ref", "ref_for", "ref_key", "is"]);

/** The tree's attributes, less what `safeProps` drops and what Vue would act on. */
function attributes(props: Readonly<Record<string, MdxPropValue>>, key: number) {
  const out: Record<string, MdxPropValue> = {};
  for (const [name, value] of Object.entries(safeProps(props))) {
    if (!VUE_RESERVED.has(name.toLowerCase())) out[name] = value;
  }
  return { ...out, key };
}

/**
 * A component takes its content as its default slot. With no content it gets
 * no slot, so `slots.default` stays unset and its own fallback shows.
 */
function slotsOf(children: VNodeArrayChildren | undefined) {
  return children && children.length > 0 ? { default: () => children } : null;
}

function renderNodes(nodes: readonly MdxNode[], components: MdxComponents): VNodeArrayChildren {
  return nodes.flatMap((node, key): (VNode | string)[] => {
    if (node.type === "text") return [node.value];
    if (node.type === "element") {
      // Left out, not rendered as an empty node, which Vue would hydrate as a comment.
      if (!renderable(node.tag)) return [];
      // A tag in capitals (`BR`) is an HTML name; mixed case is SVG and stays as written.
      const tag = node.tag === node.tag.toUpperCase() ? node.tag.toLowerCase() : node.tag;
      const children = VOID.has(tag) ? undefined : renderNodes(node.children, components);
      // An entry for the tag (`a`, `h1`) replaces the element, as it does in
      // compiled MDX. Own entries only, and the props are the checked ones.
      const Override = Object.hasOwn(components, tag) ? components[tag] : undefined;
      if (Override) return [createVNode(Override, attributes(node.props, key), slotsOf(children))];
      return [createVNode(tag, attributes(node.props, key), children)];
    }
    const children = renderNodes(node.children, components);
    // Own entries only: a name such as `constructor` is not a component.
    const Custom = Object.hasOwn(components, node.name) ? components[node.name] : undefined;
    if (!Custom) return [createVNode(Fragment, { key }, children)];
    return [createVNode(Custom, attributes(node.props, key), slotsOf(children))];
  });
}

export const MdxContent = defineComponent({
  name: "MdxContent",
  props: {
    /** What `prepareMdx` returned. An empty tree renders nothing. */
    // SAFETY: Vue's prop type for an array; the tree's readonly nodes are what `prepareMdx` returns.
    tree: { type: Array as PropType<MdxTree>, required: true },
    /** Components the body uses, by name. A name left out renders its content alone. */
    components: {
      // SAFETY: Vue's prop type for a component map is its own `Component`; `MdxComponents` is the same shape.
      type: Object as PropType<MdxComponents>,
      default: () => ({}),
    },
  },
  setup(props) {
    return () =>
      props.tree.length === 0
        ? null
        : createVNode(Fragment, null, renderNodes(props.tree, props.components));
  },
});
