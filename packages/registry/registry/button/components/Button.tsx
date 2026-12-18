/**
 * Button: an MDX block (owned code; edit freely).
 *
 * A link that looks like a button, for the thing you want people to do next.
 * The block's body is the button's words. Use in authored MDX bodies:
 *
 *   <Button link="/contact" variant="filled" align="left">
 *   Book a table
 *   </Button>
 *
 * Wired into the generated `components/mdx-components.ts` map by `graft add`,
 * which also copies `graft/editor/Button.json`: the settings Studio shows
 * above the block.
 */
import { Children, Fragment, isValidElement, type ReactNode } from "react";

export type ButtonVariant = "filled" | "outline";
export type ButtonAlign = "left" | "center";

export interface ButtonProps {
  /** Where the button goes: a path such as `/contact`, or a full web address. */
  link?: string;
  /**
   * `filled` for the main thing to do, `outline` for a second, quieter choice.
   * Not called `style`: Graft drops every `style` attribute from MDX it does
   * not fully trust, so a prop by that name would never arrive.
   */
  variant?: ButtonVariant;
  align?: ButtonAlign;
  /** The button's words. */
  children?: ReactNode;
}

/**
 * The link a reader can follow: a path, a `#section`, or a web, mail or phone
 * address. MDX passes attribute values through as they are, so a
 * `javascript:` link would run when clicked. It gets no link instead.
 */
function safeHref(link: unknown): string | undefined {
  // MDX passes an attribute written without a value, such as `<Button link>`,
  // as `true`, so anything but a string counts as no link.
  const value = typeof link === "string" ? link.trim() : "";
  if (!value) return undefined;
  // Browsers drop tabs, newlines and spaces inside a scheme, so check without them.
  const bare = [...value].filter((char) => char.charCodeAt(0) > 32).join("");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1]?.toLowerCase();
  if (scheme === undefined) return value;
  return ["http", "https", "mailto", "tel"].includes(scheme) ? value : undefined;
}

/** Tags that sit inside a line of text, such as `strong` or `code`. */
const INLINE = new Set([
  ..."a abbr b bdi bdo br cite code data del dfn em i img ins kbd mark".split(" "),
  ..."q s samp small span strong sub sup time u var wbr".split(" "),
]);

const isInline = (child: ReactNode): boolean =>
  typeof child === "string" ||
  typeof child === "number" ||
  (isValidElement(child) && typeof child.type === "string" && INLINE.has(child.type));

/**
 * The words without the paragraphs MDX puts around a body written on its own
 * lines. A paragraph inside a link would break the button's line, so two
 * paragraphs become one line of words. A site can give MDX its own `p`
 * component, so a paragraph is any part that is not inline: when the body has
 * no inline part at its top, each part is a wrapper and its words are inside.
 */
function words(children: ReactNode): ReactNode[] {
  const top = Children.toArray(children).filter(
    (child) => !(typeof child === "string" && !child.trim()),
  );
  const wrapped = top.length > 0 && !top.some(isInline);
  const parts = top.flatMap((child) => {
    const inner =
      wrapped && isValidElement<{ children?: ReactNode }>(child) ? child.props.children : child;
    if (inner === undefined || inner === null || typeof inner === "boolean") return [];
    if (typeof inner === "string") return inner.trim() ? [inner.trim()] : [];
    return [inner];
  });
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? " " : null}
      {part}
    </Fragment>
  ));
}

export function Button({ link, variant, align, children }: ButtonProps) {
  const label = words(children);
  if (label.length === 0) return null;
  const look: ButtonVariant = variant === "outline" ? "outline" : "filled";
  const side: ButtonAlign = align === "center" ? "center" : "left";
  // "start" is left on a left-to-right page and right on a right-to-left one.
  const textAlign = side === "left" ? "start" : "center";

  return (
    <div className={`button-row button-row-${side}`} data-align={side} style={{ textAlign }}>
      <a className={`button-link button-link-${look}`} data-variant={look} href={safeHref(link)}>
        {label}
      </a>
    </div>
  );
}
