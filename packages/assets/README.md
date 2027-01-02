<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/assets

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

It stores the images, videos and files for a website that uses [Graft CMS](https://graft.page), an open-source CMS that lives in your own project.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/assets
```

Then change the import. The names you import stay the same.

| Before                   | After                         |
| ------------------------ | ----------------------------- |
| `@usegraft/assets`       | `@usegraft/core/assets`       |
| `@usegraft/assets/local` | `@usegraft/core/assets/local` |

[Documentation](https://graft.page/docs/assets) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
