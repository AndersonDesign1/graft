<!--
  One level of a prepared tree, rendering itself for each node's children.
  Kept on single lines: whitespace between these tags would become text in
  the page, and inside <pre> it would show.

  An element's tag is looked up in `components` first (`a`, `h1`), as compiled
  MDX does. A tag in capitals (`BR`) is an HTML name and is lowercased, as the
  React renderer does; mixed case (SVG) stays as written.
-->
<script>
  import MdxNodes from "./MdxNodes.svelte";
  import { renderable, safeProps } from "@usegraft/mdx-safety/tree";

  /** @type {{ nodes: import("../server.js").MdxTree, components: Record<string, import("svelte").Component<any>> }} */
  let { nodes, components } = $props();
</script>

{#each nodes as node}{#if node.type === "text"}{node.value}{:else if node.type === "element"}{#if !renderable(node.tag)}{:else}{@const tag = node.tag === node.tag.toUpperCase() ? node.tag.toLowerCase() : node.tag}{#if Object.hasOwn(components, tag)}{@const Override = components[tag]}{#if node.children.length > 0}<Override {...safeProps(node.props)}><MdxNodes nodes={node.children} {components} /></Override>{:else}<Override {...safeProps(node.props)} />{/if}{:else if node.children.length > 0}<svelte:element this={tag} {...safeProps(node.props)}><MdxNodes nodes={node.children} {components} /></svelte:element>{:else}<svelte:element this={tag} {...safeProps(node.props)} />{/if}{/if}{:else if Object.hasOwn(components, node.name)}{@const Custom = components[node.name]}{#if node.children.length > 0}<Custom {...safeProps(node.props)}><MdxNodes nodes={node.children} {components} /></Custom>{:else}<Custom {...safeProps(node.props)} />{/if}{:else}<MdxNodes nodes={node.children} {components} />{/if}{/each}
