import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { EditorComponentList } from "@usegraft/core/contracts";
import { describe, expect, it } from "vitest";

// The landing page's live Studio replays these recorded responses. Studio's
// own server fills every default in, so a response recorded before a field
// existed hands the app something it never gets from a real server: the block
// picker read a missing `howTo` and the whole frame stopped working.
const fixtures = JSON.parse(
  gunzipSync(readFileSync(new URL("./fixtures.json.gz", import.meta.url))).toString("utf8"),
);

describe("the live Studio's recorded responses", () => {
  it("send editor components already in the shape the server sends", () => {
    const recorded = fixtures["/editor-components"];
    expect(EditorComponentList.parse(recorded)).toEqual(recorded);
  });

  it("cover every block this site declares for the editor", () => {
    const declared = readdirSync(new URL("../../graft/editor/", import.meta.url))
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -".json".length))
      .sort();
    const recorded = fixtures["/editor-components"].components
      .map((spec: { component: string }) => spec.component)
      .sort();
    expect(recorded).toEqual(declared);
  });
});
