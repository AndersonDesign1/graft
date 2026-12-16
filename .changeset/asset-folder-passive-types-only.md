---
"@usegraft/assets": patch
---

**BREAKING:** The asset folder store now writes only raster images, PDF and video. It refuses SVG and any other type, because the site serves that folder from its own origin. Convert SVGs to PNG or WebP, or use a bucket store.
