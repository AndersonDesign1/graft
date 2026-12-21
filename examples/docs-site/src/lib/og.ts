/**
 * Open Graph cards: 1200×630 PNGs, built once at prerender.
 *
 * One layout for every page: the lockup (the mark, then `graft.`) at the top
 * and the page's title large at the bottom, on the stage. The description is
 * left off, because every link preview already prints og:description under
 * the picture.
 *
 * satori lays the card out and draws text as vector paths from the font file
 * itself, so the result does not depend on which fonts the build machine has
 * installed. sharp turns that SVG into the PNG social sites require (none of
 * them accept SVG for og:image).
 *
 * Colors are the dark-scheme token values from @usegraft/tokens, written out
 * because satori cannot resolve CSS variables.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createElement, type CSSProperties, type ReactNode } from "react";
import satori from "satori";
import sharp from "sharp";
import { MARK_PATH_LARGE, markSvg } from "./brand-mark";

const require = createRequire(import.meta.url);
const font = (weight: 400 | 600): Buffer =>
  readFileSync(
    require.resolve(`@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-${weight}-normal.woff`),
  );

const INK = "#f2f2ef"; // --n-9
const FAINT = "#bcbcb9"; // --n-7
const STAGE = "#000000"; // --n-0
const MARK = `data:image/svg+xml;base64,${Buffer.from(markSvg(INK, undefined, MARK_PATH_LARGE)).toString("base64")}`;

/** The wordmark's size on the card; the mark and its gap follow the lockup's 0.93em and 0.28em. */
const LOCKUP = 44;

const el = (type: string, style: CSSProperties, children?: ReactNode | ReactNode[]): ReactNode =>
  createElement(type, { style }, children);

export async function renderOgCard(card: {
  title: string;
  /** A word set after the wordmark in the faint colour; the docs cards say "docs". */
  surface?: string;
}): Promise<Buffer> {
  const svg = await satori(
    el(
      "div",
      {
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "76px 84px",
        background: STAGE,
        color: INK,
        fontFamily: "Plex",
      },
      [
        el(
          "div",
          {
            display: "flex",
            alignItems: "center",
            gap: Math.round(LOCKUP * 0.28),
            fontSize: LOCKUP,
            fontWeight: 600,
            letterSpacing: LOCKUP * -0.035,
          },
          [
            createElement("img", {
              key: "mark",
              src: MARK,
              width: Math.round(LOCKUP * 0.93),
              height: Math.round(LOCKUP * 0.93),
            }),
            el("div", { display: "flex" }, [
              el("span", {}, "graft."),
              card.surface
                ? el(
                    "span",
                    { color: FAINT, fontWeight: 400, letterSpacing: 0, marginLeft: LOCKUP * 0.3 },
                    card.surface,
                  )
                : null,
            ]),
          ],
        ),
        el(
          "div",
          {
            display: "flex",
            fontSize: 84,
            fontWeight: 600,
            lineHeight: 1.05,
            letterSpacing: -2.6,
            maxWidth: 980,
            // Even lines, so a title never ends on one word by itself.
            textWrap: "balance",
          },
          card.title,
        ),
      ],
    ),
    {
      width: 1200,
      height: 630,
      fonts: [
        { name: "Plex", data: font(400), weight: 400, style: "normal" },
        { name: "Plex", data: font(600), weight: 600, style: "normal" },
      ],
    },
  );
  return sharp(Buffer.from(svg)).png().toBuffer();
}
