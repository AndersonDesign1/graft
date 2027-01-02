/**
 * Picture: an MDX block (owned code; edit freely).
 *
 * A photo or drawing with an optional caption. Use in authored MDX bodies:
 *
 *   <Picture src="pages/home/shopfront.jpg" alt="The green shop front on Market Street" width="800">
 *   Open every day from seven.
 *   </Picture>
 *
 * `src` is an asset key (a file in your public folder, served at `/<key>`),
 * a path that starts with `/`, or a full web address. If your assets live in
 * a bucket, change `pictureUrl` below to build its public address.
 *
 * Wired into the generated `components/mdx-components.ts` map by `graft add`,
 * which also copies `graft/editor/Picture.json`: the settings Studio shows
 * above the block.
 */
import type { ReactNode } from "react";

export interface PictureProps {
  /** An asset key such as `pages/home/hero.jpg`, a path, or a web address. */
  src?: string;
  /** What the picture shows, for people who can't see it. */
  alt?: string;
  /** Width in pixels, from 160 to 960, or `full` for the whole width. */
  width?: string | number;
  /** The caption. */
  children?: ReactNode;
}

const WIDTH = { min: 160, max: 960, fallback: 800, full: "full" };

/**
 * The words in a text prop. MDX passes an attribute written without a value,
 * such as `<Picture src />`, as `true`, so anything but a string counts as empty.
 */
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A number from `800`, `"800"`, `"800px"` or `"-5"`, or NaN for anything else. */
function pixels(value: unknown): number {
  if (typeof value === "number") return value;
  const match = /^([+-]?\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(text(value));
  return match ? Number(match[1]) : Number.NaN;
}

/** A width in pixels, kept between min and max, or "full". */
function pictureWidth(value: unknown): number | "full" {
  if (text(value).toLowerCase() === WIDTH.full) return "full";
  const parsed = pixels(value);
  if (!Number.isFinite(parsed)) return WIDTH.fallback;
  return Math.round(Math.min(WIDTH.max, Math.max(WIDTH.min, parsed)));
}

/**
 * The address the browser loads. A web address or a path is used as written,
 * and a key becomes a path in the public folder. Any other scheme, such as
 * `javascript:` or `data:`, gets no picture.
 */
function pictureUrl(src: unknown): string | undefined {
  const value = text(src);
  if (!value) return undefined;
  const bare = [...value].filter((char) => char.charCodeAt(0) > 32).join("");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1]?.toLowerCase();
  if (scheme !== undefined) return scheme === "http" || scheme === "https" ? value : undefined;
  if (value.startsWith("/") || value.startsWith("./") || value.startsWith("../")) return value;
  return `/${value}`;
}

export function Picture({ src, alt, width, children }: PictureProps) {
  const url = pictureUrl(src);
  if (!url) return null;
  const size = pictureWidth(width);
  const full = size === "full";

  return (
    <figure
      className={full ? "picture picture-full" : "picture"}
      data-width={size}
      style={full ? { marginInline: 0 } : { maxWidth: `${size}px`, marginInline: "auto" }}
    >
      <img
        className="picture-img"
        src={url}
        // An empty alt tells screen readers to skip the picture, which is
        // right for decoration and wrong for anything else: write one.
        alt={text(alt)}
        loading="lazy"
        decoding="async"
        style={{ display: "block", width: "100%", height: "auto" }}
      />
      {children ? <figcaption className="picture-caption">{children}</figcaption> : null}
    </figure>
  );
}
