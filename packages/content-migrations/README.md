<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/content-migrations

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

When your schema changes, it updates your old content files to match. It works with [Graft CMS](https://graft.page), an open-source CMS that lives in your own project.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/content-migrations
```

Then change the import. The names you import stay the same.

| Before                         | After                       |
| ------------------------------ | --------------------------- |
| `@usegraft/content-migrations` | `@usegraft/core/migrations` |

[Documentation](https://graft.page/docs/migrations) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
