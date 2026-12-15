---
"@usegraft/mdx-safety": minor
"@usegraft/sdk-next": patch
"@usegraft/sdk-vue": patch
---

A component an MDX body uses but the site doesn't pass now renders its content without the wrapper in Next.js, Vue and Nuxt, as it already did in Astro, SvelteKit, React Router and TanStack Start. Before, `MdxBody` and `MdxContent` threw `Expected component \`Callout\` to be defined`and the page failed.`@usegraft/mdx-safety`adds`remarkExportComponentNames`, which lists the components a compiled body uses so the renderer can stand in for missing ones.
