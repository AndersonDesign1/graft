import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MdxBody } from "./mdx";

describe("MdxBody component lookup", () => {
  /** Run the compiled body the way React does: call its component with its props. */
  // The dev JSX runtime is not part of `react/jsx-runtime`, so compile for production.
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));
  afterEach(() => vi.unstubAllEnvs());

  async function renderBody(source: string) {
    const el = await MdxBody({ source, trust: "full" });
    const Content = el?.type as (props: unknown) => unknown;
    return Content(el?.props);
  }

  it("does not resolve built-in names through the component map's prototype", async () => {
    for (const source of [
      "<constructor.constructor />",
      "<toString.call />",
      "<hasOwnProperty.call />",
    ]) {
      await expect(renderBody(source), source).rejects.toThrow(/to be defined/);
    }
  });

  it("renders a lowercase built-in name as a plain element, and a missing component as its content", async () => {
    for (const source of ["<constructor />", "<toString />"]) {
      const rendered = (await renderBody(source)) as { type: unknown };
      expect(typeof rendered.type, source).toBe("string");
    }
    const rendered = (await renderBody("<Constructor />")) as { type: unknown };
    expect(rendered.type).not.toBe(Function);
    expect(rendered.type).not.toBe(Object);
  });

  it("still resolves the components it was given", async () => {
    const Callout = () => null;
    const el = await MdxBody({
      source: "<Callout />",
      components: { Callout },
      trust: "full",
    });
    const rendered = (el?.type as (props: unknown) => { type: unknown })(el?.props);
    expect(rendered.type).toBe(Callout);
  });

  it("does not resolve built-in names through the map's prototype under restricted trust", async () => {
    for (const source of [
      "<constructor.constructor>kept</constructor.constructor>",
      "<toString.call>kept</toString.call>",
      "<hasOwnProperty.call>kept</hasOwnProperty.call>",
      "<Constructor>kept</Constructor>",
    ]) {
      expect(renderToStaticMarkup(await MdxBody({ source })), source).toBe("kept");
    }
  });

  it("resolves the components it was given under restricted trust", async () => {
    const Callout = ({ children }: { children?: ReactNode }) => <aside>{children}</aside>;
    const el = await MdxBody({ source: "<Callout>hi</Callout>", components: { Callout } });
    expect(renderToStaticMarkup(el)).toBe("<aside>hi</aside>");
  });
});

describe("MdxBody trust", () => {
  it("renders ordinary authored content", async () => {
    const el = await MdxBody({ source: "# Title\n\nProse." });
    expect(el).not.toBeNull();
  });

  it("refuses executable MDX by default", async () => {
    // `run()` evaluates the compiled body with `new Function` in this process,
    // so an expression is arbitrary server-side JavaScript. Checked at render
    // as well as at write, because content can also arrive through a direct
    // database write with the runtime credential.
    await expect(MdxBody({ source: "{globalThis.process.env.SECRET}" })).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
    });

    await expect(MdxBody({ source: 'import fs from "node:fs";\n\nHi' })).rejects.toMatchObject({
      code: "INPUT_VALIDATION_FAILED",
    });
  });

  it("allows full MDX when the caller opts in", async () => {
    const el = await MdxBody({ source: "{1 + 1}", trust: "full" });
    expect(el).not.toBeNull();
  });

  it("renders nothing for an empty body without checking it", async () => {
    expect(await MdxBody({ source: "   " })).toBeNull();
  });
});
