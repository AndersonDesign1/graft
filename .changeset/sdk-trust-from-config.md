---
"@usegraft/sdk-next": minor
"@usegraft/sdk-react-router": minor
"@usegraft/sdk-sveltekit": minor
"@usegraft/sdk-tanstack-start": minor
"@usegraft/sdk-nuxt": minor
"@usegraft/cli": patch
"@usegraft/compiler": patch
---

`createGraft` takes an optional `mdxTrust` (default `"restricted"`), the value `graft compile` reads from graft.config.ts. The instance gains `prepareMdx`, which uses it unless the call passes `trust`, and in Next.js a `MdxBody` that does the same. In Nuxt, the auto-imported `prepareMdx` reads `mdxTrust` from graft.config.ts. The standalone `prepareMdx` and `MdxBody` are unchanged. New projects from `graft create` export `mdxTrust` and pass it on.
