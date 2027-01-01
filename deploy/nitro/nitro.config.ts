import { graft } from "@usegraft/cli/nitro";
import { defineConfig } from "nitro/config";

export default defineConfig({
  compatibilityDate: "2026-12-01",
  modules: [graft({ studio: true })],
});
