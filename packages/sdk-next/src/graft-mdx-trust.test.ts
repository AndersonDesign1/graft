/**
 * Unit: `createGraft({ mdxTrust })` sets the default trust for the instance's
 * `prepareMdx` and `MdxBody`, and a `trust` on the call still wins.
 */
import { defineCollection, field } from "@usegraft/core";
import type { MdxPropValue, MdxTree, MdxTrust } from "@usegraft/mdx-safety/prepare";
import { describe, expect, it } from "vitest";
import { createGraft } from "./graft";

const pages = defineCollection({ name: "pages", fields: { title: field.string() } });
const source = "[bad](javascript:alert(1))";

/** The href of the one link in a one-paragraph body, or undefined when it was dropped. */
function href(tree: MdxTree): MdxPropValue | undefined {
  const [paragraph] = tree;
  const link = paragraph?.type === "element" ? paragraph.children[0] : undefined;
  return link?.type === "element" ? link.props.href : undefined;
}

// SAFETY: prepareMdx and MdxBody never read the index.
const make = (mdxTrust?: MdxTrust) =>
  createGraft({ index: {} as never, collections: { pages }, mdxTrust });

describe("createGraft prepareMdx", () => {
  it("drops a script URL by default", () => {
    expect(href(make().prepareMdx(source))).toBeUndefined();
  });

  it('keeps it when the instance is created with mdxTrust: "full"', () => {
    expect(href(make("full").prepareMdx(source))).toBe("javascript:alert(1)");
  });

  it("lets an explicit trust on the call win over the instance", () => {
    expect(href(make("full").prepareMdx(source, { trust: "restricted" }))).toBeUndefined();
    expect(href(make().prepareMdx(source, { trust: "full" }))).toBe("javascript:alert(1)");
  });
});

describe("createGraft MdxBody", () => {
  const executable = "{1 + 1}";

  it("refuses an expression by default", async () => {
    await expect(make().MdxBody({ source: executable })).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
    });
  });

  it('evaluates it when the instance is created with mdxTrust: "full"', async () => {
    expect(await make("full").MdxBody({ source: executable })).not.toBeNull();
  });

  it("lets an explicit trust on the props win over the instance", async () => {
    await expect(
      make("full").MdxBody({ source: executable, trust: "restricted" }),
    ).rejects.toMatchObject({ code: "INPUT_VALIDATION_FAILED" });
  });
});
