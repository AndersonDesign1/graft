/**
 * The checks behind `field.url()`, `field.email()` and `field.color()`.
 *
 * Plain functions with no imports, so Studio's browser bundle can run the
 * exact checks the validator runs (`@usegraft/core/formats`) and warn before
 * a save fails. The field builders use these; nothing else defines the rules.
 */

/**
 * An absolute http or https address.
 *
 * A security boundary, not a nicety. A site renders this value into an href,
 * and `javascript:` or `data:` there runs or shows whatever the author wrote.
 * The scheme is checked on the text as written, before `URL` gets to trim
 * leading spaces and control characters off it, so nothing can hide in front
 * of the scheme.
 */
const WEB_URL_RE = /^https?:\/\/\S+$/i;

/** One email address. The same rule as Zod's `z.email()` default. */
const EMAIL_RE =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

/** `#rgb` or `#rrggbb`, either case. */
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function isWebUrl(value: string): boolean {
  // The pattern settles the scheme; the parser settles that the rest is an address.
  return WEB_URL_RE.test(value) && URL.canParse(value);
}

export function isEmail(value: string): boolean {
  return EMAIL_RE.test(value);
}

export function isHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value);
}
