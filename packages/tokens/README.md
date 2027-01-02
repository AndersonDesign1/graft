<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/tokens

**The colors, type and spacing behind Graft Studio, as plain CSS variables.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/studio) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

Use it to make your own tool look at home next to Studio. Your site doesn't need it: Graft never adds styles to your pages.

## Install

```bash
npm i @usegraft/tokens
```

## Use it

```css
@import "@usegraft/tokens/tokens.css";

.panel {
  background: var(--card);
  color: var(--foreground);
}
```

The colors named for a job, like these two, have a light and a dark value and follow the visitor's system setting. To change one, set the same variable in your own stylesheet.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. Nothing in your site needs this one, and it has no dependencies.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/tokens/CHANGELOG.md)
