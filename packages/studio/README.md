<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/studio

**The editor your team opens in a browser to write pages, add images and publish, without touching code.**

Studio is the editing side of [Graft CMS](https://graft.page), an open-source CMS that lives in your own project. It builds a form for each kind of content you have, so a writer can fill in a title, a price or a cover image, check what changed, and publish. Pages are saved to your own files, GitHub repository or database, and images go to your own folder or storage bucket.

[Documentation](https://graft.page/docs/studio) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Open it

```bash
npm i -D @usegraft/cli
npx graft studio
```

Studio opens in your browser, on your own machine. It needs no account, and no database while your content is in files. If you made your site with `npm create graft`, `npm run dev` already starts it.

## What your team gets

- **Forms made from your schema.** A price looks like a price, a choice is a list, and a mistake shows on the field before anything is saved.
- **A rich editor for the page itself.** It saves back to Markdown, and keeps drafts as people type.
- **A clear way to publish.** One button shows what changed. It makes a Git commit on your own machine, and a hosted Studio puts the change live.
- **A way back.** Every published version is in the history, and restoring one takes a click.

Every change ends up in the same files you edit, or in Postgres if that's where your content lives. Anyone who prefers code can carry on in Git.

## Put it online for your team

`graft serve --studio` runs a hosted Studio with sign-in, roles and an inbox of things to review. [Host Studio for your team](https://graft.page/docs/studio-hosting) walks through it.

## Mount it in your own server

```bash
npm i @usegraft/studio
```

```ts
import { createStudioHandler } from "@usegraft/studio";
import { collections } from "./graft.config";
import { actor } from "./lib/actor"; // from @usegraft/core/auth
import { db } from "./lib/graft";

export const studio = createStudioHandler({
  db,
  collections,
  contentDir: "/srv/my-site/content", // an absolute path
  uiBasePath: "/studio",
  authenticate: async (request) => {
    const { kind, id, scopes } = await actor(request);
    return id ? { kind, id, scopes } : null; // null refuses the request
  },
});
```

Always pass `authenticate` on a server other people can reach. Without it, Studio asks nobody to sign in, which is only right on your own machine.

Everything Studio does goes through an HTTP API you can call too. `STUDIO_OPENAPI` holds the full description.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with the CLI, so your site never includes the editor unless you mount it there yourself.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/studio/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
