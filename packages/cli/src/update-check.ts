/**
 * Asks npm which Graft is newest and saves the answer. Run by update-notice.ts
 * in a process of its own, so no command waits for the registry.
 */
import { refreshKnownUpdate } from "./update-notice";

await refreshKnownUpdate({ env: process.env });
