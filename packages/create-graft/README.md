<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# create-graft

**One command gives you a finished website and an editor your whole team can use.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository and checks every file against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/getting-started) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Make a site

```bash
npm create graft@latest my-site
cd my-site
npm run dev
```

It asks four short questions. Press Enter at each one and you get a Next.js blog with sample posts, and no database or account to set up.

`npm run dev` starts two things and prints both addresses: your site, and Studio, the editor. Change a title in Studio, reload the site, and the new title is there.

You need Node.js 22.16 or newer.

## Choose what you get

Every question has a flag, so you can skip the questions.

| Question                 | Flag          | Answers                                                                                                |
| ------------------------ | ------------- | ------------------------------------------------------------------------------------------------------ |
| What kind of site?       | `--template`  | `blog`, `docs`, `shop`, `portfolio` or `blank`                                                         |
| How will people edit it? | `--edit`      | `code` keeps content as files in Git. `online` keeps it in a database, live as soon as you publish     |
| Which database?          | `--database`  | `none`, `new` for a free one to claim within 72 hours, or your own Postgres URL                        |
| Which framework?         | `--framework` | `next`, `nuxt`, `sveltekit`, `astro`, `react-router`, `tanstack-start`, or `none` for only the content |

## Let an agent run it

Add `--yes` and it asks nothing. This makes a shop in Astro:

```bash
npm create graft@latest my-shop -- --template shop --framework astro --yes
```

To add Graft to a site you already have, use [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli) instead.

## Where it fits

You run it once, and it never becomes part of your site. The site it makes lists only the Graft packages it uses, and its `package.json` is yours to change.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/create-graft/CHANGELOG.md)
