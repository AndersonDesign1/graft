/**
 * /sitemap.xml — every marketing page and every doc, so search engines find
 * the docs without crawling the sidebar. robots.txt points here.
 *
 * Like llms.txt, it is prerendered, so the origin comes from the configured
 * `site`, never from a request: a prerendered route has none, and Astro's
 * placeholder would ship localhost links.
 */
import type { APIRoute } from "astro";
import { getGraft } from "../lib/graft";
import { textResponse } from "../lib/llms";

/** The marketing pages, in nav order. Docs are listed from the index. */
const PAGES = ["/", "/start", "/agents", "/studio", "/why", "/compare", "/security"];

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const GET: APIRoute = async ({ site, url }) => {
  const origin = (site ?? url).origin;
  const docs = await getGraft().listContent("docs");
  const entries = [
    ...PAGES.map((path) => ({
      loc: new URL(path, origin).href,
      lastmod: undefined as string | undefined,
    })),
    ...docs.map((doc) => ({
      loc: new URL(`/docs/${doc.slug}`, origin).href,
      lastmod: doc.updatedAt.toISOString().slice(0, 10),
    })),
  ];
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      ({ loc, lastmod }) =>
        `  <url><loc>${escape(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`,
    ),
    "</urlset>",
    "",
  ].join("\n");
  return textResponse(body, "application/xml");
};
