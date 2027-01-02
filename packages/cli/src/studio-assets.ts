/**
 * Where Studio's UI files sit on a host with no filesystem.
 *
 * Apart from hosted.ts because cloudflare.ts exports these names. The type
 * build follows an exported name into its file and everything that file
 * imports, and hosted.ts leads to @usegraft/studio, which turbo.json lets
 * build after the CLI.
 */

/** Where a copy of @usegraft/studio's dist/ui sits in a Worker's static assets. */
export const STUDIO_ASSETS_PREFIX = "/studio/";

/** A Worker's static assets binding. */
export interface AssetsBinding {
  fetch(input: Request | string): Promise<Response>;
}
