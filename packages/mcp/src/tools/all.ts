/**
 * Every tool group, in the order `tools/list` shows them: what a full server
 * offers, and what the CLI calls in its own process.
 */
import { registerApprovalTools } from "./approvals";
import { registerAssetTools } from "./assets";
import { registerBranchTools } from "./branches";
import { registerContentReadTools, registerContentWriteTools } from "./content";
import type { RegisterTools } from "./deps";
import { registerDraftTools } from "./drafts";
import { registerErrorTools } from "./errors";
import { registerFunctionTools } from "./functions";
import { registerCollectionIntrospection, registerFunctionIntrospection } from "./introspection";
import { registerPackageTools } from "./packages";
import { registerRegistryTools } from "./registry";
import { registerSetupTools } from "./setup";
import { registerSyncTools } from "./sync";

export const registerTools: RegisterTools = (server, deps) => {
  registerCollectionIntrospection(server, deps);
  registerFunctionIntrospection(server, deps);
  registerFunctionTools(server, deps);
  registerRegistryTools(server, deps);
  registerContentReadTools(server, deps);
  registerContentWriteTools(server, deps);
  registerDraftTools(server, deps);
  registerSyncTools(server, deps);
  registerSetupTools(server, deps);
  registerAssetTools(server, deps);
  registerBranchTools(server, deps);
  registerApprovalTools(server, deps);
  registerErrorTools(server, deps);
  registerPackageTools(server, deps);
};
