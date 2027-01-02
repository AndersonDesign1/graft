/**
 * @usegraft/core/assets/local
 * The asset store that needs no setup: a folder the site serves. Kept apart
 * from the main entry, which runs anywhere fetch does, because this one
 * reads and writes the disk.
 */
export * from "./folder";
export * from "./resolve";
