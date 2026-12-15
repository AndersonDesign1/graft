# create-graft

Make a new [Graft](https://graft.page) site:

```sh
npm create graft@latest my-site
```

It asks what kind of site you want and how people will edit it. Then it
writes the site, installs it and adds sample content. Pressing Enter at every
question gives a Next.js blog whose content is files in git, with no database
or account. Then run the site and Studio, the editor, together:

```sh
cd my-site
npm run dev
```

Every question has a flag, so a coding agent can run it without prompts.
`--edit online` keeps the content in a database instead, and `--database new`
makes a free one to claim later:

```sh
npm create graft@latest my-site -- --template blog --edit online --database new --yes
```

The website is Next.js unless `--framework` names another: `nuxt`,
`sveltekit`, `astro`, `react-router` or `tanstack-start`, or `none` for only
the content. Short names work too, such as `svelte`, `rr` and `tanstack`.

This runs `graft create` from `@usegraft/cli`; `npx graft create --help` lists
every option.
