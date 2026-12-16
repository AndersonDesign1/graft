/**
 * MdxContent: render MDX that `prepareMdx` (from `@usegraft/sdk-vue/server`)
 * compiled on the server.
 *
 * Vue renders a page on the server and again in the browser to hydrate it, so
 * this component cannot be async and cannot carry the MDX compiler. The
 * compiled body travels as a string, in a server route's response or Nuxt's
 * `useAsyncData` payload, and this turns it back into Vue nodes on both sides
 * with nothing but Vue itself.
 *
 * It runs the compiled body with `new Function`, as sdk-next's MdxContent
 * does. That body was checked against the trust rule by `prepareMdx`, so the
 * string must come from your server, never from user input. A page served with
 * a Content-Security-Policy needs `'unsafe-eval'` in `script-src` for it.
 */
import { COMPONENT_NAMES_EXPORT } from "@usegraft/mdx-safety/tree";
import {
  createVNode,
  defineComponent,
  Fragment,
  h,
  isVNode,
  type Component,
  type PropType,
  type VNode,
  type VNodeTypes,
} from "vue";

/** Components the MDX body may use, by the name it uses them under. */
export type MdxComponents = Record<string, Component>;

interface CompiledMdx {
  default: Component;
  [COMPONENT_NAMES_EXPORT]?: unknown;
}

/**
 * Stands in for a component the body names and `components` lacks: it renders
 * the content alone, as every other Graft adapter does, where MDX would throw
 * "Expected component to be defined".
 */
const ContentOnly = defineComponent({
  name: "MdxContentOnly",
  // Its attributes, such as a Callout's `type`, have no element to land on.
  inheritAttrs: false,
  setup(_, { slots }) {
    return () => slots.default?.();
  },
});

/** The site's components, plus a stand-in for each name the body uses that it lacks. */
function withStandIns(components: MdxComponents, names: unknown) {
  const missing = Array.isArray(names)
    ? names.filter((name): name is string => typeof name === "string" && !(name in components))
    : [];
  return Object.assign(
    Object.create(null),
    Object.fromEntries(missing.map((name) => [name, ContentOnly])),
    components,
  );
}

interface JsxProps {
  children?: unknown;
  key?: string;
  [name: string]: unknown;
}

/**
 * The JSX runtime the compiled body calls, over Vue's `createVNode`, which
 * takes children of any shape where `h`'s overloads do not.
 *
 * Vue's own `vue/jsx-runtime` passes a component's children as a plain value,
 * which works but makes Vue warn on every component with content. A component
 * takes its content as a slot, so children go in as the default slot. Elements
 * and fragments take children directly.
 */
function jsx(type: VNodeTypes, props: JsxProps, key?: string): VNode {
  const { children, ...rest } = props;
  if (key !== undefined) rest.key = key;
  if (typeof type !== "string" && type !== Fragment && children !== undefined) {
    return createVNode(type, rest, { default: () => children });
  }
  // A lone child node in an element is read as a slots object and dropped
  // unless it is in an array, which is what `h` does for it too.
  return createVNode(type, rest, isVNode(children) ? [children] : children);
}

const runtime = { Fragment, jsx, jsxs: jsx };

export const MdxContent = defineComponent({
  name: "MdxContent",
  props: {
    /** The string prepareMdx returned. Empty renders nothing. */
    code: { type: String, required: true },
    /** Components the body uses, by name. A name left out renders its content alone. */
    components: { type: Object as PropType<MdxComponents>, default: () => ({}) },
  },
  setup(props) {
    let compiledFor: string | undefined;
    let module: CompiledMdx | undefined;
    return () => {
      if (props.code.length === 0) return null;
      if (module === undefined || props.code !== compiledFor) {
        // A function body that takes the JSX runtime and returns the module.
        const compiled: CompiledMdx = new Function(props.code)(runtime);
        module = compiled;
        compiledFor = props.code;
      }
      // Own entries only, with no prototype: the compiled body destructures
      // names straight off this object, so a plain `{}` would let
      // `<constructor.constructor />` find `Object` and `Function`.
      const components = withStandIns(
        Object.assign(Object.create(null), props.components),
        module[COMPONENT_NAMES_EXPORT],
      );
      return h(module.default, { components });
    };
  },
});
