import type { MdxPropValue, MdxTree } from "@usegraft/sdk-vue/server";
import { describe, expect, it } from "vitest";
import { prepareMdxWithTrust } from "./mdx-trust";

const source = "[bad](javascript:alert(1))";

/** The href of the one link in a one-paragraph body, or undefined when it was dropped. */
function href(tree: MdxTree): MdxPropValue | undefined {
  const [paragraph] = tree;
  const link = paragraph?.type === "element" ? paragraph.children[0] : undefined;
  return link?.type === "element" ? link.props.href : undefined;
}

describe("prepareMdx with the project's mdxTrust", () => {
  it("drops a script URL when graft.config.ts has no mdxTrust", () => {
    expect(href(prepareMdxWithTrust(undefined, source))).toBeUndefined();
  });

  it('keeps it when graft.config.ts exports mdxTrust = "full"', () => {
    expect(href(prepareMdxWithTrust("full", source))).toBe("javascript:alert(1)");
  });

  it("lets an explicit trust on the call win over the config", () => {
    expect(href(prepareMdxWithTrust("full", source, { trust: "restricted" }))).toBeUndefined();
    expect(href(prepareMdxWithTrust("restricted", source, { trust: "full" }))).toBe(
      "javascript:alert(1)",
    );
  });

  it("refuses an mdxTrust that is not a trust level", () => {
    expect(() => prepareMdxWithTrust("open", source)).toThrowError(/mdxTrust/);
  });
});
