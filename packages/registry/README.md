<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/registry

**This package is now part of [`@usegraft/mcp`](https://www.npmjs.com/package/@usegraft/mcp), and this is its last version.**

It holds the ready-made features that `graft add` copies into your project, such as comments or an FAQ. They come from [Graft CMS](https://graft.page), an open-source CMS that lives in your own project.

Your code keeps working, because this version passes every import through to `@usegraft/mcp`. Switch over when it suits you.

## Switch to the new package

```bash
npm i @usegraft/mcp
npm uninstall @usegraft/registry
```

Then change the import. The names you import stay the same.

| Before               | After                    |
| -------------------- | ------------------------ |
| `@usegraft/registry` | `@usegraft/mcp/registry` |

If you only run `graft add`, you don't need either package. The CLI brings its own copy.

[Documentation](https://graft.page/docs/owned-primitives) · [Upgrading](https://graft.page/docs/upgrading) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/mcp/CHANGELOG.md)

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft)
