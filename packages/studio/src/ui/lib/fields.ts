/**
 * How a field is shown and checked, from its schema descriptor.
 *
 * Pure and DOM-free: the rules about what an editor sees and what a save
 * would refuse live here, where they can be tested without a browser. The
 * checks mirror the Zod validator the server runs (the descriptor carries the
 * same limits), so a person learns "at most 80 characters" while typing
 * rather than from a failed save.
 */
// The validator's own checks, so Studio and a save can't disagree. The
// subpath has no imports: it keeps zod and the server code out of the bundle.
import { isEmail, isHexColor, isWebUrl } from "@usegraft/core/formats";
import type { SchemaFieldDto } from "../../types";

/** Words that read as acronyms, not as words, when a key is humanised. */
const ACRONYMS = new Set([
  "id",
  "url",
  "uri",
  "seo",
  "sku",
  "faq",
  "cta",
  "api",
  "og",
  "html",
  "css",
]);

/** `metaDescription` -> "Meta description", `seo_title` -> "SEO title". */
export function humanise(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  return words
    .map((word, i) => {
      if (ACRONYMS.has(word)) return word.toUpperCase();
      return i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word;
    })
    .join(" ");
}

export function labelOf(field: Pick<SchemaFieldDto, "name" | "label">): string {
  return field.label?.trim() || humanise(field.name);
}

/** The editor control for a field. */
export type Control =
  | "text"
  | "textarea"
  | "url"
  | "email"
  | "color"
  | "number"
  | "money"
  | "toggle"
  | "datetime"
  | "select"
  | "reference"
  | "asset"
  | "group"
  | "list"
  | "tags"
  | "gallery"
  | "references"
  | "json";

/** The last word of a field's name: "githubUrl" -> "url", "cover_image" -> "image". */
function lastWord(name: string): string {
  return (
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(/[\s_-]+/)
      .pop()
      ?.toLowerCase() ?? ""
  );
}

/** Names whose values are one line however long they may be: addresses and paths. */
const ONE_LINE_WORDS = new Set([
  "url",
  "uri",
  "href",
  "link",
  "website",
  "homepage",
  "site",
  "github",
  "gitlab",
  "repo",
  "repository",
  "demo",
  "live",
  "src",
  "image",
  "thumbnail",
  "icon",
  "logo",
  "avatar",
  "email",
  "path",
  "key",
  "domain",
]);

/**
 * A long limit doesn't make a value multi-line: a URL allowed 2,048
 * characters is still one line, and showing it in a tall textarea read as a
 * field that wanted prose.
 */
function isOneLine(field: SchemaFieldDto): boolean {
  if (ONE_LINE_WORDS.has(lastWord(field.name))) return true;
  const pattern = field.constraints?.pattern ?? "";
  return pattern.startsWith("^https?") || pattern.startsWith("^(https?");
}

export function controlOf(field: SchemaFieldDto): Control {
  switch (field.type) {
    case "string":
      return (field.constraints?.maxLength ?? 0) > 200 && !isOneLine(field) ? "textarea" : "text";
    case "text":
      return "textarea";
    case "url":
      return "url";
    case "email":
      return "email";
    case "color":
      return "color";
    case "number":
      return field.format === "money" ? "money" : "number";
    case "boolean":
      return "toggle";
    case "datetime":
      return "datetime";
    case "select":
      return "select";
    case "reference":
      return "reference";
    case "asset":
      return "asset";
    case "object":
      return "group";
    case "array": {
      const item = field.items;
      if (item?.type === "asset") return "gallery";
      if (item?.type === "reference") return "references";
      if (item?.type === "string" || item?.type === "select") return "tags";
      return item?.type === "object" ? "list" : item ? "list" : "json";
    }
    default:
      return "json";
  }
}

/**
 * The field shown as the entry's headline: a required string called title or
 * name. Promoted out of the form, because it is what the entry is.
 */
export function titleField(fields: readonly SchemaFieldDto[]): SchemaFieldDto | undefined {
  return fields.find(
    (field) => field.type === "string" && (field.name === "title" || field.name === "name"),
  );
}

/** Controls that hold one value, so one value can sensibly go on many entries. */
const SETTABLE = new Set<Control>([
  "text",
  "textarea",
  "url",
  "email",
  "color",
  "number",
  "money",
  "toggle",
  "select",
  "reference",
]);

/** The fields a selection of entries can set at once: one value, not the entry's name. */
export function settableFields(fields: readonly SchemaFieldDto[]): SchemaFieldDto[] {
  const headline = titleField(fields);
  return fields.filter(
    (field) => field !== headline && field.name !== "slug" && SETTABLE.has(controlOf(field)),
  );
}

/* ---- money --------------------------------------------------------------- */

/** Minor units per major unit, from Intl; 2 for most currencies, 0 for JPY. */
export function currencyDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

export function formatMoney(minor: number, currency = "USD", locale?: string): string {
  const digits = currencyDigits(currency);
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(
      minor / 10 ** digits,
    );
  } catch {
    return (minor / 10 ** digits).toFixed(digits);
  }
}

/** "12.50", "$1,299", "12" -> minor units. Null when it is not an amount. */
export function parseMoney(input: string, currency = "USD"): number | null {
  const digits = currencyDigits(currency);
  // Only a symbol, the currency's own code and spaces may surround the number:
  // "abc12" is not an amount, and reading it as 12 would save the wrong price.
  const bare = input
    .replace(/\p{Sc}/gu, "")
    .replace(new RegExp(currency, "gi"), "")
    .replace(/\s/g, "");
  if (/[^0-9.,-]/.test(bare)) return null;
  const cleaned = bare.replace(/,(?=\d{3}(\D|$))/g, "");
  if (!cleaned || !/^-?\d*(?:[.,]\d*)?$/.test(cleaned)) return null;
  const value = Number(cleaned.replace(",", "."));
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10 ** digits);
}

/** The amount as typed into the box, without the symbol: 1250 -> "12.50". */
export function moneyInput(minor: number | null | undefined, currency = "USD"): string {
  if (minor === null || minor === undefined || Number.isNaN(minor)) return "";
  const digits = currencyDigits(currency);
  return (minor / 10 ** digits).toFixed(digits);
}

/* ---- validation ---------------------------------------------------------- */

const TEXTUAL = new Set([
  "string",
  "text",
  "url",
  "email",
  "color",
  "datetime",
  "select",
  "reference",
]);
const TYPED = new Set([...TEXTUAL, "number", "boolean", "asset", "object", "array"]);

/**
 * Whether a field has no value yet, for its type. Only a field Studio has a
 * control for treats `null` as empty; a JSON field may hold `null` or `""` on
 * purpose, and only an asset's `{ key: "" }` is an unchosen file.
 */
export function isBlank(value: unknown, type?: string): boolean {
  if (value === undefined) return true;
  if (type !== undefined && !TYPED.has(type)) return false;
  if (value === null) return true;
  if (typeof value === "string")
    return type === undefined || TEXTUAL.has(type) ? value.trim() === "" : false;
  if (type === "asset" && typeof value === "object" && !Array.isArray(value)) {
    return String((value as { key?: unknown }).key ?? "").trim() === "";
  }
  return false;
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ASSET_KEY = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/;
/**
 * What a color picker can show for a hex value: `#abc` -> `#aabbcc`, lowercase.
 * Black when the value is not a color yet.
 */
export function pickerHex(value: string): string {
  if (!isHexColor(value)) return "#000000";
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  const full = short
    ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
    : value;
  return full.toLowerCase();
}

/** Problems with one value, in words a person acts on. Empty when it is fine. */
export function problemsWith(
  field: SchemaFieldDto,
  value: unknown,
  path = field.name,
): Map<string, string> {
  const out = new Map<string, string>();
  const label = labelOf(field);
  if (isBlank(value, field.type)) {
    if (!field.optional) out.set(path, `${label} is required.`);
    return out;
  }
  const c = field.constraints ?? {};
  switch (field.type) {
    case "string":
    case "text": {
      if (typeof value !== "string") {
        out.set(path, `${label} should be text.`);
        break;
      }
      if (c.maxLength !== undefined && value.length > c.maxLength) {
        out.set(
          path,
          `Keep ${label.toLowerCase()} to ${c.maxLength} characters (it has ${value.length}).`,
        );
      } else if (c.pattern !== undefined && !safeTest(c.pattern, c.patternFlags, value)) {
        out.set(path, `${label} isn't in the expected format.`);
      }
      break;
    }
    case "url":
      if (typeof value !== "string" || !isWebUrl(value)) {
        out.set(path, `${label} needs a full address, like https://example.com.`);
      }
      break;
    case "email":
      if (typeof value !== "string" || !isEmail(value)) {
        out.set(path, `${label} needs an email address, like ada@example.com.`);
      }
      break;
    case "color":
      if (typeof value !== "string" || !isHexColor(value)) {
        out.set(path, `${label} needs a hex color, like #3b82f6.`);
      }
      break;
    case "number": {
      if (typeof value !== "number" || Number.isNaN(value)) {
        out.set(path, `${label} should be a number.`);
        break;
      }
      const money = field.format === "money";
      const show = (n: number) => (money ? formatMoney(n, c.currency) : String(n));
      if (c.int && !Number.isInteger(value)) {
        out.set(
          path,
          money ? `${label} can't have fractions of a cent.` : `${label} should be a whole number.`,
        );
      } else if (c.min !== undefined && value < c.min) {
        out.set(path, `${label} can't be less than ${show(c.min)}.`);
      } else if (c.max !== undefined && value > c.max) {
        out.set(path, `${label} can't be more than ${show(c.max)}.`);
      }
      break;
    }
    case "boolean":
      if (typeof value !== "boolean") out.set(path, `${label} should be on or off.`);
      break;
    case "datetime":
      if (typeof value !== "string" || !ISO_DATETIME.test(value)) {
        out.set(path, `${label} needs a date and time.`);
      }
      break;
    case "select": {
      const allowed = (field.options ?? []).map((option) => option.value);
      if (typeof value !== "string" || !allowed.includes(value)) {
        out.set(path, `Choose one of the options for ${label.toLowerCase()}.`);
      }
      break;
    }
    case "reference":
      if (typeof value !== "string" || !SLUG.test(value)) {
        out.set(path, `Pick an entry for ${label.toLowerCase()}.`);
      }
      break;
    case "asset": {
      const { key, alt } = value as { key?: unknown; alt?: unknown };
      if (typeof key !== "string" || !ASSET_KEY.test(key)) {
        out.set(path, `${label} needs a file name like "products/hat.jpg" (lowercase, no spaces).`);
      } else if (alt !== undefined && typeof alt !== "string") {
        out.set(path, `${label}'s description should be text.`);
      }
      break;
    }
    case "object": {
      if (typeof value !== "object" || Array.isArray(value)) {
        out.set(path, `${label} is not in the expected shape.`);
        break;
      }
      for (const child of field.fields ?? []) {
        for (const [p, m] of problemsWith(
          child,
          (value as Record<string, unknown>)[child.name],
          `${path}.${child.name}`,
        )) {
          out.set(p, m);
        }
      }
      break;
    }
    case "array": {
      if (!Array.isArray(value)) {
        out.set(path, `${label} should be a list.`);
        break;
      }
      if (c.maxItems !== undefined && value.length > c.maxItems) {
        out.set(path, `${label} can have at most ${c.maxItems} items.`);
      }
      if (field.items) {
        value.forEach((item, i) => {
          const itemField = {
            ...field.items,
            name: field.items?.name ?? "item",
            optional: false,
          } as SchemaFieldDto;
          for (const [p, m] of problemsWith(itemField, item, `${path}.${i}`)) out.set(p, m);
        });
      }
      break;
    }
    default:
      break;
  }
  return out;
}

export function problemsIn(
  fields: readonly SchemaFieldDto[],
  data: Record<string, unknown>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of fields) {
    for (const [path, message] of problemsWith(field, data[field.name])) out.set(path, message);
  }
  return out;
}

function safeTest(pattern: string, flags: string | undefined, value: string): boolean {
  try {
    // Every flag the validator has. A fresh RegExp starts at lastIndex 0,
    // which is what Zod resets to before each test, so `g` changes nothing
    // and `y` anchors at the start, the same on both sides.
    return new RegExp(pattern, flags ?? "").test(value);
  } catch {
    return true;
  }
}

/**
 * The server's validation issues (Zod), keyed by dotted path, in the same
 * words as the checks above where the field is known.
 */
export function problemsFromServer(
  fields: readonly SchemaFieldDto[],
  data: Record<string, unknown>,
  issues: readonly { path?: readonly (string | number)[]; message?: string }[],
): Map<string, string> {
  const local = problemsIn(fields, data);
  const out = new Map<string, string>();
  for (const issue of issues) {
    const path = (issue.path ?? []).join(".");
    const field = fields.find((candidate) => candidate.name === issue.path?.[0]);
    out.set(
      path || "(entry)",
      local.get(path) ??
        (field
          ? `${labelOf(field)}: ${issue.message ?? "isn't valid."}`
          : (issue.message ?? "Not valid.")),
    );
  }
  return out;
}

/** A value frontmatter can hold: what a list item or a field starts as. */
export type FieldValue =
  | string
  | number
  | boolean
  | FieldValue[]
  | { [key: string]: FieldValue }
  | undefined;

/** A starting value for a new list item, so required booleans are not left undefined. */
export function emptyValue(field: SchemaFieldDto): FieldValue {
  switch (field.type) {
    case "boolean":
      return false;
    case "object":
      return Object.fromEntries(
        (field.fields ?? [])
          .filter((child) => !child.optional)
          .map((child): [string, FieldValue] => [child.name, emptyValue(child)])
          .filter(([, value]) => value !== undefined),
      );
    case "array":
      return [];
    case "select":
      return field.options?.[0]?.value;
    default:
      return undefined;
  }
}
