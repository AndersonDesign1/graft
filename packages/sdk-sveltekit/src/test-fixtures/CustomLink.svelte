<script>
  let { href, children } = $props();
</script>

<a class="custom-link" data-href={href} {href}>{@render children?.()}</a>
