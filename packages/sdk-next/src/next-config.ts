/**
 * withGraft: wrap a Next.js config with what a Graft app needs from it, so an
 * app can't forget it.
 *
 * Today that is one warning, when the installed Next.js is unsupported or has
 * known security advisories. The config comes back as the app wrote it.
 * Graft-wide Next.js requirements land here rather than in every app's config.
 *
 * Shipped as its own `@usegraft/sdk-next/config` entry: next.config.ts is loaded
 * with require semantics and must not drag the React/MDX runtime surface in.
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import type { NextConfig } from "next";

/** How to run the unsupported Next.js 14, and what it costs. */
const GUIDE_14 = "https://graft.page/docs/next#run-graft-on-nextjs-14";

/** The first releases with the fixes for the critical Next.js advisories of 2026. */
const PATCHED = { 15: [5, 24], 16: [3, 3] } as const;

/** The `version` field of a package.json, or undefined. */
function versionOf(pkg: unknown): string | undefined {
  return pkg && typeof pkg === "object" && "version" in pkg && typeof pkg.version === "string"
    ? pkg.version
    : undefined;
}

/**
 * The version of `next` the app has installed, or undefined when it can't be
 * read. Looked up beside the config first, then from this package, whose
 * peer is the app's `next`: `next build apps/web` run from a monorepo's root
 * leaves the working directory where no `next` is installed.
 */
export function installedNextVersion(cwd = process.cwd()): string | undefined {
  for (const from of [join(cwd, "package.json"), import.meta.url]) {
    try {
      const version = versionOf(createRequire(from)("next/package.json"));
      if (version) return version;
    } catch {
      // Not resolvable from here; try the next place.
    }
  }
  return undefined;
}

interface Version {
  major: number;
  minor: number;
  patch: number;
  /** A canary, rc or other prerelease, which comes before the release it names. */
  prerelease: boolean;
}

function parse(version: string): Version | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?/.exec(version);
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] !== undefined,
  };
}

/** What to tell someone running this version, or null when there is nothing to say. */
export function nextVersionAdvice(version: string): string | null {
  const parsed = parse(version);
  if (!parsed) return null;
  const { major, minor, patch, prerelease } = parsed;
  if (major < 14 || (major === 14 && minor < 2)) {
    return `Graft supports Next.js 15 and 16. This app has ${version}.`;
  }
  if (major === 14) {
    return `Graft does not support Next.js 14. It no longer gets security fixes, and ${version} has critical advisories that will not be fixed on 14. Upgrade to 15.5.24 or 16.3.3 or later. Until you can, see ${GUIDE_14}.`;
  }
  const floor = major === 15 || major === 16 ? PATCHED[major] : undefined;
  const below =
    floor &&
    (minor < floor[0] ||
      (minor === floor[0] && (patch < floor[1] || (patch === floor[1] && prerelease))));
  if (floor && below) {
    return `Next.js ${version} has known critical security advisories. Upgrade to ${major}.${floor[0]}.${floor[1]} or later.`;
  }
  return null;
}

let warned = false;

export function withGraft(
  config: NextConfig = {},
  options: { nextVersion?: string } = {},
): NextConfig {
  const version = options.nextVersion ?? installedNextVersion();
  const advice = version ? nextVersionAdvice(version) : null;
  if (advice && !warned) {
    warned = true;
    console.warn(`graft: ${advice}`);
  }

  return config;
}
