import type { ComponentType } from "react";
import {
  type IconProps,
  AstroIcon,
  NextjsIcon,
  NuxtIcon,
  ReactIcon,
  SvelteIcon,
  TanstackIcon,
  TypescriptIcon,
} from "../icons/FrameworkIcons";

/** One chip on a belt: a framework icon component, a mark from ./marks, or the name alone. */
export interface BeltItem {
  name: string;
  Icon?: ComponentType<IconProps>;
  mark?: string;
}

/** The frameworks Graft has an SDK for, as the Stack and Start belts show them. */
export const frameworks = {
  next: { name: "Next.js", Icon: NextjsIcon },
  astro: { name: "Astro", Icon: AstroIcon },
  sveltekit: { name: "SvelteKit", Icon: SvelteIcon },
  nuxt: { name: "Nuxt", Icon: NuxtIcon },
  tanstack: { name: "TanStack Start", Icon: TanstackIcon },
  reactRouter: { name: "React Router", mark: "reactrouter" },
  react: { name: "React", Icon: ReactIcon },
  vue: { name: "Vue", mark: "vuedotjs" },
  typescript: { name: "TypeScript", Icon: TypescriptIcon },
} satisfies Record<string, BeltItem>;

/** The hosts and runtimes Graft runs on, as the Stack and Tiers belts show them. */
export const hosts: BeltItem[] = [
  { name: "Vercel", mark: "vercel" },
  { name: "Netlify", mark: "netlify" },
  { name: "Cloudflare", mark: "cloudflare" },
  { name: "AWS", mark: "aws" },
  { name: "Railway", mark: "railway" },
  { name: "Render", mark: "render" },
  { name: "Fly.io", mark: "flydotio" },
  { name: "Docker", mark: "docker" },
  { name: "Node.js", mark: "nodedotjs" },
  { name: "Bun", mark: "bun" },
  { name: "Deno", mark: "deno" },
];
