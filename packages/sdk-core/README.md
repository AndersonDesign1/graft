<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-core

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

It reads content from [Graft CMS](https://graft.page) in a script, a plain Node.js server or any other JavaScript project. Graft is an open-source CMS that lives in your own project.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/sdk-core
```

Then change the import. The names you import stay the same.

| Before                  | After                      |
| ----------------------- | -------------------------- |
| `@usegraft/sdk-core`    | `@usegraft/core/client`    |
| `@usegraft/sdk-core/db` | `@usegraft/core/client/db` |

If you connect to Postgres without a framework package, run `npm i drizzle-orm` as well.

[Documentation](https://graft.page/docs/sdk-reference) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
