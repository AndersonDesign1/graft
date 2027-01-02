<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/mdx-safety

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

It stops an MDX page from running code on your server. [Graft CMS](https://graft.page), an open-source CMS that lives in your own project, uses it by default.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/mdx-safety
```

Then change the import. The names you import stay the same.

| Before                             | After                            |
| ---------------------------------- | -------------------------------- |
| `@usegraft/mdx-safety`             | `@usegraft/core/mdx`             |
| `@usegraft/mdx-safety/prepare`     | `@usegraft/core/mdx/prepare`     |
| `@usegraft/mdx-safety/tree`        | `@usegraft/core/mdx/tree`        |
| `@usegraft/mdx-safety/light`       | `@usegraft/core/mdx/light`       |
| `@usegraft/mdx-safety/frontmatter` | `@usegraft/core/mdx/frontmatter` |

[Documentation](https://graft.page/docs/mdx-safety) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
