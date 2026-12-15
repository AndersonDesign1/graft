// @vitest-environment jsdom
/**
 * The url, email and color controls, as a browser sees them. The color picker
 * is a convenience: the labelled text box beside it holds the value, so a
 * keyboard or a screen reader edits the color without the picker.
 */
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SchemaFieldDto } from "../../types";
import { FieldRow } from "./fields";

// React reports act() use only where this flag is set.
// SAFETY: a plain flag on the global object; nothing reads it but React.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let saved: unknown;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  saved = undefined;
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Harness({ field, initial }: { field: SchemaFieldDto; initial: unknown }) {
  const [value, setValue] = useState(initial);
  return (
    <FieldRow
      field={field}
      value={value}
      path={field.name}
      problems={new Map()}
      onChange={(next) => {
        saved = next;
        setValue(next);
      }}
    />
  );
}

function render(type: string, initial: unknown) {
  const field: SchemaFieldDto = { name: "accent", type, optional: false };
  act(() => root.render(<Harness field={field} initial={initial} />));
}

/** Sets an input's value the way React sees a person typing or picking. */
function enter(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The input the field's visible label points at. */
function labelled(): HTMLInputElement {
  const label = host.querySelector("label")!;
  // useId's ids hold colons, which a selector would need escaped.
  // SAFETY: FieldRow's label is always for the field's input.
  return document.getElementById(label.htmlFor) as HTMLInputElement;
}

describe("url, email and color controls", () => {
  it("uses the browser's url and email inputs", () => {
    render("url", "https://example.com");
    expect(labelled().type).toBe("url");
    expect(labelled().value).toBe("https://example.com");
    render("email", "ada@example.com");
    expect(labelled().type).toBe("email");
  });

  it("labels the hex box, and keeps the picker in step with it", () => {
    render("color", "#F0A");
    const box = labelled();
    const picker = host.querySelector<HTMLInputElement>('input[type="color"]')!;
    expect(box.type).toBe("text");
    expect(box.value).toBe("#F0A");
    expect(picker.value).toBe("#ff00aa");
    expect(picker.getAttribute("aria-label")).toBe("Pick accent");

    enter(box, "#3b82f6");
    expect(saved).toBe("#3b82f6");
    expect(picker.value).toBe("#3b82f6");

    enter(picker, "#112233");
    expect(saved).toBe("#112233");
    expect(box.value).toBe("#112233");
  });
});
