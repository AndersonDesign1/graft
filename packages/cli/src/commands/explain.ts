/**
 * graft explain: what an error code means, for a person at a terminal. What
 * it says comes from the same table an agent reads through `explain_error`.
 */
import type { ErrorExplanation } from "@usegraft/mcp/explain";
import { flow, type Look } from "../look";

export function showExplanation(look: Look, explanation: ErrorExplanation): string {
  return [
    "",
    `  ${look.strong(explanation.code)}`,
    flow(look, explanation.meaning, "  "),
    "",
    `  ${look.strong("Usually because")}`,
    ...explanation.typicalCauses.map(
      (cause) => `  ${look.quiet("-")} ${flow(look, cause, "    ").trimStart()}`,
    ),
    "",
    `  ${look.strong("How to recover")}`,
    flow(look, explanation.howToRecover, "  "),
    "",
  ].join("\n");
}
