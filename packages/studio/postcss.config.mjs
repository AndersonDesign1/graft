// Read by both builds: Vite for the app in dist/ui, tsup for the panels.
import { woff2OnlyPlugin } from "./scripts/woff2-only.mjs";

export default { plugins: [woff2OnlyPlugin] };
