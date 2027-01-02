<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/compiler

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

[Graft CMS](https://graft.page), an open-source CMS that lives in your own project, uses it to check your content files and build the index your site reads.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/compiler
```

Then change the import. The names you import stay the same.

| Before                       | After                             |
| ---------------------------- | --------------------------------- |
| `@usegraft/compiler`         | `@usegraft/core/compiler`         |
| `@usegraft/compiler/static`  | `@usegraft/core/compiler/static`  |
| `@usegraft/compiler/testing` | `@usegraft/core/compiler/testing` |

[Documentation](https://graft.page/docs/the-model) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
