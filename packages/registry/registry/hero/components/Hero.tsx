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

/** A size in pixels from `52` or `"52"` or `"52px"`, kept between min and max. */
function headingSize(value: string | number | undefined): number {
  const match =
    typeof value === "number" ? null : /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(value ?? "");
  const parsed = typeof value === "number" ? value : match ? Number(match[1]) : Number.NaN;
  if (!Number.isFinite(parsed)) return SIZE.fallback;
  return Math.round(Math.min(SIZE.max, Math.max(SIZE.min, parsed)));
}

/**
 * The link a reader can follow: a path, a `#section`, or a web, mail or phone
 * address. MDX passes attribute values through as they are, so a
 * `javascript:` link would run when clicked. It gets no link instead.
 */
function safeHref(link: string | undefined): string | undefined {
  const value = link?.trim();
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
  const heading = title?.trim();
  const words = button?.trim();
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
