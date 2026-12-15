import { describe, expect, it } from "vitest";
import type { SchemaFieldDto } from "../../types";
import {
  settableFields,
  controlOf,
  emptyValue,
  formatMoney,
  humanise,
  labelOf,
  moneyInput,
  parseMoney,
  pickerHex,
  isBlank,
  problemsFromServer,
  problemsIn,
  titleField,
} from "./fields";

const f = (field: Partial<SchemaFieldDto> & { name: string; type: string }): SchemaFieldDto => ({
  optional: false,
  ...field,
});

describe("labels", () => {
  it("humanises keys and respects declared labels", () => {
    expect(humanise("metaDescription")).toBe("Meta description");
    expect(humanise("seo_title")).toBe("SEO title");
    expect(humanise("productSKU")).toBe("Product SKU");
    expect(humanise("ogImageUrl")).toBe("OG image URL");
    expect(labelOf({ name: "priceCents", label: "Price" })).toBe("Price");
  });
});

describe("controls", () => {
  it("keeps a long-limit string on one line when it holds an address or a path", () => {
    const long = { constraints: { maxLength: 2048 } };
    expect(controlOf(f({ name: "summary", type: "string", ...long }))).toBe("textarea");
    for (const name of ["url", "githubUrl", "thumbnail", "cover_image", "website", "email"]) {
      expect(controlOf(f({ name, type: "string", ...long }))).toBe("text");
    }
    expect(
      controlOf(
        f({
          name: "target",
          type: "string",
          constraints: { maxLength: 2048, pattern: "^https?://" },
        }),
      ),
    ).toBe("text");
    expect(controlOf(f({ name: "url", type: "text" }))).toBe("textarea");
  });

  it("picks the control from the declared type", () => {
    expect(controlOf(f({ name: "a", type: "number", format: "money" }))).toBe("money");
    expect(controlOf(f({ name: "a", type: "select" }))).toBe("select");
    expect(
      controlOf(f({ name: "a", type: "array", items: f({ name: "item", type: "asset" }) })),
    ).toBe("gallery");
    expect(
      controlOf(f({ name: "a", type: "array", items: f({ name: "item", type: "string" }) })),
    ).toBe("tags");
    expect(
      controlOf(f({ name: "a", type: "array", items: f({ name: "item", type: "object" }) })),
    ).toBe("list");
    expect(
      controlOf(f({ name: "a", type: "array", items: f({ name: "item", type: "reference" }) })),
    ).toBe("references");
    expect(controlOf(f({ name: "a", type: "object" }))).toBe("group");
    expect(controlOf(f({ name: "a", type: "url" }))).toBe("url");
    expect(controlOf(f({ name: "a", type: "email" }))).toBe("email");
    expect(controlOf(f({ name: "a", type: "color" }))).toBe("color");
  });

  it("promotes the title field", () => {
    expect(
      titleField([f({ name: "price", type: "number" }), f({ name: "title", type: "string" })])
        ?.name,
    ).toBe("title");
  });
});

describe("fields one value can be set on, for a selection", () => {
  it("offers scalar fields, never the title, the slug, lists or groups", () => {
    const fields = [
      { name: "title", type: "string", optional: false },
      { name: "slug", type: "string", optional: true },
      { name: "status", type: "select", optional: false, options: [{ value: "a" }] },
      { name: "price", type: "number", format: "money", optional: false },
      { name: "featured", type: "boolean", optional: true },
      { name: "category", type: "reference", to: "categories", optional: true },
      { name: "summary", type: "text", optional: true },
      { name: "published", type: "datetime", optional: true },
      { name: "image", type: "asset", optional: true },
      { name: "site", type: "url", optional: true },
      { name: "contact", type: "email", optional: true },
      { name: "accent", type: "color", optional: true },
      {
        name: "tags",
        type: "array",
        optional: true,
        items: { name: "item", type: "string", optional: false },
      },
      { name: "seo", type: "object", optional: true, fields: [] },
    ] satisfies SchemaFieldDto[];
    expect(settableFields(fields).map((field) => field.name)).toEqual([
      "status",
      "price",
      "featured",
      "category",
      "summary",
      "site",
      "contact",
      "accent",
    ]);
  });
});

describe("money", () => {
  it("formats and parses minor units", () => {
    expect(formatMoney(1250, "USD", "en-US")).toBe("$12.50");
    expect(formatMoney(1500, "JPY", "en-US")).toBe("¥1,500");
    expect(parseMoney("12.50")).toBe(1250);
    expect(parseMoney("$1,299")).toBe(129900);
    expect(parseMoney("12,5")).toBe(1250);
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("abc12")).toBeNull();
    expect(parseMoney("12x")).toBeNull();
    expect(parseMoney("USD 12")).toBe(1200);
    expect(parseMoney(" € 3,50 ", "EUR")).toBe(350);
    expect(moneyInput(1250)).toBe("12.50");
    expect(moneyInput(undefined)).toBe("");
  });
});

describe("validation in words", () => {
  const fields = [
    f({ name: "title", type: "string", constraints: { maxLength: 10 } }),
    f({
      name: "price",
      type: "number",
      format: "money",
      constraints: { min: 0, int: true, currency: "USD" },
    }),
    f({ name: "status", type: "select", options: [{ value: "draft" }, { value: "active" }] }),
    f({ name: "category", type: "reference", to: "categories", optional: true }),
    f({
      name: "variants",
      type: "array",
      constraints: { maxItems: 2 },
      items: f({
        name: "item",
        type: "object",
        fields: [
          f({ name: "sku", type: "string" }),
          f({ name: "stock", type: "number", constraints: { int: true } }),
        ],
      }),
    }),
  ];

  it("treats blank by field type", () => {
    expect(isBlank(null, "string")).toBe(true);
    expect(isBlank({ key: "" }, "asset")).toBe(true);
    expect(isBlank(null, "json")).toBe(false);
    expect(isBlank("", "json")).toBe(false);
    expect(isBlank({ key: "" }, "object")).toBe(false);
    expect(
      problemsIn([f({ name: "status", type: "select", options: [{ value: "1" }] })], {
        status: 1,
      }).get("status"),
    ).toBe("Choose one of the options for status.");
  });

  // The same values core's validator takes and refuses, so Studio says so
  // before a save fails.
  it.each([
    ["url", "https://example.com/a?b=1", undefined],
    ["url", "HTTP://localhost:4321", undefined],
    ["url", "javascript:alert(1)", "Site needs a full address, like https://example.com."],
    ["url", "data:text/html,hi", "Site needs a full address, like https://example.com."],
    ["url", "ftp://example.com", "Site needs a full address, like https://example.com."],
    ["url", " https://example.com", "Site needs a full address, like https://example.com."],
    ["url", "/about", "Site needs a full address, like https://example.com."],
    ["url", "https://exa<mple.com", "Site needs a full address, like https://example.com."],
    ["email", "ada@example.com", undefined],
    ["email", "ada@example", "Site needs an email address, like ada@example.com."],
    ["email", "ada", "Site needs an email address, like ada@example.com."],
    ["color", "#fff", undefined],
    ["color", "#3B82F6", undefined],
    ["color", "fff", "Site needs a hex color, like #3b82f6."],
    ["color", "#ffff", "Site needs a hex color, like #3b82f6."],
    ["color", "red", "Site needs a hex color, like #3b82f6."],
  ])("checks a %s field holding %j", (type, value, problem) => {
    expect(problemsIn([f({ name: "site", type })], { site: value }).get("site")).toBe(problem);
  });

  it("gives the color picker the six-digit form it needs", () => {
    expect(pickerHex("#F0A")).toBe("#ff00aa");
    expect(pickerHex("#3B82F6")).toBe("#3b82f6");
    expect(pickerHex("#3b8")).toBe("#33bb88");
    expect(pickerHex("red")).toBe("#000000");
    expect(pickerHex("")).toBe("#000000");
  });

  it("treats an empty url, email or color as missing", () => {
    for (const type of ["url", "email", "color"]) {
      expect(problemsIn([f({ name: "site", type })], { site: "" }).get("site")).toBe(
        "Site is required.",
      );
      expect(problemsIn([f({ name: "site", type, optional: true })], { site: "" }).size).toBe(0);
    }
  });

  it("applies a pattern with the validator's flags", () => {
    const code = f({
      name: "code",
      type: "string",
      constraints: { pattern: "^[a-z]+$", patternFlags: "i" },
    });
    expect(problemsIn([code], { code: "ABC" }).get("code")).toBeUndefined();
    expect(problemsIn([code], { code: "AB1" }).get("code")).toBeDefined();
    // Sticky anchors at the start, as on the server.
    const sticky = f({
      name: "slug",
      type: "string",
      constraints: { pattern: "foo", patternFlags: "y" },
    });
    expect(problemsIn([sticky], { slug: "foo-bar" }).get("slug")).toBeUndefined();
    expect(problemsIn([sticky], { slug: "xfoo" }).get("slug")).toBeDefined();
  });

  it("passes a valid entry", () => {
    expect(
      problemsIn(fields, {
        title: "Hat",
        price: 2500,
        status: "active",
        variants: [{ sku: "H-1", stock: 3 }],
      }),
    ).toEqual(new Map());
  });

  it("names each problem on its field, nested ones by path", () => {
    const problems = problemsIn(fields, {
      title: "A very long title",
      price: -5,
      status: "sold",
      category: "Not A Slug",
      variants: [{ sku: "" }, { sku: "x", stock: 1.5 }, { sku: "y", stock: 1 }],
    });
    expect(Object.fromEntries(problems)).toEqual({
      title: "Keep title to 10 characters (it has 17).",
      price: "Price can't be less than $0.00.",
      status: "Choose one of the options for status.",
      category: "Pick an entry for category.",
      variants: "Variants can have at most 2 items.",
      "variants.0.sku": "SKU is required.",
      "variants.0.stock": "Stock is required.",
      "variants.1.stock": "Stock should be a whole number.",
    });
  });

  it("maps server issues onto the same words", () => {
    const problems = problemsFromServer(fields, { title: "Hat", price: 1.5, status: "active" }, [
      { path: ["price"], message: "Invalid input: expected int, received number" },
      { path: ["mystery"], message: "Unrecognized" },
    ]);
    expect(problems.get("price")).toBe("Price can't have fractions of a cent.");
    expect(problems.get("mystery")).toBe("Unrecognized");
  });

  it("starts new list items with required booleans and first options set", () => {
    expect(
      emptyValue(
        f({
          name: "item",
          type: "object",
          fields: [
            f({ name: "inStock", type: "boolean" }),
            f({ name: "size", type: "select", options: [{ value: "s" }, { value: "m" }] }),
            f({ name: "note", type: "string", optional: true }),
          ],
        }),
      ),
    ).toEqual({ inStock: false, size: "s" });
  });
});
