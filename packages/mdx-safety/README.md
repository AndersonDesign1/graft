<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/mdx-safety

**Checks MDX pages written by guests, teammates or AI agents, so code hidden in a page is caught before it runs on your server.**

MDX is Markdown that can hold components, and it can hold code too. [Graft CMS](https://graft.page), an open-source CMS, uses this package to refuse that code whenever content is saved or shown, unless you turn on full MDX for content you trust. You can also use it on its own, in any project that renders MDX.

[Documentation](https://graft.page/docs/mdx-safety) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Why it matters

MDX is code. A page can hold `{process.env.SECRET}`, and a normal MDX renderer runs it on your server. That's fine when you wrote the page, and a hole when a guest writer or an agent did.

Graft already uses this package when it compiles, saves and renders content. Install it on its own to protect MDX anywhere else. You don't need the rest of Graft.

## Install

```bash
npm i @usegraft/mdx-safety
```

## Check a page

```ts
import { assertSafeMdx, findExecutableMdx } from "@usegraft/mdx-safety";

const body = "Hello {process.env.SECRET}";

// Get a list of what is wrong...
console.log(findExecutableMdx(body));
// [{ kind: "expression", line: 1, snippet: "process.env.SECRET" }]

// ...or throw an error that names up to five problems.
assertSafeMdx(body, { label: "posts/hello" });
```

| Allowed                                     | Refused                                                           |
| ------------------------------------------- | ----------------------------------------------------------------- |
| Markdown, tables and footnotes              | `{expressions}`, `import` and `export`                            |
| Your components, with plain text attributes | Attributes with `{...}` values, and spread attributes             |
| Ordinary HTML elements                      | `<script>`, `<iframe>`, `onclick="..."`, `innerHTML` and the like |

MDX it can't parse is refused too.

## Render without running anything

`prepareMdx` turns a body into plain data that a renderer can draw with your components. Nothing in it is ever run, and unsafe link addresses such as `javascript:` are removed. Pass `trust: "full"` to keep them, only for content you trust.

```ts
import { prepareMdx } from "@usegraft/mdx-safety/prepare";

const tree = prepareMdx("Hello **world**");
```

Each [framework package](https://graft.page/docs/sdk-reference) comes with a component that renders it.

## What it doesn't do

It looks for code. It is not a general HTML sanitizer, so if complete strangers write your content, put a sanitizer in front of it as well.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with every package that renders or saves MDX. Most of what it installs is the Markdown parser.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/mdx-safety/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
