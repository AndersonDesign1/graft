/**
 * Hero: an MDX block (owned code; edit freely).
 *
 * The opening of a page: a large heading, a sentence or two, and an optional
 * button. Use in authored MDX bodies:
 *
 *   <Hero title="Fresh bread, every morning" size="52" button="See the menu" link="/menu">
 *   Baked before seven and sold until it runs out.
 *   </Hero>
 *
 * Wired into the generated `components/mdx-components.ts` map by `graft add`,
 * which also copies `graft/editor/Hero.json`: the settings Studio shows above
 * the block.
 */
import type { ReactNode } from "react";

export type HeroAlign = "left" | "center";
export type HeroBackground = "none" | "soft" | "bold";

export interface HeroProps {
  title?: string;
  /** Heading size in pixels, from 20 to 96. MDX writes it as a string: `size="52"`. */
  size?: string | number;
  align?: HeroAlign;
  /** `soft` and `bold` are classes for your stylesheet, so the colors follow your theme. */
  background?: HeroBackground;
  /** The button's words. Without them there is no button. */
  button?: string;
  /** Where the button goes: a path such as `/menu`, or a full web address. */
  link?: string;
  children?: ReactNode;
}

const SIZE = { min: 20, max: 96, fallback: 52 };
/** Below this screen width the heading shrinks, down to 60% of its size on a phone. */
const FULL_SIZE_FROM = 760;

/**
 * The words in a text prop. MDX passes an attribute written without a value,
 * such as `<Hero title />`, as `true`, so anything but a string counts as empty.
 */
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A number from `52`, `"52"`, `"52px"` or `"-5"`, or NaN for anything else. */
function pixels(value: unknown): number {
  if (typeof value === "number") return value;
  const match = /^([+-]?\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(text(value));
  return match ? Number(match[1]) : Number.NaN;
}

/** A size in pixels, kept between min and max. */
function headingSize(value: unknown): number {
  const parsed = pixels(value);
  if (!Number.isFinite(parsed)) return SIZE.fallback;
  return Math.round(Math.min(SIZE.max, Math.max(SIZE.min, parsed)));
}

/**
 * The link a reader can follow: a path, a `#section`, or a web, mail or phone
 * address. MDX passes attribute values through as they are, so a
 * `javascript:` link would run when clicked. It gets no link instead.
 */
function safeHref(link: unknown): string | undefined {
  const value = text(link);
  if (!value) return undefined;
  // Browsers drop tabs, newlines and spaces inside a scheme, so check without them.
  const bare = [...value].filter((char) => char.charCodeAt(0) > 32).join("");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1]?.toLowerCase();
  if (scheme === undefined) return value;
  return ["http", "https", "mailto", "tel"].includes(scheme) ? value : undefined;
}

export function Hero({ title, size, align, background, button, link, children }: HeroProps) {
  const px = headingSize(size);
  const side: HeroAlign = align === "left" ? "left" : "center";
  // "start" is left on a left-to-right page and right on a right-to-left one.
  const textAlign = side === "left" ? "start" : "center";
  const fill: HeroBackground = background === "none" || background === "bold" ? background : "soft";
  const heading = text(title);
  const words = text(button);
  if (!heading && !children && !words) return null;

  // A heading at 28px or less is already small enough for a phone.
  const phone = Math.max(Math.round(px * 0.6), Math.min(px, 28));
  const fluid = Math.round((px / FULL_SIZE_FROM) * 10000) / 100;

  return (
    <section
      className={`hero hero-${side} hero-bg-${fill}`}
      data-align={side}
      data-background={fill}
      style={{ textAlign }}
    >
      {heading ? (
        <h2
          className="hero-title"
          data-size={px}
          style={{ fontSize: `clamp(${phone}px, ${fluid}vw, ${px}px)`, overflowWrap: "break-word" }}
        >
          {heading}
        </h2>
      ) : null}
      {children ? <div className="hero-text">{children}</div> : null}
      {words ? (
        <p className="hero-actions">
          <a className="button-link button-link-filled" href={safeHref(link)}>
            {words}
          </a>
        </p>
      ) : null}
    </section>
  );
}
