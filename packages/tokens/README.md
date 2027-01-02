<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/tokens

**The colors, type and spacing that give Graft Studio its look, as plain CSS variables you can use in your own tools.**

Graft Studio is the browser editor of [Graft CMS](https://graft.page), an open-source CMS. Use these when you build something that sits next to Studio, such as an internal dashboard, and you want the two to match. Your website doesn't need them, because Graft never adds styles to your pages.

[Documentation](https://graft.page/docs/studio) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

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
