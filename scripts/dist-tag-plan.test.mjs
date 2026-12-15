import { test } from "node:test";
import assert from "node:assert/strict";
import { planTagMoves } from "./lib/dist-tag-plan.mjs";

const pkg = (name) => ({ name, version: "1.0.0-beta.11" });
const onRegistry = (tags, versions) => ({ kind: "tags", tags, versions });

test("moves only the tags that are not on the release version", () => {
  const plan = planTagMoves(
    [pkg("@usegraft/cli")],
    [
      onRegistry({ latest: "1.0.0-beta.10", beta: "1.0.0-beta.11" }, [
        "1.0.0-beta.10",
        "1.0.0-beta.11",
      ]),
    ],
    "1.0.0-beta.11",
    ["latest", "beta"],
  );
  assert.deepEqual(plan, {
    planned: [{ name: "@usegraft/cli", tag: "latest", from: "1.0.0-beta.10" }],
    skipped: ["@usegraft/cli beta"],
    unreadable: [],
    unpublished: [],
  });
});

// The 2026-12-14 dispatch: changesets were waiting, the working tree said
// beta.11, and the registry had only up to beta.10. Nothing may be planned.
test("holds back a package whose registry entry lacks the release version", () => {
  const plan = planTagMoves(
    [pkg("@usegraft/cli"), pkg("@usegraft/core")],
    [
      onRegistry({ latest: "1.0.0-beta.9", beta: "1.0.0-beta.10" }, [
        "1.0.0-beta.9",
        "1.0.0-beta.10",
      ]),
      onRegistry({ latest: "1.0.0-beta.9", beta: "1.0.0-beta.10" }, [
        "1.0.0-beta.9",
        "1.0.0-beta.10",
      ]),
    ],
    "1.0.0-beta.11",
    ["latest", "beta"],
  );
  assert.deepEqual(plan.planned, []);
  assert.deepEqual(plan.unpublished, ["@usegraft/cli", "@usegraft/core"]);
});

test("reports a package the registry did not answer for, and one it has never seen", () => {
  const plan = planTagMoves(
    [pkg("@usegraft/cli"), pkg("@usegraft/new")],
    [{ kind: "failed", reason: "registry answered 503" }, { kind: "absent" }],
    "1.0.0-beta.11",
    ["latest"],
  );
  assert.deepEqual(plan.planned, []);
  assert.deepEqual(plan.unreadable, [
    "@usegraft/cli (registry answered 503)",
    "@usegraft/new (not published)",
  ]);
});
