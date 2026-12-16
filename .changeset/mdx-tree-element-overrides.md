---
"@usegraft/sdk-react": patch
"@usegraft/sdk-vue": patch
---

`MdxContent` renders a Markdown element through the `components` entry for its tag, as compiled MDX does, so `components={{ a: Link, h1: Heading }}` replaces links and headings. An element the renderer drops, such as `<script>`, is never rendered through an entry. In Vue, a component with no content gets no default slot, so its own fallback shows.
