/**
 * Compile-time plugins for rendering MDX safely, shared by every adapter that
 * renders it (@usegraft/sdk-next for React, @usegraft/sdk-vue for Vue). One
 * copy, so a fix to what counts as a safe URL reaches every framework at once.
 */
import { GraftError } from "@usegraft/contracts";
import { COMPONENT_NAMES_EXPORT } from "./tree";

/*
 * Links and sources in restricted MDX can only go somewhere ordinary.
 *
 * `assertSafeMdx` refuses what runs code when the body is compiled. A URL is
 * different: `[Read more](javascript:alert(document.cookie))` is plain
 * Markdown, compiles to an ordinary link, and runs when a visitor clicks it.
 * React 19 blocks `javascript:` URLs. React 18, which the Next.js Pages Router
 * can run on, renders them as they are, and so does Vue. So under restricted trust a URL
 * attribute keeps its value only if it is relative or uses http, https,
 * mailto or tel, on Markdown links and on JSX elements and components alike.
 */

const SAFE_SCHEMES = new Set(["http", "https", "mailto", "tel"]);

/** Attributes that hold a URL, as hast and MDX JSX name them, lowercased with `-` and `:` removed. */
const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "srcset",
  "action",
  "formaction",
  "poster",
  "cite",
  "background",
  "ping",
  "xlinkhref",
]);

/** Attributes dropped under restricted trust: inline styles can cover the page. */
const DROPPED_ATTRIBUTES = new Set(["style"]);

/** Whether a URL is relative or uses a scheme that only navigates. */
export function isSafeUrl(value: string): boolean {
  // Browsers ignore whitespace and control characters inside a URL's scheme,
  // so `java\tscript:` is still javascript.
  let cleaned = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code > 0x20 && code !== 0x7f) cleaned += char.toLowerCase();
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(cleaned)?.[1];
  return scheme === undefined || SAFE_SCHEMES.has(scheme);
}

function safeValue(name: string, value: string): boolean {
  if (name !== "srcset") return isSafeUrl(value);
  return value.split(",").every((candidate) => isSafeUrl(candidate.trim().split(/\s+/)[0] ?? ""));
}

const urlName = (name: string) => name.toLowerCase().replace(/[-:]/g, "");

interface Node {
  type: string;
  children?: Node[];
  properties?: Record<string, unknown>;
  attributes?: Array<{ type: string; name?: string; value?: unknown }>;
}

function clean(node: Node): void {
  if (node.type === "element" && node.properties) {
    for (const [name, value] of Object.entries(node.properties)) {
      const key = urlName(name);
      if (DROPPED_ATTRIBUTES.has(key)) {
        delete node.properties[name];
        continue;
      }
      if (!URL_ATTRIBUTES.has(key)) continue;
      const text = Array.isArray(value) ? value.join(key === "srcset" ? ", " : " ") : value;
      if (typeof text === "string" && !safeValue(key, text)) delete node.properties[name];
    }
  }
  if ((node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") && node.attributes) {
    node.attributes = node.attributes.filter((attribute) => {
      if (attribute.type !== "mdxJsxAttribute" || !attribute.name) return true;
      const key = urlName(attribute.name);
      if (DROPPED_ATTRIBUTES.has(key)) return false;
      if (!URL_ATTRIBUTES.has(key) || typeof attribute.value !== "string") return true;
      return safeValue(key, attribute.value);
    });
  }
  for (const child of node.children ?? []) clean(child);
}

/** The rehype plugin: drops every URL attribute that isn't safe, and every `style` attribute. */
export function rehypeSafeUrls() {
  return (tree: Node) => clean(tree);
}

/**
 * Whether a parsed MDX tree loads a module: `import`, `export … from`,
 * `import()` or `import.meta`. Read from the syntax tree, so a code span or a
 * fenced block that only mentions one is prose, not an import.
 */
function loadsModules(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(loadsModules);
  if (!value || typeof value !== "object") return false;
  if ("type" in value) {
    const node: { type?: unknown; source?: unknown; meta?: { name?: unknown } } = value;
    if (node.type === "ImportDeclaration" || node.type === "ImportExpression") return true;
    if (node.type === "MetaProperty" && node.meta?.name === "import") return true;
    if (
      (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") &&
      node.source
    )
      return true;
  }
  return Object.entries(value).some(([key, child]) => key !== "position" && loadsModules(child));
}

/**
 * Refuses a body that loads modules, which the browser has no bundler to
 * resolve. For MDX compiled on a server and run in the browser, as
 * `prepareMdx` in sdk-next and sdk-vue does.
 */
export function remarkRefuseModules() {
  return (tree: unknown) => {
    if (!loadsModules(tree)) return;
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: "This MDX body imports modules, which prepareMdx can't send to the browser.",
      fix: "Pass the components in MdxContent's components map instead of importing them in the MDX. Only a server-only render path, such as MdxBody in the Next.js App Router, can run imports.",
      details: { reason: "mdx-import" },
    });
  };
}

/** An ECMAScript identifier, the test MDX applies through estree-util-is-identifier-name. */
const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;

/** Whether MDX looks a JSX name up as a component, and throws when it is missing. */
function isComponentName(name: string): boolean {
  return IDENTIFIER.test(name) && !/^[a-z]/.test(name);
}

/** Author ESM that already binds the export name, which a second declaration would break. */
const DECLARES_EXPORT = new RegExp(`\\b${COMPONENT_NAMES_EXPORT}\\b`);

interface MdastNode {
  type: string;
  name?: string | null;
  value?: string;
  data?: { estree?: unknown };
  children?: MdastNode[];
}

/**
 * Lists the components a body uses, such as `Callout`, in an export named
 * COMPONENT_NAMES_EXPORT (from `@usegraft/mdx-safety/tree`), so a renderer
 * can stand in for the ones its `components` lacks. Without that, the
 * compiled body throws "Expected component `Callout` to be defined".
 *
 * The names are the ones MDX checks: a JavaScript identifier that does not
 * start with a lowercase ASCII letter, such as `Callout`, `Büro` or `_Note`,
 * and not a member such as `ui.Card`. Place it after `remarkRefuseModules`:
 * the export it adds loads nothing, and the author did not write it. A
 * full-trust body that declares the name itself is left as it is, since a
 * second declaration would not compile.
 */
export function remarkExportComponentNames() {
  return (tree: MdastNode) => {
    const names = new Set<string>();
    let declared = false;
    const walk = (node: MdastNode): void => {
      const jsx = node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement";
      if (jsx && node.name && isComponentName(node.name)) names.add(node.name);
      if (node.type === "mdxjsEsm" && DECLARES_EXPORT.test(node.value ?? "")) declared = true;
      node.children?.forEach(walk);
    };
    walk(tree);
    if (names.size === 0 || declared) return;
    const elements = [...names].sort().map((value) => ({ type: "Literal", value }));
    const exportNames: MdastNode = {
      type: "mdxjsEsm",
      value: "",
      data: {
        estree: {
          type: "Program",
          sourceType: "module",
          body: [
            {
              type: "ExportNamedDeclaration",
              specifiers: [],
              source: null,
              declaration: {
                type: "VariableDeclaration",
                kind: "const",
                declarations: [
                  {
                    type: "VariableDeclarator",
                    id: { type: "Identifier", name: COMPONENT_NAMES_EXPORT },
                    init: { type: "ArrayExpression", elements },
                  },
                ],
              },
            },
          ],
        },
      },
    };
    tree.children?.push(exportNames);
  };
}
