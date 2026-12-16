/**
 * The trusted-issuer settings a server reads from its environment, parsed one
 * way for every surface: `graft serve` reads `GRAFT_TRUSTED_*`, the Nuxt module
 * reads `NUXT_GRAFT_TRUSTED_*`. Each surface names its own variables and
 * error code; the rules are the same, so a fix to one cannot leave another
 * weaker.
 */
import { GraftError, type ErrorCode } from "@usegraft/contracts";
import type { TrustedIssuer } from "./oidc";

export interface TrustedIssuerSettings {
  /** Issuer URLs, comma or space separated. */
  readonly issuers?: string;
  /** Accepted `aud` values, comma or space separated. Required when `issuers` is set, unless `resource` is. */
  readonly audience?: string;
  /** `"agent"` (the default) or `"human"`: what the audit log records token holders as. */
  readonly actorKind?: string;
  /**
   * This server's resource identifier (its MCP endpoint's public URL), when it
   * publishes OAuth protected resource metadata. Always accepted as an
   * audience, and the only one when `audience` is unset.
   */
  readonly resource?: string;
}

export interface TrustedIssuerSettingsSource {
  /** The code a bad value is refused with. */
  readonly code: ErrorCode;
  /** The variable each setting is read from, for the error message. */
  readonly variables: {
    readonly audience: string;
    readonly actorKind: string;
    /** The variable that sets `resource`, when the surface has one. */
    readonly resource?: string;
  };
}

/** A comma- or space-separated setting as a list, with empty entries dropped. */
function listSetting(raw: string | undefined): string[] {
  return (raw ?? "").split(/[,\s]+/).filter(Boolean);
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The issuers to trust, each with the audience and actor kind applied. A
 * value that names nothing, or an actor kind that is not known, is refused
 * rather than read as unset, which would turn a check off. So is an issuer
 * list with no audience to check, and a plain http issuer that is not on this
 * machine.
 */
export function trustedIssuersFrom(
  settings: TrustedIssuerSettings,
  source: TrustedIssuerSettingsSource,
): TrustedIssuer[] {
  const { code, variables } = source;
  const audience = listSetting(settings.audience);
  if (settings.audience?.trim() && audience.length === 0) {
    throw new GraftError({
      code,
      message: `${variables.audience} is "${settings.audience}", which names no audience.`,
      fix: `Set ${variables.audience} to the audience your provider puts in tokens for this server (comma-separated for several), or unset it.`,
      details: { variable: variables.audience, value: settings.audience },
    });
  }
  const kind = settings.actorKind?.trim() || "agent";
  if (kind !== "agent" && kind !== "human") {
    throw new GraftError({
      code,
      message: `${variables.actorKind} is "${kind}"; it must be "agent" or "human".`,
      fix: `Set ${variables.actorKind}=human to record token holders as people, or unset it to record them as agents.`,
      details: { variable: variables.actorKind, value: kind },
    });
  }
  if (settings.resource && !audience.includes(settings.resource)) audience.push(settings.resource);
  const issuers = listSetting(settings.issuers);
  if (issuers.length > 0 && audience.length === 0) {
    throw new GraftError({
      code,
      message: `Trusted issuers are set with no audience, so a token an issuer signed for another service would be accepted.`,
      fix: variables.resource
        ? `Set ${variables.audience} to the audience your provider puts in tokens for this server (comma-separated for several), or set ${variables.resource} to this server's public MCP URL.`
        : `Set ${variables.audience} to the audience your provider puts in tokens for this server (comma-separated for several).`,
      details: { variable: variables.audience, issuers },
    });
  }
  for (const issuer of issuers) {
    let url: URL | undefined;
    try {
      url = new URL(issuer);
    } catch {
      // Refused below.
    }
    if (
      !url ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)))
    ) {
      throw new GraftError({
        code,
        message: `Trusted issuer "${issuer}" is not an https URL.`,
        fix: "List the issuer's https URL. Plain http is allowed only for localhost and 127.0.0.1.",
        details: { issuer },
      });
    }
  }
  return issuers.map((issuer) => {
    const trusted: TrustedIssuer = { issuer, actorKind: kind };
    if (audience.length > 0) trusted.audience = [...audience];
    return trusted;
  });
}
