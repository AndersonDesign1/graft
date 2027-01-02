<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/db

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

It's how [Graft CMS](https://graft.page) opens your content, from one index file or from a Postgres database. Graft is an open-source CMS that lives in your own project.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/db
```

Then change the import. The names you import stay the same.

| Before                | After                   |
| --------------------- | ----------------------- |
| `@usegraft/db`        | `@usegraft/core/db`     |
| `@usegraft/db/static` | `@usegraft/core/static` |

If you connect to Postgres without a framework package, run `npm i drizzle-orm` as well.

[Documentation](https://graft.page/docs/tiers) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
