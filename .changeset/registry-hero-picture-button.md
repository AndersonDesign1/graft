---
"@usegraft/registry": minor
---

`graft add hero`, `graft add picture` and `graft add button` add three page blocks. Each copies an MDX component into `components/` and its editor declaration into `graft/editor/`, so Studio shows its settings above the block: a heading size or picture width in pixels, and dropdowns for alignment, background and button style.

```mdx
<Hero title="Fresh bread, every morning" size="52" button="See the menu" link="/menu">

Baked before seven and sold until it runs out.

</Hero>
```

A link that would run script, such as `javascript:`, renders with no link. An attribute written without a value, such as `<Hero title />`, counts as empty, and a size or width below the minimum, negative ones included, becomes the minimum. The button's look is set with `variant`, because Graft drops `style` attributes from MDX it does not fully trust.
