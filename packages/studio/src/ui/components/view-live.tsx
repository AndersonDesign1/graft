/**
 * View live: the top bar's way to the site as visitors see it.
 *
 * Studio can't render a project's own components, so it opens the site
 * instead, in a new tab. It goes to the address saved in Settings, Site.
 * Studio has no way to know which page an entry becomes (that is up to the
 * site's routes), so every view opens that address, never a guessed path.
 * Without an address the button explains how to set one, instead of doing
 * nothing.
 */
import { useState } from "react";
import type { SiteDto } from "../../editor-types";
import type { Resource } from "../lib/use-resource";
import { IconExternal } from "./icons";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "./ui/popover";
import { Tooltip } from "./ui/tooltip";

/** Where View live goes, and how to name it in a tooltip. */
export interface SiteAddress {
  /** The address to open, as the browser parsed it. */
  href: string;
  /**
   * The address without its scheme or trailing slash, as typed:
   * "example.com/blog". Shortened in the middle past `LABEL_MAX` characters,
   * since two long addresses on one site differ at the end.
   */
  label: string;
}

const LABEL_MAX = 64;

function shortenMiddle(text: string): string {
  // Code points, so a character outside the Basic Multilingual Plane is never cut in two.
  const chars = Array.from(text);
  if (chars.length <= LABEL_MAX) return text;
  const tail = 20;
  return `${chars.slice(0, LABEL_MAX - tail - 1).join("")}…${chars.slice(-tail).join("")}`;
}

/**
 * The saved address, if it is one a link may open. Settings only saves http
 * and https, but this is a link in every window, so it checks again: anything
 * else (a `javascript:` URL from an older row) opens nothing.
 */
export function siteAddress(url: string | null | undefined): SiteAddress | null {
  const raw = url?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return {
    href: parsed.href,
    label: shortenMiddle(raw.replace(/^https?:\/\//i, "").replace(/\/+$/, "")),
  };
}

/** Why View live has nowhere to go, and what to do about it. */
type Missing = "no-database" | "no-address";

export function ViewLive({
  database,
  site,
  canManageSite,
}: {
  /** Whether Studio has a database, or undefined until the workspace loads. */
  database: boolean | undefined;
  /** The site settings; only read when there is a database. */
  site: Resource<SiteDto>;
  /** Whether this person can change Settings, Site. */
  canManageSite: boolean;
}) {
  if (database === undefined) return null;
  if (!database) return <SetAddress missing="no-database" canManageSite={canManageSite} />;
  // Nothing until the address loads, so the button never changes what it does
  // under the pointer. A failed read leaves it out rather than guessing.
  if (!site.data) return null;
  const address = siteAddress(site.data.settings.url);
  if (!address) return <SetAddress missing="no-address" canManageSite={canManageSite} />;
  return (
    <Tooltip label={`Open ${address.label} in a new tab`}>
      <a
        className="btn top-live"
        data-variant="ghost"
        href={address.href}
        target="_blank"
        rel="noreferrer"
        aria-label="View live site"
      >
        <IconExternal aria-hidden="true" />
        <span className="top-live-label">View live</span>
      </a>
    </Tooltip>
  );
}

function SetAddress({ missing, canManageSite }: { missing: Missing; canManageSite: boolean }) {
  const [open, setOpen] = useState(false);
  const title =
    missing === "no-database" ? "The site's address needs a database" : "Add the site's address";
  const body =
    missing === "no-database"
      ? "Studio keeps it in Postgres. Add a database, then set the address in Settings, under Site."
      : canManageSite
        ? "Set it in Settings, under Site. View live then opens the site in a new tab."
        : "Ask an admin to set it in Settings, under Site. View live then opens the site in a new tab.";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="btn top-live" data-variant="ghost" aria-label="View live site">
        <IconExternal aria-hidden="true" />
        <span className="top-live-label">View live</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="live-pop">
        <PopoverTitle className="live-pop-title">{title}</PopoverTitle>
        <PopoverDescription className="live-pop-body">{body}</PopoverDescription>
        {canManageSite ? (
          <a className="btn" data-size="sm" href="#/dev/settings" onClick={() => setOpen(false)}>
            Open Settings
          </a>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
