/**
 * Studio, with nothing behind it.
 *
 * The landing previews embed the real Studio bundle (`packages/studio/dist/ui`)
 * in an iframe. A static site has no Studio API, so this script answers
 * `/api/studio/v1/*` from responses recorded against a real `graft studio`
 * running on this site's own content. It loads before the app's module.
 *
 * Reads are replayed, and searches and filters are worked out from the
 * recorded lists, so a visitor can look around freely. A field edit
 * (`PUT /entry`) is kept in memory, so the entry reads back changed and shows
 * as a draft until the frame reloads; nothing is saved anywhere.
 * Everything else that writes is refused with a GraftError-shaped body, so
 * Studio prints the reason and the fix the way it prints any other.
 */
(() => {
  const API = "/api/studio/v1";
  const THEME_KEY = "graft-studio-theme";

  // The page that embeds the frame says which scheme it is in.
  const theme = new URLSearchParams(location.search).get("theme");
  if (theme === "light" || theme === "dark") {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* private mode: Studio follows the system scheme instead */
    }
    document.documentElement.dataset.theme = theme;
  }
  addEventListener("message", (event) => {
    if (event.origin !== location.origin) return;
    const next = event.data?.graftStudioTheme;
    if (next !== "light" && next !== "dark") return;
    document.documentElement.dataset.theme = next;
  });

  // Studio focuses a field and scrolls the open row into view when an entry
  // loads. Inside a frame both would also scroll the page that embeds it, so
  // a visitor reading the landing page would be thrown down to the frame.
  // Keep both inside this document.
  if (window.parent !== window) {
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      focus.call(this, { ...options, preventScroll: true });
    };
    Element.prototype.scrollIntoView = function () {
      for (let box = this.parentElement; box; box = box.parentElement) {
        const overflow = getComputedStyle(box).overflowY;
        if (box.scrollHeight <= box.clientHeight) continue;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        const target = this.getBoundingClientRect();
        const view = box.getBoundingClientRect();
        if (target.top < view.top) box.scrollTop -= view.top - target.top;
        else if (target.bottom > view.bottom) box.scrollTop += target.bottom - view.bottom;
        return;
      }
    };
  }

  const realFetch = window.fetch.bind(window);
  // Next to this script, not the page: the page's own URL can lose its
  // trailing slash on some hosts.
  const here = document.currentScript?.src ?? location.href;
  const fixtures = realFetch(new URL("./demo-fixtures.json", here)).then((res) => res.json());

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });

  /** The fixture key for a request: its path under the API, params sorted, no branch. */
  const keyOf = (url) => {
    const params = new URLSearchParams(url.search);
    params.delete("branch");
    params.sort();
    const query = params.toString();
    return url.pathname.slice(API.length) + (query ? `?${query}` : "");
  };

  const refuse = () =>
    json(
      {
        error: "DEMO_READ_ONLY",
        message: "This Studio is a demo with no project behind it.",
        fix: "Run npx @usegraft/cli@latest init in your repo, then graft studio.",
      },
      403,
    );

  /** One frontmatter value as YAML. Text that YAML would read as anything
   * else (a number, true, a list) or that spans lines is written quoted;
   * JSON is valid YAML for quoted text and lists. */
  const yamlValue = (value) =>
    typeof value === "string" &&
    /^[^\s"'[{>|&*!%@`#,?-][^:#\n]*$/.test(value) &&
    value.trim() === value &&
    !/^(-?\d+(\.\d+)?|true|false|null|~)$/i.test(value)
      ? value
      : JSON.stringify(value);

  /** The file Studio's source mode shows, built from the fields and the body. */
  const toRaw = (data, body) => {
    const lines = Object.entries(data ?? {}).map(([key, value]) => `${key}: ${yamlValue(value)}`);
    return `---\n${lines.join("\n")}\n---\n\n${body ?? ""}`;
  };

  /** Fields and body read back from a source edit, or null when the demo cannot read it. */
  const fromRaw = (raw) => {
    const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!match) return null;
    const data = {};
    for (const line of match[1].split("\n")) {
      if (!line.trim() || line.startsWith("#")) continue;
      const at = line.indexOf(":");
      const text = line.slice(at + 1).trim();
      // Nested fields and block text need a real YAML parser the demo lacks.
      if (at < 1 || /^[\s-]/.test(line) || /^[>|]/.test(text) || text === "") return null;
      let value = text;
      if (/^["[{]/.test(text)) {
        try {
          value = JSON.parse(text);
        } catch {
          return null;
        }
      } else if (/^'.*'$/.test(text)) value = text.slice(1, -1).replaceAll("''", "'");
      else if (/^'/.test(text)) return null;
      else if (/^-?\d+(\.\d+)?$/.test(text)) value = Number(text);
      else if (/^(true|false)$/i.test(text)) value = text.toLowerCase() === "true";
      else if (/^(null|~)$/i.test(text)) value = null;
      data[line.slice(0, at).trim()] = value;
    }
    return { data, body: match[2].replace(/^\n/, "") };
  };

  const refuseSource = () =>
    json(
      {
        error: "DEMO_SOURCE_UNSUPPORTED",
        message: "This demo saves source edits only for flat frontmatter.",
        fix: "Switch to the form to edit this entry.",
      },
      422,
    );

  async function saveEntry(init) {
    const data = await fixtures;
    const request = JSON.parse(init?.body ?? "{}");
    const key = `/entry?collection=${request.collection}&slug=${request.slug}`;
    const entry = data[key];
    if (!entry) return refuse();
    // Source mode sends the whole file; the form sends fields and body.
    // Keep both forms in step so a reopened entry shows the latest edit.
    if (typeof request.raw === "string") {
      const parsed = fromRaw(request.raw);
      if (!parsed) return refuseSource();
      entry.raw = request.raw;
      entry.data = parsed.data;
      entry.body = parsed.body;
    } else {
      if (request.data) entry.data = request.data;
      if (typeof request.body === "string") entry.body = request.body;
      entry.raw = toRaw(entry.data, entry.body);
    }
    entry.status = "changed";
    const drafts = data["/drafts"];
    const listed = drafts?.changes.find((change) => change.path === entry.path);
    // Keep the commit list's title current as the title is edited.
    if (listed) listed.title = entry.data?.title ?? entry.slug;
    else if (drafts) {
      drafts.changes.push({
        path: entry.path,
        collection: entry.collection,
        slug: entry.slug,
        title: entry.data?.title ?? entry.slug,
        kind: "modified",
        conflict: false,
      });
    }
    return json({
      collection: entry.collection,
      slug: entry.slug,
      path: entry.path,
      version: entry.version,
      status: "changed",
    });
  }

  /** Every recorded entry of a collection, in the site's own order. */
  const allOf = (data, collection) =>
    data[`/entries?collection=${collection}&dir=asc&limit=100&sort=site`] ??
    data[`/entries?collection=${collection}&limit=200`];

  /**
   * A list row as it stands after the visitor's saves: an edited entry's
   * title, the fields the row shows and its status come from the entry.
   */
  const current = (data, item) => {
    const entry = data[`/entry?collection=${item.collection}&slug=${item.slug}`];
    if (entry?.status !== "changed") return item;
    const fields = item.fields
      ? Object.fromEntries(
          Object.keys(item.fields).map((key) => [key, entry.data?.[key] ?? item.fields[key]]),
        )
      : item.fields;
    return { ...item, status: "changed", title: entry.data?.title ?? item.title, fields };
  };

  /** The text a search looks through: title, slug, string fields and the body. */
  const textOf = (data, item) => {
    const entry = data[`/entry?collection=${item.collection}&slug=${item.slug}`];
    const fields = Object.values(entry?.data ?? item.fields ?? {}).filter(
      (value) => typeof value === "string",
    );
    return [item.title, item.slug, ...fields, entry?.body ?? ""].join(" ").toLowerCase();
  };

  /**
   * A list that was not recorded, such as a search, worked out from the full
   * recorded list the way Studio's server does it: every word must appear,
   * ranked by the title, then the status and field filters, the sort and the
   * limit.
   */
  function listEntries(data, url) {
    const params = url.searchParams;
    const base = allOf(data, params.get("collection"));
    if (!base) return undefined;
    let items = base.items.map((item) => current(data, item));
    const terms = (params.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length > 0) {
      items = items.filter((item) => {
        const text = textOf(data, item);
        return terms.every((term) => text.includes(term));
      });
      // Ranked like the server: a title that names the words comes first.
      const rank = (item) => {
        const title = `${item.title} ${item.slug}`.toLowerCase();
        return terms.filter((term) => title.includes(term)).length;
      };
      items = items
        .map((item, i) => ({ item, i, score: rank(item) }))
        .sort((a, b) => b.score - a.score || a.i - b.i)
        .map(({ item }) => item);
    }
    const status = params.get("status");
    if (status === "unpublished") items = items.filter((item) => item.status !== "published");
    else if (status) items = items.filter((item) => item.status === status);
    for (const [key, value] of params) {
      if (key.startsWith("where.")) {
        items = items.filter((item) => String(item.fields?.[key.slice(6)] ?? "") === value);
      }
    }
    const sort = params.get("sort") ?? "site";
    if (sort !== "site") {
      const pick = (item) =>
        String(sort === "title" ? item.title : (item[sort] ?? item.fields?.[sort] ?? ""));
      items = [...items].sort((a, b) => pick(a).localeCompare(pick(b)));
      if (params.get("dir") === "desc") items.reverse();
    }
    const total = items.length;
    const limit = Number(params.get("limit"));
    if (limit > 0) items = items.slice(0, limit);
    return { ...base, total, items, nextCursor: null };
  }

  window.fetch = async (input, init) => {
    const href = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(`${API}/`)) {
      return realFetch(input, init);
    }
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "PUT" && url.pathname === `${API}/entry`) return saveEntry(init);
    if (method !== "GET") return refuse();
    const data = await fixtures;
    const hit = data[keyOf(url)];
    // A recorded list still shows what the visitor has saved since.
    if (hit !== undefined && url.pathname === `${API}/entries` && Array.isArray(hit.items)) {
      return json({ ...hit, items: hit.items.map((item) => current(data, item)) });
    }
    if (hit !== undefined) return json(hit);
    if (url.pathname === `${API}/entries`) {
      const list = listEntries(data, url);
      if (list) return json(list);
    }
    if (url.pathname === `${API}/assets`) {
      return json({ storage: false, storageReason: "This demo has no file storage.", items: [] });
    }
    return json(
      {
        error: "DEMO_NOT_RECORDED",
        message: "This screen is not part of the demo.",
        fix: "Run graft studio on your own project to see it.",
      },
      404,
    );
  };
})();
