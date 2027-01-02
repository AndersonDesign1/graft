<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/auth

**This package is now part of [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), and this is its last version.**

It decides who can change your content in [Graft CMS](https://graft.page), using the sign-in you already have. Graft is an open-source CMS that lives in your own project.

Your code keeps working, because this version passes every import through to `@usegraft/core`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/core
npm uninstall @usegraft/auth
```

Then change the import. The names you import stay the same.

| Before                  | After                        |
| ----------------------- | ---------------------------- |
| `@usegraft/auth`        | `@usegraft/core/auth`        |
| `@usegraft/auth/scopes` | `@usegraft/core/auth/scopes` |

[Documentation](https://graft.page/docs/auth) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
