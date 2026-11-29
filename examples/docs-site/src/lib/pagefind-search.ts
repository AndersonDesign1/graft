/**
 * Docs search for the Cloudflare build, where there is no /api/search: the
 * same results, from the Pagefind index the build writes to /pagefind (see
 * cloudflare/ in astro.config.mjs). Pagefind's hits are reshaped into the
 * hits /api/search works from, so toSearchResults builds the dialog's
 * entries exactly as it does on Vercel. Pagefind matches word prefixes on its
 * own, which covers what search-expand does for the server route.
 */
import { toSearchResults, type SortedResult } from "./search-results";

interface PagefindHit {
  data(): Promise<{ excerpt: string; content: string; meta: { title?: string; slug?: string } }>;
}
interface Pagefind {
  search(query: string): Promise<{ results: PagefindHit[] } | null>;
}

const PAGEFIND = "/pagefind/pagefind.js";

/**
 * Pagefind's excerpt is HTML: entities escaped, matches in <mark>. The hit
 * format wants plain text with matches in <b> (markSnippet does the escaping).
 */
function toSnippet(excerpt: string): string {
  return excerpt
    .replaceAll("<mark>", "<b>")
    .replaceAll("</mark>", "</b>")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}
let loading: Promise<Pagefind> | null = null;

function load(): Promise<Pagefind> {
  loading ??= import(/* @vite-ignore */ PAGEFIND).catch((error: unknown) => {
    loading = null;
    throw error;
  }) as Promise<Pagefind>;
  return loading;
}

export const pagefindClient = {
  async search(query: string): Promise<SortedResult[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const pagefind = await load();
    const found = await pagefind.search(trimmed);
    if (!found) return [];
    const top = await Promise.all(found.results.slice(0, 8).map((hit) => hit.data()));
    return toSearchResults(
      top.map((doc) => ({
        slug: doc.meta.slug ?? "",
        title: doc.meta.title ?? doc.meta.slug ?? "",
        body: doc.content,
        snippet: toSnippet(doc.excerpt),
      })),
      trimmed,
    );
  },
};
