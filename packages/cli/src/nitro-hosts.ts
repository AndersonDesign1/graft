/**
 * Which kind of host each Nitro preset builds for, and what that changes.
 * Shared by the build-time module (nitro.ts) and the server it builds
 * (nitro-runtime.ts), so it imports nothing.
 */

export type GraftNitroHost = "server" | "function" | "worker";

/**
 * Presets whose process keeps running between requests. Firebase App Hosting
 * is not one, though Nitro builds a Node.js server for it: it runs on Cloud
 * Run, which pauses an instance between requests.
 */
const SERVER_PRESETS = new Set([
  "alwaysdata",
  "aws-amplify",
  "bun",
  "cleavr",
  "deno-server",
  "digital-ocean",
  "flight-control",
  "heroku",
  "iis-handler",
  "iis-node",
  "koyeb",
  "nitro-dev",
  "node-cluster",
  "node-middleware",
  "node-server",
  "render-com",
  "upsun",
  "vercel-dev",
  "zerops",
]);

/** Nitro takes `aws_lambda` and `aws-lambda` for the same preset. */
export function presetName(preset: string): string {
  return preset.replaceAll("_", "-");
}

/**
 * The host a preset builds for. A preset this table does not know is treated
 * as a function, which is right everywhere but Cloudflare: on a server that
 * keeps running it only reconnects after a quiet spell.
 */
export function hostForPreset(preset: string): GraftNitroHost {
  const name = presetName(preset);
  if (name.startsWith("cloudflare") || name === "zephyr") return "worker";
  return SERVER_PRESETS.has(name) ? "server" : "function";
}

/** Presets with a server Graft cannot run on, and what to build instead. */
export const UNSUPPORTED_PRESETS: Record<string, { message: string; fix: string }> = {
  "netlify-edge": {
    message:
      "Graft does not run on Netlify Edge Functions: they cannot hold a Postgres connection.",
    fix: "Build for Netlify Functions instead, with `nitro build --preset netlify`.",
  },
  stormkit: {
    message:
      "Graft does not run on Nitro's stormkit preset: it drops every response header, and Studio needs them to sign in.",
    fix: "Build for a host whose preset keeps them, such as `nitro build --preset node-server` on any server that runs Node.",
  },
};

/** What each host is called in an error message. */
export const HOST_NAMES: Record<GraftNitroHost, string> = {
  server: "a server built with Nitro",
  function: "a serverless function built with Nitro",
  worker: "a Cloudflare Worker",
};

/** Whether `content.mirror = { mode: "batch" }` has something to run it. */
export const BATCH_MIRROR: Record<GraftNitroHost, { runs: true } | { runs: false; fix: string }> = {
  server: { runs: true },
  worker: { runs: true },
  function: {
    runs: false,
    fix: 'Use `mirror: { mode: "each" }`, which commits after every publish, or build for a host whose process keeps running, such as Nitro\'s node-server or bun preset.',
  },
};
