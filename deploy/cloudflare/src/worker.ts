import { createGraftWorker } from "@usegraft/cli/cloudflare";
import * as project from "../graft.config";

export default createGraftWorker({ project });
