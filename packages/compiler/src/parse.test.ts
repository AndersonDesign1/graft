import { GraftError } from "@usegraft/contracts";
import { defineCollection, field } from "@usegraft/core";
import { describe, expect, it } from "vitest";
import { parseDocument } from "./parse";

const page = defineCollection({
  name: "page",
  fields: { title: field.string(), order: field.number({ optional: true }) },
});

describe("parseDocument", () => {
  it("parses valid frontmatter + body into a projected doc", () => {
    const raw = "---\ntitle: Home\nslug: home\norder: 1\n---\n# Welcome\n";
    const doc = parseDocument(raw, page, "pages/home.mdx");
    expect(doc).toMatchObject({
      collection: "page",
      slug: "home",
      body: "# Welcome",
      data: { title: "Home", order: 1 },
      sourcePath: "pages/home.mdx",
    });
    expect(doc.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("derives the slug from the filename when frontmatter omits it", () => {
    const doc = parseDocument("---\ntitle: About\n---\nBody", page, "pages/about.mdx");
    expect(doc.slug).toBe("about");
  });

  it("throws an agent-actionable GraftError on invalid frontmatter", () => {
    try {
      parseDocument("---\norder: 1\n---\nNo title here", page, "pages/bad.mdx");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(GraftError);
      expect((err as GraftError).code).toBe("SCHEMA_VALIDATION_FAILED");
      expect((err as GraftError).fix).toContain("title");
    }
  });

  it("says to quote a date that YAML read as a Date, and what to write", () => {
    const post = defineCollection({ name: "post", fields: { date: field.datetime() } });
    try {
      parseDocument("---\ndate: 2026-01-15T09:30:00Z\n---\nBody", post, "posts/a.mdx");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as GraftError).fix).toContain(
        'date: Invalid input: expected string, received Date (YAML read the unquoted value as a date: put it in quotes, as "2026-01-15T09:30:00Z")',
      );
    }
  });

  it("quotes a date-only value as written, so quoting it keeps the value", () => {
    const post = defineCollection({ name: "post", fields: { day: field.string() } });
    try {
      parseDocument("---\nday: 2026-01-15 # launch\n---\nBody", post, "posts/a.mdx");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as GraftError).fix).toContain(
        'put it in quotes, as "2026-01-15", or "2026-01-15T00:00:00Z" if the field takes a date and time',
      );
    }
  });

  it("shows the timestamp a datetime field wants when the string is not one", () => {
    const post = defineCollection({ name: "post", fields: { date: field.datetime() } });
    try {
      parseDocument('---\ndate: "12/01/2026"\n---\nBody', post, "posts/a.mdx");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as GraftError).fix).toContain(
        'write a quoted UTC timestamp such as "2026-01-15T09:00:00Z"',
      );
    }
  });

  it("rejects slugs that are not URL-safe kebab-case", () => {
    for (const bad of ["Hello World", "a/b", "UPPER", "trailing-", "-leading", "dot.mdx"]) {
      try {
        parseDocument(`---\ntitle: X\nslug: "${bad}"\n---\nBody`, page, "pages/x.mdx");
        expect.unreachable(`slug "${bad}" should have thrown`);
      } catch (err) {
        expect(err).toBeInstanceOf(GraftError);
        expect((err as GraftError).code).toBe("INVALID_SLUG");
        expect((err as GraftError).fix).toContain("kebab-case");
      }
    }
  });

  it("validates filename-derived slugs too", () => {
    try {
      parseDocument("---\ntitle: X\n---\nBody", page, "pages/Bad Name.mdx");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect((err as GraftError).code).toBe("INVALID_SLUG");
    }
  });

  it("refuses ---js frontmatter before any of it runs", () => {
    const flags: Record<string, unknown> = globalThis;
    const raw = '---js\n(globalThis.__graftParseRan = true, { title: "X" })\n---\nBody';
    expect(() => parseDocument(raw, page, "pages/x.mdx")).toThrow(
      expect.objectContaining({
        code: "INPUT_VALIDATION_FAILED",
        message:
          'The frontmatter in pages/x.mdx is written in "js". Graft reads YAML frontmatter, or JSON.',
        details: { reason: "frontmatter-language", language: "js", sourcePath: "pages/x.mdx" },
      }),
    );
    expect(flags.__graftParseRan).toBeUndefined();
  });

  it("is deterministic — same input yields the same content hash", () => {
    const raw = "---\ntitle: X\n---\nBody";
    expect(parseDocument(raw, page, "pages/x.mdx").contentHash).toBe(
      parseDocument(raw, page, "pages/x.mdx").contentHash,
    );
  });
});
