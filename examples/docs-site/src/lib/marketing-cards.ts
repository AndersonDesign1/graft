/**
 * The social card's title for each marketing page, keyed by its path. The Marketing
 * layout points og:image at /og/site/<key>.png for the page it renders.
 */
export const MARKETING_CARDS = {
  home: {
    title: "The native CMS for agents and humans",
  },
  agents: {
    title: "Agents that edit content without breaking it",
  },
  studio: {
    title: "An editor your team can use today",
  },
  start: {
    title: "Let your agent set up your site",
  },
  why: {
    title: "A CMS built for how people ship now",
  },
  compare: {
    title: "How Graft differs from most CMSs",
  },
  security: {
    title: "Let the agent drive. Keep the keys.",
  },
} as const;

export type MarketingCard = keyof typeof MARKETING_CARDS;

/** The card for a path, or the home card for any page without its own. */
export const cardFor = (pathname: string): MarketingCard => {
  const key = pathname.replace(/^\/+|\/+$/g, "") || "home";
  return key in MARKETING_CARDS ? (key as MarketingCard) : "home";
};
