import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { importV0Command } from "./import-v0";

// The project's config imports zod; point the fixture at the copy core uses.
const coreDir = join(dirname(fileURLToPath(import.meta.url)), "../../../core");
const zodDir = realpathSync(join(coreDir, "node_modules", "zod"));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "graft-import-v0-"));
  dirs.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  if (Object.keys(files).some((rel) => rel.startsWith("v0-cms.config"))) {
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    symlinkSync(zodDir, join(dir, "node_modules", "zod"), "dir");
  }
  return dir;
}

const read = (dir: string, rel: string) => readFileSync(join(dir, rel), "utf8");

describe("graft import v0-cms, folders with v0's default fields", () => {
  it("writes each entry as MDX with v0's defaults filled in and the date kept as text", async () => {
    const dir = project({
      ".v0-cms/blog/hello-world.md":
        "---\ntitle: 'Hello, world'\ndate: 2026-11-05\n---\n\nWelcome to **v0 CMS**.\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems).toEqual([]);
    expect(result.collections).toEqual([
      { name: "blog", from: ".v0-cms/blog", documents: 1, fromConfig: false },
    ]);
    expect(read(dir, "content/blog/hello-world.mdx")).toBe(
      "---\ntitle: 'Hello, world'\ndate: '2026-11-05'\nstatus: draft\ntags: []\n---\n\nWelcome to **v0 CMS**.\n",
    );
  });

  it("declares the default fields in graft.config.ts with the static index", async () => {
    const dir = project({ ".v0-cms/blog/a.md": "---\ntitle: A\n---\n" });

    await importV0Command({ targetDir: dir });
    const config = read(dir, "graft.config.ts");

    expect(config).toContain('export const index = "static";');
    expect(config).toContain('status: field.select({ options: ["draft", "published"] }),');
    expect(config).toContain(
      'date: field.string({ optional: true, description: "A date, YYYY-MM-DD.", pattern: /^\\d{4}-\\d{2}-\\d{2}$/ }),',
    );
    expect(config).toContain(
      'image: field.string({ optional: true, label: "Cover image", description: "An image URL." }),',
    );
    expect(config).toContain("{ collections: { blog } },");
  });

  it("renames a file whose name is not a kebab-case slug and says so", async () => {
    const dir = project({ ".v0-cms/blog/Hello World.md": "---\ntitle: Hi\n---\n" });

    const result = await importV0Command({ targetDir: dir });

    expect(result.renamed).toEqual([
      { collection: "blog", from: "Hello World", to: "hello-world" },
    ]);
    expect(existsSync(join(dir, "content/blog/hello-world.mdx"))).toBe(true);
  });

  it("escapes Markdown that MDX would read as code, and removes HTML comments", async () => {
    const dir = project({
      ".v0-cms/blog/a.md": "---\ntitle: A\n---\n\nSet {x} when a < b.\n\n<!-- todo -->\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.converted).toEqual(["content/blog/a.mdx"]);
    expect(result.warnings).toEqual([
      "content/blog/a.mdx: removed 1 HTML comment(s), which MDX cannot hold.",
    ]);
    expect(read(dir, "content/blog/a.mdx")).toContain("Set \\{x} when a \\< b.\n");
  });

  it("names a document that will not compile, by its new path, and still writes it", async () => {
    const dir = project({ ".v0-cms/blog/untitled.md": "---\nstatus: archived\n---\nBody\n" });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems.map((p) => p.file)).toEqual([
      "content/blog/untitled.mdx",
      "content/blog/untitled.mdx",
    ]);
    expect(result.problems.map((p) => p.message.split(":")[0])).toEqual(["title", "status"]);
    expect(existsSync(join(dir, "content/blog/untitled.mdx"))).toBe(true);
  });

  it("writes nothing on a dry run", async () => {
    const dir = project({ ".v0-cms/blog/a.md": "---\ntitle: A\n---\n" });

    const result = await importV0Command({ targetDir: dir, dryRun: true });

    expect(result.files).toContain("content/blog/a.mdx");
    expect(existsSync(join(dir, "graft.config.ts"))).toBe(false);
    expect(existsSync(join(dir, "content"))).toBe(false);
  });

  it("adds .graft/ to an existing .gitignore and keeps what was there", async () => {
    const dir = project({
      ".gitignore": "node_modules",
      ".v0-cms/blog/a.md": "---\ntitle: A\n---\n",
    });

    await importV0Command({ targetDir: dir });

    const ignore = read(dir, ".gitignore");
    expect(ignore.startsWith("node_modules\n\n")).toBe(true);
    expect(ignore).toMatch(/^\.graft\/$/m);
  });
});

describe("graft import v0-cms, collections from v0-cms.config.ts", () => {
  const config = `import { z } from "zod";
const fields = {
  markdown: () => z.string().meta({ widget: "markdown" }),
  image: () => z.string().meta({ widget: "image" }),
  color: () => z.string().meta({ widget: "color" }),
  reference: (collection) => z.string().meta({ widget: "reference", collection }),
};
export default {
  collections: {
    blog: {
      label: "Blog",
      schema: z.object({
        title: z.string().min(1),
        author: fields.reference("authors").optional(),
        featured: z.boolean().default(false),
      }),
    },
    authors: {
      label: "Authors",
      body: false,
      titleField: "name",
      schema: z.object({
        name: z.string().min(1),
        avatar: fields.image().optional(),
        accent: fields.color().optional(),
        contact: z.email().optional(),
        bio: fields.markdown().optional(),
        links: z.array(z.object({ label: z.string(), url: z.url() })).default([]),
        rank: z.number().int(),
        when: z.custom(() => true).optional(),
      }),
    },
  },
};
`;

  it("maps each Zod field to a Graft field", async () => {
    const dir = project({
      "v0-cms.config.ts": config,
      ".v0-cms/authors/ada.md": "---\nname: Ada\nrank: 1\n---\n",
    });

    const result = await importV0Command({ targetDir: dir });
    const source = read(dir, "graft.config.ts");

    expect(source).toContain('author: field.reference({ to: "authors", optional: true }),');
    expect(source).toContain('bio: field.text({ optional: true, description: "Markdown." }),');
    expect(source).toContain("rank: field.number({ int: true }),");
    expect(source).toContain('description: "Authors, imported from .v0-cms/authors.",');
    expect(source).toContain("when: field.json({ optional: true }),");
    expect(source).toContain("accent: field.color({ optional: true }),");
    expect(source).toContain("contact: field.email({ optional: true }),");
    expect(source).toContain("url: field.url(),");
    expect(result.warnings).toEqual([
      'authors.when: a Zod "custom" has no Graft field type, so it is imported as field.json().',
    ]);
    expect(result.collections.map((c) => [c.name, c.fromConfig, c.documents])).toEqual([
      ["authors", true, 1],
      ["blog", true, 0],
    ]);
    expect(result.files).toContain("content/blog/.gitkeep");
  });

  it("reports a link the url field refuses, instead of carrying it over silently", async () => {
    const dir = project({
      "v0-cms.config.ts": config,
      ".v0-cms/authors/ada.md":
        "---\nname: Ada\nrank: 1\nlinks:\n  - label: Home\n    url: javascript:alert(1)\n---\n",
    });

    const result = await importV0Command({ targetDir: dir, dryRun: true });

    expect(result.problems).toContainEqual({
      file: "content/authors/ada.mdx",
      message: 'links.0.url: must be a full http or https address, like "https://example.com"',
    });
  });

  it("points a reference at an entry that was renamed", async () => {
    const dir = project({
      "v0-cms.config.ts": config,
      ".v0-cms/authors/Ada_Lovelace.md": "---\nname: Ada\nrank: 1\n---\n",
      ".v0-cms/blog/first.md": "---\ntitle: First\nauthor: Ada_Lovelace\n---\nHi\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems).toEqual([]);
    expect(read(dir, "content/blog/first.mdx")).toBe(
      "---\ntitle: First\nauthor: ada-lovelace\nfeatured: false\n---\nHi\n",
    );
    expect(read(dir, "content/authors/ada-lovelace.mdx")).toBe(
      "---\nname: Ada\nrank: 1\nlinks: []\n---\n\n",
    );
  });

  it("says to install dependencies when the config cannot load", async () => {
    const dir = project({ ".v0-cms/blog/a.md": "---\ntitle: A\n---\n" });
    writeFileSync(
      join(dir, "v0-cms.config.ts"),
      'import { x } from "v0-cms-not-installed";\nexport default x;\n',
    );

    await expect(importV0Command({ targetDir: dir })).rejects.toMatchObject({
      code: "CONFIG_INVALID",
      fix: expect.stringContaining("npm install"),
    });
  });
});

describe("graft import v0-cms, checks across the whole project", () => {
  it("names a collection called index or default without breaking the config", async () => {
    const dir = project({
      ".v0-cms/index/a.md": "---\ntitle: A\n---\n",
      ".v0-cms/default/b.md": "---\ntitle: B\n---\n",
    });

    await importV0Command({ targetDir: dir });
    const config = read(dir, "graft.config.ts");

    expect(config).toContain("export const defaultCollection = defineCollection({");
    expect(config).toContain("export const indexCollection = defineCollection({");
    expect(config).toContain(
      '{ collections: { "default": defaultCollection, "index": indexCollection } },',
    );
    expect(config.match(/export const index\b/g)).toHaveLength(1);
  });

  it("reports a reference to an entry that does not exist", async () => {
    const dir = project({
      "v0-cms.config.ts": `import { z } from "zod";
export default { collections: {
  posts: { schema: z.object({ title: z.string(), author: z.string().meta({ widget: "reference", collection: "authors" }) }) },
  authors: { schema: z.object({ name: z.string() }) },
} };
`,
      ".v0-cms/authors/ada.md": "---\nname: Ada\n---\n",
      ".v0-cms/posts/first.md": "---\ntitle: First\nauthor: grace\n---\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems).toEqual([
      {
        file: "content/posts/first.mdx",
        message: 'author: no authors entry has the slug "grace".',
      },
    ]);
  });

  it("reports a frontmatter slug that Graft would use in place of the file name", async () => {
    const dir = project({
      ".v0-cms/blog/a.md": "---\ntitle: A\nslug: Not A Slug\n---\n",
      ".v0-cms/blog/b.md": "---\ntitle: B\nslug: c\n---\n",
      ".v0-cms/blog/c.md": "---\ntitle: C\n---\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems.map((p) => p.file)).toEqual([
      "content/blog/a.mdx",
      "content/blog/b.mdx",
      "content/blog/c.mdx",
    ]);
    expect(result.problems[2]?.message).toBe('Its slug "c" is also used by content/blog/b.mdx.');
  });

  it("leaves out null on a nullable field instead of writing a value Graft refuses", async () => {
    const dir = project({
      "v0-cms.config.ts": `import { z } from "zod";
export default { collections: { blog: { schema: z.object({ title: z.string(), subtitle: z.string().nullable() }) } } };
`,
      ".v0-cms/blog/a.md": "---\ntitle: A\nsubtitle: null\n---\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems).toEqual([]);
    expect(read(dir, "content/blog/a.mdx")).toBe("---\ntitle: A\n---\n\n");
  });

  it("keeps the seconds and milliseconds of a datetime", async () => {
    const dir = project({
      "v0-cms.config.ts": `import { z } from "zod";
export default { collections: { blog: { schema: z.object({ at: z.iso.datetime({ local: true }) }) } } };
`,
      ".v0-cms/blog/a.md": "---\nat: 2026-11-05T12:34:56.789Z\n---\n",
      ".v0-cms/blog/b.md": "---\nat: 2026-11-05T12:34:00Z\n---\n",
    });

    const result = await importV0Command({ targetDir: dir });

    expect(result.problems).toEqual([]);
    expect(read(dir, "content/blog/a.mdx")).toContain("at: '2026-11-05T12:34:56.789Z'\n");
    expect(read(dir, "content/blog/b.mdx")).toContain("at: '2026-11-05T12:34'\n");
  });
});

describe("graft import v0-cms, refusals", () => {
  it("refuses a folder that already has a Graft config", async () => {
    const dir = project({ "graft.config.ts": "", ".v0-cms/blog/a.md": "---\ntitle: A\n---\n" });
    await expect(importV0Command({ targetDir: dir })).rejects.toMatchObject({
      code: "ALREADY_INITIALIZED",
    });
  });

  it("refuses a folder with nothing from v0 CMS in it", async () => {
    const dir = project({ "README.md": "hi" });
    await expect(importV0Command({ targetDir: dir })).rejects.toMatchObject({
      code: "CONTENT_DIR_NOT_FOUND",
    });
  });

  it("refuses to replace a content file that is already there, and writes nothing", async () => {
    const dir = project({
      "content/blog/a.mdx": "---\ntitle: Mine\n---\n",
      ".v0-cms/blog/a.md": "---\ntitle: A\n---\n",
    });
    await expect(importV0Command({ targetDir: dir })).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
      details: { files: ["content/blog/a.mdx"] },
    });
    expect(read(dir, "content/blog/a.mdx")).toBe("---\ntitle: Mine\n---\n");
    expect(existsSync(join(dir, "graft.config.ts"))).toBe(false);
  });

  it("refuses two files that would get the same slug, before writing anything", async () => {
    const dir = project({
      ".v0-cms/blog/Hello.md": "---\ntitle: A\n---\n",
      ".v0-cms/blog/hello.md": "---\ntitle: B\n---\n",
    });
    await expect(importV0Command({ targetDir: dir })).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
    });
    expect(existsSync(join(dir, "graft.config.ts"))).toBe(false);
  });
});
